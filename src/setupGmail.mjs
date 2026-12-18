import {
  applyGmailSmtpConfig,
  normalizeSmtpPassword,
  verifyAndSendSmtpTest,
} from './lib/mailer.mjs';
import { config } from './lib/config.mjs';

function promptLine(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setEncoding('utf8');
    stdin.resume();

    if (!hidden || !stdin.isTTY) {
      stdin.once('data', (data) => {
        stdin.pause();
        resolve(String(data || '').trim());
      });
      return;
    }

    let value = '';
    stdin.setRawMode(true);
    const onData = (char) => {
      for (const ch of char) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value.trim());
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.exit(1);
        }
        if (ch === '\b' || ch === '\u007f') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else {
          value += ch;
          process.stdout.write('*');
        }
      }
    };
    stdin.on('data', onData);
  });
}

console.log('\n=== BloodBridge Gmail SMTP + App Password Setup ===\n');
console.log('Prerequisite: Enable 2-Step Verification on Google Account, then generate a 16-char App Password at:');
console.log('https://myaccount.google.com/apppasswords\n');

const gmailAddress = (await promptLine('1. Enter your Gmail address: ')).toLowerCase();
const rawAppPassword = await promptLine(
  '2. Paste your 16-character Google App Password (hidden): ',
  { hidden: true }
);
const cleanPassword = normalizeSmtpPassword('smtp.gmail.com', rawAppPassword);

if (!gmailAddress.includes('@')) {
  console.error('\nInvalid Gmail address.');
  process.exit(1);
}
if (cleanPassword.length < 16) {
  console.error('\nGoogle App Passwords must be 16 characters long.');
  process.exit(1);
}

const testRecipientInput = await promptLine(
  `3. Enter a recipient email for a live test (press Enter to use ${gmailAddress}): `
);
const testRecipient = (testRecipientInput || gmailAddress).toLowerCase();

console.log('\nVerifying Gmail SMTP credentials via smtp.gmail.com:587...');

try {
  const result = await verifyAndSendSmtpTest({
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    user: gmailAddress,
    pass: cleanPassword,
    toEmail: testRecipient,
  });

  applyGmailSmtpConfig({
    smtpUser: gmailAddress,
    smtpPass: cleanPassword,
  });

  console.log(`\n[OK] Verified and saved credentials to ${config.envFile}`);
  console.log(`[OK] Test email delivered to ${testRecipient} (messageId: ${result.messageId})`);
  console.log('\nNext step: Restart the BloodBridge backend server (`npm.cmd run dev` inside `backend/`) to activate Gmail delivery.');
} catch (err) {
  console.error('\n[FAILED] Could not authenticate or send via Gmail SMTP:', err.message);
  console.error('Make sure 2-Step Verification is enabled and you entered an App Password (not your regular Gmail password).');
  process.exit(1);
}
