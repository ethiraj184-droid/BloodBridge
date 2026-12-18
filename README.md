# BloodBridge — AWS-Based Blood Donor Management System

**BloodBridge** is a full-stack, cloud-native blood donor and emergency coordination platform built with **React.js**, **Node.js 20+ (AWS Lambda)**, and **AWS Serverless Services** (**Amplify, Cognito, API Gateway, Lambda, DynamoDB, SNS, S3, and CloudWatch**).

> **Important Medical Notice:** BloodBridge connects voluntary blood donors with recipients for faster coordination. It is **not** a medical facility and does **not** replace hospital blood-bank screening, cross-matching, or emergency medical services.

---

## 1. Architecture & Why Node.js Was Chosen

```text
React Frontend (Vite + Responsive CSS)
   │
   ▼
AWS Amplify (HTTPS Hosting + CI/CD via amplify.yml)
   │
   ├──► Amazon Cognito (User Pool + Donors/Recipients/Admins Groups + JWT)
   │
   └──► Amazon API Gateway (HTTP API + Cognito JWT Authorizer)
           │
           ▼
        AWS Lambda (Node.js 20.x REST Handlers)
           ├──► Amazon DynamoDB (Users, Donors, BloodRequests, Notifications, Reports)
           ├──► Amazon SNS (Topic/Email/SMS Alerts + SMS Sandbox Safeguards)
           ├──► Amazon S3 (Private Donor Verification Docs via Pre-Signed URLs)
           └──► Amazon CloudWatch (Structured JSON Logs & Lambda Error Alarms)
```

### Why Node.js over Python?
- **Single-language full stack:** Both the React frontend and AWS Lambda backend use JavaScript, making it much easier for beginners to build, validate, and debug.
- **Fast AWS Lambda cold starts:** Node.js 20 initializes quickly at 256 MB memory, staying well inside the AWS Always Free Tier.
- **Dual-Mode Architecture (`LOCAL_MODE`):** The exact same Lambda handlers (`backend/src/handlers/*.mjs`) run both on AWS Lambda and locally via `backend/src/localServer.mjs` so you can run and demo the entire project on your laptop without needing an AWS bill or credentials first.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete AWS service breakdown, Free Tier limits, DynamoDB primary keys & Global Secondary Indexes, and SNS SMS Sandbox explanation.

---

## 2. Project Folder Structure

```text
Blood Bridge/
├── amplify.yml                        # AWS Amplify frontend CI/CD build spec
├── README.md                          # Project overview, file explanations & run commands
├── docs/
│   ├── ARCHITECTURE.md                # Architecture, DynamoDB schema, security & Free Tier guide
│   └── AWS_SETUP_COMMANDS.md          # Step-by-step AWS SAM & Amplify deployment commands
├── infrastructure/
│   ├── template.yaml                  # AWS SAM Infrastructure-as-Code (Cognito, API GW, Lambda, DynamoDB, SNS, S3, CloudWatch)
│   └── samconfig.toml                 # AWS SAM deployment configuration
├── backend/
│   ├── package.json
│   ├── .env.example
│   ├── tests/api.test.mjs             # Automated API & security tests
│   └── src/
│       ├── localServer.mjs            # Local API Gateway HTTP v2 simulator
│       ├── lib/
│       │   ├── config.mjs             # Environment config (LOCAL_MODE vs AWS)
│       │   ├── auth.mjs               # Cognito JWT claim parser + local HMAC JWT + RBAC
│       │   ├── db.mjs                 # DynamoDB DocumentClient + local JSON persistence
│       │   ├── sns.mjs                # Amazon SNS alert dispatcher + SMS sandbox handling
│       │   ├── s3.mjs                 # Amazon S3 pre-signed PUT URL generator
│       │   ├── mailer.mjs             # Password reset email delivery (SMTP / local outbox)
│       │   ├── validation.mjs         # Input validation, eligibility check, PII masking
│       │   ├── response.mjs           # Standard API Gateway CORS + JSON responses
│       │   ├── logger.mjs             # CloudWatch structured JSON logger (PII-safe)
│       │   └── seedData.mjs           # Pre-seeded donors, requests, and demo accounts
│       └── handlers/
│           ├── health.mjs             # GET /health
│           ├── auth.mjs               # POST /auth/register, /auth/login, /auth/forgot-password, /auth/reset-password, GET /auth/me
│           ├── donors.mjs             # Search donors, donor profile CRUD, S3 upload URL, consent contact request
│           ├── bloodBanks.mjs         # Verified blood bank search, inventory management, incoming request decisions
│           ├── requests.mjs           # Create/list/update emergency blood requests + SNS dispatch
│           ├── reports.mjs            # Report suspicious donor or request
│           └── admin.mjs              # Admin dashboard APIs (RBAC protected)
└── frontend/
    ├── package.json
    ├── index.html
    ├── vite.config.js
    ├── .env.example
    └── src/
        ├── App.jsx
        ├── main.jsx
        ├── styles/index.css           # Red, white & light-grey responsive UI theme
        ├── config/awsConfig.js        # API & Cognito configuration
        ├── context/AuthContext.jsx    # Cognito + Local Auth provider
        ├── services/api.js            # REST API fetch wrapper
        ├── components/                # Navbar, Footer, PasswordInput, DonorCard, BloodBankCard, MedicalDisclaimerBanner, ProtectedRoute
        └── pages/                     # HomePage, AuthPage, ForgotPasswordPage, ResetPasswordPage, SearchDonorsPage, BloodRequestPage, DonorDashboardPage, BloodBankDashboardPage, AdminDashboardPage
```

---

## 3. Exact Terminal Commands to Run Locally

> **Windows PowerShell Tip:** If PowerShell says `npm.ps1 cannot be loaded because running scripts is disabled`, use `npm.cmd` instead of `npm` (for example, `npm.cmd install` and `npm.cmd run dev`), or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

### Terminal 1 — Start Backend API (`http://localhost:4000`)
```powershell
cd backend
npm install
copy .env.example .env
npm test
npm run dev
```

### Terminal 2 — Start React Frontend (`http://localhost:5173`)
```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```

Open `http://localhost:5173` in your browser!

### Demo Accounts (Local Mode)
- **Donor:** `donor@bloodbridge.org` / `Donor@1234`
- **Recipient:** `recipient@bloodbridge.org` / `Recipient@1234`
- **Blood Bank (Verified):** `bloodbank@bloodbridge.org` / `BloodBank@1234`
- **Blood Bank (Pending Verification):** `mumbai.centre@bloodbridge.org` / `BloodBank@1234`
- **Admin:** `admin@bloodbridge.org` / `Admin@1234`

---

## 4. Deploying to AWS (Free Tier)

Follow the exact commands in [docs/AWS_SETUP_COMMANDS.md](docs/AWS_SETUP_COMMANDS.md) to deploy the backend with `sam deploy --guided` and connect the React frontend to **AWS Amplify**.
