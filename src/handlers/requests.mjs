import crypto from 'node:crypto';
import { db } from '../lib/db.mjs';
import { requireAuth } from '../lib/auth.mjs';
import { dispatchMatchingDonorAlerts } from '../lib/sns.mjs';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/response.mjs';
import { validateBloodRequestInput, sanitizeText } from '../lib/validation.mjs';
import { logEvent } from '../lib/logger.mjs';

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path || '';
  const query = event.queryStringParameters || {};

  try {
    // Public summary feed (no personal coordinator phones exposed)
    if (method === 'GET' && path.endsWith('/requests') && query.public === 'true') {
      const limit = Math.min(Number(query.limit || 5), 10);
      const openReqs = await db.listBloodRequests({ status: 'OPEN', limit });
      const sanitized = openReqs.map((r) => ({
        requestId: r.requestId,
        bloodGroup: r.bloodGroup,
        unitsNeeded: r.unitsNeeded,
        urgency: r.urgency,
        hospitalName: r.hospitalName,
        city: r.city,
        pinCode: r.pinCode,
        requiredDate: r.requiredDate,
        status: r.status,
      }));
      return jsonResponse(200, { requests: sanitized });
    }

    if (method === 'GET' && path.endsWith('/requests')) {
      const user = await requireAuth(event);
      const requests = await db.listBloodRequests({
        recipientId: user.role === 'admin' ? null : user.userId,
      });
      return jsonResponse(200, { requests });
    }

    if (method === 'POST' && path.endsWith('/requests')) {
      const user = await requireAuth(event);
      const body = parseJsonBody(event);
      const validated = validateBloodRequestInput(body);
      const targetBloodBankId = sanitizeText(body.targetBloodBankId || '', 64);

      let targetBloodBankName = '';
      if (targetBloodBankId) {
        const targetBank = await db.getBloodBankById(targetBloodBankId);
        if (!targetBank || targetBank.verificationStatus !== 'VERIFIED') {
          return errorResponse(
            400,
            'Selected blood bank was not found or is not yet verified.'
          );
        }
        targetBloodBankName = targetBank.bloodBankName;
      }

      const matchingDonors = await db.searchDonors({
        bloodGroup: validated.bloodGroup,
        city: validated.city,
        availability: 'AVAILABLE',
      });

      const requestId = `req-${crypto.randomUUID().slice(0, 8)}`;
      const requestRecord = {
        requestId,
        recipientId: user.userId,
        ...validated,
        ...(targetBloodBankId
          ? { targetBloodBankId, targetBloodBankName }
          : {}),
        status: 'OPEN',
        matchedDonorCount: matchingDonors.length,
        createdAt: new Date().toISOString(),
      };

      await db.putBloodRequest(requestRecord);
      const notifications = await dispatchMatchingDonorAlerts(requestRecord, matchingDonors);

      logEvent('INFO', 'BLOOD_REQUEST_CREATED', {
        requestId,
        bloodGroup: requestRecord.bloodGroup,
        city: requestRecord.city,
        targetBloodBankId: targetBloodBankId || null,
        matchedDonors: matchingDonors.length,
      });

      return jsonResponse(201, {
        request: requestRecord,
        notifications,
      });
    }

    const statusMatch = path.match(/\/requests\/([^/]+)\/status$/);
    if (method === 'PATCH' && statusMatch) {
      const user = await requireAuth(event);
      const requestId = decodeURIComponent(statusMatch[1]);
      const body = parseJsonBody(event);
      const nextStatus = String(body.status || '').toUpperCase();

      if (!['OPEN', 'MATCHED', 'FULFILLED', 'CANCELLED'].includes(nextStatus)) {
        return errorResponse(400, 'Invalid request status.');
      }

      const existing = await db.getBloodRequestById(requestId);
      if (!existing) return errorResponse(404, 'Blood request not found.');
      if (existing.recipientId !== user.userId && user.role !== 'admin') {
        return errorResponse(403, 'You can only update your own blood requests.');
      }

      const updated = await db.updateBloodRequestStatus(requestId, nextStatus);
      return jsonResponse(200, { request: updated });
    }

    return errorResponse(404, 'Blood requests route not found.');
  } catch (err) {
    return errorResponse(err.statusCode || 500, err.message || 'Blood request error.');
  }
}
