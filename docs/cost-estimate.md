# Bug Time Machine — AWS Cost Control & Monthly Estimate

## Cost-Control Mechanisms Built Into `infrastructure/template.yaml`

- **Serverless Pay-Per-Use**: Lambda (`arm64` Graviton), API Gateway HTTP API, DynamoDB `PAY_PER_REQUEST`, and SQS incur zero idle compute charges.
- **DynamoDB TTL**: `LogsTable` (`30` days default) and `ProcessedEventsTable` (`7` days) automatically expire old records at no extra write cost.
- **S3 Lifecycle**: `EvidenceBucket` expires evidence bundles after `90` days.
- **CloudWatch Log Retention**: `LogRetentionDays` defaults to `14` days (avoids infinite log storage).
- **API Gateway Throttling**: `ThrottlingRateLimit: 25 req/s`, `ThrottlingBurstLimit: 50` protects against runaway ingestion loops.
- **Secrets Manager Caching**: `secrets.js` caches secret values for 5 minutes per warm Lambda container.

> **Important**: AWS Budgets sends email/SNS alerts when thresholds are crossed; it is **not** a hard spending cap and will not automatically stop API Gateway or Lambda invocations. Combine AWS Budgets alerts with API Gateway throttling, DynamoDB TTL, and CloudWatch log retention.

## Estimated Monthly Costs (us-east-1, Approximate)

| Service | Low-Volume Demo (~10k logs/mo) | Moderate Continuous (~1M logs/mo) | Higher-Volume (~10M logs/mo) |
| --- | --- | --- | --- |
| **API Gateway (HTTP API)** | \$0.00 (Free Tier) – \$0.01 | ~\$1.00 | ~\$10.00 |
| **AWS Lambda (arm64)** | \$0.00 (Free Tier) | ~\$0.40 | ~\$3.50 |
| **Amazon SQS (2 queues + DLQs)** | \$0.00 (Free Tier) | ~\$0.40 | ~\$4.00 |
| **Amazon DynamoDB (On-Demand)** | \$0.00 – \$0.25 | ~\$1.50 – \$3.00 | ~\$15.00 – \$25.00 |
| **Amazon S3 (Evidence)** | < \$0.05 | ~\$0.25 | ~\$1.50 |
| **CloudWatch Logs (14d retention)** | \$0.00 – \$0.50 | ~\$1.50 | ~\$8.00 |
| **Secrets Manager (2 secrets)** | \$0.80 (\$0.40/secret) | \$0.80 | \$0.80 |
| **Cognito User Pool** | \$0.00 (50k MAU Free Tier) | \$0.00 | \$0.00 |
| **Data Transfer** | < \$0.10 | ~\$0.50 | ~\$2.00 |
| **Estimated Total / Month** | **~\$1.00 – \$1.70** | **~\$6.35 – \$8.00** | **~\$44.80 – \$54.80** |
