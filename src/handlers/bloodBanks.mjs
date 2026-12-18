import crypto from 'node:crypto';
import { db } from '../lib/db.mjs';
import { requireRole } from '../lib/auth.mjs';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/response.mjs';
import {
  createEmptyInventory,
  sanitizeText,
  validateBloodBankInput,
  validateBloodBankInventory,
  VALID_BLOOD_GROUPS,
  VALID_BLOOD_BANK_REQUEST_STATUS,
} from '../lib/validation.mjs';
import { logEvent } from '../lib/logger.mjs';
import { isConfiguredRealSmtp, sendNotificationEmail } from '../lib/mailer.mjs';

export function toPublicBloodBankCard(bank) {
  const isVerified = bank.verificationStatus === 'VERIFIED';
  const inventory = isVerified
    ? bank.inventory || createEmptyInventory(bank.updatedAt)
    : null;
  const availableBloodGroups = isVerified
    ? VALID_BLOOD_GROUPS.filter((bg) => Number(inventory?.[bg]?.available || 0) > 0)
    : [];

  // Unverified blood banks must never publish inventory as verified
  return {
    bloodBankId: bank.bloodBankId,
    bloodBankName: bank.bloodBankName,
    contactPersonName: bank.contactPersonName,
    phone: bank.phone,
    address: bank.address,
    city: bank.city,
    state: bank.state,
    location: bank.location,
    pinCode: bank.pinCode || '',
    verificationStatus: bank.verificationStatus,
    isVerified,
    inventoryPublished: isVerified,
    availableBloodGroups,
    inventory,
    updatedAt: bank.updatedAt,
  };
}

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path || '';
  const query = event.queryStringParameters || {};

  try {
    // Public / recipient location-based blood bank search from registered database (verified banks only)
    if (method === 'GET' && path.endsWith('/blood-banks/search')) {
      const banks = await db.searchBloodBanks({
        bloodGroup: query.bloodGroup || '',
        city: query.city || '',
        state: query.state || '',
        pinCode: query.pinCode || '',
        area: query.area || '',
        location: query.location || '',
        onlyVerified: true,
      });

      return jsonResponse(200, {
        count: banks.length,
        bloodBanks: banks.map(toPublicBloodBankCard),
      });
    }

    // Authenticated Blood Bank profile fetch (strict RBAC: blood_bank only)
    if (method === 'GET' && path.endsWith('/blood-banks/me')) {
      const user = await requireRole(event, ['blood_bank']);
      const bank = await db.getBloodBankById(user.userId);
      if (!bank) {
        return errorResponse(404, 'Blood bank profile not found.');
      }
      return jsonResponse(200, {
        bloodBank: {
          ...bank,
          inventoryPublished: bank.verificationStatus === 'VERIFIED',
        },
      });
    }

    // Authenticated Blood Bank profile update (cannot self-verify)
    if (method === 'PUT' && path.endsWith('/blood-banks/me')) {
      const user = await requireRole(event, ['blood_bank']);
      const body = parseJsonBody(event);
      const validated = validateBloodBankInput(body);
      const existing = await db.getBloodBankById(user.userId);
      if (!existing) {
        return errorResponse(404, 'Blood bank profile not found.');
      }

      const updated = await db.updateBloodBankFields(user.userId, {
        ...validated,
      });
      await db.putUser({
        ...(await db.getUserById(user.userId)),
        fullName: validated.contactPersonName,
        updatedAt: new Date().toISOString(),
      });

      logEvent('INFO', 'BLOOD_BANK_PROFILE_UPDATED', {
        bloodBankId: user.userId,
        city: updated.city,
        verificationStatus: updated.verificationStatus,
      });

      return jsonResponse(200, {
        bloodBank: {
          ...updated,
          inventoryPublished: updated.verificationStatus === 'VERIFIED',
        },
      });
    }

    // Blood Bank inventory update (available, reserved, unavailable per blood group)
    if (method === 'PUT' && path.endsWith('/blood-banks/me/inventory')) {
      const user = await requireRole(event, ['blood_bank']);
      const body = parseJsonBody(event);
      const existing = await db.getBloodBankById(user.userId);
      if (!existing) {
        return errorResponse(404, 'Blood bank profile not found.');
      }

      const normalizedInventory = validateBloodBankInventory(body.inventory);
      const updated = await db.updateBloodBankFields(user.userId, {
        inventory: normalizedInventory,
      });

      logEvent('INFO', 'BLOOD_BANK_INVENTORY_UPDATED', {
        bloodBankId: user.userId,
        verificationStatus: updated.verificationStatus,
      });

      return jsonResponse(200, {
        bloodBank: {
          ...updated,
          inventoryPublished: updated.verificationStatus === 'VERIFIED',
        },
      });
    }

    // List incoming blood requests for this Blood Bank (directed to it or matching its city)
    if (method === 'GET' && path.endsWith('/blood-banks/me/requests')) {
      const user = await requireRole(event, ['blood_bank']);
      const bank = await db.getBloodBankById(user.userId);
      if (!bank) {
        return errorResponse(404, 'Blood bank profile not found.');
      }

      const allRequests = await db.listBloodRequests({ limit: 200 });
      const matching = allRequests
        .filter((req) => {
          if (req.targetBloodBankId) {
            return req.targetBloodBankId === bank.bloodBankId;
          }
          return req.cityLower === bank.cityLower;
        })
        .map((req) => {
          const bankResp = req.bankResponses?.[bank.bloodBankId];
          return {
            ...req,
            bankStatus: bankResp?.status || req.status,
            bankDecisionNote: bankResp?.note || req.bloodBankDecisionNote || '',
          };
        });

      return jsonResponse(200, { requests: matching });
    }

    // Accept, reject, reserve, or fulfill an incoming blood request
    const reqMatch = path.match(/\/blood-banks\/me\/requests\/([^/]+)\/status$/);
    if (method === 'PATCH' && reqMatch) {
      const user = await requireRole(event, ['blood_bank']);
      const bank = await db.getBloodBankById(user.userId);
      if (!bank) {
        return errorResponse(404, 'Blood bank profile not found.');
      }

      const requestId = decodeURIComponent(reqMatch[1]);
      const body = parseJsonBody(event);
      const nextStatus = String(body.status || '').toUpperCase();
      const note = sanitizeText(body.note || '', 240);

      if (!VALID_BLOOD_BANK_REQUEST_STATUS.includes(nextStatus)) {
        return errorResponse(400, 'Invalid blood bank request status.');
      }

      const existing = await db.getBloodRequestById(requestId);
      if (!existing) {
        return errorResponse(404, 'Blood request not found.');
      }

      const isTargeted = existing.targetBloodBankId === bank.bloodBankId;
      const isCityMatch = !existing.targetBloodBankId && existing.cityLower === bank.cityLower;
      if (!isTargeted && !isCityMatch) {
        return errorResponse(
          403,
          'This request is not assigned to your blood bank or city.'
        );
      }

      const now = new Date().toISOString();
      const bankResponses = {
        ...(existing.bankResponses || {}),
        [bank.bloodBankId]: {
          bloodBankId: bank.bloodBankId,
          bloodBankName: bank.bloodBankName,
          status: nextStatus,
          note,
          updatedAt: now,
        },
      };

      let overallStatus = existing.status;
      const extraFields = {
        bankResponses,
        bloodBankDecisionNote: note,
        bloodBankUpdatedAt: now,
      };

      if (['ACCEPTED', 'RESERVED', 'FULFILLED'].includes(nextStatus)) {
        overallStatus = nextStatus;
        extraFields.targetBloodBankId = bank.bloodBankId;
        extraFields.targetBloodBankName = bank.bloodBankName;
      } else if (nextStatus === 'REJECTED' && (isTargeted || existing.status === 'OPEN')) {
        if (isTargeted) {
          overallStatus = 'REJECTED';
        }
      } else if (nextStatus === 'OPEN') {
        overallStatus = 'OPEN';
      }

      const updated = await db.updateBloodRequestStatus(requestId, overallStatus, extraFields);

      let updateChannel = 'SNS_BLOOD_BANK_UPDATE';
      let updateMsgId = `bank-upd-${crypto.randomUUID().slice(0, 8)}`;

      if (existing.recipientId && isConfiguredRealSmtp()) {
        try {
          const recipientUser = await db.getUserById(existing.recipientId);
          if (recipientUser?.email) {
            const mailRes = await sendNotificationEmail({
              toEmail: recipientUser.email,
              subject: `BloodBridge Update: ${bank.bloodBankName} marked your ${existing.bloodGroup} request as ${nextStatus}`,
              text: [
                `Hello ${recipientUser.fullName || 'BloodBridge User'},`,
                '',
                `${bank.bloodBankName} (${bank.city}) updated request ${requestId} (${existing.bloodGroup} at ${existing.hospitalName}) to status: ${nextStatus}.`,
                ...(note ? [`Decision note: ${note}`] : []),
                '',
                'Sign in to your BloodBridge Recipient Dashboard for full details.',
              ].join('\n'),
            });
            if (mailRes.delivered) {
              updateChannel = mailRes.channel === 'RESEND_API' ? 'RESEND_EMAIL' : 'SMTP_EMAIL';
              if (mailRes.messageId) updateMsgId = mailRes.messageId;
            }
          }
        } catch (mailErr) {
          logEvent('WARN', 'BLOOD_BANK_UPDATE_EMAIL_FAILED', {
            requestId,
            code: mailErr?.code || 'EMAIL_ERR',
          });
        }
      }

      await db.putNotification({
        notificationId: `ntf-${crypto.randomUUID().slice(0, 8)}`,
        requestId,
        donorId: bank.bloodBankId,
        donorCity: bank.city,
        channel: updateChannel,
        status: 'SENT',
        snsMessageId: updateMsgId,
        messageSummary: `${bank.bloodBankName} marked ${existing.bloodGroup} request as ${nextStatus}`,
        createdAt: now,
      });

      logEvent('INFO', 'BLOOD_BANK_REQUEST_UPDATED', {
        bloodBankId: bank.bloodBankId,
        requestId,
        nextStatus,
      });

      return jsonResponse(200, {
        request: {
          ...updated,
          bankStatus: nextStatus,
          bankDecisionNote: note,
        },
      });
    }

    return errorResponse(404, 'Blood bank route not found.');
  } catch (err) {
    return errorResponse(err.statusCode || 500, err.message || 'Blood bank service error.');
  }
}
