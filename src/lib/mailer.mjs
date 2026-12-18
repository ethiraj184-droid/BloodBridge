import fs from 'node:fs';
import nodemailer from 'nodemailer';
import { config } from './config.mjs';
import { logEvent } from './logger.mjs';

let cachedTransportConfig = null;
let cachedTransport = null;
let cachedEtherealAccount = null;

export function normalizeSmtpPassword(host, rawPass) {
  const clean = String(rawPass || '').trim();
  // Google displays 16-character App Passwords grouped with spaces ("xxxx xxxx xxxx xxxx")
  if (String(host || '').trim().toLowerCase() === 'smtp.gmail.com') {
    return clean.replace(/\s+/g, '');
  }
  return clean;
}

const PLACEHOLDER_EMAIL_VALUES = new Set([
  'your-gmail-address',
  'your-16-character-app-password',
  'bloodbridge <your-gmail-address>',
  'your-email@gmail.com',
  'your-smtp-username',
  'your-smtp-password',
  're_your_resend_api_key',
  'your_verified_resend_api_key',
  'your-verified-resend-api-key',
  're_your_verified_api_key',
]);

function cleanRealSetting(raw) {
  const val = String(raw || '').trim();
  if (!val || PLACEHOLDER_EMAIL_VALUES.has(val.toLowerCase())) {
    return '';
  }
  return val;
}

function resolveEmailSettings() {
  const provider = String(process.env.EMAIL_PROVIDER ?? config.emailProvider ?? 'smtp')
    .trim()
    .toLowerCase();
  const resendApiKey = cleanRealSetting(process.env.RESEND_API_KEY ?? config.resendApiKey ?? '');
  const host = String(process.env.SMTP_HOST ?? config.smtp.host ?? '').trim();
  const port = Number(process.env.SMTP_PORT || config.smtp.port || 587);
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === 'true'
      : Boolean(config.smtp.secure);
  const user = cleanRealSetting(process.env.SMTP_USER ?? config.smtp.user ?? '');
  const pass = normalizeSmtpPassword(
    host,
    cleanRealSetting(process.env.SMTP_PASS ?? config.smtp.pass ?? '')
  );
  const configuredFrom = cleanRealSetting(
    process.env.EMAIL_FROM ??
      process.env.SMTP_FROM ??
      config.emailFrom ??
      config.smtp.from ??
      ''
  );
  const from = configuredFrom || 'BloodBridge <noreply@bloodbridge.in>';

  return {
    provider,
    from,
    resendApiKey,
    smtp: { host, port, secure, user, pass, from },
  };
}

function isLocalAutoTestMailAllowed() {
  const localMode =
    process.env.LOCAL_MODE !== undefined ? process.env.LOCAL_MODE !== 'false' : config.localMode;
  const environment = String(process.env.ENVIRONMENT ?? config.environment ?? 'dev')
    .trim()
    .toLowerCase();
  const disableFallback = process.env.DISABLE_LOCAL_MAIL_FALLBACK === 'true';
  return localMode && environment === 'dev' && !disableFallback;
}

export function getActiveEmailProvider() {
  const settings = resolveEmailSettings();
  if (settings.provider === 'resend') {
    if (settings.resendApiKey) return 'RESEND_API';
  } else {
    if (settings.resendApiKey && !settings.smtp.user) return 'RESEND_API';
    if (settings.smtp.host && settings.smtp.user && settings.smtp.pass) {
      return 'SMTP';
    }
  }
  if (isLocalAutoTestMailAllowed()) {
    return 'ETHEREAL_OR_LOCAL_DEV';
  }
  return null;
}

/**
 * Ensures either real production credentials (SMTP / Resend) or local dev test mail mode is active.
 */
export function assertEmailServiceConfigured() {
  const provider = getActiveEmailProvider();
  if (!provider) {
    const settings = resolveEmailSettings();
    const msg =
      settings.provider === 'resend'
        ? 'Resend email delivery is not configured: set a valid RESEND_API_KEY in backend/.env and verify your sender domain (bloodbridge.in) for EMAIL_FROM.'
        : 'Email delivery is not configured on the server. Set transactional provider credentials (SMTP_HOST, SMTP_USER, SMTP_PASS or RESEND_API_KEY) and sender (EMAIL_FROM / SMTP_FROM) in backend/.env.';
    throw Object.assign(new Error(msg), {
      statusCode: 503,
      code: 'EMAIL_SERVICE_UNCONFIGURED',
    });
  }
  return provider;
}

export function isConfiguredRealSmtp() {
  const provider = getActiveEmailProvider();
  return provider === 'SMTP' || provider === 'RESEND_API';
}

function buildSmtpTransport({ host, port, secure, user, pass, withTimeouts = false }) {
  const cleanHost = String(host || 'smtp.gmail.com').trim();
  const numericPort = Number(port || 587);
  const useSecure = Boolean(secure);
  const cleanUser = String(user || '').trim();
  const cleanPass = normalizeSmtpPassword(cleanHost, pass);
  const isLoopback = cleanHost === '127.0.0.1' || cleanHost === 'localhost';

  return nodemailer.createTransport({
    host: cleanHost,
    port: numericPort,
    secure: useSecure,
    auth: {
      user: cleanUser,
      pass: cleanPass,
    },
    ...(isLoopback
      ? { ignoreTLS: true }
      : !useSecure && numericPort === 587
      ? { requireTLS: true }
      : {}),
    ...(withTimeouts
      ? {
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 12000,
        }
      : {}),
  });
}

function getSmtpTransport(smtp) {
  const matches =
    cachedTransport &&
    cachedTransportConfig &&
    cachedTransportConfig.host === smtp.host &&
    cachedTransportConfig.port === smtp.port &&
    cachedTransportConfig.secure === smtp.secure &&
    cachedTransportConfig.user === smtp.user &&
    cachedTransportConfig.pass === smtp.pass;

  if (!matches) {
    cachedTransport = buildSmtpTransport(smtp);
    cachedTransportConfig = { ...smtp };
  }
  return cachedTransport;
}

async function getOrCreateEtherealAccount() {
  if (cachedEtherealAccount) return cachedEtherealAccount;
  const account = await Promise.race([
    nodemailer.createTestAccount(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Ethereal account creation timed out')), 7000)
    ),
  ]);
  cachedEtherealAccount = account;
  return account;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildResetEmailContent({ fullName, resetUrl, expiresMinutes }) {
  const safeName = fullName || 'BloodBridge User';
  const subject = 'BloodBridge Password Reset Request';
  const text = [
    `Hello ${safeName},`,
    '',
    'We received a request to reset your BloodBridge account password.',
    `Use this single-use link within ${expiresMinutes} minutes to set a new password:`,
    resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="color:#c81e1e;margin-top:0;">BloodBridge Password Reset</h2>
      <p>Hello ${escapeHtml(safeName)},</p>
      <p>We received a request to reset your BloodBridge account password. This link expires in <strong>${expiresMinutes} minutes</strong> and can only be used once.</p>
      <p style="margin:24px 0;">
        <a href="${escapeHtml(resetUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;background:#c81e1e;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;">
          Reset Your Password
        </a>
      </p>
      <p style="font-size:13px;color:#475569;">Or copy this URL into your browser:<br/><a href="${escapeHtml(resetUrl)}" target="_blank" rel="noopener noreferrer" style="color:#c81e1e;word-break:break-all;">${escapeHtml(resetUrl)}</a></p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
      <p style="font-size:12px;color:#64748b;">If you did not request a password reset, no action is needed and your current password remains unchanged.</p>
    </div>
  `;

  return { subject, text, html };
}

function buildVerificationEmailContent({ fullName, verifyUrl, expiresHours }) {
  const safeName = fullName || 'BloodBridge Member';
  const subject = 'Verify Your BloodBridge Email Address';
  const text = [
    `Hello ${safeName},`,
    '',
    'Welcome to BloodBridge! Please verify your email address to activate your account and sign in:',
    verifyUrl,
    '',
    `This verification link expires in ${expiresHours} hours and can only be used once.`,
    'If you did not register for a BloodBridge account, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="color:#c81e1e;margin-top:0;">Verify Your BloodBridge Email</h2>
      <p>Hello ${escapeHtml(safeName)},</p>
      <p>Thank you for registering with BloodBridge. Click the button below to confirm your email address and activate your account:</p>
      <p style="margin:24px 0;">
        <a href="${escapeHtml(verifyUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;background:#c81e1e;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;">
          Verify Email Address
        </a>
      </p>
      <p style="font-size:13px;color:#475569;">Or copy this URL into your browser:<br/><a href="${escapeHtml(verifyUrl)}" target="_blank" rel="noopener noreferrer" style="color:#c81e1e;word-break:break-all;">${escapeHtml(verifyUrl)}</a></p>
      <p style="font-size:12px;color:#64748b;">This link expires in ${expiresHours} hours and works once.</p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
      <p style="font-size:12px;color:#64748b;">If you did not create a BloodBridge account, no further action is needed.</p>
    </div>
  `;

  return { subject, text, html };
}

/**
 * Dispatches emails via configured Resend API / SMTP, or automatic Ethereal SMTP test inbox
 * (with offline local-demo preview fallback) when running locally without .env email credentials.
 */
async function deliverEmail({ toEmail, subject, text, html, actionUrl }) {
  const provider = assertEmailServiceConfigured();
  const settings = resolveEmailSettings();

  if (provider === 'RESEND_API') {
    const resendEndpoint = process.env.RESEND_API_URL || 'https://api.resend.com/emails';
    let res;
    try {
      res = await fetch(resendEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: settings.from,
          to: [toEmail],
          subject,
          text,
          html,
        }),
        signal: AbortSignal.timeout(10000),
      });
    } catch (err) {
      logEvent('ERROR', 'EMAIL_DELIVERY_FAILED', {
        provider: 'RESEND_API',
        code: err?.name || 'FETCH_ERROR',
      });
      throw Object.assign(
        new Error('Could not reach Resend API to deliver email. Verify network connectivity.'),
        { statusCode: 502, code: 'EMAIL_DELIVERY_FAILED' }
      );
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      logEvent('ERROR', 'EMAIL_DELIVERY_FAILED', { provider: 'RESEND_API', status: res.status });
      const authOrDomainErr = res.status === 401 || res.status === 403;
      throw Object.assign(
        new Error(
          data?.message ||
            (authOrDomainErr
              ? 'Resend API rejected the email. Check RESEND_API_KEY and verify your sending domain (bloodbridge.in) in Resend.'
              : 'Failed to deliver email through Resend API.')
        ),
        { statusCode: 502, code: 'EMAIL_DELIVERY_FAILED' }
      );
    }
    return { channel: 'RESEND_API', messageId: data.id || '' };
  }

  if (provider === 'SMTP') {
    try {
      const transport = getSmtpTransport(settings.smtp);
      const info = await transport.sendMail({
        from: settings.from,
        to: toEmail,
        subject,
        text,
        html,
      });
      return { channel: 'SMTP', messageId: info?.messageId || '' };
    } catch (err) {
      logEvent('ERROR', 'EMAIL_DELIVERY_FAILED', {
        provider: 'SMTP',
        code: err?.code || 'SMTP_ERROR',
      });
      const isAuthErr = err?.code === 'EAUTH' || err?.responseCode === 535;
      throw Object.assign(
        new Error(
          isAuthErr
            ? 'SMTP authentication failed (535). Verify SMTP_USER and SMTP_PASS for your configured email provider in backend/.env.'
            : 'Failed to deliver email via configured SMTP server. Check SMTP host, port, credentials, and network connectivity.'
        ),
        { statusCode: 502, code: 'EMAIL_DELIVERY_FAILED' }
      );
    }
  }

  // Zero-config local demo mode: attempt real SMTP via Ethereal Email test inbox first
  if (process.env.FORCE_OFFLINE_LOCAL_MAIL !== 'true') {
    try {
      const account = await getOrCreateEtherealAccount();
      const etherealTransport = nodemailer.createTransport({
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.secure,
        auth: {
          user: account.user,
          pass: account.pass,
        },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });
      const info = await etherealTransport.sendMail({
        from: `BloodBridge Demo <${account.user}>`,
        to: toEmail,
        subject,
        text,
        html,
      });
      const previewUrl = nodemailer.getTestMessageUrl(info) || '';
      return {
        channel: 'ETHEREAL_SMTP',
        messageId: info?.messageId || '',
        previewUrl,
        directActionUrl: actionUrl,
      };
    } catch (err) {
      cachedEtherealAccount = null;
      logEvent('WARN', 'ETHEREAL_SMTP_UNAVAILABLE_FALLBACK', {
        reason: err?.code || err?.message || 'UNAVAILABLE',
      });
    }
  }

  return {
    channel: 'LOCAL_DEMO_PREVIEW',
    directActionUrl: actionUrl,
  };
}

export async function sendVerificationEmail({ toEmail, fullName, verifyUrl, expiresHours }) {
  const { subject, text, html } = buildVerificationEmailContent({
    fullName,
    verifyUrl,
    expiresHours,
  });
  return deliverEmail({ toEmail, subject, text, html, actionUrl: verifyUrl });
}

export async function sendPasswordResetEmail({ toEmail, fullName, resetUrl, expiresMinutes }) {
  const { subject, text, html } = buildResetEmailContent({
    fullName,
    resetUrl,
    expiresMinutes,
  });
  return deliverEmail({ toEmail, subject, text, html, actionUrl: resetUrl });
}

export async function sendNotificationEmail({ toEmail, subject, text, html = '' }) {
  if (!toEmail || !isConfiguredRealSmtp()) {
    return { delivered: false, channel: 'LOCAL_SKIPPED' };
  }
  const safeHtml =
    html ||
    `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;"><h3 style="color:#c81e1e;margin-top:0;">${escapeHtml(
      subject
    )}</h3><p style="white-space:pre-line;line-height:1.55;">${escapeHtml(text)}</p></div>`;
  const result = await deliverEmail({
    toEmail,
    subject,
    text,
    html: safeHtml,
  });
  return { delivered: true, ...result };
}

export async function sendPasswordResetConfirmationEmail({ toEmail, fullName }) {
  const safeName = fullName || 'BloodBridge User';
  const subject = 'Your BloodBridge password was updated';
  const text = [
    `Hello ${safeName},`,
    '',
    'This is a security confirmation that your BloodBridge account password was recently changed.',
    'If you made this change, no further action is required.',
    'If you did not reset your password, contact support and reset your password immediately.',
  ].join('\n');
  return sendNotificationEmail({ toEmail, subject, text });
}

export function getSafeEmailStatus() {
  const settings = resolveEmailSettings();
  const activeProvider = getActiveEmailProvider();
  return {
    activeProvider,
    emailFrom: settings.from,
    smtpHost: settings.smtp.host || 'smtp-relay.brevo.com',
    smtpPort: settings.smtp.port || 587,
    smtpSecure: Boolean(settings.smtp.secure),
    smtpUser: settings.smtp.user || '',
    hasSmtpPass: Boolean(settings.smtp.pass),
    hasResendKey: Boolean(settings.resendApiKey),
  };
}

function buildSmtpVerificationError(err, host, port) {
  const isAuthErr = err?.code === 'EAUTH' || err?.responseCode === 535;
  return Object.assign(
    new Error(
      isAuthErr
        ? 'SMTP authentication failed (535). Verify SMTP_USER and SMTP_PASS credentials for your transactional email provider.'
        : `Could not connect or verify SMTP server ${host}:${port}. Verify host, port, and network access.`
    ),
    { statusCode: isAuthErr ? 400 : 502, code: 'EMAIL_TEST_FAILED' }
  );
}

/**
 * Verifies SMTP server connection and authentication without sending an email or modifying .env.
 */
export async function verifySmtpCredentials({
  host = 'smtp.gmail.com',
  port = 587,
  secure = false,
  user,
  pass,
}) {
  const cleanHost = String(host || 'smtp.gmail.com').trim();
  const transport = buildSmtpTransport({
    host: cleanHost,
    port,
    secure,
    user,
    pass,
    withTimeouts: true,
  });

  try {
    await transport.verify();
    return { verified: true, host: cleanHost, port: Number(port || 587) };
  } catch (err) {
    throw buildSmtpVerificationError(err, cleanHost, port);
  }
}

export async function verifyAndSendSmtpTest({
  host = 'smtp.gmail.com',
  port = 587,
  secure = false,
  user,
  pass,
  toEmail,
}) {
  const cleanHost = String(host || 'smtp.gmail.com').trim();
  const cleanUser = String(user || '').trim();
  const transport = buildSmtpTransport({
    host: cleanHost,
    port,
    secure,
    user: cleanUser,
    pass,
    withTimeouts: true,
  });

  try {
    await transport.verify();
    const info = await transport.sendMail({
      from: `BloodBridge <${cleanUser}>`,
      to: toEmail || cleanUser,
      subject: 'BloodBridge Gmail SMTP Connected',
      text: 'Success! BloodBridge is now configured to deliver email verification, password reset links, and blood notifications to real user inboxes via Gmail SMTP.',
    });
    return { messageId: info?.messageId || '' };
  } catch (err) {
    throw buildSmtpVerificationError(err, cleanHost, port);
  }
}

export function upsertEnvFile(filePath, updates) {
  const content = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  const lines = content ? content.split(/\r?\n/) : [];
  const seen = new Set();

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) return line;
    const key = trimmed.slice(0, trimmed.indexOf('=')).trim();
    if (key in updates) {
      seen.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) {
      updatedLines.push(`${k}=${v}`);
    }
  }

  fs.writeFileSync(filePath, updatedLines.join('\n').replace(/\n*$/, '\n'), 'utf8');
}

export function applyGmailSmtpConfig({
  smtpHost = 'smtp.gmail.com',
  smtpPort = 587,
  smtpSecure = false,
  smtpUser,
  smtpPass,
}) {
  const cleanHost = String(smtpHost || 'smtp.gmail.com').trim();
  const cleanPass = normalizeSmtpPassword(cleanHost, smtpPass);
  const cleanUser = String(smtpUser || '').trim().toLowerCase();
  const targetEnvFile = process.env.LOCAL_ENV_FILE || config.envFile;

  const updates = {
    EMAIL_PROVIDER: 'smtp',
    SMTP_HOST: cleanHost,
    SMTP_PORT: String(smtpPort || 587),
    SMTP_SECURE: smtpSecure ? 'true' : 'false',
    SMTP_USER: cleanUser,
    SMTP_PASS: cleanPass,
    SMTP_FROM: '',
  };

  if (targetEnvFile) {
    upsertEnvFile(targetEnvFile, updates);
  }
  for (const [k, v] of Object.entries(updates)) {
    process.env[k] = v;
  }
  cachedTransport = null;
  cachedTransportConfig = null;
}
