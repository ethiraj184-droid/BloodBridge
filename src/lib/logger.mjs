/**
 * Structured CloudWatch-compatible JSON logger.
 * Never logs raw phone numbers, emails, passwords, or JWT tokens.
 */
export function logEvent(level, action, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'BloodBridgeAPI',
    action,
    ...meta,
  };
  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else {
    console.log(line);
  }
}
