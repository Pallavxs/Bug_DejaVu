# Local Docker to AWS CloudWatch Log Ingestion Setup

This guide explains how to stream logs from **selected** local Docker containers directly into AWS CloudWatch (`/bug-dejavu/docker`), where `CloudWatchDockerIngestionFunction` forwards them to `LogIngestionQueue` for processing into DynamoDB and display in Bug DejaVu.

## 1. Prerequisites

- AWS SAM stack (`bug-dejavu`) deployed in `ap-southeast-2` with `/bug-dejavu/docker`, `CloudWatchDockerIngestionFunction`, and `CloudWatchDockerSubscriptionFilter`.
- Docker Desktop running on Windows.
- IAM user or temporary STS credentials with `logs:CreateLogStream` and `logs:PutLogEvents` scoped to `arn:aws:logs:ap-southeast-2:<ACCOUNT_ID>:log-group:/bug-dejavu/docker:*`.
- A matching project (default `default-project`, or `BTM_PROJECT_ID`) created in DynamoDB `ProjectsTable` via `POST /v1/projects` by your authenticated Cognito user so `GET /v1/projects/:projectId/logs` authorizes access.

## 2. How AWS Authentication Works for Docker Desktop on Windows

The `awslogs` logging driver runs inside the **Docker daemon** (Linux VM under WSL2), not inside your PowerShell session:

- **Persistent IAM / named profile**: Configure credentials in `%USERPROFILE%\.aws\credentials` (or Docker Desktop WSL2 environment) so the daemon can read them without embedding keys in Compose files.
- **Temporary STS credentials (SSO / AssumeRole)**: Temporary credentials expire (typically 1–12 hours). When they expire, refresh them in your host `~/.aws/credentials` and restart Docker Desktop or recreate the container so the `awslogs` driver picks up fresh credentials.
- **Never commit** `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, or `AWS_SESSION_TOKEN` into `docker-compose.yml` or Git.

## 3. Running a Selected Container with `awslogs` (PowerShell)

Existing containers keep their original logging driver; you must **recreate** a container (`docker rm -f` + `docker run`, or `docker compose up -d --force-recreate`) to activate `awslogs`. Old logs emitted before recreation are not backfilled.

### Single Container Test

```powershell
docker run -d --name btm-cw-test `
  --log-driver awslogs `
  --log-opt awslogs-region=ap-southeast-2 `
  --log-opt awslogs-group=/bug-dejavu/docker `
  --log-opt tag="{{.Name}}/{{.ID}}" `
  --log-opt awslogs-create-group=false `
  alpine:3.20 sh -c 'echo "BTM_DOCKER_CLOUDWATCH_INTEGRATION_TEST"; sleep 300'
```

### Selected Service via Compose Example

See [docker-awslogs-example.yml](../scripts/docker-awslogs-example.yml):

```powershell
docker compose -f .\scripts\docker-awslogs-example.yml up -d --force-recreate
```

## 4. Cleanup After Testing

```powershell
docker rm -f btm-cw-test
```
