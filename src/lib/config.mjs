import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = process.env.LOCAL_ENV_FILE || path.resolve(__dirname, '../../.env');

// Lightweight .env loader for local development (AWS Lambda injects process.env directly)
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

const WEAK_DEV_SECRETS = new Set([
  'bloodbridge-dev-only-key',
  'bloodbridge-local-dev-secret-change-in-env',
  'changeme',
  'secret',
  'default',
]);

export function resolveLocalJwtSecret({
  localMode,
  environment,
  rawSecret = '',
} = {}) {
  if (!localMode) {
    // Production/cloud mode authenticates via Amazon Cognito Authorizer; local HS256 secret is disabled.
    return '';
  }

  const trimmed = String(rawSecret || '').trim();
  const isDev = String(environment || 'dev').toLowerCase() === 'dev';

  if (!isDev) {
    if (trimmed.length < 32 || WEAK_DEV_SECRETS.has(trimmed.toLowerCase())) {
      throw new Error(
        'Configuration error: LOCAL_JWT_SECRET must be an explicit high-entropy secret (>= 32 chars) outside dev mode.'
      );
    }
    return trimmed;
  }

  if (trimmed) {
    return trimmed;
  }

  // Generate an ephemeral CSPRNG secret when running locally in dev without an explicit env value.
  return crypto.randomBytes(32).toString('hex');
}

export function parseAllowedOrigins(rawOrigin, frontendBaseUrl = 'http://localhost:5173') {
  const list = String(rawOrigin || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o && o !== '*');

  if (list.length > 0) return list;

  const fallback = String(frontendBaseUrl || '').trim().replace(/\/+$/, '');
  return fallback && fallback !== '*' ? [fallback] : ['http://localhost:5173'];
}

export function resolveFrontendUrlFromEnv(
  rawFrontendUrl = '',
  rawAllowedOrigin = ''
) {
  const explicit = String(rawFrontendUrl || '').trim().replace(/\/+$/, '');
  if (explicit && explicit !== '*') {
    return explicit;
  }
  const fromAllowed = parseAllowedOrigins(rawAllowedOrigin, '')[0];
  if (fromAllowed) {
    return fromAllowed;
  }
  return 'http://localhost:5173';
}

const localMode = process.env.LOCAL_MODE !== 'false';
const environment = process.env.ENVIRONMENT || 'dev';
const frontendBaseUrl = resolveFrontendUrlFromEnv(
  process.env.FRONTEND_BASE_URL,
  process.env.ALLOWED_ORIGIN
);
const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGIN, frontendBaseUrl);

export const config = {
  localMode,
  port: Number(process.env.PORT || 4000),
  environment,
  allowedOrigin: allowedOrigins[0],
  allowedOrigins,
  awsRegion: process.env.AWS_REGION || 'ap-south-1',
  localJwtSecret: resolveLocalJwtSecret({
    localMode,
    environment,
    rawSecret: process.env.LOCAL_JWT_SECRET,
  }),
  maxBodyBytes: Math.max(1024, Number(process.env.MAX_BODY_BYTES || 1024 * 1024)),
  rateLimitWindowMs: Math.max(1000, Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000)),
  rateLimitMaxRequests: Math.max(1, Number(process.env.RATE_LIMIT_MAX_REQUESTS || 300)),
  authRateLimitMax: Math.max(1, Number(process.env.AUTH_RATE_LIMIT_MAX || 120)),
  tables: {
    users: process.env.USERS_TABLE || 'BloodBridge-Users-dev',
    donors: process.env.DONORS_TABLE || 'BloodBridge-Donors-dev',
    bloodBanks: process.env.BLOOD_BANKS_TABLE || 'BloodBridge-BloodBanks-dev',
    requests: process.env.REQUESTS_TABLE || 'BloodBridge-BloodRequests-dev',
    notifications: process.env.NOTIFICATIONS_TABLE || 'BloodBridge-Notifications-dev',
    reports: process.env.REPORTS_TABLE || 'BloodBridge-Reports-dev',
    passwordResets: process.env.PASSWORD_RESETS_TABLE || 'BloodBridge-PasswordResets-dev',
    emailVerifications:
      process.env.EMAIL_VERIFICATIONS_TABLE || 'BloodBridge-EmailVerifications-dev',
  },
  snsTopicArn: process.env.SNS_TOPIC_ARN || '',
  snsSmsSandbox: process.env.SNS_SMS_SANDBOX !== 'false',
  documentsBucket: process.env.DOCUMENTS_BUCKET || '',
  frontendBaseUrl,
  resetTokenTtlMinutes: Number(process.env.RESET_TOKEN_TTL_MINUTES || 15),
  verifyTokenTtlMinutes: Number(process.env.VERIFY_TOKEN_TTL_MINUTES || 1440),
  emailProvider: String(process.env.EMAIL_PROVIDER || 'smtp').trim().toLowerCase(),
  emailFrom: String(
    process.env.EMAIL_FROM || process.env.SMTP_FROM || 'BloodBridge <noreply@bloodbridge.in>'
  ).trim(),
  resendApiKey: String(process.env.RESEND_API_KEY || '').trim(),
  smtp: {
    host: String(process.env.SMTP_HOST || '').trim(),
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: String(process.env.SMTP_USER || '').trim(),
    pass: String(process.env.SMTP_PASS || '').trim(),
    from: String(
      process.env.SMTP_FROM || process.env.EMAIL_FROM || 'BloodBridge <noreply@bloodbridge.in>'
    ).trim(),
  },
  localDataFile:
    process.env.LOCAL_DATA_FILE || path.resolve(__dirname, '../../.local-data/db.json'),
  localMailboxFile:
    process.env.LOCAL_MAILBOX_FILE || path.resolve(__dirname, '../../.local-data/mail-outbox.json'),
  envFile: process.env.LOCAL_ENV_FILE || envPath,
};
