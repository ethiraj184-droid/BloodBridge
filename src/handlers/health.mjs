import { config } from '../lib/config.mjs';
import { db } from '../lib/db.mjs';
import { logEvent } from '../lib/logger.mjs';
import { errorResponse, getRequestOrigin, jsonResponse } from '../lib/response.mjs';

export async function handler(event) {
  const origin = getRequestOrigin(event);
  const startedAt = Date.now();

  try {
    const dbStatus = await db.checkHealth();
    return jsonResponse(
      200,
      {
        status: 'ok',
        service: 'BloodBridge API',
        environment: config.environment,
        mode: config.localMode ? 'LOCAL_SIMULATION' : 'AWS_CLOUD',
        checks: {
          database: {
            ...dbStatus,
            latencyMs: Date.now() - startedAt,
          },
        },
        timestamp: new Date().toISOString(),
      },
      origin
    );
  } catch (err) {
    logEvent('ERROR', 'HEALTH_CHECK_FAILED', {
      message: err?.message || 'Database connectivity check failed.',
    });
    return errorResponse(
      503,
      'Service unhealthy: database connectivity check failed.',
      { status: 'degraded' },
      origin
    );
  }
}
