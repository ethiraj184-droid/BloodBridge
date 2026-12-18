import { config, parseAllowedOrigins, resolveFrontendUrlFromEnv } from './config.mjs';

const LOCAL_ORIGIN_PATTERN =
  /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i;

export function getRequestOrigin(event) {
  return String(event?.headers?.origin || event?.headers?.Origin || '').trim();
}

export function resolveAllowedOrigin(requestOrigin = '') {
  const cleanOrigin = String(requestOrigin || '').trim().replace(/\/+$/, '');
  const runtimeBaseUrl = resolveFrontendUrlFromEnv(
    process.env.FRONTEND_BASE_URL ?? config.frontendBaseUrl,
    process.env.ALLOWED_ORIGIN ?? config.allowedOrigins.join(',')
  );
  const allowedList = parseAllowedOrigins(
    process.env.ALLOWED_ORIGIN ?? config.allowedOrigins.join(','),
    runtimeBaseUrl
  );
  const isLocal =
    process.env.LOCAL_MODE !== undefined ? process.env.LOCAL_MODE !== 'false' : config.localMode;

  if (cleanOrigin) {
    if (allowedList.includes(cleanOrigin)) {
      return cleanOrigin;
    }
    if (isLocal && LOCAL_ORIGIN_PATTERN.test(cleanOrigin)) {
      return cleanOrigin;
    }
  }

  return allowedList[0] || runtimeBaseUrl || 'http://localhost:5173';
}

export function buildCorsHeaders(requestOrigin = '') {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': resolveAllowedOrigin(requestOrigin),
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,OPTIONS',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  };
}

export function jsonResponse(statusCode, payload, requestOrigin = '') {
  return {
    statusCode,
    headers: buildCorsHeaders(requestOrigin),
    body: JSON.stringify(payload),
  };
}

export function errorResponse(statusCode, message, details = undefined, requestOrigin = '') {
  return jsonResponse(
    statusCode,
    {
      error: message,
      ...(details ? { details } : {}),
    },
    requestOrigin
  );
}

export function parseJsonBody(event) {
  if (!event?.body) return {};
  if (typeof event.body === 'object') return event.body;
  try {
    return JSON.parse(event.body);
  } catch {
    throw Object.assign(new Error('Invalid JSON request body'), { statusCode: 400 });
  }
}
