import http from 'node:http';
import { config } from './lib/config.mjs';
import { createRateLimiter } from './lib/rateLimit.mjs';
import { logEvent } from './lib/logger.mjs';
import { buildCorsHeaders } from './lib/response.mjs';
import { handler as healthHandler } from './handlers/health.mjs';
import { handler as authHandler } from './handlers/auth.mjs';
import { handler as donorsHandler } from './handlers/donors.mjs';
import { handler as bloodBanksHandler } from './handlers/bloodBanks.mjs';
import { handler as requestsHandler } from './handlers/requests.mjs';
import { handler as reportsHandler } from './handlers/reports.mjs';
import { handler as adminHandler } from './handlers/admin.mjs';

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS']);

export function routeEventToHandler(path) {
  if (path === '/') {
    return async () => ({
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'ok',
        service: 'BloodBridge API',
        message: 'BloodBridge backend API is running.',
        healthEndpoint: '/health',
        frontendUrl: config.frontendBaseUrl,
      }),
    });
  }
  if (path === '/health') return healthHandler;
  if (path.startsWith('/auth')) return authHandler;
  if (path.startsWith('/donors')) return donorsHandler;
  if (path.startsWith('/blood-banks')) return bloodBanksHandler;
  if (path.startsWith('/requests')) return requestsHandler;
  if (path.startsWith('/reports')) return reportsHandler;
  if (path.startsWith('/admin')) return adminHandler;
  return null;
}

class PayloadTooLargeError extends Error {
  constructor(message = 'Request payload too large.') {
    super(message);
    this.statusCode = 413;
  }
}

async function readRequestBodyWithLimit(req, maxBytes) {
  const declaredLen = Number(req.headers['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    req.resume();
    throw new PayloadTooLargeError(`Request payload exceeds maximum size of ${maxBytes} bytes.`);
  }

  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      req.resume();
      throw new PayloadTooLargeError(`Request payload exceeds maximum size of ${maxBytes} bytes.`);
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export function createLocalServer(options = {}) {
  const maxBodyBytes = options.maxBodyBytes ?? config.maxBodyBytes;
  const checkRateLimit = createRateLimiter({
    windowMs: options.rateLimit?.windowMs ?? config.rateLimitWindowMs,
    maxRequests: options.rateLimit?.maxRequests ?? config.rateLimitMaxRequests,
    authMaxRequests: options.rateLimit?.authMaxRequests ?? config.authRateLimitMax,
  });

  return http.createServer(async (req, res) => {
    const requestOrigin = req.headers.origin || '';
    const method = (req.method || 'GET').toUpperCase();
    let pathname = '/';

    try {
      const url = new URL(req.url || '/', `http://localhost:${config.port}`);
      pathname = url.pathname;

      if (!ALLOWED_METHODS.has(method)) {
        res.writeHead(405, buildCorsHeaders(requestOrigin));
        res.end(JSON.stringify({ error: `Method ${method} not allowed.` }));
        return;
      }

      if (method === 'OPTIONS') {
        res.writeHead(204, buildCorsHeaders(requestOrigin));
        res.end();
        return;
      }

      if (pathname !== '/health') {
        const clientIp =
          String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
          req.socket?.remoteAddress ||
          '127.0.0.1';
        const rate = checkRateLimit({ clientIp, path: pathname });
        res.setHeader('X-RateLimit-Limit', String(rate.limit));
        res.setHeader('X-RateLimit-Remaining', String(rate.remaining));

        if (!rate.allowed) {
          res.writeHead(429, {
            ...buildCorsHeaders(requestOrigin),
            'Retry-After': String(rate.retryAfterSeconds),
          });
          res.end(JSON.stringify({ error: 'Too many requests. Please slow down and try again shortly.' }));
          return;
        }
      }

      let rawBody = '';
      try {
        rawBody = await readRequestBodyWithLimit(req, maxBodyBytes);
      } catch (bodyErr) {
        if (bodyErr instanceof PayloadTooLargeError) {
          res.writeHead(413, buildCorsHeaders(requestOrigin));
          res.end(JSON.stringify({ error: bodyErr.message }));
          return;
        }
        throw bodyErr;
      }

      const queryStringParameters = {};
      for (const [k, v] of url.searchParams.entries()) {
        queryStringParameters[k] = v;
      }

      // Mimic Amazon API Gateway HTTP API v2 event payload
      const lambdaEvent = {
        version: '2.0',
        rawPath: pathname,
        headers: req.headers,
        queryStringParameters,
        body: rawBody || null,
        requestContext: {
          http: {
            method,
            path: pathname,
          },
        },
      };

      const targetHandler = routeEventToHandler(pathname);
      if (!targetHandler) {
        res.writeHead(404, buildCorsHeaders(requestOrigin));
        res.end(JSON.stringify({ error: `Route not found: ${method} ${pathname}` }));
        return;
      }

      const result = await targetHandler(lambdaEvent);
      const headers = {
        ...(result?.headers || {}),
        ...buildCorsHeaders(requestOrigin),
      };
      res.writeHead(result?.statusCode || 200, headers);
      res.end(result?.body || '');
    } catch (err) {
      logEvent('ERROR', 'LOCAL_SERVER_UNHANDLED_ERROR', {
        method,
        path: pathname,
        message: err?.message || 'Unexpected server error',
      });
      if (!res.headersSent) {
        res.writeHead(500, buildCorsHeaders(requestOrigin));
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: 'Internal server error.' }));
      }
    }
  });
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('localServer.mjs')
) {
  const server = createLocalServer();
  server.listen(config.port, () => {
    console.log(
      `[BloodBridge] Local API Gateway + Lambda simulator running on http://localhost:${config.port} (LOCAL_MODE=${config.localMode})`
    );
  });
}
