# BloodBridge — Exact Terminal Commands (Local Run & AWS Deployment)

## Part 1: Run BloodBridge Locally (Zero AWS Account Required)

### 1. Start the Backend (Local Lambda + DynamoDB + SNS + S3 Simulator)
```powershell
cd backend
npm install
copy .env.example .env
npm test
npm run dev
```
The backend REST API starts at `http://localhost:4000`.

### 2. Start the React Frontend (in a second terminal)
```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```
Open `http://localhost:5173` in your browser.

---

## Part 2: Deploy Backend & AWS Resources with AWS SAM CLI

### 1. Configure AWS CLI (never commit keys to Git)
```powershell
aws configure
# Enter your IAM user Access Key ID, Secret Access Key, default region (e.g. ap-south-1), and output format (json)
```

### 2. Build & Deploy Serverless Stack (Cognito, API Gateway, Lambda, DynamoDB, SNS, S3, CloudWatch)
```powershell
cd backend
npm install --omit=dev
cd ../infrastructure
sam build --template-file template.yaml
sam deploy --guided
```
During `sam deploy --guided`, note the CloudFormation Outputs:
- `ApiEndpoint`
- `CognitoUserPoolId`
- `CognitoUserPoolClientId`
- `SnsTopicArn`
- `DocumentsBucketName`

### 3. Promote an Admin User in Amazon Cognito
After registering your admin account in the app, assign them to the `Admins` Cognito group:
```powershell
aws cognito-idp admin-add-user-to-group `
  --user-pool-id <YOUR_COGNITO_USER_POOL_ID> `
  --username <ADMIN_EMAIL> `
  --group-name Admins
```

### 4. Deploy React Frontend on AWS Amplify
1. Push this repository to GitHub/GitLab.
2. Open **AWS Amplify Console** -> **Create new app** -> **Host web app**.
3. Select your repository (Amplify automatically detects `amplify.yml` in the root).
4. Add Environment Variables in Amplify Console:
   - `VITE_API_BASE_URL` = `<ApiEndpoint from SAM output>`
   - `VITE_AUTH_MODE` = `cognito`
   - `VITE_AWS_REGION` = `<your region, e.g. ap-south-1>`
   - `VITE_COGNITO_USER_POOL_ID` = `<CognitoUserPoolId>`
   - `VITE_COGNITO_CLIENT_ID` = `<CognitoUserPoolClientId>`
5. Update `AllowedOrigin` in `infrastructure/samconfig.toml` to your Amplify URL (`https://main.<app-id>.amplifyapp.com`) and re-run `sam deploy`.
