# BloodBridge — Architecture, AWS Services, Database Design & Security Guide

## 1. Backend Language Choice: Node.js 20.x vs Python

**Chosen Runtime:** **Node.js 20.x (JavaScript ESM)**

Why Node.js is ideal for BloodBridge:
1. **Single-Language Full Stack:** The frontend uses React (JavaScript) and the backend AWS Lambda functions also use JavaScript. Beginners only need to master one language, one validation paradigm, and one JSON serialization model.
2. **Fast Cold Starts & Low Memory Footprint:** Node.js 20 on AWS Lambda starts quickly at 256 MB memory, keeping compute usage well inside the AWS Always Free Tier (400,000 GB-seconds/month).
3. **Modular AWS SDK v3:** `@aws-sdk/client-dynamodb`, `@aws-sdk/client-sns`, and `@aws-sdk/client-s3` are tree-shakeable and lightweight.
4. **Seamless Local Parity:** The exact same Lambda handler functions (`src/handlers/*.mjs`) run both behind Amazon API Gateway in AWS and behind our local HTTP server (`src/localServer.mjs`) on your laptop.

---

## 2. System Architecture

```text
+-------------------------------------------------------------------+
|                        React.js Frontend                          |
|   (Home, Auth, Donor Dashboard, Search, Blood Request, Admin)     |
+---------------------------------+---------------------------------+
                                  | Hosted via CI/CD
                                  v
+-------------------------------------------------------------------+
|                           AWS Amplify                             |
|       Global CDN, HTTPS, Branch Previews, Environment Vars        |
+---------------------------------+---------------------------------+
                                  | Auth (JWT)          | HTTPS REST
                                  v                     v
+-------------------------+       +---------------------------------+
|     Amazon Cognito      |------>|       Amazon API Gateway        |
|  User Pool & RBAC Groups| JWT   |    HTTP API + JWT Authorizer    |
| (Donors/Recipients/Admin)       +----------------+----------------+
+-------------------------+                        | Triggers
                                                   v
                                  +---------------------------------+
                                  |           AWS Lambda            |
                                  |   Node.js 20.x REST Handlers    |
                                  +---+------------+------------+---+
                                      |            |            |
                +---------------------+            |            +--------------------+
                v                                  v                                 v
+-------------------------------+  +-------------------------------+  +------------------------------+
|        Amazon DynamoDB        |  |          Amazon SNS           |  |          Amazon S3           |
| Users, Donors, BloodRequests, |  |   Topic + SMS/Email Alerts    |  | Private Donor Verification   |
|    Notifications, Reports     |  | (with Sandbox Compliance)     |  |  Docs via Pre-Signed URLs    |
+-------------------------------+  +-------------------------------+  +------------------------------+
                                                   |
                                                   v
                                  +---------------------------------+
                                  |       Amazon CloudWatch         |
                                  | Structured Logs & Error Alarms  |
                                  +---------------------------------+
```

---

## 3. Purpose of Every AWS Resource & Free Tier Notes

| AWS Resource | Purpose in BloodBridge | AWS Free Tier Allowance | Potential Charges to Watch Out For |
|---|---|---|---|
| **AWS Amplify** | Hosts the React SPA over HTTPS with automatic Git-based CI/CD (`amplify.yml`). | 1,000 build minutes/mo, 5 GB stored, 15 GB served/mo (12 months). | Excess bandwidth beyond 15 GB/month or build minutes > 1,000/month. |
| **Amazon Cognito** | Handles user sign-up, login, email verification, JWT tokens, and RBAC groups (`Donors`, `Recipients`, `Admins`). | 50,000 Monthly Active Users (MAUs) Always Free (Essentials/Lite tier). | SMS MFA costs per SMS; use Email verification to stay free. |
| **Amazon API Gateway (HTTP API)** | Exposes REST endpoints (`/donors/search`, `/requests`, `/admin/*`), enforces CORS and Cognito JWT verification before Lambda runs. | 1 million HTTP API calls/month (12 months). | HTTP API is ~70% cheaper than REST API after Free Tier ($1.00 per million requests). |
| **AWS Lambda** | Runs serverless backend logic without managing servers. | 1M requests + 400,000 GB-seconds compute/month (Always Free). | Long-running functions or high memory settings; keep timeout at 15s and 256 MB. |
| **Amazon DynamoDB** | NoSQL storage for Users, Donors, BloodRequests, Notifications, and Reports. | 25 GB storage + 25 WCU + 25 RCU (Always Free). | Keep total provisioned RCU/WCU across tables <= 25 or delete dev tables when unused. |
| **Amazon SNS** | Broadcasts matching blood request notifications to eligible donors via Topic/Email/SMS. | 1M publishes + 1,000 email deliveries/month (Always Free). | **SMS charges per message** (varies by country, e.g., $0.00645+ US / higher internationally). |
| **Amazon S3** | Stores optional donor ID/eligibility certificates privately using time-limited Pre-Signed URLs. | 5 GB storage, 20,000 GET, 2,000 PUT/month (12 months). | Public buckets or large uncleaned uploads; we enforce Block Public Access + 2 MB limit. |
| **Amazon CloudWatch** | Captures API Gateway access logs, Lambda structured JSON logs, and error alarms. | 5 GB log ingestion + 10 alarms/metrics (Always Free). | Infinite log retention; we set 14-day retention in `template.yaml`. |

---

## 4. DynamoDB Database Design

### Table 1: `BloodBridge-Users`
- **Primary Key:** `userId` (String, Partition Key — matches Cognito `sub`)
- **GSI:** `EmailIndex` (`email` HASH)
- **Attributes:** `email`, `fullName`, `role` (`donor` | `recipient` | `blood_bank` | `admin`), `accountStatus` (`ACTIVE` | `FLAGGED` | `SUSPENDED`), `reportedCount`, `createdAt`, `updatedAt`

### Table 2: `BloodBridge-Donors`
- **Primary Key:** `donorId` (String, Partition Key — matches `userId`)
- **GSI 1:** `BloodGroupCityIndex` (`bloodGroup` HASH, `city` RANGE) — powers fast city + blood group donor search
- **GSI 2:** `PinCodeIndex` (`pinCode` HASH, `bloodGroup` RANGE) — powers PIN/ZIP area donor lookup
- **Attributes:** `fullName`, `bloodGroup`, `age`, `isEligible`, `lastDonationDate`, `city`, `area`, `pinCode`, `availabilityStatus` (`AVAILABLE` | `UNAVAILABLE` | `COOLDOWN`), `contactPreference` (`platform_relay` | `email` | `sms`), `consentToShareContact` (Boolean), `phoneMasked`, `phoneHashOrPrivate`, `emailPrivate`, `s3DocKey`, `reportStatus`, `updatedAt`

### Table 3: `BloodBridge-BloodRequests`
- **Primary Key:** `requestId` (String, Partition Key)
- **GSI 1:** `StatusCreatedIndex` (`status` HASH, `createdAt` RANGE) — powers admin monitoring & open emergency feed
- **GSI 2:** `BloodGroupCityReqIndex` (`bloodGroup` HASH, `city` RANGE)
- **Attributes:** `recipientId`, `patientName`, `bloodGroup`, `unitsNeeded`, `urgency` (`CRITICAL` | `URGENT` | `STANDARD`), `hospitalName`, `city`, `area`, `pinCode`, `requiredDate`, `contactName`, `contactPhone`, `notes`, `status` (`OPEN` | `MATCHED` | `FULFILLED` | `CANCELLED`), `matchedDonorCount`, `createdAt`

### Table 4: `BloodBridge-Notifications`
- **Primary Key:** `notificationId` (HASH), `createdAt` (RANGE)
- **GSI:** `RequestNotificationsIndex` (`requestId` HASH, `createdAt` RANGE)
- **Attributes:** `requestId`, `donorId`, `donorCity`, `channel` (`SNS_TOPIC` | `SNS_EMAIL` | `SNS_SMS_SANDBOX`), `status` (`SENT` | `SANDBOX_SKIPPED` | `FAILED`), `snsMessageId`, `messageSummary`, `errorReason`

### Table 5: `BloodBridge-Reports` (Moderation & Abuse Prevention)
- **Primary Key:** `reportId` (HASH)
- **Attributes:** `targetType` (`DONOR` | `REQUEST`), `targetId`, `reportedBy`, `reason`, `details`, `status` (`PENDING` | `RESOLVED_DISMISSED` | `RESOLVED_SUSPENDED`), `reviewedBy`, `createdAt`, `updatedAt`

### Table 6: `BloodBridge-BloodBanks` (Verified Blood Banks & Inventory)
- **Primary Key:** `bloodBankId` (String, Partition Key — matches `userId`)
- **GSI:** `VerificationCityIndex` (`verificationStatus` HASH, `city` RANGE) — powers location-based search for verified blood banks only
- **Attributes:** `bloodBankName`, `contactPersonName`, `email`, `phone`, `address`, `city`, `state`, `location`, `pinCode`, `verificationStatus` (`PENDING` | `VERIFIED` | `REJECTED`), `verifiedBy`, `verifiedAt`, `inventory` (map of `O+`..`AB-` with `available`, `reserved`, `unavailable`), `createdAt`, `updatedAt`

---

## 5. Amazon SNS SMS Sandbox Limitations & Secure Design

When you create a new AWS account, **Amazon SNS SMS is placed in the SMS Sandbox**:
1. **Verified Numbers Only:** You can only send SMS messages to up to 10 manually verified destination phone numbers in the AWS SNS Console.
2. **Spend Limit:** Default monthly SMS spend limit is **$1.00/month** unless you request a quota increase.
3. **Production Access:** Sending SMS to arbitrary real donors requires submitting an AWS Support use-case review (and incurs per-SMS charges).
4. **How BloodBridge Solves This Safely:**
   - Primary notifications publish to a secure **Amazon SNS Topic** (`BloodBridge-EmergencyAlerts`) so subscribers (e.g., email/HTTPS endpoints) receive alerts within the **Always Free Tier**.
   - If a donor opts into SMS and SNS is in sandbox mode, unverified numbers are safely caught (`SANDBOX_SKIPPED` logged in DynamoDB `Notifications` table) without crashing the API, and **never** expose raw donor phone numbers back to the requester.

---

## 6. Security & Medical Safety Controls

- **Zero Hardcoded Credentials:** Backend uses IAM execution roles in AWS (`template.yaml`) and `.env` variables locally.
- **Least-Privilege IAM:** Each Lambda only gets permissions for the specific DynamoDB tables, S3 bucket, and SNS topic it needs.
- **Privacy & Consent-Based Contact Sharing:** Public and recipient donor searches strip out raw `emailPrivate`, `phonePrivate`, and `s3DocKey`. Contact details are only relayed or unlocked when `consentToShareContact` is `true` and an authenticated user submits a contact/blood request.
- **Admin RBAC:** `/admin/*` endpoints verify `role === 'admin'` or Cognito group membership `Admins` and return `403 Forbidden` otherwise.
- **Medical Disclaimer:** BloodBridge is a community coordination tool only—**not** a blood bank, medical screening service, or emergency dispatch replacement. Hospitals must perform standard blood typing, cross-matching, and infectious disease screening before any transfusion.
