# Bug Time Machine — AWS Deployment & Verification Procedure (PowerShell)

## 0. Install & Configure AWS CLI and SAM CLI (Windows PowerShell)

If `aws` or `sam` are not installed on Windows 11:

```powershell
# Install AWS CLI v2 and AWS SAM CLI via winget
winget install Amazon.AWSCLI
winget install Amazon.SAM-CLI

# Restart PowerShell, then configure local credentials (never paste keys into chat or code)
aws configure --profile btm-dev
$env:AWS_PROFILE = "btm-dev"
```

## Prerequisites & Pre-Deployment Checks

> **Budget & Cost Notice (~\$100 Budget)**: This stack uses only serverless services (Lambda `arm64`, API Gateway HTTP API, DynamoDB on-demand with TTL, SQS, S3 with 90-day lifecycle, Secrets Manager, Cognito) with **no** NAT Gateways or always-on EC2 instances. Estimated cost is **~\$1.00–\$8.00/month** for demo/moderate traffic (see [cost-estimate.md](cost-estimate.md)). Set an **AWS Budgets** alert in the Billing Console, noting that budget alerts are notifications only and **not** hard spending caps.
>
> Do not deploy resources without reviewing [cost-estimate.md](cost-estimate.md) and verifying IAM permissions.

### 1. Verify AWS CLI
```powershell
aws --version
```

### 2. Verify SAM CLI
```powershell
sam --version
```

### 3. Verify AWS Identity
```powershell
aws sts get-caller-identity
```

### 4. Stage Monorepo Backend & Validate SAM Template
```powershell
npm run stage:lambda
sam validate --template-file infrastructure/template.yaml
```

### 5. Build SAM Artifacts
```powershell
sam build --template-file infrastructure/template.yaml
```

### 6. Deploy (Dev or Prod)
```powershell
# Dev
sam deploy --config-file infrastructure/samconfig.toml --config-env default

# Production (override CorsAllowOrigin to your exact dashboard domain)
sam deploy --config-file infrastructure/samconfig.toml --config-env prod
```

---

## Post-Deployment Live Verification (PowerShell)

Set `$ApiBase` from the `ApiEndpoint` CloudFormation output:
```powershell
$ApiBase = "https://<api-id>.execute-api.us-east-1.amazonaws.com/dev"
```

### 7. Verify API Health
```powershell
Invoke-RestMethod -Uri "$ApiBase/v1/health" -Method Get
```

### 8. Obtain Cognito JWT & Create Project
Create/authenticate a Cognito user in `BtmUserPool` to get `$JwtToken`, then:
```powershell
Invoke-RestMethod -Uri "$ApiBase/v1/projects" -Method Post `
  -Headers @{ Authorization = "Bearer $JwtToken"; "Content-Type" = "application/json" } `
  -Body '{"projectId":"prod-demo","name":"Prod Demo"}'
```

### 9. Retrieve Agent Secret & Send Heartbeat
```powershell
$AgentKey = aws secretsmanager get-secret-value --secret-id btm/agent-api-key-dev --query SecretString --output text
Invoke-RestMethod -Uri "$ApiBase/v1/ingest/heartbeat" -Method Post `
  -Headers @{ "X-Agent-Key" = $AgentKey; "Content-Type" = "application/json" } `
  -Body '{"agentId":"agent-1","projectId":"prod-demo","status":"healthy","connectors":["docker"]}'
```

### 10. Ingest Logs
```powershell
Invoke-RestMethod -Uri "$ApiBase/v1/ingest/logs" -Method Post `
  -Headers @{ "X-Agent-Key" = $AgentKey; "Content-Type" = "application/json" } `
  -Body '{"events":[{"projectId":"prod-demo","source":"docker","service":"api","level":"error","message":"Redis ECONNREFUSED","agentId":"agent-1"}]}'
```

### 11. Verify Incident Creation
```powershell
Invoke-RestMethod -Uri "$ApiBase/v1/projects/prod-demo/incidents" -Method Get `
  -Headers @{ Authorization = "Bearer $JwtToken" }
```

### 12. Verify AI Analysis Result Persistence
```powershell
Invoke-RestMethod -Uri "$ApiBase/v1/incidents/<incidentId>/analysis-results" -Method Get `
  -Headers @{ Authorization = "Bearer $JwtToken" }
```

---

## Rollback & Cleanup

```powershell
# Empty S3 EvidenceBucket first if objects exist, then delete stack:
aws s3 rm "s3://btm-evidence-dev-<account-id>" --recursive
sam delete --stack-name btm-dev --region us-east-1
```
