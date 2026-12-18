import { db } from '../lib/db.mjs';
import { config } from '../lib/config.mjs';
import { requireRole } from '../lib/auth.mjs';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/response.mjs';
import { isValidEmail, sanitizeText, VALID_AVAILABILITY, VALID_VERIFICATION_STATUS } from '../lib/validation.mjs';
import { logEvent } from '../lib/logger.mjs';
import {
  applyGmailSmtpConfig,
  getSafeEmailStatus,
  normalizeSmtpPassword,
  verifySmtpCredentials,
} from '../lib/mailer.mjs';

const VALID_ACCOUNT_STATUS = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'];

function parseAndValidateSmtpPayload(body = {}) {
  const host = sanitizeText(body.smtpHost || 'smtp.gmail.com', 120) || 'smtp.gmail.com';
  const port = Number(body.smtpPort || 587);
  const secure = Boolean(body.smtpSecure);
  const smtpUser = String(body.smtpUser || '').trim().toLowerCase();
  const rawInputPass = String(body.smtpPass || '');

  if (!isValidEmail(smtpUser)) {
    throw Object.assign(new Error('Please enter a valid Gmail or SMTP email address.'), {
      statusCode: 400,
    });
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Object.assign(new Error('Please enter a valid SMTP port (for Gmail SMTP use 587).'), {
      statusCode: 400,
    });
  }

  const currentPass = normalizeSmtpPassword(host, process.env.SMTP_PASS ?? config.smtp.pass ?? '');
  const smtpPass = rawInputPass ? normalizeSmtpPassword(host, rawInputPass) : currentPass;

  if (!smtpPass) {
    throw Object.assign(
      new Error('Please enter your 16-character Google App Password (with 2-Step Verification enabled).'),
      { statusCode: 400 }
    );
  }
  if (host.toLowerCase() === 'smtp.gmail.com' && smtpPass.length < 16) {
    throw Object.assign(
      new Error('Google App Passwords must be 16 characters long (excluding spaces).'),
      { statusCode: 400 }
    );
  }

  return { host, port, secure, smtpUser, smtpPass };
}

function toSafeAdminUserView(user) {
  return {
    userId: user.userId,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    accountStatus: user.accountStatus || 'ACTIVE',
    reportedCount: user.reportedCount || 0,
    createdAt: user.createdAt || '',
    updatedAt: user.updatedAt || '',
  };
}

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path || '';

  try {
    const admin = await requireRole(event, ['admin']);

    if (method === 'GET' && path.endsWith('/admin/overview')) {
      const [users, donors, bloodBanks, requests, reports, notifications] = await Promise.all([
        db.listAllUsers(),
        db.listAllDonors(),
        db.listAllBloodBanks(),
        db.listBloodRequests({ limit: 200 }),
        db.listReports(),
        db.listNotifications(30),
      ]);

      return jsonResponse(200, {
        stats: {
          totalUsers: users.length,
          suspendedUsers: users.filter(
            (u) => (u.accountStatus || 'ACTIVE').toUpperCase() !== 'ACTIVE'
          ).length,
          totalDonors: donors.length,
          availableDonors: donors.filter((d) => d.availabilityStatus === 'AVAILABLE').length,
          totalBloodBanks: bloodBanks.length,
          verifiedBloodBanks: bloodBanks.filter((b) => b.verificationStatus === 'VERIFIED').length,
          pendingBloodBanks: bloodBanks.filter((b) => b.verificationStatus === 'PENDING').length,
          totalRequests: requests.length,
          openRequests: requests.filter((r) => r.status === 'OPEN').length,
          pendingReports: reports.filter((rep) => rep.status === 'PENDING').length,
          totalNotifications: notifications.length,
        },
        recentNotifications: notifications,
      });
    }

    if (method === 'GET' && path.endsWith('/admin/users')) {
      const users = await db.listAllUsers();
      return jsonResponse(200, {
        users: users
          .map(toSafeAdminUserView)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
      });
    }

    const userStatusMatch = path.match(/\/admin\/users\/([^/]+)\/status$/);
    if (method === 'PATCH' && userStatusMatch) {
      const targetUserId = decodeURIComponent(userStatusMatch[1]);
      const body = parseJsonBody(event);
      const nextStatus = String(body.accountStatus || '').toUpperCase();

      if (!VALID_ACCOUNT_STATUS.includes(nextStatus)) {
        return errorResponse(400, 'accountStatus must be ACTIVE, SUSPENDED, or DEACTIVATED.');
      }

      if (targetUserId === admin.userId && nextStatus !== 'ACTIVE') {
        return errorResponse(400, 'Administrators cannot suspend or deactivate their own account.');
      }

      const existing = await db.getUserById(targetUserId);
      if (!existing) {
        return errorResponse(404, 'User account not found.');
      }

      const updatedUser = await db.updateUserAccountStatus(targetUserId, nextStatus);

      // Keep linked donor moderation status synchronized when suspending/deactivating/reactivating
      if (existing.role === 'donor') {
        await db.updateDonorFields(targetUserId, {
          reportStatus: nextStatus === 'ACTIVE' ? 'CLEAN' : nextStatus,
          ...(nextStatus !== 'ACTIVE' ? { availabilityStatus: 'UNAVAILABLE' } : {}),
        });
      }

      logEvent('INFO', 'ADMIN_USER_STATUS_UPDATED', {
        adminId: admin.userId,
        targetUserId,
        accountStatus: nextStatus,
      });

      return jsonResponse(200, { user: toSafeAdminUserView(updatedUser) });
    }

    if (method === 'GET' && path.endsWith('/admin/blood-banks')) {
      const bloodBanks = await db.listAllBloodBanks();
      return jsonResponse(200, { bloodBanks });
    }

    const bankVerifyMatch = path.match(/\/admin\/blood-banks\/([^/]+)\/verification$/);
    if (method === 'PATCH' && bankVerifyMatch) {
      const bloodBankId = decodeURIComponent(bankVerifyMatch[1]);
      const body = parseJsonBody(event);
      const nextStatus = String(body.verificationStatus || '').toUpperCase();

      if (!VALID_VERIFICATION_STATUS.includes(nextStatus)) {
        return errorResponse(
          400,
          'verificationStatus must be PENDING, VERIFIED, or REJECTED.'
        );
      }

      const updated = await db.updateBloodBankFields(bloodBankId, {
        verificationStatus: nextStatus,
        verifiedBy: nextStatus === 'VERIFIED' ? admin.userId : '',
        verifiedAt: nextStatus === 'VERIFIED' ? new Date().toISOString() : '',
      });
      if (!updated) return errorResponse(404, 'Blood bank not found.');

      logEvent('INFO', 'ADMIN_BLOOD_BANK_VERIFICATION_UPDATED', {
        adminId: admin.userId,
        bloodBankId,
        verificationStatus: nextStatus,
      });

      return jsonResponse(200, { bloodBank: updated });
    }

    if (method === 'GET' && path.endsWith('/admin/donors')) {
      const donors = await db.listAllDonors();
      // Strip raw private phone/email in admin overview unless specifically needed
      const adminView = donors.map((d) => ({
        donorId: d.donorId,
        fullName: d.fullName,
        bloodGroup: d.bloodGroup,
        age: d.age,
        isEligible: d.isEligible,
        city: d.city,
        pinCode: d.pinCode,
        availabilityStatus: d.availabilityStatus,
        consentToShareContact: d.consentToShareContact,
        reportStatus: d.reportStatus || 'CLEAN',
        updatedAt: d.updatedAt,
      }));
      return jsonResponse(200, { donors: adminView });
    }

    const availMatch = path.match(/\/admin\/donors\/([^/]+)\/availability$/);
    if (method === 'PATCH' && availMatch) {
      const donorId = decodeURIComponent(availMatch[1]);
      const body = parseJsonBody(event);
      const nextStatus = String(body.availabilityStatus || '').toUpperCase();

      if (!VALID_AVAILABILITY.includes(nextStatus)) {
        return errorResponse(400, 'Invalid availabilityStatus.');
      }

      const updated = await db.updateDonorFields(donorId, { availabilityStatus: nextStatus });
      if (!updated) return errorResponse(404, 'Donor not found.');

      logEvent('INFO', 'ADMIN_DONOR_AVAILABILITY_UPDATED', {
        adminId: admin.userId,
        donorId,
        availabilityStatus: nextStatus,
      });

      return jsonResponse(200, { donor: updated });
    }

    if (method === 'GET' && path.endsWith('/admin/requests')) {
      const requests = await db.listBloodRequests({ limit: 200 });
      return jsonResponse(200, { requests });
    }

    if (method === 'GET' && path.endsWith('/admin/reports')) {
      const reports = await db.listReports();
      return jsonResponse(200, { reports });
    }

    const repMatch = path.match(/\/admin\/reports\/([^/]+)$/);
    if (method === 'PATCH' && repMatch) {
      const reportId = decodeURIComponent(repMatch[1]);
      const body = parseJsonBody(event);
      const decision = String(body.decision || '').toUpperCase();

      if (!['DISMISS', 'SUSPEND_TARGET'].includes(decision)) {
        return errorResponse(400, 'Decision must be DISMISS or SUSPEND_TARGET.');
      }

      const nextReportStatus =
        decision === 'SUSPEND_TARGET' ? 'RESOLVED_SUSPENDED' : 'RESOLVED_DISMISSED';

      const updatedReport = await db.updateReport(reportId, {
        status: nextReportStatus,
        reviewedBy: admin.userId,
      });

      if (!updatedReport) return errorResponse(404, 'Report not found.');

      if (updatedReport.targetType === 'DONOR') {
        await db.updateDonorFields(updatedReport.targetId, {
          reportStatus: decision === 'SUSPEND_TARGET' ? 'SUSPENDED' : 'CLEAN',
          ...(decision === 'SUSPEND_TARGET' ? { availabilityStatus: 'UNAVAILABLE' } : {}),
        });
        if (decision === 'SUSPEND_TARGET') {
          await db.updateUserAccountStatus(updatedReport.targetId, 'SUSPENDED');
        }
      }

      logEvent('INFO', 'ADMIN_REPORT_REVIEWED', {
        adminId: admin.userId,
        reportId,
        decision,
      });

      return jsonResponse(200, { report: updatedReport });
    }

    if (method === 'GET' && path.endsWith('/admin/email-settings')) {
      return jsonResponse(200, {
        localMode: config.localMode,
        settings: getSafeEmailStatus(),
      });
    }

    if (method === 'POST' && path.endsWith('/admin/email-settings/verify')) {
      if (!config.localMode) {
        return errorResponse(
          400,
          'Verifying local .env SMTP overrides via API is disabled in AWS cloud mode. Configure Lambda environment variables instead.'
        );
      }

      const body = parseJsonBody(event);
      const { host, port, secure, smtpUser, smtpPass } = parseAndValidateSmtpPayload(body);

      await verifySmtpCredentials({
        host,
        port,
        secure,
        user: smtpUser,
        pass: smtpPass,
      });

      logEvent('INFO', 'ADMIN_EMAIL_SETTINGS_VERIFIED', {
        adminId: admin.userId,
        host,
        port,
      });

      return jsonResponse(200, {
        verified: true,
        host,
        port,
        message:
          'SMTP connection and Gmail credentials verified! Click "Save SMTP Configuration" to save and enable real email delivery.',
      });
    }

    if (method === 'PUT' && path.endsWith('/admin/email-settings')) {
      if (!config.localMode) {
        return errorResponse(
          400,
          'Updating backend .env via API is disabled in AWS cloud mode. Configure Lambda environment variables instead.'
        );
      }

      const body = parseJsonBody(event);
      const { host, port, secure, smtpUser, smtpPass } = parseAndValidateSmtpPayload(body);

      await verifySmtpCredentials({
        host,
        port,
        secure,
        user: smtpUser,
        pass: smtpPass,
      });

      applyGmailSmtpConfig({
        smtpHost: host,
        smtpPort: port,
        smtpSecure: secure,
        smtpUser,
        smtpPass,
      });

      logEvent('INFO', 'ADMIN_EMAIL_SETTINGS_UPDATED', {
        adminId: admin.userId,
        host,
        provider: 'SMTP',
      });

      return jsonResponse(200, {
        message: 'Gmail SMTP credentials verified and saved! Real email delivery is now active.',
        settings: getSafeEmailStatus(),
      });
    }

    return errorResponse(404, 'Admin route not found.');
  } catch (err) {
    return errorResponse(err.statusCode || 500, err.message || 'Admin service error.');
  }
}
