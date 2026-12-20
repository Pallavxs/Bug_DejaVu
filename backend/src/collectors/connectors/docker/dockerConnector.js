import Docker from 'dockerode';
import { LOG_SOURCES } from '../../../shared/index.js';
import { BaseConnector } from '../baseConnector.js';

/**
 * Demultiplex Docker multiplexed log stream frames (8-byte header: [type, 0, 0, 0, size(4BE)]).
 * Falls back to plain UTF-8 text when TTY mode is enabled.
 * @param {Buffer} chunk
 * @returns {Array<{ stream: 'stdout' | 'stderr', text: string }>}
 */
export function demuxDockerFrames(chunk) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
  const frames = [];
  let offset = 0;

  while (offset + 8 <= buf.length) {
    const streamCode = buf[offset];
    const zeroBytes = buf[offset + 1] === 0 && buf[offset + 2] === 0 && buf[offset + 3] === 0;
    const payloadLength = buf.readUInt32BE(offset + 4);

    if ((streamCode === 1 || streamCode === 2) && zeroBytes && offset + 8 + payloadLength <= buf.length) {
      const text = buf.subarray(offset + 8, offset + 8 + payloadLength).toString('utf8');
      frames.push({
        stream: streamCode === 2 ? 'stderr' : 'stdout',
        text
      });
      offset += 8 + payloadLength;
    } else {
      break;
    }
  }

  if (frames.length === 0 && buf.length > 0) {
    frames.push({ stream: 'stdout', text: buf.toString('utf8') });
  }

  return frames;
}

/**
 * Parse a Docker timestamped log line (`2026-12-17T...Z message`).
 */
export function parseDockerLogLine(rawLine, stream = 'stdout') {
  const trimmed = String(rawLine || '').trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+(.*)$/);
  if (match) {
    return {
      timestamp: match[1],
      message: match[2],
      stream
    };
  }
  return {
    timestamp: new Date().toISOString(),
    message: trimmed,
    stream
  };
}

function sanitizeContainerLabels(labels = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(labels || {})) {
    if (/secret|token|password|passwd|api[_-]?key/i.test(k)) continue;
    safe[k] = String(v);
  }
  return safe;
}

/**
 * Docker log connector using local Unix socket or Windows named pipe.
 * Never exposes the Docker socket over an unauthenticated network connection and
 * never executes commands inside monitored containers.
 */
export class DockerConnector extends BaseConnector {
  constructor({
    socketPath,
    dockerClient = null,
    pollIntervalMs = 15000,
    reconnectIntervalMs = 3000,
    maxReconnectDelayMs = 30000,
    logger
  }) {
    super({ source: LOG_SOURCES.DOCKER, logger });
    if (typeof socketPath === 'string' && socketPath.startsWith('http://')) {
      throw new Error('Refusing unauthenticated HTTP Docker socket connection');
    }
    this.socketPath = socketPath;
    this.docker = dockerClient || new Docker({ socketPath });
    this.pollIntervalMs = pollIntervalMs;
    this.reconnectIntervalMs = reconnectIntervalMs;
    this.maxReconnectDelayMs = maxReconnectDelayMs;
    this.attached = new Map(); // containerId -> { stream, name }
    this.eventStream = null;
    this.pollTimer = null;
    this.reconnectTimer = null;
    this.stopped = false;
    this.onLogCallback = null;
    this.lastError = null;
    this.lastCollectionAt = null;
  }

  async connect() {
    let timer;
    try {
      await Promise.race([
        this.docker.ping(),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Docker daemon ping timed out after 5000ms')), 5000);
        })
      ]);
      this.connected = true;
      this.lastError = null;
      this.logger.info('Connected to local Docker daemon', { socketPath: this.socketPath });
    } catch (err) {
      this.connected = false;
      this.lastError = err.message;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async attachContainer(info) {
    if (this.stopped || this.attached.has(info.Id)) return;

    const container = this.docker.getContainer(info.Id);
    const containerName = (info.Names?.[0] || info.Id.slice(0, 12)).replace(/^\//, '');
    const serviceName = info.Labels?.['com.docker.compose.service'] || containerName;
    const shortId = info.Id.slice(0, 12);

    try {
      const stream = await container.logs({
        follow: true,
        stdout: true,
        stderr: true,
        tail: 20,
        timestamps: true
      });

      this.attached.set(info.Id, { stream, name: containerName });

      stream.on('data', (chunk) => {
        const frames = demuxDockerFrames(chunk);
        for (const frame of frames) {
          const lines = frame.text.split(/\r?\n/).filter((l) => l.trim() !== '');
          for (const line of lines) {
            const parsed = parseDockerLogLine(line, frame.stream);
            if (!parsed.message) continue;
            this.lastCollectionAt = new Date().toISOString();
            this.onLogCallback?.({
              source: this.source,
              service: serviceName,
              containerId: shortId,
              level: frame.stream === 'stderr' ? 'error' : undefined,
              message: parsed.message,
              timestamp: parsed.timestamp,
              metadata: {
                containerName,
                image: info.Image,
                containerLabels: sanitizeContainerLabels(info.Labels),
                stream: parsed.stream
              }
            });
          }
        }
      });

      stream.on('end', () => {
        this.attached.delete(info.Id);
      });

      stream.on('error', (err) => {
        this.attached.delete(info.Id);
        this.logger.warn('Docker container log stream error (isolated)', {
          containerId: shortId,
          message: err.message
        });
      });
    } catch (err) {
      this.logger.warn('Failed to attach to container logs (isolated)', {
        containerId: shortId,
        message: err.message
      });
    }
  }

  detachContainer(containerId) {
    const entry = this.attached.get(containerId);
    if (!entry) return;
    entry.stream?.destroy?.();
    this.attached.delete(containerId);
  }

  async discoverContainers() {
    const containers = await this.docker.listContainers({ filters: { status: ['running'] } });
    for (const info of containers) {
      await this.attachContainer(info);
    }
  }

  scheduleReconnect(attempt = 1) {
    if (this.stopped || this.reconnectTimer) return;
    this.connected = false;
    const baseDelay = Math.min(this.reconnectIntervalMs * 2 ** (attempt - 1), this.maxReconnectDelayMs);
    const jitter = Math.floor(Math.random() * 500);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      try {
        await this.connect();
        await this.discoverContainers();
        await this.watchEvents();
      } catch (err) {
        this.lastError = err.message;
        this.logger.warn('Docker reconnect attempt failed; retrying', {
          attempt,
          message: err.message
        });
        this.scheduleReconnect(attempt + 1);
      }
    }, baseDelay + jitter);
    this.reconnectTimer.unref?.();
  }

  async watchEvents() {
    if (this.stopped || typeof this.docker.getEvents !== 'function') return;
    try {
      const stream = await this.docker.getEvents({
        filters: { type: ['container'], event: ['start', 'restart', 'stop', 'die', 'destroy'] }
      });
      this.eventStream = stream;

      stream.on('data', async (chunk) => {
        const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
          try {
            const evt = JSON.parse(line);
            const action = evt.Action || evt.status;
            const id = evt.Actor?.ID || evt.id;
            if (!id) continue;

            if (action === 'start' || action === 'restart') {
              if (action === 'restart') this.detachContainer(id);
              await this.discoverContainers();
            } else if (action === 'stop' || action === 'die' || action === 'destroy') {
              this.detachContainer(id);
            }
          } catch {
            // Ignore malformed event line
          }
        }
      });

      stream.on('error', (err) => {
        this.lastError = err.message;
        this.logger.warn('Docker event stream disconnected', { message: err.message });
        this.scheduleReconnect(1);
      });
    } catch (err) {
      this.logger.debug('Docker event stream unavailable; relying on discovery polling', {
        message: err.message
      });
    }
  }

  async start(onLog) {
    this.stopped = false;
    this.onLogCallback = onLog;

    if (!this.connected) {
      await this.connect();
    }

    await this.discoverContainers();
    await this.watchEvents();

    this.pollTimer = setInterval(() => {
      this.discoverContainers().catch((err) => {
        this.lastError = err.message;
        this.scheduleReconnect(1);
      });
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  async stop() {
    this.stopped = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.eventStream?.destroy?.();
    for (const id of [...this.attached.keys()]) {
      this.detachContainer(id);
    }
    await super.stop();
  }

  getStatus() {
    return {
      source: this.source,
      connected: this.connected,
      attachedContainers: this.attached.size,
      lastCollectionAt: this.lastCollectionAt,
      lastError: this.lastError
    };
  }
}
