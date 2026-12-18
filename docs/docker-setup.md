# Bug Time Machine — Docker Setup & Verification

## 1. Requirements
- **Docker Desktop for Windows** running the **Linux Engine** (WSL2).
- Default Windows named pipe used by `agent/src/connectors/docker/dockerConnector.js`: `//./pipe/docker_engine` (Linux/macOS default: `/var/run/docker.sock`).
- **Security**: `DockerConnector` refuses unauthenticated `http://` TCP Docker endpoints, never inspects container `Env` variables, filters secret-like keys from `containerLabels`, and never calls `container.exec`.

## 2. How Collection Works
1. **Discovery**: Calls `docker.ping()` and `docker.listContainers({ filters: { status: ['running'] } })`, plus subscribes to `docker.getEvents()` for `start`, `restart`, `stop`, `die`, and `destroy` events.
2. **Stream Demultiplexing**: Parses Docker's 8-byte multiplexed stream header (`streamCode` `1` = `stdout`, `2` = `stderr`), preserves nanosecond UTC timestamps, and falls back to plain UTF-8 for TTY containers.
3. **Metadata Preserved**: `containerId`, `containerName`, `image`, sanitized `containerLabels`, and `stream`.
4. **Batching & Reconnect**: Events are redacted (`redactor.js`), normalized (`logNormalizer.js`), buffered up to `BTM_MAX_BUFFER_SIZE` (`500`), and flushed in batches (`BTM_BATCH_SIZE=25`) with exponential backoff + jitter. Daemon disconnects trigger automatic reconnection without crashing the agent.

## 3. Generate Test Logs & Verify Collection

```powershell
# 1. Verify Docker Engine is healthy
docker ps

# 2. Start a test container emitting INFO and repeated ERROR logs
docker run -d --name btm-log-test alpine sh -c 'while true; do echo "BTM INFO: service healthy"; echo "BTM ERROR: simulated database connection failure" >&2; sleep 5; done'

# 3. Inspect container logs directly
docker logs --tail 20 btm-log-test

# 4. Run live Docker -> Agent -> Backend -> Ollama E2E verification
node scripts/verify-docker-e2e.mjs
```
