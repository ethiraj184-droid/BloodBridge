import crypto from 'node:crypto';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from './config.mjs';

const ALLOWED_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg']);
const MAX_BYTES = 2 * 1024 * 1024; // 2 MB limit to keep S3 Free Tier safe

let s3Client = null;
function getS3Client() {
  if (!s3Client) {
    s3Client = new S3Client({ region: config.awsRegion });
  }
  return s3Client;
}

export async function createDonorDocumentUploadUrl({ userId, fileName, contentType, fileSize }) {
  if (!ALLOWED_TYPES.has(contentType)) {
    throw Object.assign(new Error('Only PDF, PNG, or JPEG verification files are allowed.'), {
      statusCode: 400,
    });
  }
  if (Number(fileSize) > MAX_BYTES) {
    throw Object.assign(new Error('File size must be 2 MB or smaller.'), { statusCode: 400 });
  }

  const safeName = String(fileName || 'document.pdf')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
  const key = `donors/${userId}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`;

  if (config.localMode || !config.documentsBucket) {
    return {
      mode: 'local',
      key,
      uploadUrl: `local-s3://${key}`,
      expiresInSeconds: 300,
    };
  }

  const command = new PutObjectCommand({
    Bucket: config.documentsBucket,
    Key: key,
    ContentType: contentType,
  });

  const uploadUrl = await getSignedUrl(getS3Client(), command, { expiresIn: 300 });
  return {
    mode: 's3',
    key,
    uploadUrl,
    expiresInSeconds: 300,
  };
}
