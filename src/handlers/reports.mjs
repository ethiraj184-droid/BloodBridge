import crypto from 'node:crypto';
import { db } from '../lib/db.mjs';
import { requireAuth } from '../lib/auth.mjs';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/response.mjs';
import { sanitizeText } from '../lib/validation.mjs';
import { logEvent } from '../lib/logger.mjs';

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path || '';

  try {
    if (method === 'POST' && path.endsWith('/reports')) {
      const user = await requireAuth(event);
      const body = parseJsonBody(event);
      const targetType = String(body.targetType || 'DONOR').toUpperCase();
      const targetId = sanitizeText(body.targetId, 64);
      const reason = sanitizeText(body.reason, 60);
      const details = sanitizeText(body.details, 400);

      if (!['DONOR', 'REQUEST'].includes(targetType)) {
        return errorResponse(400, 'Invalid report target type.');
      }
      if (!targetId || details.length < 5) {
        return errorResponse(400, 'Target ID and report details are required.');
      }

      const now = new Date().toISOString();
      const report = {
        reportId: `rep-${crypto.randomUUID().slice(0, 8)}`,
        targetType,
        targetId,
        reportedBy: user.userId,
        reason: reason || 'SUSPICIOUS_ACTIVITY',
        details,
        status: 'PENDING',
        reviewedBy: '',
        createdAt: now,
        updatedAt: now,
      };

      await db.putReport(report);
      if (targetType === 'DONOR') {
        await db.updateDonorFields(targetId, { reportStatus: 'FLAGGED' });
      }

      logEvent('WARN', 'REPORT_SUBMITTED', {
        reportId: report.reportId,
        targetType,
        targetId,
      });

      return jsonResponse(201, { report });
    }

    return errorResponse(404, 'Reports route not found.');
  } catch (err) {
    return errorResponse(err.statusCode || 500, err.message || 'Reports service error.');
  }
}
