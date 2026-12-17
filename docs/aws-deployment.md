# Bug Time Machine — AWS Deployment & Verification Procedure (PowerShell)

## Prerequisites & Pre-Deployment Checks

> Do not deploy resources without reviewing [cost-estimate.md](file:///c:/Github%20Projects/Bug_DejaVu/docs/cost-estimate.md) and verifying IAM permissions.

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
