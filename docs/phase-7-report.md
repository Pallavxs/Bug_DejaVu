# Bug Time Machine — Phase 7 Verification Report

## 1. Component Status Summary

| Component | Status | Notes |
| --- | --- | --- |
| **Railway GraphQL Connector (Code & Schema Audit)** | **MOCKED** | Audited against Railway GraphQL v2 (`deploymentLogs(deploymentId, limit)`); removed unverified `$startDate` argument and added incremental `checkpoint` filtering. Verified via 4 mocked tests in `agent/tests/railwayConnector.test.js`. |
| **Live Railway Integration** | **BLOCKED** | `RAILWAY_API_TOKEN`, `RAILWAY_PROJECT_ID`, and `RAILWAY_SERVICE_ID` are not configured in this environment, and `railway` CLI is not installed. |
| **AWS CLI & SAM CLI Setup** | **BLOCKED** | `aws` and `sam` CLIs are not installed in this environment (`winget` is available). |
| **SAM Template (`sam validate --lint` / `sam build`)** | **NOT TESTED** | Blocked by missing `sam` CLI; `npm run stage:lambda` succeeded locally. |
| **Live AWS Deployment** | **NOT TESTED** | No billable AWS resources were created; awaiting CLI installation, credentials, and explicit user approval. |
| **Docker → Backend → Ollama E2E (Existing Baseline)** | **PASS** | Preserved intact (`52/52` unit/integration tests + `vite build` + `stage:lambda`). |

## 2. Deployment Plan (Awaiting Approval Before Creating Billable Resources)

- **Target Region**: `us-east-1` (configurable in `infrastructure/samconfig.toml`)
- **Resources to be Created**:
  - Cognito: `BtmUserPool`, `BtmUserPoolClient`
  - API Gateway: `BtmHttpApi` (throttled at 25 req/s, 50 burst)
  - Secrets Manager: `AgentApiKeySecret`, `WorkerApiKeySecret`
  - SQS: `LogIngestionQueue`, `LogIngestionDLQ`, `IncidentAnalysisQueue`, `IncidentAnalysisDLQ`
  - DynamoDB (On-Demand): `ProjectsTable`, `LogsTable` (30d TTL), `ProcessedEventsTable` (7d TTL), `IncidentsTable`, `AgentHeartbeatsTable`, `AnalysisResultsTable`
  - S3: `EvidenceBucket` (AES256, public access blocked, 90d lifecycle)
  - Lambda (`arm64`): 9 functions (`Health`, `IngestLogs`, `IngestHeartbeat`, `LogProcessor`, `Projects`, `QueryLogs`, `QueryIncidents`, `QueryAgents`, `AnalysisResults`)
  - CloudWatch: `LogProcessorLogGroup`, `IngestLogsLogGroup` (14d retention), `LogIngestionDLQAlarm`, `IncidentAnalysisDLQAlarm`
- **Estimated Monthly Cost**: ~\$1.00–\$1.70/mo (low-volume demo) to ~\$6.35–\$8.00/mo (moderate continuous). No NAT Gateways or EC2 instances.
- **Rollback**: `aws s3 rm "s3://btm-evidence-dev-<account-id>" --recursive` followed by `sam delete --stack-name btm-dev --region us-east-1`.
