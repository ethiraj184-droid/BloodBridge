import crypto from 'node:crypto';
import { db } from '../lib/db.mjs';
import { requireAuth, requireRole } from '../lib/auth.mjs';
import { createDonorDocumentUploadUrl } from '../lib/s3.mjs';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/response.mjs';
import { sanitizeText, validateDonorInput } from '../lib/validation.mjs';
import { logEvent } from '../lib/logger.mjs';
import { isConfiguredRealSmtp, sendNotificationEmail } from '../lib/mailer.mjs';

const CONTACT_LABELS = {
  platform_relay: 'Platform Relay',
  email: 'Email Alert',
  phone: 'Phone / SMS',
};

/**
 * Strips private contact fields before returning donor cards to searchers.
 */
export function toPublicDonorCard(donor) {
  return {
    donorId: donor.donorId,
    displayName: donor.fullName,
    bloodGroup: donor.bloodGroup,
    ageGroup: donor.age >= 18 && donor.age <= 65 ? '18–65 yrs' : 'Review',
    isEligible: Boolean(donor.isEligible),
    city: donor.city,
    area: donor.area || '',
    pinCode: donor.pinCode,
    availabilityStatus: donor.availabilityStatus,
    contactPreferenceLabel: CONTACT_LABELS[donor.contactPreference] || 'Platform Relay',
    consentToShareContact: Boolean(donor.consentToShareContact),
    updatedAt: donor.updatedAt,
  };
}

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path || '';
  const query = event.queryStringParameters || {};

  try {
    // Public privacy-safe donor search
    if (method === 'GET' && path.endsWith('/donors/search')) {
      const donors = await db.searchDonors({
        bloodGroup: query.bloodGroup || '',
        city: query.city || '',
        area: query.area || '',
        pinCode: query.pinCode || '',
        availability: query.availability || '',
      });
      return jsonResponse(200, {
        count: donors.length,
        donors: donors.map(toPublicDonorCard),
      });
    }

    // Authenticated donor profile fetch (restricted to donor/admin roles)
    if (method === 'GET' && path.endsWith('/donors/me')) {
      const user = await requireRole(event, ['donor', 'admin']);
      const donor = await db.getDonorById(user.userId);
      return jsonResponse(200, { donor });
    }

    // Authenticated donor profile create/update (restricted to donor/admin roles)
    if (method === 'PUT' && path.endsWith('/donors/me')) {
      const user = await requireRole(event, ['donor', 'admin']);
      const body = parseJsonBody(event);
      const validated = validateDonorInput(body);
      const existing = await db.getDonorById(user.userId);

      const donorRecord = {
        donorId: user.userId,
        ...validated,
        emailPrivate: existing?.emailPrivate || user.email,
        reportStatus: existing?.reportStatus || 'CLEAN',
        updatedAt: new Date().toISOString(),
      };

      await db.putDonor(donorRecord);
      logEvent('INFO', 'DONOR_PROFILE_UPDATED', {
        donorId: user.userId,
        bloodGroup: donorRecord.bloodGroup,
        city: donorRecord.city,
        availabilityStatus: donorRecord.availabilityStatus,
      });
      return jsonResponse(200, { donor: donorRecord });
    }

    // Pre-signed S3 upload URL for verification documents
    if (method === 'POST' && path.endsWith('/donors/me/document-url')) {
      const user = await requireRole(event, ['donor', 'admin']);
      const body = parseJsonBody(event);
      const result = await createDonorDocumentUploadUrl({
        userId: user.userId,
        fileName: body.fileName,
        contentType: body.contentType,
        fileSize: body.fileSize,
      });
      return jsonResponse(200, result);
    }

    // Consent-based contact sharing request
    const contactMatch = path.match(/\/donors\/([^/]+)\/contact-request$/);
    if (method === 'POST' && contactMatch) {
      const requester = await requireAuth(event);
      const donorId = decodeURIComponent(contactMatch[1]);
      const body = parseJsonBody(event);
      const hospitalName = sanitizeText(body.hospitalName, 120);
      const note = sanitizeText(body.message, 300);

      if (hospitalName.length < 2 || note.length < 5) {
        return errorResponse(400, 'Hospital name and urgency note are required.');
      }

      const donor = await db.getDonorById(donorId);
      if (!donor || donor.reportStatus === 'SUSPENDED') {
        return errorResponse(404, 'Donor profile not found.');
      }
      if (donor.availabilityStatus !== 'AVAILABLE') {
        return errorResponse(409, 'This donor is currently unavailable.');
      }

      let relayChannel = 'SNS_RELAY';
      let relayMessageId = `relay-${crypto.randomUUID().slice(0, 8)}`;

      if (donor.emailPrivate && donor.notificationOptIn !== false && isConfiguredRealSmtp()) {
        try {
          const mailRes = await sendNotificationEmail({
            toEmail: donor.emailPrivate,
            subject: `BloodBridge Contact Request for ${hospitalName}`,
            text: [
              `Hello ${donor.fullName || 'Voluntary Donor'},`,
              '',
              `${requester.fullName} requested your assistance regarding blood group ${donor.bloodGroup} at ${hospitalName}.`,
              'Please sign in to your BloodBridge Donor Dashboard to review your availability and contact preferences.',
            ].join('\n'),
          });
          if (mailRes.delivered) {
            relayChannel = mailRes.channel === 'RESEND_API' ? 'RESEND_EMAIL' : 'SMTP_EMAIL';
            if (mailRes.messageId) relayMessageId = mailRes.messageId;
          }
        } catch (mailErr) {
          logEvent('WARN', 'DONOR_CONTACT_EMAIL_FAILED', {
            donorId: donor.donorId,
            code: mailErr?.code || 'EMAIL_ERR',
          });
        }
      }

      await db.putNotification({
        notificationId: `ntf-${crypto.randomUUID().slice(0, 8)}`,
        requestId: `direct-${requester.userId}`,
        donorId: donor.donorId,
        donorCity: donor.city,
        channel: relayChannel,
        status: 'SENT',
        snsMessageId: relayMessageId,
        messageSummary: `Consent contact request for ${hospitalName} by ${requester.fullName}`,
        createdAt: new Date().toISOString(),
      });

      let sharedContact = null;
      if (donor.consentToShareContact) {
        if (donor.contactPreference === 'phone' && donor.phonePrivate) {
          sharedContact = donor.phonePrivate;
        } else if (donor.contactPreference === 'email' && donor.emailPrivate) {
          sharedContact = donor.emailPrivate;
        }
      }

      logEvent('INFO', 'CONSENT_CONTACT_REQUESTED', {
        donorId: donor.donorId,
        requesterId: requester.userId,
        consentGranted: Boolean(sharedContact),
      });

      return jsonResponse(200, {
        message: sharedContact
          ? 'Donor has enabled consent-based contact sharing. Please coordinate respectfully.'
          : 'Platform relay notification sent to donor. Personal contact remains protected until the donor replies.',
        sharedContact,
      });
    }

    return errorResponse(404, 'Donor route not found.');
  } catch (err) {
    return errorResponse(err.statusCode || 500, err.message || 'Donor service error.');
  }
}
