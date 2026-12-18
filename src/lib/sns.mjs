import crypto from 'node:crypto';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { config } from './config.mjs';
import { db } from './db.mjs';
import { logEvent } from './logger.mjs';
import { isConfiguredRealSmtp, sendNotificationEmail } from './mailer.mjs';

let snsClient = null;
function getSnsClient() {
  if (!snsClient) {
    snsClient = new SNSClient({ region: config.awsRegion });
  }
  return snsClient;
}

/**
 * Publishes an alert for a matching blood request via Amazon SNS.
 * Handles AWS SNS SMS Sandbox limitations safely without leaking donor PII.
 */
export async function dispatchMatchingDonorAlerts(requestRecord, matchingDonors) {
  const createdAt = new Date().toISOString();
  const messageSummary = `Urgent ${requestRecord.bloodGroup} (${requestRecord.unitsNeeded} unit) needed at ${requestRecord.hospitalName}, ${requestRecord.city} (${requestRecord.pinCode}) by ${requestRecord.requiredDate}.`;

  let sentCount = 0;
  let sandboxSkippedCount = 0;

  // 1. Publish a privacy-safe topic broadcast (Email/HTTPS subscribers, Always Free Tier)
  if (matchingDonors.length > 0) {
    let topicMessageId = `local-sns-${crypto.randomUUID().slice(0, 8)}`;
    let topicStatus = 'SENT';
    let errorReason = '';

    if (!config.localMode && config.snsTopicArn) {
      try {
        const res = await getSnsClient().send(
          new PublishCommand({
            TopicArn: config.snsTopicArn,
            Subject: `BloodBridge ${requestRecord.urgency} Alert: ${requestRecord.bloodGroup} in ${requestRecord.city}`,
            Message: `${messageSummary}\n\nRespond via BloodBridge Donor Dashboard. Coordinator: ${requestRecord.contactName}.`,
            MessageAttributes: {
              bloodGroup: { DataType: 'String', StringValue: requestRecord.bloodGroup },
              city: { DataType: 'String', StringValue: requestRecord.city },
            },
          })
        );
        topicMessageId = res.MessageId || topicMessageId;
      } catch (err) {
        topicStatus = 'FAILED';
        errorReason = err.message;
        logEvent('ERROR', 'SNS_TOPIC_PUBLISH_FAILED', { requestId: requestRecord.requestId });
      }
    }

    if (topicStatus === 'SENT') sentCount += 1;

    await db.putNotification({
      notificationId: `ntf-${crypto.randomUUID().slice(0, 8)}`,
      requestId: requestRecord.requestId,
      donorId: `TOPIC_MATCH_${matchingDonors.length}`,
      donorCity: requestRecord.city,
      channel: 'SNS_TOPIC',
      status: topicStatus,
      snsMessageId: topicMessageId,
      messageSummary,
      errorReason,
      createdAt,
    });
  }

  // 2. Per-donor notification records (respecting opt-in & SNS SMS sandbox limits)
  for (const donor of matchingDonors) {
    if (!donor.notificationOptIn) continue;

    if (donor.contactPreference === 'phone' && donor.phonePrivate) {
      let smsStatus = 'SENT';
      let smsMessageId = `local-sms-${crypto.randomUUID().slice(0, 8)}`;
      let errorReason = '';

      if (!config.localMode) {
        try {
          const smsRes = await getSnsClient().send(
            new PublishCommand({
              PhoneNumber: donor.phonePrivate,
              Message: `BloodBridge: ${requestRecord.bloodGroup} needed at ${requestRecord.hospitalName}, ${requestRecord.city} (${requestRecord.pinCode}).`,
            })
          );
          smsMessageId = smsRes.MessageId || smsMessageId;
        } catch (err) {
          // AWS SNS SMS Sandbox rejects unverified destination phone numbers
          const msg = String(err.message || '');
          if (msg.toLowerCase().includes('sandbox') || msg.toLowerCase().includes('verified')) {
            smsStatus = 'SANDBOX_SKIPPED';
            errorReason = 'Destination phone not verified in AWS SNS SMS Sandbox.';
            sandboxSkippedCount += 1;
          } else {
            smsStatus = 'FAILED';
            errorReason = msg;
          }
        }
      } else if (config.snsSmsSandbox) {
        smsStatus = 'SANDBOX_SKIPPED';
        errorReason = 'Simulated SNS SMS Sandbox: only verified sandbox numbers receive direct SMS.';
        sandboxSkippedCount += 1;
      }

      if (smsStatus === 'SENT') sentCount += 1;

      await db.putNotification({
        notificationId: `ntf-${crypto.randomUUID().slice(0, 8)}`,
        requestId: requestRecord.requestId,
        donorId: donor.donorId,
        donorCity: donor.city,
        channel: 'SNS_SMS_SANDBOX',
        status: smsStatus,
        snsMessageId: smsMessageId,
        messageSummary,
        errorReason,
        createdAt,
      });
    } else {
      let channel = 'SNS_EMAIL';
      let status = 'SENT';
      let snsMessageId = `sns-relay-${crypto.randomUUID().slice(0, 8)}`;
      let errorReason = '';

      if (donor.emailPrivate && donor.notificationOptIn !== false && isConfiguredRealSmtp()) {
        try {
          const mailRes = await sendNotificationEmail({
            toEmail: donor.emailPrivate,
            subject: `BloodBridge Urgent Alert: ${requestRecord.bloodGroup} Needed in ${requestRecord.city}`,
            text: [
              `Hello ${donor.fullName || 'Voluntary Donor'},`,
              '',
              messageSummary,
              `Urgency: ${requestRecord.urgency || 'URGENT'}`,
              `Units Needed: ${requestRecord.unitsNeeded}`,
              '',
              'Sign in to your BloodBridge Donor Dashboard to review and respond if you are available to help.',
            ].join('\n'),
          });
          if (mailRes.delivered) {
            channel = mailRes.channel === 'RESEND_API' ? 'RESEND_EMAIL' : 'SMTP_EMAIL';
            if (mailRes.messageId) snsMessageId = mailRes.messageId;
          }
        } catch (err) {
          status = 'FAILED';
          errorReason = String(err?.message || 'Donor email alert delivery failed.');
        }
      }

      if (status === 'SENT') sentCount += 1;
      await db.putNotification({
        notificationId: `ntf-${crypto.randomUUID().slice(0, 8)}`,
        requestId: requestRecord.requestId,
        donorId: donor.donorId,
        donorCity: donor.city,
        channel,
        status,
        snsMessageId,
        messageSummary,
        errorReason,
        createdAt,
      });
    }
  }

  // Send real SMTP email confirmation to requester and targeted blood bank (non-fatal)
  if (isConfiguredRealSmtp()) {
    try {
      const requesterUser = requestRecord.recipientId
        ? await db.getUserById(requestRecord.recipientId)
        : null;
      if (requesterUser?.email) {
        await sendNotificationEmail({
          toEmail: requesterUser.email,
          subject: `BloodBridge Request Registered: ${requestRecord.bloodGroup} (${requestRecord.hospitalName})`,
          text: [
            `Hello ${requesterUser.fullName || 'BloodBridge User'},`,
            '',
            `Your blood request (${requestRecord.requestId}) for ${requestRecord.bloodGroup} (${requestRecord.unitsNeeded} unit) at ${requestRecord.hospitalName}, ${requestRecord.city} (${requestRecord.pinCode}) has been recorded.`,
            `Matching available donors alerted: ${matchingDonors.length}.`,
            `Required by: ${requestRecord.requiredDate}.`,
          ].join('\n'),
        });
      }

      if (requestRecord.targetBloodBankId) {
        const targetBank = await db.getBloodBankById(requestRecord.targetBloodBankId);
        if (targetBank?.email) {
          await sendNotificationEmail({
            toEmail: targetBank.email,
            subject: `New Blood Request Assigned: ${requestRecord.bloodGroup} (${requestRecord.hospitalName})`,
            text: [
              `Hello ${targetBank.contactPersonName || targetBank.bloodBankName},`,
              '',
              `A recipient submitted blood request ${requestRecord.requestId} to ${targetBank.bloodBankName}:`,
              messageSummary,
              '',
              'Sign in to your BloodBridge Blood Bank Dashboard to accept, reserve, or update this request.',
            ].join('\n'),
          });
        }
      }
    } catch (mailErr) {
      logEvent('WARN', 'REQUEST_CONFIRMATION_EMAIL_FAILED', {
        requestId: requestRecord.requestId,
        code: mailErr?.code || 'EMAIL_ERR',
      });
    }
  }

  logEvent('INFO', 'SNS_ALERTS_DISPATCHED', {
    requestId: requestRecord.requestId,
    matchedDonors: matchingDonors.length,
    sentCount,
    sandboxSkippedCount,
  });

  return {
    matchedDonors: matchingDonors.length,
    sentCount,
    sandboxSkippedCount,
    summary:
      matchingDonors.length === 0
        ? 'No immediate matching donors; request saved for monitoring.'
        : `Dispatched ${sentCount} alert(s)${
            sandboxSkippedCount > 0 ? ` (${sandboxSkippedCount} SMS skipped due to SNS Sandbox)` : ''
          }.`,
  };
}
