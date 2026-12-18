import crypto from 'node:crypto';
import { db } from '../lib/db.mjs';
import { config, parseAllowedOrigins, resolveFrontendUrlFromEnv } from '../lib/config.mjs';
import {
  assertAccountActive,
  assertEmailVerified,
  generatePasswordResetToken,
  hashPassword,
  hashResetToken,
  requireAuth,
  signLocalJwt,
  verifyPassword,
} from '../lib/auth.mjs';
import {
  assertEmailServiceConfigured,
  sendPasswordResetConfirmationEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from '../lib/mailer.mjs';
import {
  buildCorsHeaders,
  errorResponse,
  getRequestOrigin,
  jsonResponse,
  parseJsonBody,
} from '../lib/response.mjs';
import {
  createEmptyInventory,
  isValidEmail,
  sanitizeText,
  validateBloodBankInput,
  validatePasswordStrength,
  VALID_ROLES,
} from '../lib/validation.mjs';
import { logEvent } from '../lib/logger.mjs';

const FORGOT_PASSWORD_NEUTRAL_MESSAGE =
  'If an account is registered with that email address, a password reset link has been sent to your inbox.';
const RESEND_VERIFICATION_NEUTRAL_MESSAGE =
  'If that unverified email address is registered, a verification link has been sent to your inbox.';

function resolveFrontendBaseUrl(event) {
  const runtimeBaseUrl = resolveFrontendUrlFromEnv(
    process.env.FRONTEND_BASE_URL ?? config.frontendBaseUrl,
    process.env.ALLOWED_ORIGIN ?? ''
  );
  const runtimeAllowed = parseAllowedOrigins(
    process.env.ALLOWED_ORIGIN ?? config.allowedOrigins.join(','),
    runtimeBaseUrl
  );

  const originHeader = getRequestOrigin(event).replace(/\/+$/, '');
  if (originHeader && runtimeAllowed.includes(originHeader)) {
    return originHeader;
  }
  return runtimeBaseUrl;
}

async function issueAndSendVerificationEmail({ userId, email, fullName, event }) {
  assertEmailServiceConfigured();
  await db.invalidateUserVerificationTokens(userId);

  const ttlMinutes = Math.max(15, Number(config.verifyTokenTtlMinutes || 1440));
  const nowMs = Date.now();
  const expiresAtMs = nowMs + ttlMinutes * 60 * 1000;
  const { rawToken, tokenHash } = generatePasswordResetToken();

  await db.putEmailVerification({
    tokenHash,
    userId,
    used: false,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtEpoch: Math.floor(expiresAtMs / 1000),
    createdAt: new Date(nowMs).toISOString(),
  });

  const baseUrl = resolveFrontendBaseUrl(event);
  const verifyUrl = `${baseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
  const delivery = await sendVerificationEmail({
    toEmail: email,
    fullName,
    verifyUrl,
    expiresHours: Math.max(1, Math.round(ttlMinutes / 60)),
  });

  // Never log verification tokens or URLs
  logEvent('INFO', 'EMAIL_VERIFICATION_SENT', {
    userId,
    channel: delivery.channel,
  });

  return delivery;
}

async function loadValidTokenRecord({ rawToken, fetchByHash, kindLabel }) {
  if (!rawToken || rawToken.length < 32) {
    return { error: errorResponse(400, `Invalid or missing ${kindLabel} token.`) };
  }
  const tokenHash = hashResetToken(rawToken);
  const record = await fetchByHash(tokenHash);
  if (!record) {
    return { error: errorResponse(400, `This ${kindLabel} link is invalid.`) };
  }
  if (record.used) {
    return {
      error: errorResponse(
        400,
        `This ${kindLabel} link has already been used. Please request a new one.`
      ),
    };
  }
  if (!Number.isFinite(Date.parse(record.expiresAt)) || Date.parse(record.expiresAt) <= Date.now()) {
    return {
      error: errorResponse(
        400,
        `This ${kindLabel} link has expired. Please request a new one.`
      ),
    };
  }
  return { tokenHash, record };
}

export async function handler(event) {
  const requestOrigin = getRequestOrigin(event);
  const rawResult = await handleAuthRoute(event);
  const runtimeAllowed = parseAllowedOrigins(
    process.env.ALLOWED_ORIGIN ?? config.allowedOrigins.join(','),
    process.env.FRONTEND_BASE_URL ?? config.frontendBaseUrl
  );
  const cleanOrigin = requestOrigin.replace(/\/+$/, '');
  const matchedOrigin =
    cleanOrigin && (runtimeAllowed.includes(cleanOrigin) || config.localMode)
      ? undefined
      : runtimeAllowed[0];

  const baseHeaders = buildCorsHeaders(matchedOrigin === undefined ? requestOrigin : matchedOrigin);
  return {
    ...rawResult,
    headers: {
      ...(rawResult.headers || {}),
      ...baseHeaders,
      ...(cleanOrigin && runtimeAllowed.includes(cleanOrigin)
        ? { 'Access-Control-Allow-Origin': cleanOrigin }
        : {}),
    },
  };
}

async function handleAuthRoute(event) {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path || '';
  const query = event.queryStringParameters || {};

  try {
    if (method === 'POST' && path.endsWith('/auth/register')) {
      const body = parseJsonBody(event);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const role = String(body.role || 'recipient').toLowerCase();

      if (!VALID_ROLES.includes(role)) {
        return errorResponse(
          400,
          'Self-registration is restricted to donor, recipient, or blood_bank roles.'
        );
      }
      if (!isValidEmail(email)) return errorResponse(400, 'Valid email address is required.');
      validatePasswordStrength(password);

      let bloodBankFields = null;
      let fullName = sanitizeText(body.fullName, 100);
      if (role === 'blood_bank') {
        bloodBankFields = validateBloodBankInput(body);
        fullName = bloodBankFields.contactPersonName;
      } else if (fullName.length < 2) {
        return errorResponse(400, 'Full name is required.');
      }

      const existing = await db.getUserByEmail(email);
      if (existing) {
        return errorResponse(409, 'An account with this email already exists.');
      }

      // Require real configured email delivery before persisting unverified accounts
      assertEmailServiceConfigured();

      const now = new Date().toISOString();
      const userId = `usr-${crypto.randomUUID().slice(0, 10)}`;
      const user = {
        userId,
        email,
        fullName,
        role,
        accountStatus: 'ACTIVE',
        emailVerified: false,
        reportedCount: 0,
        passwordHash: hashPassword(password),
        createdAt: now,
        updatedAt: now,
      };
      await db.putUser(user);

      // Initialize donor record if user registered as a donor (kept unverified/unavailable until verified)
      if (role === 'donor') {
        await db.putDonor({
          donorId: userId,
          fullName,
          bloodGroup: 'O+',
          age: 22,
          weightKg: 60,
          isEligible: true,
          lastDonationDate: '',
          city: 'Bengaluru',
          cityLower: 'bengaluru',
          area: '',
          pinCode: '560001',
          availabilityStatus: 'UNAVAILABLE',
          contactPreference: 'platform_relay',
          consentToShareContact: false,
          notificationOptIn: true,
          emailPrivate: email,
          phonePrivate: '',
          phoneMasked: '',
          s3DocKey: '',
          reportStatus: 'CLEAN',
          emailVerified: false,
          updatedAt: now,
        });
      }

      // Initialize blood bank record (starts as PENDING admin verification)
      if (role === 'blood_bank' && bloodBankFields) {
        await db.putBloodBank({
          bloodBankId: userId,
          ...bloodBankFields,
          email,
          verificationStatus: 'PENDING',
          verifiedBy: '',
          verifiedAt: '',
          inventory: createEmptyInventory(now),
          createdAt: now,
          updatedAt: now,
        });
      }

      let delivery;
      try {
        delivery = await issueAndSendVerificationEmail({ userId, email, fullName, event });
      } catch (emailErr) {
        // Clean rollback so failed email delivery never traps user in duplicate-email lock
        await db.deleteRegistrationArtifacts(userId);
        throw emailErr;
      }

      const safeUser = {
        userId,
        email,
        fullName,
        role,
        emailVerified: false,
        ...(bloodBankFields ? { bloodBankName: bloodBankFields.bloodBankName } : {}),
      };
      logEvent('INFO', 'USER_REGISTERED_PENDING_VERIFICATION', { userId, role });
      const registerMessage =
        delivery.channel === 'ETHEREAL_SMTP'
          ? 'Account created! A test verification email was sent to Ethereal. Click "Verify Email Now" below to activate your account directly.'
          : delivery.channel === 'LOCAL_DEMO_PREVIEW'
          ? 'Account created in offline Local Demo Mode (no SMTP credentials configured). Click the verification link below to activate your account.'
          : 'Account created! We sent a verification link to your email address. Please verify your email before signing in.';

      return jsonResponse(201, {
        needsVerification: true,
        message: registerMessage,
        deliveryChannel: delivery.channel,
        ...(delivery.previewUrl ? { previewUrl: delivery.previewUrl } : {}),
        ...(delivery.directActionUrl ? { directActionUrl: delivery.directActionUrl } : {}),
        user: safeUser,
      });
    }

    if ((method === 'GET' || method === 'POST') && path.endsWith('/auth/verify-email')) {
      const body = method === 'POST' ? parseJsonBody(event) : {};
      const rawToken = String(query.token || body.token || '').trim();

      const { tokenHash, record, error } = await loadValidTokenRecord({
        rawToken,
        fetchByHash: (h) => db.getEmailVerificationByHash(h),
        kindLabel: 'email verification',
      });
      if (error) return error;

      const targetUser = await db.getUserById(record.userId);
      if (!targetUser) {
        return errorResponse(400, 'Associated user account could not be found.');
      }
      assertAccountActive(targetUser);

      const consumed = await db.consumeEmailVerificationToken(tokenHash);
      if (!consumed) {
        return errorResponse(
          400,
          'This email verification link is invalid, expired, or has already been used.'
        );
      }

      await db.markUserEmailVerified(targetUser.userId);
      logEvent('INFO', 'EMAIL_VERIFIED', { userId: targetUser.userId });
      return jsonResponse(200, {
        verified: true,
        message: 'Your email address has been verified successfully! You can now sign in.',
      });
    }

    if (method === 'POST' && path.endsWith('/auth/resend-verification')) {
      const body = parseJsonBody(event);
      const email = String(body.email || '').trim().toLowerCase();

      if (!isValidEmail(email)) {
        return errorResponse(400, 'Please enter a valid email address.');
      }

      assertEmailServiceConfigured();

      const user = await db.getUserByEmail(email);
      let delivery = null;
      if (
        user &&
        (user.accountStatus || 'ACTIVE').toUpperCase() === 'ACTIVE' &&
        user.emailVerified === false
      ) {
        delivery = await issueAndSendVerificationEmail({
          userId: user.userId,
          email: user.email,
          fullName: user.fullName,
          event,
        });
      }

      const resendMessage =
        delivery?.channel === 'ETHEREAL_SMTP'
          ? 'Verification email resent to an Ethereal SMTP test inbox. Click the link below to open it.'
          : delivery?.channel === 'LOCAL_DEMO_PREVIEW'
          ? 'Generated a fresh Local Demo verification link below (offline mode).'
          : RESEND_VERIFICATION_NEUTRAL_MESSAGE;

      return jsonResponse(200, {
        message: resendMessage,
        ...(delivery?.channel ? { deliveryChannel: delivery.channel } : {}),
        ...(delivery?.previewUrl ? { previewUrl: delivery.previewUrl } : {}),
        ...(delivery?.directActionUrl ? { directActionUrl: delivery.directActionUrl } : {}),
      });
    }

    if (method === 'POST' && path.endsWith('/auth/login')) {
      const body = parseJsonBody(event);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const user = await db.getUserByEmail(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return errorResponse(401, 'Invalid email or password.');
      }
      assertAccountActive(user);
      assertEmailVerified(user);

      const safeUser = {
        userId: user.userId,
        email: user.email,
        fullName: user.fullName,
        emailVerified: user.emailVerified !== false,
        role: user.role,
      };
      const token = signLocalJwt(safeUser);
      logEvent('INFO', 'USER_LOGIN', { userId: user.userId, role: user.role });
      return jsonResponse(200, { token, user: safeUser });
    }

    if (method === 'POST' && path.endsWith('/auth/forgot-password')) {
      const body = parseJsonBody(event);
      const email = String(body.email || '').trim().toLowerCase();

      if (!isValidEmail(email)) {
        return errorResponse(400, 'Please enter a valid email address.');
      }

      // Never claim a password reset email was sent if the email provider is unconfigured
      assertEmailServiceConfigured();

      const user = await db.getUserByEmail(email);
      let delivery = null;
      if (user && (user.accountStatus || 'ACTIVE').toUpperCase() === 'ACTIVE') {
        await db.invalidateUserResetTokens(user.userId);

        const ttlMinutes = Math.max(5, Number(config.resetTokenTtlMinutes || 15));
        const nowMs = Date.now();
        const expiresAtMs = nowMs + ttlMinutes * 60 * 1000;
        const { rawToken, tokenHash } = generatePasswordResetToken();

        await db.putPasswordReset({
          tokenHash,
          userId: user.userId,
          used: false,
          expiresAt: new Date(expiresAtMs).toISOString(),
          expiresAtEpoch: Math.floor(expiresAtMs / 1000),
          createdAt: new Date(nowMs).toISOString(),
        });

        const baseUrl = resolveFrontendBaseUrl(event);
        const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

        delivery = await sendPasswordResetEmail({
          toEmail: user.email,
          fullName: user.fullName,
          resetUrl,
          expiresMinutes: ttlMinutes,
        });

        // Never log reset tokens, reset URLs, emails, or passwords
        logEvent('INFO', 'PASSWORD_RESET_REQUESTED', {
          userId: user.userId,
          channel: delivery.channel,
        });
      }

      const resetMessage =
        delivery?.channel === 'ETHEREAL_SMTP'
          ? 'Password reset link generated (test mode). Click "Open Password Reset Page" below to set your new password directly.'
          : delivery?.channel === 'LOCAL_DEMO_PREVIEW'
          ? 'Password reset link created in Local Demo Mode (no Gmail/SMTP configured). Use the reset button below within 15 minutes.'
          : FORGOT_PASSWORD_NEUTRAL_MESSAGE;

      // In configured production/SMTP mode, never return preview URLs or disclose registration status
      return jsonResponse(200, {
        message: resetMessage,
        ...(delivery?.previewUrl ? { previewUrl: delivery.previewUrl } : {}),
        ...(delivery?.directActionUrl ? { directActionUrl: delivery.directActionUrl } : {}),
      });
    }

    if (method === 'GET' && path.endsWith('/auth/reset-password/validate')) {
      const rawToken = String(query.token || '').trim();
      const { record, error } = await loadValidTokenRecord({
        rawToken,
        fetchByHash: (h) => db.getPasswordResetByHash(h),
        kindLabel: 'password reset',
      });
      if (error) return error;

      return jsonResponse(200, {
        valid: true,
        expiresAt: record.expiresAt,
      });
    }

    if (method === 'POST' && path.endsWith('/auth/reset-password')) {
      const body = parseJsonBody(event);
      const rawToken = String(body.token || '').trim();
      const newPassword = String(body.newPassword || '');
      const confirmPassword = String(body.confirmPassword ?? newPassword);

      const { tokenHash, record, error } = await loadValidTokenRecord({
        rawToken,
        fetchByHash: (h) => db.getPasswordResetByHash(h),
        kindLabel: 'password reset',
      });
      if (error) return error;

      validatePasswordStrength(newPassword);
      if (newPassword !== confirmPassword) {
        return errorResponse(400, 'New password and confirmation password do not match.');
      }

      const targetUser = await db.getUserById(record.userId);
      if (!targetUser) {
        return errorResponse(400, 'Associated user account could not be found.');
      }
      assertAccountActive(targetUser);

      const consumed = await db.consumePasswordResetToken(tokenHash);
      if (!consumed) {
        return errorResponse(
          400,
          'This password reset link is invalid, expired, or has already been used.'
        );
      }

      const newPasswordHash = hashPassword(newPassword);
      await db.updateUserPassword(targetUser.userId, newPasswordHash);

      try {
        await sendPasswordResetConfirmationEmail({
          toEmail: targetUser.email,
          fullName: targetUser.fullName,
        });
      } catch (mailErr) {
        logEvent('WARN', 'PASSWORD_RESET_CONFIRM_EMAIL_FAILED', {
          userId: targetUser.userId,
          code: mailErr?.code || 'EMAIL_ERR',
        });
      }

      // Never log reset tokens or passwords
      logEvent('INFO', 'PASSWORD_RESET_COMPLETED', { userId: targetUser.userId });
      return jsonResponse(200, {
        message: 'Password Reset Successful. You can now sign in with your new password.',
      });
    }

    if (method === 'GET' && path.endsWith('/auth/me')) {
      const user = await requireAuth(event);
      return jsonResponse(200, { user });
    }

    return errorResponse(404, 'Auth route not found.');
  } catch (err) {
    return jsonResponse(err.statusCode || 500, {
      error: err.message || 'Authentication error.',
      ...(err.code ? { code: err.code } : {}),
      ...(err.email ? { email: err.email } : {}),
    });
  }
}
