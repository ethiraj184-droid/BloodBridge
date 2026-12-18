import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Minimal real TCP SMTP listener so Nodemailer exercises full SMTP AUTH + DATA protocol without AWS/mocking
const capturedEmails = [];
function decodeMimeBody(raw) {
  return String(raw || '')
    .replace(/=\r?\n/g, '')
    .replace(/=3D/gi, '=');
}

function extractTokenFromEmail(raw, routePath) {
  const decoded = decodeMimeBody(raw);
  const re = new RegExp(`${routePath}\\?token=([a-f0-9]{32,})`, 'i');
  const match = decoded.match(re);
  return match ? match[1] : null;
}

function createTestSmtpServer() {
  return net.createServer((socket) => {
    let buffer = '';
    let state = 'CMD';
    let authStep = 0;
    let current = { from: '', to: [], data: '' };

    socket.write('220 127.0.0.1 ESMTP BloodBridgeTestSMTP\r\n');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        if (state === 'DATA') {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx === -1) break;
          current.data = buffer.slice(0, endIdx);
          buffer = buffer.slice(endIdx + 5);
          capturedEmails.unshift({ ...current });
          state = 'CMD';
          socket.write('250 2.0.0 OK queued\r\n');
          continue;
        }

        const lineEnd = buffer.indexOf('\r\n');
        if (lineEnd === -1) break;
        const line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 2);
        const upper = line.toUpperCase();

        if (state === 'AUTH_WAIT') {
          if (authStep === 1) {
            authStep = 2;
            socket.write('334 UGFzc3dvcmQ6\r\n');
          } else {
            state = 'CMD';
            authStep = 0;
            socket.write('235 2.7.0 Authentication successful\r\n');
          }
          continue;
        }

        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-127.0.0.1\r\n250 AUTH PLAIN LOGIN\r\n');
        } else if (upper.startsWith('AUTH PLAIN')) {
          socket.write('235 2.7.0 Authentication successful\r\n');
        } else if (upper.startsWith('AUTH LOGIN')) {
          state = 'AUTH_WAIT';
          authStep = 1;
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          current = { from: line.slice(10).trim(), to: [], data: '' };
          socket.write('250 2.1.0 Originator ok\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          current.to.push(line.slice(8).trim().replace(/^<|>$/g, ''));
          socket.write('250 2.1.5 Recipient ok\r\n');
        } else if (upper === 'DATA') {
          state = 'DATA';
          socket.write('354 Start mail input; end with <CRLF>.<CRLF>\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });
}

const smtpServer = createTestSmtpServer();
await new Promise((resolve) => smtpServer.listen(0, '127.0.0.1', resolve));
const smtpPort = smtpServer.address().port;

// Use isolated temporary JSON store + temp .env + ephemeral local SMTP test listener
const tempDbPath = path.join(os.tmpdir(), `bloodbridge-test-${Date.now()}.json`);
const tempEnvPath = path.join(os.tmpdir(), `bloodbridge-test-${Date.now()}.env`);
process.env.LOCAL_MODE = 'true';
process.env.LOCAL_DATA_FILE = tempDbPath;
process.env.LOCAL_ENV_FILE = tempEnvPath;
process.env.EMAIL_PROVIDER = 'smtp';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = String(smtpPort);
process.env.SMTP_SECURE = 'false';
process.env.SMTP_USER = 'mailer@bloodbridge.org';
process.env.SMTP_PASS = 'smtp-test-secret';
process.env.SMTP_FROM = 'BloodBridge <mailer@bloodbridge.org>';
delete process.env.RESEND_API_KEY;

const { createLocalServer } = await import('../src/localServer.mjs');
const { validateDonorInput, validateBloodRequestInput } = await import('../src/lib/validation.mjs');
const { hashPassword, signLocalJwt } = await import('../src/lib/auth.mjs');
const { parseAllowedOrigins, resolveLocalJwtSecret } = await import('../src/lib/config.mjs');
const { resolveAllowedOrigin } = await import('../src/lib/response.mjs');
const { normalizeSmtpPassword } = await import('../src/lib/mailer.mjs');

let server;
let baseUrl;

test.before(async () => {
  server = createLocalServer();
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => smtpServer.close(resolve));
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
  if (fs.existsSync(tempEnvPath)) fs.unlinkSync(tempEnvPath);
});

async function api(route, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function registerAndVerify(payload) {
  const beforeCount = capturedEmails.length;
  const reg = await api('/auth/register', { method: 'POST', body: payload });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.needsVerification, true);
  assert.equal(reg.data.token, undefined);
  assert.equal(capturedEmails.length, beforeCount + 1);

  const verifyEmail = capturedEmails[0];
  assert.ok(verifyEmail.to.includes(payload.email.toLowerCase()));
  const token = extractTokenFromEmail(verifyEmail.data, '/verify-email');
  assert.ok(token && token.length >= 64);

  const verifyRes = await api(`/auth/verify-email?token=${encodeURIComponent(token)}`);
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.data.verified, true);

  const loginRes = await api('/auth/login', {
    method: 'POST',
    body: { email: payload.email, password: payload.password },
  });
  assert.equal(loginRes.status, 200);
  assert.ok(loginRes.data.token);
  return {
    user: loginRes.data.user,
    token: loginRes.data.token,
    verifyToken: token,
  };
}

test('Validation rejects underage donor and invalid PIN code', () => {
  assert.throws(
    () =>
      validateDonorInput({
        fullName: 'Young User',
        bloodGroup: 'O+',
        age: 16,
        city: 'Bengaluru',
        pinCode: '560001',
      }),
    /between 18 and 65/
  );

  assert.throws(
    () =>
      validateBloodRequestInput({
        patientName: 'Test Patient',
        bloodGroup: 'A+',
        unitsNeeded: 1,
        urgency: 'URGENT',
        hospitalName: 'City Hospital',
        city: 'Bengaluru',
        pinCode: 'ABC',
        requiredDate: '2026-12-20',
        contactName: 'Coordinator',
        contactPhone: '9876543210',
      }),
    /PIN code/
  );
});

test('Health check and root status return 200 OK and allow local LAN CORS origins', async () => {
  const rootRes = await fetch(`${baseUrl}/`);
  assert.equal(rootRes.status, 200);
  const rootData = await rootRes.json();
  assert.equal(rootData.status, 'ok');
  assert.equal(rootData.healthEndpoint, '/health');

  const res = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'http://192.168.1.50:5173' },
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.status, 'ok');
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://192.168.1.50:5173');
});

test('Public donor search strips private phone, email, and S3 keys', async () => {
  const { status, data } = await api('/donors/search?bloodGroup=O%2B&city=Bengaluru');
  assert.equal(status, 200);
  assert.ok(data.donors.length >= 1);
  const first = data.donors[0];
  assert.equal(first.bloodGroup, 'O+');
  assert.equal(first.phonePrivate, undefined);
  assert.equal(first.emailPrivate, undefined);
  assert.equal(first.s3DocKey, undefined);
});

test('Auth registration, email verification, login, donor profile update, and consent-based contact check', async () => {
  const { token: nehaToken } = await registerAndVerify({
    fullName: 'Neha Verma',
    email: 'neha.test@bloodbridge.org',
    password: 'Password123',
    role: 'donor',
  });

  const update = await api('/donors/me', {
    method: 'PUT',
    token: nehaToken,
    body: {
      fullName: 'Neha Verma',
      bloodGroup: 'AB+',
      age: 25,
      weightKg: 58,
      city: 'Pune',
      area: 'Kothrud',
      pinCode: '411038',
      availabilityStatus: 'AVAILABLE',
      contactPreference: 'platform_relay',
      consentToShareContact: false,
      phone: '+91 9822011122',
    },
  });
  assert.equal(update.status, 200);
  assert.equal(update.data.donor.bloodGroup, 'AB+');

  // Recipient logs in and sends contact request to Meera (consentToShareContact: false)
  const recipientLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'recipient@bloodbridge.org', password: 'Recipient@1234' },
  });
  assert.equal(recipientLogin.status, 200);

  const relayRes = await api('/donors/usr-donor-2/contact-request', {
    method: 'POST',
    token: recipientLogin.data.token,
    body: {
      hospitalName: 'St. Johns Hospital',
      message: 'Urgent A- unit needed for surgery.',
    },
  });
  assert.equal(relayRes.status, 200);
  assert.equal(relayRes.data.sharedContact, null);
});

test('Blood request saves to DynamoDB/store and dispatches SNS notification', async () => {
  const login = await api('/auth/login', {
    method: 'POST',
    body: { email: 'recipient@bloodbridge.org', password: 'Recipient@1234' },
  });
  const token = login.data.token;

  const created = await api('/requests', {
    method: 'POST',
    token,
    body: {
      patientName: 'Suresh Nair',
      bloodGroup: 'O+',
      unitsNeeded: 2,
      urgency: 'CRITICAL',
      hospitalName: 'Fortis Hospital',
      city: 'Bengaluru',
      area: 'Bannerghatta',
      pinCode: '560076',
      requiredDate: '2026-12-22',
      contactName: 'Dr. Sneha',
      contactPhone: '+91 9900012345',
    },
  });

  assert.equal(created.status, 201);
  assert.ok(created.data.request.requestId.startsWith('req-'));
  assert.ok(created.data.notifications.matchedDonors >= 1);
});

test('Admin routes block non-admin users (403) and allow admins (200)', async () => {
  const donorLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org', password: 'Donor@1234' },
  });
  const forbidden = await api('/admin/overview', { token: donorLogin.data.token });
  assert.equal(forbidden.status, 403);

  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  const ok = await api('/admin/overview', { token: adminLogin.data.token });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.stats.totalDonors >= 4);
});

test('Blood Bank registration, inventory management, verification gating, RBAC, and request workflow', async () => {
  // 1. Register and verify email for new Blood Bank (admin verification still starts PENDING)
  const { token: bankToken, user: bankUser } = await registerAndVerify({
    role: 'blood_bank',
    bloodBankName: 'Apex Metro Blood Centre',
    contactPersonName: 'Dr. Vikram Mehta',
    email: 'apex.bank@bloodbridge.org',
    password: 'Password123',
    phone: '+91 44 2815 9900',
    address: '12 Greams Road, Thousand Lights',
    city: 'Chennai',
    state: 'Tamil Nadu',
    location: 'Greams Road Medical Hub',
    pinCode: '600006',
  });
  assert.equal(bankUser.role, 'blood_bank');
  const bankId = bankUser.userId;

  // 2. RBAC checks: Blood Bank blocked from Donor & Admin endpoints; Donor blocked from Blood Bank endpoints
  const bankOnDonor = await api('/donors/me', { token: bankToken });
  assert.equal(bankOnDonor.status, 403);

  const bankOnAdmin = await api('/admin/overview', { token: bankToken });
  assert.equal(bankOnAdmin.status, 403);

  const donorLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org', password: 'Donor@1234' },
  });
  const donorOnBank = await api('/blood-banks/me', { token: donorLogin.data.token });
  assert.equal(donorOnBank.status, 403);

  // 3. Unverified Blood Bank can manage internal inventory, but is NOT published in search
  const invRes = await api('/blood-banks/me/inventory', {
    method: 'PUT',
    token: bankToken,
    body: {
      inventory: {
        'O+': { available: 12, reserved: 3, unavailable: 1 },
        'A+': { available: 5, reserved: 1, unavailable: 0 },
      },
    },
  });
  assert.equal(invRes.status, 200);
  assert.equal(invRes.data.bloodBank.verificationStatus, 'PENDING');
  assert.equal(invRes.data.bloodBank.inventoryPublished, false);
  assert.equal(invRes.data.bloodBank.inventory['O+'].available, 12);

  const searchBeforeVerify = await api('/blood-banks/search?city=Chennai&bloodGroup=O%2B');
  assert.equal(searchBeforeVerify.status, 200);
  assert.equal(searchBeforeVerify.data.bloodBanks.length, 0);

  // 4. Admin verifies Blood Bank -> now published in location-based search
  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  const verifyRes = await api(`/admin/blood-banks/${bankId}/verification`, {
    method: 'PATCH',
    token: adminLogin.data.token,
    body: { verificationStatus: 'VERIFIED' },
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.data.bloodBank.verificationStatus, 'VERIFIED');

  const searchAfterVerify = await api('/blood-banks/search?city=Chennai&bloodGroup=O%2B');
  assert.equal(searchAfterVerify.status, 200);
  assert.equal(searchAfterVerify.data.bloodBanks.length, 1);
  assert.equal(searchAfterVerify.data.bloodBanks[0].isVerified, true);
  assert.equal(searchAfterVerify.data.bloodBanks[0].inventory['O+'].available, 12);
  assert.equal(searchAfterVerify.data.bloodBanks[0].inventory['O+'].reserved, 3);
  assert.equal(searchAfterVerify.data.bloodBanks[0].inventory['O+'].unavailable, 1);

  // 5. Recipient submits a request to the verified Blood Bank; Blood Bank accepts and updates status
  const recipientLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'recipient@bloodbridge.org', password: 'Recipient@1234' },
  });
  const reqCreate = await api('/requests', {
    method: 'POST',
    token: recipientLogin.data.token,
    body: {
      patientName: 'Karthik Subramanian',
      bloodGroup: 'O+',
      unitsNeeded: 2,
      urgency: 'CRITICAL',
      hospitalName: 'Apollo Greams Road',
      city: 'Chennai',
      pinCode: '600006',
      requiredDate: '2026-12-20',
      contactName: 'Dr. Sneha',
      contactPhone: '+91 9900012345',
      targetBloodBankId: bankId,
    },
  });
  assert.equal(reqCreate.status, 201);
  const requestId = reqCreate.data.request.requestId;

  const bankReqs = await api('/blood-banks/me/requests', { token: bankToken });
  assert.equal(bankReqs.status, 200);
  assert.ok(bankReqs.data.requests.some((r) => r.requestId === requestId));

  const acceptRes = await api(`/blood-banks/me/requests/${requestId}/status`, {
    method: 'PATCH',
    token: bankToken,
    body: { status: 'ACCEPTED', note: '2 units ready at dispatch counter' },
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.request.status, 'ACCEPTED');

  const rejectRes = await api(`/blood-banks/me/requests/${requestId}/status`, {
    method: 'PATCH',
    token: bankToken,
    body: { status: 'REJECTED', note: 'Cross-match mismatch' },
  });
  assert.equal(rejectRes.status, 200);
  assert.equal(rejectRes.data.request.status, 'REJECTED');
});

test('Registered blood bank search filters by city, area, PIN code, and blood group availability', async () => {
  // 1. Search by city + area + PIN code returns verified bank with contact info & available groups
  const byLocation = await api('/blood-banks/search?city=Bengaluru&area=Richmond&pinCode=560025');
  assert.equal(byLocation.status, 200);
  assert.equal(byLocation.data.count, 1);
  const bank = byLocation.data.bloodBanks[0];
  assert.equal(bank.bloodBankName, 'LifeCare Central Blood Bank & Component Centre');
  assert.ok(bank.phone);
  assert.ok(bank.address);
  assert.ok(bank.availableBloodGroups.includes('O+'));

  // 2. Unverified blood bank (Mumbai PENDING) is excluded from search
  const unverifiedCheck = await api('/blood-banks/search?city=Mumbai');
  assert.equal(unverifiedCheck.status, 200);
  assert.equal(unverifiedCheck.data.count, 0);

  // 3. Filtering by bloodGroup excludes banks when that blood group has 0 available units
  const bankLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'bloodbank@bloodbridge.org', password: 'BloodBank@1234' },
  });
  assert.equal(bankLogin.status, 200);

  const zeroInv = { ...bank.inventory, 'AB-': { available: 0, reserved: 2, unavailable: 1 } };
  await api('/blood-banks/me/inventory', {
    method: 'PUT',
    token: bankLogin.data.token,
    body: { inventory: zeroInv },
  });

  const unavailableGroup = await api('/blood-banks/search?city=Bengaluru&bloodGroup=AB-');
  assert.equal(unavailableGroup.status, 200);
  assert.equal(unavailableGroup.data.count, 0);

  const availableGroup = await api('/blood-banks/search?city=Bengaluru&bloodGroup=O%2B');
  assert.equal(availableGroup.status, 200);
  assert.equal(availableGroup.data.count, 1);
  assert.equal(availableGroup.data.bloodBanks[0].availableBloodGroups.includes('AB-'), false);

  // 4. Removed /blood-banks/nearby route returns 404
  const removedNearby = await api('/blood-banks/nearby?city=Bengaluru');
  assert.equal(removedNearby.status, 404);
});

test('Forgot password: neutral response, hashed single-use/expiring tokens, and password update isolation', async () => {
  // 0. Reject invalid email format without sending email
  const invalidEmailRes = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: 'not-an-email' },
  });
  assert.equal(invalidEmailRes.status, 400);
  assert.match(invalidEmailRes.data.error, /valid email address/i);

  // 1. Unregistered email and registered email must return the exact same neutral response
  const emailsBeforeUnknown = capturedEmails.length;
  const unknownRes = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: 'nonexistent.person@bloodbridge.org' },
  });
  assert.equal(unknownRes.status, 200);
  assert.equal(capturedEmails.length, emailsBeforeUnknown);

  const knownRes = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org' },
  });
  assert.equal(knownRes.status, 200);
  assert.equal(knownRes.data.message, unknownRes.data.message);
  assert.equal(knownRes.data.token, undefined);

  // 2. Verify reset email was sent over real SMTP, contains clickable reset link (never SMTP_PASS), and DB only stores hashed token
  const smtpMsg = capturedEmails[0];
  assert.ok(smtpMsg.to.includes('donor@bloodbridge.org'));
  const decodedBody = decodeMimeBody(smtpMsg.data);
  assert.match(decodedBody, /From:\s*BloodBridge </);
  assert.doesNotMatch(decodedBody, /smtp-test-secret/);
  assert.doesNotMatch(decodedBody, /App Password/i);
  const rawToken = extractTokenFromEmail(smtpMsg.data, '/reset-password');
  assert.ok(rawToken && rawToken.length >= 64);

  const dbAfterForgot = JSON.parse(fs.readFileSync(tempDbPath, 'utf8'));
  assert.equal(dbAfterForgot.passwordResets.length, 1);
  assert.notEqual(dbAfterForgot.passwordResets[0].tokenHash, rawToken);
  const ttlMinutes =
    (new Date(dbAfterForgot.passwordResets[0].expiresAt).getTime() -
      new Date(dbAfterForgot.passwordResets[0].createdAt).getTime()) /
    60_000;
  assert.ok(ttlMinutes >= 14.5 && ttlMinutes <= 15.5);

  // 3. Validate token endpoint confirms token is valid
  const validateOk = await api(`/auth/reset-password/validate?token=${encodeURIComponent(rawToken)}`);
  assert.equal(validateOk.status, 200);
  assert.equal(validateOk.data.valid, true);

  // 4. Rejects weak or mismatched passwords without consuming token
  const mismatch = await api('/auth/reset-password', {
    method: 'POST',
    body: {
      token: rawToken,
      newPassword: 'NewPassword1',
      confirmPassword: 'DifferentPassword1',
    },
  });
  assert.equal(mismatch.status, 400);

  // 5. Reset password succeeds, hashes password, updates only donor@bloodbridge.org
  const resetOk = await api('/auth/reset-password', {
    method: 'POST',
    body: {
      token: rawToken,
      newPassword: 'NewDonorPass9',
      confirmPassword: 'NewDonorPass9',
    },
  });
  assert.equal(resetOk.status, 200);
  assert.match(resetOk.data.message, /Password Reset Successful/);

  const dbAfterReset = JSON.parse(fs.readFileSync(tempDbPath, 'utf8'));
  const targetUser = dbAfterReset.users.find((u) => u.email === 'donor@bloodbridge.org');
  assert.ok(targetUser.passwordHash.includes(':'));
  assert.notEqual(targetUser.passwordHash, 'NewDonorPass9');

  // Old password rejected, new password accepted, other accounts unchanged
  const oldLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org', password: 'Donor@1234' },
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org', password: 'NewDonorPass9' },
  });
  assert.equal(newLogin.status, 200);

  const otherLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  assert.equal(otherLogin.status, 200);

  // 6. Token cannot be reused a second time
  const reuseValidate = await api(`/auth/reset-password/validate?token=${encodeURIComponent(rawToken)}`);
  assert.equal(reuseValidate.status, 400);

  const reuseReset = await api('/auth/reset-password', {
    method: 'POST',
    body: {
      token: rawToken,
      newPassword: 'AnotherPass9',
      confirmPassword: 'AnotherPass9',
    },
  });
  assert.equal(reuseReset.status, 400);

  // 7. Expired token is rejected
  const secondForgot = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org' },
  });
  assert.equal(secondForgot.status, 200);
  const expiredRawToken = extractTokenFromEmail(capturedEmails[0].data, '/reset-password');
  assert.ok(expiredRawToken);

  const dbMut = JSON.parse(fs.readFileSync(tempDbPath, 'utf8'));
  dbMut.passwordResets[0].expiresAt = new Date(Date.now() - 60_000).toISOString();
  fs.writeFileSync(tempDbPath, JSON.stringify(dbMut, null, 2));

  const expiredValidate = await api(
    `/auth/reset-password/validate?token=${encodeURIComponent(expiredRawToken)}`
  );
  assert.equal(expiredValidate.status, 400);

  const expiredReset = await api('/auth/reset-password', {
    method: 'POST',
    body: {
      token: expiredRawToken,
      newPassword: 'ValidPassword9',
      confirmPassword: 'ValidPassword9',
    },
  });
  assert.equal(expiredReset.status, 400);
});

test('Admin account management, passwordHash stripping, and RBAC enforcement', async () => {
  // 1. Self-registration as admin is strictly blocked
  const adminReg = await api('/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Fake Admin',
      email: 'fake.admin@bloodbridge.org',
      password: 'Password@123',
      role: 'admin',
    },
  });
  assert.equal(adminReg.status, 400);

  // 2. Register and verify a donor and verify passwordHash is stored salted+hashed, never leaked in API responses
  const { token: donorToken, user: newUser } = await registerAndVerify({
    fullName: 'Security Test Donor',
    email: 'sec.donor@bloodbridge.org',
    password: 'DonorPass@123',
    role: 'donor',
  });
  assert.equal(newUser.passwordHash, undefined);
  const newUserId = newUser.userId;

  // Non-admin cannot access /admin/users
  const nonAdminUsers = await api('/admin/users', { token: donorToken });
  assert.equal(nonAdminUsers.status, 403);

  // 3. Login as admin and list users without exposing passwordHash
  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.passwordHash, undefined);

  const adminUsers = await api('/admin/users', { token: adminLogin.data.token });
  assert.equal(adminUsers.status, 200);
  assert.ok(adminUsers.data.users.length >= 4);
  for (const u of adminUsers.data.users) {
    assert.equal(u.passwordHash, undefined);
  }

  // 4. Admin cannot suspend own account
  const selfSuspend = await api(`/admin/users/${adminLogin.data.user.userId}/status`, {
    method: 'PATCH',
    token: adminLogin.data.token,
    body: { accountStatus: 'SUSPENDED' },
  });
  assert.equal(selfSuspend.status, 400);

  // 5. Suspending donor account blocks login & /auth/me, and syncs donor record
  const suspendRes = await api(`/admin/users/${newUserId}/status`, {
    method: 'PATCH',
    token: adminLogin.data.token,
    body: { accountStatus: 'SUSPENDED' },
  });
  assert.equal(suspendRes.status, 200);
  assert.equal(suspendRes.data.user.accountStatus, 'SUSPENDED');

  const suspendedLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'sec.donor@bloodbridge.org', password: 'DonorPass@123' },
  });
  assert.equal(suspendedLogin.status, 403);

  const suspendedMe = await api('/auth/me', { token: donorToken });
  assert.equal(suspendedMe.status, 403);

  // 6. Reactivating account restores login access
  const reactivateRes = await api(`/admin/users/${newUserId}/status`, {
    method: 'PATCH',
    token: adminLogin.data.token,
    body: { accountStatus: 'ACTIVE' },
  });
  assert.equal(reactivateRes.status, 200);
  assert.equal(reactivateRes.data.user.accountStatus, 'ACTIVE');

  const restoredLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'sec.donor@bloodbridge.org', password: 'DonorPass@123' },
  });
  assert.equal(restoredLogin.status, 200);
});

test('Already-issued JWTs immediately receive 403 on all protected endpoints after suspension or deactivation and recover on reactivation', async () => {
  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  assert.equal(adminLogin.status, 200);
  const primaryAdminToken = adminLogin.data.token;

  // Create and verify fresh donor, recipient, blood bank, and secondary admin in tempDb
  const { token: donorToken, user: donorUser } = await registerAndVerify({
    fullName: 'JWT Audit Donor',
    email: 'jwt.donor@bloodbridge.org',
    password: 'Password@123',
    role: 'donor',
  });
  const donorId = donorUser.userId;

  const { token: recipToken, user: recipUser } = await registerAndVerify({
    fullName: 'JWT Audit Recipient',
    email: 'jwt.recipient@bloodbridge.org',
    password: 'Password@123',
    role: 'recipient',
  });
  const recipId = recipUser.userId;

  const { token: bankToken, user: bankUser } = await registerAndVerify({
    role: 'blood_bank',
    email: 'jwt.bank@bloodbridge.org',
    password: 'Password@123',
    bloodBankName: 'JWT Audit Blood Centre',
    contactPersonName: 'Dr. Audit Rao',
    phone: '+91-90001-22334',
    address: '10 MG Road',
    city: 'Bengaluru',
    state: 'Karnataka',
    location: 'MG Road',
    pinCode: '560001',
  });
  const bankId = bankUser.userId;

  // Add a secondary admin record directly in test store to verify admin JWT revocation cleanly
  const storeBefore = JSON.parse(fs.readFileSync(tempDbPath, 'utf8'));
  const secAdminId = 'usr-admin-audit-2';
  const now = new Date().toISOString();
  storeBefore.users.push({
    userId: secAdminId,
    email: 'admin2@bloodbridge.org',
    fullName: 'Secondary Audit Admin',
    role: 'admin',
    accountStatus: 'ACTIVE',
    reportedCount: 0,
    passwordHash: hashPassword('Admin@1234'),
    createdAt: now,
    updatedAt: now,
  });
  fs.writeFileSync(tempDbPath, JSON.stringify(storeBefore, null, 2));

  const secAdminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin2@bloodbridge.org', password: 'Admin@1234' },
  });
  assert.equal(secAdminLogin.status, 200);
  const secAdminToken = secAdminLogin.data.token;

  // Seed one request created by the recipient so PATCH /requests/:id/status and blood bank requests can be tested
  const createdReq = await api('/requests', {
    method: 'POST',
    token: recipToken,
    body: {
      patientName: 'Audit Patient',
      bloodGroup: 'O+',
      unitsNeeded: 1,
      urgency: 'URGENT',
      hospitalName: 'Audit General Hospital',
      city: 'Bengaluru',
      pinCode: '560001',
      requiredDate: '2026-12-25',
      contactName: 'Audit Coordinator',
      contactPhone: '+91-98765-43210',
    },
  });
  assert.equal(createdReq.status, 201);
  const reqId = createdReq.data.request.requestId;

  // Confirm active tokens work normally across their authorized endpoints before suspension
  assert.equal((await api('/donors/me', { token: donorToken })).status, 200);
  assert.equal((await api('/requests', { token: recipToken })).status, 200);
  assert.equal((await api('/blood-banks/me', { token: bankToken })).status, 200);
  assert.equal((await api('/admin/overview', { token: secAdminToken })).status, 200);

  // Suspend DONOR, DEACTIVATE RECIPIENT, Suspend BLOOD_BANK, Suspend SECONDARY ADMIN
  assert.equal(
    (
      await api(`/admin/users/${donorId}/status`, {
        method: 'PATCH',
        token: primaryAdminToken,
        body: { accountStatus: 'SUSPENDED' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await api(`/admin/users/${recipId}/status`, {
        method: 'PATCH',
        token: primaryAdminToken,
        body: { accountStatus: 'DEACTIVATED' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await api(`/admin/users/${bankId}/status`, {
        method: 'PATCH',
        token: primaryAdminToken,
        body: { accountStatus: 'SUSPENDED' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await api(`/admin/users/${secAdminId}/status`, {
        method: 'PATCH',
        token: primaryAdminToken,
        body: { accountStatus: 'SUSPENDED' },
      })
    ).status,
    200
  );

  // Check suspended DONOR already-issued JWT across auth, donors, requests, and reports endpoints -> all 403
  assert.equal((await api('/auth/me', { token: donorToken })).status, 403);
  assert.equal((await api('/donors/me', { token: donorToken })).status, 403);
  assert.equal(
    (
      await api('/donors/me', {
        method: 'PUT',
        token: donorToken,
        body: { fullName: 'X', bloodGroup: 'O+', age: 25, city: 'Bengaluru', pinCode: '560001' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/donors/me/document-url', {
        method: 'POST',
        token: donorToken,
        body: { fileName: 'id.pdf', contentType: 'application/pdf' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/donors/usr-donor-1/contact-request', {
        method: 'POST',
        token: donorToken,
        body: { hospitalName: 'City Hospital', message: 'Urgent help needed' },
      })
    ).status,
    403
  );
  assert.equal((await api('/requests', { token: donorToken })).status, 403);
  assert.equal(
    (await api('/requests', { method: 'POST', token: donorToken, body: {} })).status,
    403
  );
  assert.equal(
    (
      await api('/reports', {
        method: 'POST',
        token: donorToken,
        body: { targetType: 'DONOR', targetId: 'usr-donor-1', details: 'Testing suspended token' },
      })
    ).status,
    403
  );

  // Check DEACTIVATED RECIPIENT already-issued JWT across requests, reports, donors, auth -> all 403
  assert.equal((await api('/auth/me', { token: recipToken })).status, 403);
  assert.equal((await api('/requests', { token: recipToken })).status, 403);
  assert.equal(
    (await api('/requests', { method: 'POST', token: recipToken, body: {} })).status,
    403
  );
  assert.equal(
    (
      await api(`/requests/${reqId}/status`, {
        method: 'PATCH',
        token: recipToken,
        body: { status: 'CANCELLED' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/reports', {
        method: 'POST',
        token: recipToken,
        body: { targetType: 'DONOR', targetId: 'usr-donor-1', details: 'Deactivated test' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/donors/usr-donor-1/contact-request', {
        method: 'POST',
        token: recipToken,
        body: { hospitalName: 'City Hospital', message: 'Deactivated test' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/auth/login', {
        method: 'POST',
        body: { email: 'jwt.recipient@bloodbridge.org', password: 'Password@123' },
      })
    ).status,
    403
  );

  // Check suspended BLOOD BANK already-issued JWT across all blood bank + shared protected routes -> all 403
  assert.equal((await api('/auth/me', { token: bankToken })).status, 403);
  assert.equal((await api('/blood-banks/me', { token: bankToken })).status, 403);
  assert.equal((await api('/blood-banks/me', { method: 'PUT', token: bankToken, body: {} })).status, 403);
  assert.equal(
    (await api('/blood-banks/me/inventory', { method: 'PUT', token: bankToken, body: {} })).status,
    403
  );
  assert.equal((await api('/blood-banks/me/requests', { token: bankToken })).status, 403);
  assert.equal(
    (
      await api(`/blood-banks/me/requests/${reqId}/status`, {
        method: 'PATCH',
        token: bankToken,
        body: { status: 'ACCEPTED' },
      })
    ).status,
    403
  );

  // Check suspended SECONDARY ADMIN already-issued JWT across all admin + donor/request routes -> all 403
  for (const adminEndpoint of [
    '/admin/overview',
    '/admin/users',
    '/admin/donors',
    '/admin/blood-banks',
    '/admin/requests',
    '/admin/reports',
    '/donors/me',
    '/auth/me',
  ]) {
    assert.equal(
      (await api(adminEndpoint, { token: secAdminToken })).status,
      403,
      `Expected suspended admin JWT to receive 403 on ${adminEndpoint}`
    );
  }
  assert.equal(
    (
      await api(`/admin/users/${donorId}/status`, {
        method: 'PATCH',
        token: secAdminToken,
        body: { accountStatus: 'ACTIVE' },
      })
    ).status,
    403
  );

  // Reactivate all 4 accounts and confirm the existing pre-issued JWTs recover authorized access while preserving RBAC
  for (const uid of [donorId, recipId, bankId, secAdminId]) {
    const res = await api(`/admin/users/${uid}/status`, {
      method: 'PATCH',
      token: primaryAdminToken,
      body: { accountStatus: 'ACTIVE' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.user.accountStatus, 'ACTIVE');
  }

  // Restored authorized endpoints succeed (200/201)
  assert.equal((await api('/auth/me', { token: donorToken })).status, 200);
  assert.equal((await api('/donors/me', { token: donorToken })).status, 200);
  assert.equal(
    (
      await api('/donors/me', {
        method: 'PUT',
        token: donorToken,
        body: {
          fullName: 'JWT Audit Donor',
          bloodGroup: 'O+',
          age: 25,
          weightKg: 62,
          city: 'Bengaluru',
          pinCode: '560001',
          availabilityStatus: 'AVAILABLE',
        },
      })
    ).status,
    200
  );
  assert.equal((await api('/requests', { token: recipToken })).status, 200);
  assert.equal(
    (
      await api(`/requests/${reqId}/status`, {
        method: 'PATCH',
        token: recipToken,
        body: { status: 'FULFILLED' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await api('/reports', {
        method: 'POST',
        token: recipToken,
        body: {
          targetType: 'REQUEST',
          targetId: reqId,
          reason: 'OTHER',
          details: 'Reactivated recipient report verification.',
        },
      })
    ).status,
    201
  );
  assert.equal((await api('/blood-banks/me', { token: bankToken })).status, 200);
  assert.equal((await api('/blood-banks/me/requests', { token: bankToken })).status, 200);
  assert.equal((await api('/admin/overview', { token: secAdminToken })).status, 200);
  assert.equal((await api('/admin/users', { token: secAdminToken })).status, 200);

  // RBAC cross-role denial remains enforced after reactivation
  assert.equal((await api('/admin/users', { token: donorToken })).status, 403);
  assert.equal((await api('/blood-banks/me', { token: donorToken })).status, 403);
  assert.equal((await api('/donors/me', { token: recipToken })).status, 403);
  assert.equal((await api('/blood-banks/me', { token: recipToken })).status, 403);
  assert.equal((await api('/donors/me', { token: bankToken })).status, 403);
  assert.equal((await api('/admin/overview', { token: bankToken })).status, 403);
});

test('Production security config: explicit CORS, no static JWT secret fallback in non-dev, and health DB connectivity check', async () => {
  // 1. Wildcards stripped and untrusted origins never reflected or wildcarded
  assert.deepEqual(parseAllowedOrigins('*', 'https://app.bloodbridge.org'), ['https://app.bloodbridge.org']);
  assert.deepEqual(
    parseAllowedOrigins('https://app.bloodbridge.org, *, https://admin.bloodbridge.org'),
    ['https://app.bloodbridge.org', 'https://admin.bloodbridge.org']
  );

  const evilOriginRes = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://attacker.example.com' },
  });
  assert.equal(evilOriginRes.status, 200);
  const acao = evilOriginRes.headers.get('access-control-allow-origin');
  assert.notEqual(acao, '*');
  assert.notEqual(acao, 'https://attacker.example.com');
  assert.equal(evilOriginRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(evilOriginRes.headers.get('x-content-type-options'), 'nosniff');
  assert.notEqual(resolveAllowedOrigin('https://attacker.example.com'), '*');

  // 2. Non-dev JWT secret validation rejects missing or weak placeholder secrets
  assert.throws(
    () => resolveLocalJwtSecret({ localMode: true, environment: 'prod', rawSecret: '' }),
    /LOCAL_JWT_SECRET/
  );
  assert.throws(
    () =>
      resolveLocalJwtSecret({
        localMode: true,
        environment: 'prod',
        rawSecret: 'bloodbridge-dev-only-key',
      }),
    /LOCAL_JWT_SECRET/
  );
  assert.throws(
    () =>
      resolveLocalJwtSecret({
        localMode: true,
        environment: 'staging',
        rawSecret: 'bloodbridge-local-dev-secret-change-in-env',
      }),
    /LOCAL_JWT_SECRET/
  );
  assert.equal(
    resolveLocalJwtSecret({
      localMode: true,
      environment: 'prod',
      rawSecret: 'a-very-long-random-production-secret-32chars!',
    }),
    'a-very-long-random-production-secret-32chars!'
  );
  // Cloud mode (LOCAL_MODE=false) disables local JWT secret entirely
  assert.equal(
    resolveLocalJwtSecret({ localMode: false, environment: 'prod', rawSecret: 'ignored' }),
    ''
  );
  // Dev mode without explicit env generates random non-static CSPRNG key
  const gen1 = resolveLocalJwtSecret({ localMode: true, environment: 'dev', rawSecret: '' });
  const gen2 = resolveLocalJwtSecret({ localMode: true, environment: 'dev', rawSecret: '' });
  assert.ok(gen1.length >= 64);
  assert.notEqual(gen1, 'bloodbridge-dev-only-key');
  assert.notEqual(gen1, gen2);

  // 3. Health check verifies database readiness and returns 503 if store is corrupted
  const okHealth = await api('/health');
  assert.equal(okHealth.status, 200);
  assert.equal(okHealth.data.checks?.database?.ok, true);
  assert.equal(typeof okHealth.data.checks?.database?.latencyMs, 'number');

  const originalDbContent = fs.readFileSync(tempDbPath, 'utf8');
  try {
    fs.writeFileSync(tempDbPath, '{corrupted json', 'utf8');
    const badHealth = await api('/health');
    assert.equal(badHealth.status, 503);
    assert.equal(badHealth.data.details?.status, 'degraded');
  } finally {
    fs.writeFileSync(tempDbPath, originalDbContent, 'utf8');
  }
});

test('Local simulator enforces payload size limits (413), method checks (405), and rate limiting (429)', async () => {
  const hardenedServer = createLocalServer({
    maxBodyBytes: 1024,
    rateLimit: { windowMs: 10_000, maxRequests: 3, authMaxRequests: 2 },
  });
  await new Promise((resolve) => hardenedServer.listen(0, '127.0.0.1', resolve));
  const { port } = hardenedServer.address();
  const hardenedUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unsupported HTTP method returns 405
    const methodRes = await fetch(`${hardenedUrl}/health`, { method: 'DELETE' });
    assert.equal(methodRes.status, 405);

    // 2. Oversized payload triggers 413 Payload Too Large
    const oversizedBody = JSON.stringify({ data: 'x'.repeat(2048) });
    const tooLargeRes = await fetch(`${hardenedUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedBody,
    });
    assert.equal(tooLargeRes.status, 413);

    // 3. Rate limiter enforces authMaxRequests (2) cleanly with 429 + Retry-After
    const auth2 = await fetch(`${hardenedUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@bloodbridge.org', password: 'WrongPassword1' }),
    });
    assert.equal(auth2.status, 401);

    const auth3 = await fetch(`${hardenedUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@bloodbridge.org', password: 'WrongPassword1' }),
    });
    assert.equal(auth3.status, 429);
    assert.ok(Number(auth3.headers.get('retry-after')) >= 1);

    // 4. General route bucket enforces maxRequests (3) while /health stays reachable
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(`${hardenedUrl}/donors/search`);
      assert.equal(r.status, 200);
    }
    const throttled = await fetch(`${hardenedUrl}/donors/search`);
    assert.equal(throttled.status, 429);

    const healthStillOk = await fetch(`${hardenedUrl}/health`);
    assert.equal(healthStillOk.status, 200);
  } finally {
    await new Promise((resolve) => hardenedServer.close(resolve));
  }
});

test('Email verification flow: unverified blocking, resend invalidates older token, expiry checks, strict 503, and offline local fallback', async () => {
  // 1. In strict mode (DISABLE_LOCAL_MAIL_FALLBACK=true), missing SMTP returns 503 and rolls back user
  const prevUser = process.env.SMTP_USER;
  const prevPass = process.env.SMTP_PASS;
  const prevDisableFallback = process.env.DISABLE_LOCAL_MAIL_FALLBACK;
  const prevForceOffline = process.env.FORCE_OFFLINE_LOCAL_MAIL;
  try {
    process.env.SMTP_USER = 'your-gmail-address';
    process.env.SMTP_PASS = 'your-16-character-app-password';
    process.env.DISABLE_LOCAL_MAIL_FALLBACK = 'true';

    const failPlaceholderForgot = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'donor@bloodbridge.org' },
    });
    assert.equal(failPlaceholderForgot.status, 503);
    assert.equal(failPlaceholderForgot.data.code, 'EMAIL_SERVICE_UNCONFIGURED');

    process.env.SMTP_USER = '';
    process.env.SMTP_PASS = '';

    const failReg = await api('/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Verify Flow Donor',
        email: 'verify.flow@bloodbridge.org',
        password: 'Password@123',
        role: 'donor',
      },
    });
    assert.equal(failReg.status, 503);
    assert.equal(failReg.data.code, 'EMAIL_SERVICE_UNCONFIGURED');

    const failForgot = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'donor@bloodbridge.org' },
    });
    assert.equal(failForgot.status, 503);

    const failResend = await api('/auth/resend-verification', {
      method: 'POST',
      body: { email: 'verify.flow@bloodbridge.org' },
    });
    assert.equal(failResend.status, 503);

    // 1b. With zero-config local dev fallback enabled when Ethereal is offline, Forgot Password returns directActionUrl for active user and stays neutral for unknown email
    delete process.env.DISABLE_LOCAL_MAIL_FALLBACK;
    process.env.FORCE_OFFLINE_LOCAL_MAIL = 'true';

    const localForgotOk = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'donor@bloodbridge.org' },
    });
    assert.equal(localForgotOk.status, 200);
    assert.ok(localForgotOk.data.directActionUrl?.includes('/reset-password?token='));

    const localForgotUnknown = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'missing.user@bloodbridge.org' },
    });
    assert.equal(localForgotUnknown.status, 200);
    assert.equal(localForgotUnknown.data.directActionUrl, undefined);
    assert.equal(localForgotUnknown.data.previewUrl, undefined);
  } finally {
    process.env.SMTP_USER = prevUser;
    process.env.SMTP_PASS = prevPass;
    if (prevDisableFallback === undefined) delete process.env.DISABLE_LOCAL_MAIL_FALLBACK;
    else process.env.DISABLE_LOCAL_MAIL_FALLBACK = prevDisableFallback;
    if (prevForceOffline === undefined) delete process.env.FORCE_OFFLINE_LOCAL_MAIL;
    else process.env.FORCE_OFFLINE_LOCAL_MAIL = prevForceOffline;
  }

  // 2. Retrying registration once explicit SMTP is configured succeeds cleanly and never exposes previewUrl/directActionUrl
  const beforeMails = capturedEmails.length;
  const regRes = await api('/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Verify Flow Donor',
      email: 'verify.flow@bloodbridge.org',
      password: 'Password@123',
      role: 'donor',
    },
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.data.needsVerification, true);
  assert.equal(regRes.data.token, undefined);
  assert.equal(regRes.data.previewUrl, undefined);
  assert.equal(regRes.data.directActionUrl, undefined);
  assert.equal(capturedEmails.length, beforeMails + 1);

  const token1 = extractTokenFromEmail(capturedEmails[0].data, '/verify-email');
  assert.ok(token1 && token1.length >= 64);

  // 3. Unverified user cannot log in or access protected routes (even with signed JWT)
  const unverifiedLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'verify.flow@bloodbridge.org', password: 'Password@123' },
  });
  assert.equal(unverifiedLogin.status, 403);
  assert.equal(unverifiedLogin.data.code, 'EMAIL_NOT_VERIFIED');

  const unverifiedJwt = signLocalJwt({
    userId: regRes.data.user.userId,
    email: 'verify.flow@bloodbridge.org',
    fullName: 'Verify Flow Donor',
    role: 'donor',
  });
  assert.equal((await api('/auth/me', { token: unverifiedJwt })).status, 403);
  assert.equal((await api('/donors/me', { token: unverifiedJwt })).status, 403);
  assert.equal((await api('/requests', { token: unverifiedJwt })).status, 403);

  // 4. Resend verification sends a fresh link via SMTP and invalidates token1
  const resendRes = await api('/auth/resend-verification', {
    method: 'POST',
    body: { email: 'verify.flow@bloodbridge.org' },
  });
  assert.equal(resendRes.status, 200);
  assert.equal(capturedEmails.length, beforeMails + 2);
  const token2 = extractTokenFromEmail(capturedEmails[0].data, '/verify-email');
  assert.ok(token2 && token2 !== token1);

  const oldTokenTry = await api(`/auth/verify-email?token=${encodeURIComponent(token1)}`);
  assert.equal(oldTokenTry.status, 400);

  // 5. Expired verification token rejected
  const dbBeforeExp = JSON.parse(fs.readFileSync(tempDbPath, 'utf8'));
  const latestRec = dbBeforeExp.emailVerifications[0];
  const savedExpires = latestRec.expiresAt;
  latestRec.expiresAt = new Date(Date.now() - 60_000).toISOString();
  fs.writeFileSync(tempDbPath, JSON.stringify(dbBeforeExp, null, 2));

  const expiredTry = await api(`/auth/verify-email?token=${encodeURIComponent(token2)}`);
  assert.equal(expiredTry.status, 400);

  // Restore valid expiry, verify email, confirm single-use & working login
  dbBeforeExp.emailVerifications[0].expiresAt = savedExpires;
  fs.writeFileSync(tempDbPath, JSON.stringify(dbBeforeExp, null, 2));

  const verifyOk = await api(`/auth/verify-email?token=${encodeURIComponent(token2)}`);
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.data.verified, true);

  const replayTry = await api(`/auth/verify-email?token=${encodeURIComponent(token2)}`);
  assert.equal(replayTry.status, 400);

  const verifiedLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'verify.flow@bloodbridge.org', password: 'Password@123' },
  });
  assert.equal(verifiedLogin.status, 200);
  assert.ok(verifiedLogin.data.token);

  // 6. Gmail App Password normalization strips formatting spaces while preserving non-Gmail passwords
  assert.equal(
    normalizeSmtpPassword('smtp.gmail.com', ' abcd efgh ijkl mnop '),
    'abcdefghijklmnop'
  );
  assert.equal(
    normalizeSmtpPassword('smtp.example.org', 'custom pass 123'),
    'custom pass 123'
  );
});

test('Admin email-settings endpoint enforces admin RBAC, verifies credentials without saving, strips passwords, and persists SMTP config across restarts', async () => {
  const donorLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'donor@bloodbridge.org', password: 'NewDonorPass9' },
  });
  assert.equal(donorLogin.status, 200);
  assert.equal((await api('/admin/email-settings', { token: donorLogin.data.token })).status, 403);
  assert.equal(
    (
      await api('/admin/email-settings/verify', {
        method: 'POST',
        token: donorLogin.data.token,
        body: { smtpUser: 'x@gmail.com', smtpPass: 'abcdefghijklmnop' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/admin/email-settings', {
        method: 'PUT',
        token: donorLogin.data.token,
        body: { smtpUser: 'x@gmail.com', smtpPass: 'abcdefghijklmnop' },
      })
    ).status,
    403
  );

  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  assert.equal(adminLogin.status, 200);

  const getRes = await api('/admin/email-settings', { token: adminLogin.data.token });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.data.settings.hasSmtpPass, true);
  assert.equal(getRes.data.settings.smtpPass, undefined);
  assert.equal(getRes.data.settings.pass, undefined);

  // Reject short Gmail App Password cleanly before touching network or .env
  const shortPassVerify = await api('/admin/email-settings/verify', {
    method: 'POST',
    token: adminLogin.data.token,
    body: {
      smtpHost: 'smtp.gmail.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: 'bad@gmail.com',
      smtpPass: 'shortpass',
    },
  });
  assert.equal(shortPassVerify.status, 400);

  // Verify endpoint checks SMTP handshake without sending test mail or writing temp .env
  const emailsBeforeVerify = capturedEmails.length;
  const verifyOk = await api('/admin/email-settings/verify', {
    method: 'POST',
    token: adminLogin.data.token,
    body: {
      smtpHost: '127.0.0.1',
      smtpPort,
      smtpSecure: false,
      smtpUser: 'mailer@bloodbridge.org',
      smtpPass: 'smtp-test-secret',
    },
  });
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.data.verified, true);
  assert.equal(capturedEmails.length, emailsBeforeVerify);
  assert.equal(fs.existsSync(tempEnvPath), false);

  // Save SMTP Configuration verifies credentials without sending test mail, writes tempEnvPath, and strips passwords
  const putRes = await api('/admin/email-settings', {
    method: 'PUT',
    token: adminLogin.data.token,
    body: {
      smtpHost: '127.0.0.1',
      smtpPort,
      smtpSecure: false,
      smtpUser: 'mailer@bloodbridge.org',
      smtpPass: 'smtp-test-secret',
    },
  });
  assert.equal(putRes.status, 200);
  assert.equal(putRes.data.settings.activeProvider, 'SMTP');
  assert.equal(putRes.data.settings.smtpPass, undefined);
  assert.equal(capturedEmails.length, emailsBeforeVerify);
  assert.ok(fs.existsSync(tempEnvPath));

  const envContent = fs.readFileSync(tempEnvPath, 'utf8');
  assert.match(envContent, /EMAIL_PROVIDER=smtp/);
  assert.match(envContent, /SMTP_HOST=127\.0\.0\.1/);
  assert.match(envContent, /SMTP_USER=mailer@bloodbridge\.org/);
  assert.match(envContent, /SMTP_PASS=smtp-test-secret/);

  // Simulate cold backend restart from persisted .env with blank inherited SMTP vars
  const cleanRestartEnv = { ...process.env, LOCAL_ENV_FILE: tempEnvPath };
  delete cleanRestartEnv.EMAIL_PROVIDER;
  delete cleanRestartEnv.SMTP_HOST;
  delete cleanRestartEnv.SMTP_PORT;
  delete cleanRestartEnv.SMTP_SECURE;
  delete cleanRestartEnv.SMTP_USER;
  delete cleanRestartEnv.SMTP_PASS;
  const coldCheckOut = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { getSafeEmailStatus } from './src/lib/mailer.mjs'; console.log(JSON.stringify(getSafeEmailStatus()));",
    ],
    {
      cwd: path.resolve(process.cwd()),
      env: cleanRestartEnv,
      encoding: 'utf8',
    }
  );
  const reloadedStatus = JSON.parse(coldCheckOut.trim());
  assert.equal(reloadedStatus.activeProvider, 'SMTP');
  assert.equal(reloadedStatus.smtpUser, 'mailer@bloodbridge.org');
  assert.equal(reloadedStatus.hasSmtpPass, true);
  assert.equal(reloadedStatus.smtpPass, undefined);
});

test('All notification flows dispatch through configured SMTP (blood requests, donor contact relay, blood bank status updates, and password reset confirmation)', async () => {
  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@bloodbridge.org', password: 'Admin@1234' },
  });
  assert.equal(adminLogin.status, 200);

  // 1. Verified donor eligible for O+ in Pune
  const donorAcct = await registerAndVerify({
    fullName: 'Pune Donor',
    email: 'smtp.donor@bloodbridge.org',
    password: 'Password@123',
    role: 'donor',
  });
  const donorProfileRes = await api('/donors/me', {
    method: 'PUT',
    token: donorAcct.token,
    body: {
      fullName: 'Pune Donor',
      bloodGroup: 'O+',
      age: 29,
      weightKg: 68,
      city: 'Pune',
      area: 'Shivajinagar',
      pinCode: '411005',
      availabilityStatus: 'AVAILABLE',
      contactPreference: 'email',
      consentToShareContact: false,
      notificationOptIn: true,
    },
  });
  assert.equal(donorProfileRes.status, 200);

  // 2. Verified Blood Bank in Pune
  const bankAcct = await registerAndVerify({
    fullName: 'Dr. Meera Joshi',
    email: 'smtp.bank@bloodbridge.org',
    password: 'Password@123',
    role: 'blood_bank',
    bloodBankName: 'Pune Red Cross Blood Centre',
    contactPersonName: 'Dr. Meera Joshi',
    phone: '9822011223',
    address: '12 MG Road',
    city: 'Pune',
    state: 'Maharashtra',
    location: 'Camp Area',
    pinCode: '411001',
  });
  const verifyBankRes = await api(`/admin/blood-banks/${bankAcct.user.userId}/verification`, {
    method: 'PATCH',
    token: adminLogin.data.token,
    body: { verificationStatus: 'VERIFIED' },
  });
  assert.equal(verifyBankRes.status, 200);

  // 3. Recipient submits blood request -> alerts donor, confirms requester, notifies blood bank
  const recipientAcct = await registerAndVerify({
    fullName: 'Ramesh Kulkarni',
    email: 'smtp.recipient@bloodbridge.org',
    password: 'Password@123',
    role: 'recipient',
  });

  const beforeReqCount = capturedEmails.length;
  const reqCreateRes = await api('/requests', {
    method: 'POST',
    token: recipientAcct.token,
    body: {
      patientName: 'Sita Kulkarni',
      bloodGroup: 'O+',
      unitsNeeded: 1,
      urgency: 'CRITICAL',
      hospitalName: 'Pune Civil Hospital',
      city: 'Pune',
      pinCode: '411001',
      requiredDate: '2026-12-28',
      contactName: 'Ramesh Kulkarni',
      contactPhone: '9876500112',
      targetBloodBankId: bankAcct.user.userId,
    },
  });
  assert.equal(reqCreateRes.status, 201);
  const createdReqId = reqCreateRes.data.request.requestId;

  const newReqEmails = capturedEmails.slice(0, capturedEmails.length - beforeReqCount);
  const recipientsNotified = newReqEmails.flatMap((m) => m.to);
  assert.ok(recipientsNotified.includes('smtp.donor@bloodbridge.org'));
  assert.ok(recipientsNotified.includes('smtp.recipient@bloodbridge.org'));
  assert.ok(recipientsNotified.includes('smtp.bank@bloodbridge.org'));

  const overviewAfterReq = await api('/admin/overview', { token: adminLogin.data.token });
  const reqNotification = overviewAfterReq.data.recentNotifications.find(
    (n) => n.requestId === createdReqId && n.donorId === donorAcct.user.userId
  );
  assert.ok(reqNotification);
  assert.equal(reqNotification.channel, 'SMTP_EMAIL');
  assert.equal(reqNotification.status, 'SENT');

  // 4. Donor consent contact request sends email to donor
  const beforeContactCount = capturedEmails.length;
  const contactRes = await api(`/donors/${donorAcct.user.userId}/contact-request`, {
    method: 'POST',
    token: recipientAcct.token,
    body: {
      hospitalName: 'Pune Civil Hospital',
      message: 'Urgent O+ blood needed at Ward 4 today.',
    },
  });
  assert.equal(contactRes.status, 200);
  assert.equal(capturedEmails.length, beforeContactCount + 1);
  assert.ok(capturedEmails[0].to.includes('smtp.donor@bloodbridge.org'));
  assert.match(decodeMimeBody(capturedEmails[0].data), /BloodBridge Contact Request/);

  // 5. Blood bank status update sends email notification to requester
  const beforeBankUpdCount = capturedEmails.length;
  const bankUpdRes = await api(`/blood-banks/me/requests/${createdReqId}/status`, {
    method: 'PATCH',
    token: bankAcct.token,
    body: { status: 'RESERVED', note: '1 O+ unit reserved at Pune Red Cross' },
  });
  assert.equal(bankUpdRes.status, 200);
  assert.equal(capturedEmails.length, beforeBankUpdCount + 1);
  assert.ok(capturedEmails[0].to.includes('smtp.recipient@bloodbridge.org'));
  assert.match(decodeMimeBody(capturedEmails[0].data), /RESERVED/);

  // 6. Password reset sends reset link AND password change confirmation email via SMTP
  const beforeForgotCount = capturedEmails.length;
  const forgotRes = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: 'smtp.recipient@bloodbridge.org' },
  });
  assert.equal(forgotRes.status, 200);
  assert.equal(forgotRes.data.previewUrl, undefined);
  assert.equal(forgotRes.data.directActionUrl, undefined);
  assert.equal(capturedEmails.length, beforeForgotCount + 1);
  assert.match(decodeMimeBody(capturedEmails[0].data), /target="_blank" rel="noopener noreferrer"/);
  const resetToken = extractTokenFromEmail(capturedEmails[0].data, '/reset-password');
  assert.ok(resetToken && resetToken.length >= 64);

  const resetRes = await api('/auth/reset-password', {
    method: 'POST',
    body: {
      token: resetToken,
      newPassword: 'UpdatedPass@123',
      confirmPassword: 'UpdatedPass@123',
    },
  });
  assert.equal(resetRes.status, 200);
  assert.equal(capturedEmails.length, beforeForgotCount + 2);
  assert.ok(capturedEmails[0].to.includes('smtp.recipient@bloodbridge.org'));
  assert.match(decodeMimeBody(capturedEmails[0].data), /Your BloodBridge password was updated/);
});

test('Dedicated BloodBridge domain sender (EMAIL_FROM / SMTP_FROM) works across SMTP relay and Resend API without code changes', async () => {
  const prevEnv = {
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    EMAIL_FROM: process.env.EMAIL_FROM,
    SMTP_FROM: process.env.SMTP_FROM,
    SMTP_USER: process.env.SMTP_USER,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_API_URL: process.env.RESEND_API_URL,
  };

  const capturedApiCalls = [];
  const resendMockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      capturedApiCalls.push({
        authorization: req.headers.authorization || '',
        payload: JSON.parse(body || '{}'),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'resend-msg-101' }));
    });
  });
  await new Promise((resolve) => resendMockServer.listen(0, '127.0.0.1', resolve));
  const resendPort = resendMockServer.address().port;

  try {
    // 1. SMTP relay uses configured dedicated BloodBridge domain sender rather than relay login ID
    process.env.EMAIL_PROVIDER = 'smtp';
    process.env.SMTP_USER = 'relay-login@provider.example';
    process.env.EMAIL_FROM = 'BloodBridge <noreply@bloodbridge.in>';
    process.env.SMTP_FROM = 'BloodBridge <noreply@bloodbridge.in>';

    const beforeDefault = capturedEmails.length;
    const forgot1 = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'smtp.recipient@bloodbridge.org' },
    });
    assert.equal(forgot1.status, 200);
    assert.equal(capturedEmails.length, beforeDefault + 1);
    const mime1 = decodeMimeBody(capturedEmails[0].data);
    assert.match(mime1, /From:\s*BloodBridge <noreply@bloodbridge\.in>/);
    assert.doesNotMatch(mime1, /relay-login@provider\.example/);

    // 2. Changing EMAIL_FROM changes sender address dynamically without touching code
    process.env.EMAIL_FROM = 'BloodBridge <support@bloodbridge.in>';
    const forgot2 = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'smtp.recipient@bloodbridge.org' },
    });
    assert.equal(forgot2.status, 200);
    assert.equal(capturedEmails.length, beforeDefault + 2);
    assert.match(
      decodeMimeBody(capturedEmails[0].data),
      /From:\s*BloodBridge <support@bloodbridge\.in>/
    );

    // 3. Placeholder RESEND_API_KEY fails closed cleanly with 503 identifying missing verified Resend key
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.EMAIL_FROM = 'BloodBridge <noreply@bloodbridge.in>';
    process.env.RESEND_API_KEY = 'YOUR_VERIFIED_RESEND_API_KEY';
    process.env.DISABLE_LOCAL_MAIL_FALLBACK = 'true';

    const resendPlaceholderRes = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'smtp.recipient@bloodbridge.org' },
    });
    assert.equal(resendPlaceholderRes.status, 503);
    assert.equal(resendPlaceholderRes.data.code, 'EMAIL_SERVICE_UNCONFIGURED');
    assert.match(resendPlaceholderRes.data.error, /RESEND_API_KEY/);

    // 4. Verified Resend API key executes complete 10-step Register -> Forgot -> Resend Email -> Reset Link -> Reset -> Single-Use -> Login flow
    process.env.RESEND_API_KEY = 're_test_api_secret_123';
    process.env.RESEND_API_URL = `http://127.0.0.1:${resendPort}/emails`;

    const resendUserReg = await api('/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Resend Flow User',
        email: 'resend.flow@bloodbridge.org',
        password: 'InitialResend@1',
        role: 'recipient',
      },
    });
    assert.equal(resendUserReg.status, 201);
    const verifyTok = extractTokenFromEmail(
      capturedApiCalls[0].payload.text,
      '/verify-email'
    );
    assert.ok(verifyTok);
    assert.equal((await api(`/auth/verify-email?token=${encodeURIComponent(verifyTok)}`)).status, 200);

    const apiCallsBeforeForgot = capturedApiCalls.length;
    const forgot3 = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'resend.flow@bloodbridge.org' },
    });
    assert.equal(forgot3.status, 200);
    assert.equal(forgot3.data.previewUrl, undefined);
    assert.equal(forgot3.data.directActionUrl, undefined);
    assert.equal(capturedApiCalls.length, apiCallsBeforeForgot + 1);

    const resetEmailCall = capturedApiCalls[capturedApiCalls.length - 1];
    assert.equal(resetEmailCall.authorization, 'Bearer re_test_api_secret_123');
    assert.equal(resetEmailCall.payload.from, 'BloodBridge <noreply@bloodbridge.in>');
    assert.deepEqual(resetEmailCall.payload.to, ['resend.flow@bloodbridge.org']);
    assert.doesNotMatch(resetEmailCall.payload.html, /InitialResend@1/);
    assert.doesNotMatch(resetEmailCall.payload.html, /re_test_api_secret_123/);

    const apiResetToken = extractTokenFromEmail(resetEmailCall.payload.text, '/reset-password');
    assert.ok(apiResetToken && apiResetToken.length >= 64);

    assert.equal(
      (await api(`/auth/reset-password/validate?token=${encodeURIComponent(apiResetToken)}`)).status,
      200
    );

    const resetViaApiToken = await api('/auth/reset-password', {
      method: 'POST',
      body: {
        token: apiResetToken,
        newPassword: 'DomainSenderPass@9',
        confirmPassword: 'DomainSenderPass@9',
      },
    });
    assert.equal(resetViaApiToken.status, 200);
    assert.match(resetViaApiToken.data.message, /Password Reset Successful/);
    assert.equal(capturedApiCalls.length, apiCallsBeforeForgot + 2);
    assert.equal(
      capturedApiCalls[capturedApiCalls.length - 1].payload.from,
      'BloodBridge <noreply@bloodbridge.in>'
    );

    // Token invalidated after single use; old password fails; new password logs in cleanly
    assert.equal(
      (await api(`/auth/reset-password/validate?token=${encodeURIComponent(apiResetToken)}`)).status,
      400
    );
    assert.equal(
      (
        await api('/auth/login', {
          method: 'POST',
          body: { email: 'resend.flow@bloodbridge.org', password: 'InitialResend@1' },
        })
      ).status,
      401
    );
    const loginNewRes = await api('/auth/login', {
      method: 'POST',
      body: { email: 'resend.flow@bloodbridge.org', password: 'DomainSenderPass@9' },
    });
    assert.equal(loginNewRes.status, 200);
    assert.equal((await api('/auth/me', { token: loginNewRes.data.token })).status, 200);

    // 5. Unreachable Resend API fails honestly with 502 instead of faking success
    process.env.RESEND_API_URL = 'http://127.0.0.1:1/emails';
    const failNet = await api('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'resend.flow@bloodbridge.org' },
    });
    assert.equal(failNet.status, 502);
    assert.equal(failNet.data.code, 'EMAIL_DELIVERY_FAILED');
  } finally {
    delete process.env.DISABLE_LOCAL_MAIL_FALLBACK;
    await new Promise((resolve) => resendMockServer.close(resolve));
    for (const [key, val] of Object.entries(prevEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
});

test('Production deployment config: public HTTPS reset links, multi-origin CORS matching, spoofed origin resistance, and Resend reset workflow', async () => {
  const { resolveFrontendUrlFromEnv } = await import('../src/lib/config.mjs');
  assert.equal(
    resolveFrontendUrlFromEnv('', 'https://app.bloodbridge.example,https://www.bloodbridge.example'),
    'https://app.bloodbridge.example'
  );
  assert.equal(
    resolveFrontendUrlFromEnv('https://bloodbridge.example/', 'https://other.example'),
    'https://bloodbridge.example'
  );

  const prevEnv = {
    FRONTEND_BASE_URL: process.env.FRONTEND_BASE_URL,
    ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN,
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    EMAIL_FROM: process.env.EMAIL_FROM,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_API_URL: process.env.RESEND_API_URL,
    DISABLE_LOCAL_MAIL_FALLBACK: process.env.DISABLE_LOCAL_MAIL_FALLBACK,
  };

  const sentRequests = [];
  const prodResendServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c.toString('utf8');
    });
    req.on('end', () => {
      sentRequests.push(JSON.parse(body || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'prod-resend-001' }));
    });
  });
  await new Promise((resolve) => prodResendServer.listen(0, '127.0.0.1', resolve));
  const prodPort = prodResendServer.address().port;

  try {
    process.env.FRONTEND_BASE_URL = 'https://app.bloodbridge.example';
    process.env.ALLOWED_ORIGIN =
      'https://app.bloodbridge.example,https://www.bloodbridge.example';
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.EMAIL_FROM = 'BloodBridge <noreply@bloodbridge.example>';
    process.env.RESEND_API_KEY = 're_prod_test_secret_456';
    process.env.RESEND_API_URL = `http://127.0.0.1:${prodPort}/emails`;
    process.env.DISABLE_LOCAL_MAIL_FALLBACK = 'true';

    // 1. Secondary production origin matches CORS and embeds https://www.bloodbridge.example reset URL (never localhost)
    const multiOriginRes = await fetch(`${baseUrl}/auth/forgot-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://www.bloodbridge.example',
      },
      body: JSON.stringify({ email: 'resend.flow@bloodbridge.org' }),
    });
    assert.equal(multiOriginRes.status, 200);
    assert.equal(
      multiOriginRes.headers.get('access-control-allow-origin'),
      'https://www.bloodbridge.example'
    );
    assert.equal(sentRequests.length, 1);
    assert.match(
      sentRequests[0].text,
      /https:\/\/www\.bloodbridge\.example\/reset-password\?token=[a-f0-9]{64}/
    );
    assert.doesNotMatch(sentRequests[0].text, /localhost/i);

    // 2. Spoofed evil origin cannot poison reset email link or CORS allow-origin header
    const spoofedRes = await fetch(`${baseUrl}/auth/forgot-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil-phishing.example',
      },
      body: JSON.stringify({ email: 'resend.flow@bloodbridge.org' }),
    });
    assert.equal(spoofedRes.status, 200);
    assert.equal(
      spoofedRes.headers.get('access-control-allow-origin'),
      'https://app.bloodbridge.example'
    );
    assert.equal(sentRequests.length, 2);
    assert.match(
      sentRequests[1].text,
      /https:\/\/app\.bloodbridge\.example\/reset-password\?token=[a-f0-9]{64}/
    );
    assert.doesNotMatch(sentRequests[1].text, /evil-phishing/i);

    const token = extractTokenFromEmail(sentRequests[1].text, '/reset-password');
    assert.ok(token && token.length >= 64);

    // 3. Complete reset & login end-to-end under production configuration
    assert.equal(
      (await api(`/auth/reset-password/validate?token=${encodeURIComponent(token)}`)).status,
      200
    );
    const resetDone = await api('/auth/reset-password', {
      method: 'POST',
      body: {
        token,
        newPassword: 'ProdFinalPass@2026',
        confirmPassword: 'ProdFinalPass@2026',
      },
    });
    assert.equal(resetDone.status, 200);
    assert.match(resetDone.data.message, /Password Reset Successful/);

    // Token invalidated after single use
    assert.equal(
      (await api(`/auth/reset-password/validate?token=${encodeURIComponent(token)}`)).status,
      400
    );

    const prodLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: 'resend.flow@bloodbridge.org', password: 'ProdFinalPass@2026' },
    });
    assert.equal(prodLogin.status, 200);
  } finally {
    await new Promise((resolve) => prodResendServer.close(resolve));
    for (const [key, val] of Object.entries(prevEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
});
