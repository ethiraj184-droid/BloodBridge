import crypto from 'node:crypto';
import { config } from './config.mjs';
import { db } from './db.mjs';
export {
  hashPassword,
  verifyPassword,
  hashResetToken,
  generatePasswordResetToken,
} from './password.mjs';

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signLocalJwt(payload, expiresInSeconds = 86400) {
  if (!config.localMode || !config.localJwtSecret) {
    throw Object.assign(
      new Error('Local JWT signing is disabled outside configured LOCAL_MODE.'),
      { statusCode: 500 }
    );
  }
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSeconds,
    })
  );
  const signature = crypto
    .createHmac('sha256', config.localJwtSecret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${body}.${signature}`;
}

export function verifyLocalJwt(token) {
  if (!token || !config.localMode || !config.localJwtSecret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.localJwtSecret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const claims = JSON.parse(base64UrlDecode(body));
    if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

/**
 * Extracts authenticated user from either:
 * 1. API Gateway Cognito JWT Authorizer claims (`event.requestContext.authorizer.jwt.claims`)
 * 2. Local mode Bearer JWT (`Authorization: Bearer <token>`)
 */
export function getAuthenticatedUser(event) {
  const cognitoClaims = event?.requestContext?.authorizer?.jwt?.claims;
  if (cognitoClaims?.sub) {
    const rawGroups = cognitoClaims['cognito:groups'] || [];
    const groups = Array.isArray(rawGroups)
      ? rawGroups
      : String(rawGroups)
          .replace(/[\[\]]/g, '')
          .split(/[,\s]+/)
          .filter(Boolean);

    const role = groups.includes('Admins')
      ? 'admin'
      : cognitoClaims['custom:role'] ||
        (groups.includes('BloodBanks')
          ? 'blood_bank'
          : groups.includes('Donors')
          ? 'donor'
          : 'recipient');

    return {
      userId: cognitoClaims.sub,
      email: cognitoClaims.email || '',
      fullName: cognitoClaims.name || cognitoClaims.email || 'Cognito User',
      role,
    };
  }

  if (!config.localMode) return null;

  const headers = event?.headers || {};
  const authHeader = headers.authorization || headers.Authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const claims = verifyLocalJwt(token);
  if (!claims?.userId) return null;

  return {
    userId: claims.userId,
    email: claims.email,
    fullName: claims.fullName,
    role: claims.role,
  };
}

export function assertAccountActive(userRecord) {
  if (!userRecord) {
    throw Object.assign(new Error('Forbidden: Account is inactive or does not exist.'), {
      statusCode: 403,
    });
  }
  const status = String(userRecord.accountStatus || 'ACTIVE').toUpperCase();
  if (status === 'DEACTIVATED') {
    throw Object.assign(new Error('Account has been deactivated by an administrator.'), {
      statusCode: 403,
    });
  }
  if (status !== 'ACTIVE') {
    throw Object.assign(new Error('Account has been suspended by an administrator.'), {
      statusCode: 403,
    });
  }
}

export function assertEmailVerified(userRecord) {
  if (userRecord && userRecord.emailVerified === false) {
    throw Object.assign(
      new Error(
        'Your email address is not verified yet. Please verify your email before accessing protected features.'
      ),
      {
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        email: userRecord.email,
      }
    );
  }
}

export async function requireAuth(event) {
  const user = getAuthenticatedUser(event);
  if (!user) {
    throw Object.assign(new Error('Unauthorized: Valid authentication token required.'), {
      statusCode: 401,
    });
  }

  // Always check persisted user status instead of trusting stateless JWT claims alone
  const accountRecord = await db.getUserById(user.userId);
  if (!accountRecord) {
    const isCognitoAuthorizer = Boolean(event?.requestContext?.authorizer?.jwt?.claims?.sub);
    if (config.localMode || !isCognitoAuthorizer) {
      assertAccountActive(null);
    }
    return user;
  }

  assertAccountActive(accountRecord);
  assertEmailVerified(accountRecord);

  const isCognitoAuthorizer = Boolean(event?.requestContext?.authorizer?.jwt?.claims?.sub);
  return {
    userId: user.userId,
    email: accountRecord.email || user.email,
    fullName: accountRecord.fullName || user.fullName,
    emailVerified: accountRecord.emailVerified !== false,
    role: isCognitoAuthorizer ? user.role : accountRecord.role || user.role,
  };
}

export async function requireRole(event, allowedRoles) {
  const user = await requireAuth(event);
  if (!allowedRoles.includes(user.role)) {
    throw Object.assign(new Error(`Forbidden: Requires role (${allowedRoles.join(' or ')}).`), {
      statusCode: 403,
    });
  }
  return user;
}
