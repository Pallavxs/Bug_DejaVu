import fs from 'node:fs';
import path from 'node:path';
import Docker from 'dockerode';
import { LOG_SOURCES, SEVERITY_LEVELS } from '../../../shared/index.js';
import { BaseConnector } from '../baseConnector.js';
import {
  addBoundedKey,
  createDeterministicEventId,
  padIsoTimestampNs
} from '../../utils/dedupUtils.js';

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
 * Stateful Docker stream frame and line decoder that safely handles partial
 * 8-byte multiplexed frames and multi-chunk UTF-8 lines.
 */
function createContainerStreamDecoder() {
  let pendingBytes = Buffer.alloc(0);
  const partialLineByStream = { stdout: '', stderr: '' };

  function pushText(stream, text, outLines) {
    const combined = partialLineByStream[stream] + text;
    const parts = combined.split(/\r?\n/);
    partialLineByStream[stream] = parts.pop() ?? '';
    for (const line of parts) {
      if (line.trim() !== '') {
        outLines.push({ stream, line });
      }
    }
  }

  function decodeChunk(chunk) {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    const buf = pendingBytes.length > 0 ? Buffer.concat([pendingBytes, incoming]) : incoming;
    pendingBytes = Buffer.alloc(0);

    const outLines = [];
    let offset = 0;
    let decodedAnyMuxFrame = false;

    while (offset < buf.length) {
      if (offset + 8 > buf.length) {
        if (decodedAnyMuxFrame || ((buf[offset] === 1 || buf[offset] === 2) && buf.length - offset < 8)) {
          pendingBytes = buf.subarray(offset);
          break;
        }
        pushText('stdout', buf.subarray(offset).toString('utf8'), outLines);
        offset = buf.length;
        break;
      }

      const streamCode = buf[offset];
      const zeroBytes = buf[offset + 1] === 0 && buf[offset + 2] === 0 && buf[offset + 3] === 0;
      const payloadLength = buf.readUInt32BE(offset + 4);

      if ((streamCode === 1 || streamCode === 2) && zeroBytes) {
        if (offset + 8 + payloadLength > buf.length) {
          pendingBytes = buf.subarray(offset);
          break;
        }
        decodedAnyMuxFrame = true;
        const stream = streamCode === 2 ? 'stderr' : 'stdout';
        const text = buf.subarray(offset + 8, offset + 8 + payloadLength).toString('utf8');
        pushText(stream, text, outLines);
        offset += 8 + payloadLength;
      } else {
        // Plain TTY mode (not Docker multiplexed stream)
        pushText('stdout', buf.subarray(offset).toString('utf8'), outLines);
        offset = buf.length;
        break;
      }
    }

    return outLines;
  }

  function flush() {
    const outLines = [];
    if (pendingBytes.length > 0) {
      pushText('stdout', pendingBytes.toString('utf8'), outLines);
      pendingBytes = Buffer.alloc(0);
    }
    for (const stream of ['stdout', 'stderr']) {
      const remainder = partialLineByStream[stream];
      partialLineByStream[stream] = '';
      if (remainder && remainder.trim() !== '') {
        outLines.push({ stream, line: remainder });
      }
    }
    return outLines;
  }

  return { decodeChunk, flush };
}

/**
 * Parse a Docker timestamped log line (`2026-12-17T...Z message`).
 */
export function parseDockerLogLine(rawLine, stream = 'stdout') {
  const trimmed = String(rawLine || '').trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+(.*)$/);
  if (match) {
    const rawTimestamp = match[1];
    const parsedDate = new Date(rawTimestamp);
    const isoTimestamp = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();
    return {
      timestamp: rawTimestamp.length <= 24 ? rawTimestamp : isoTimestamp,
      rawTimestamp,
      message: match[2],
      stream
    };
  }
  const now = new Date().toISOString();
  return {
    timestamp: now,
    rawTimestamp: now,
    message: trimmed,
    stream
  };
}

export function inferDockerLevel(message, stream = 'stdout') {
  // Strip ANSI color escapes before level detection
  // eslint-disable-next-line no-control-regex
  const clean = String(message || '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
  const lower = clean.toLowerCase();

  if (/\b(fatal|panic|critical)\b/.test(lower)) return SEVERITY_LEVELS.FATAL;
  if (/"level"\s*:\s*"error"|\b(error|err|exception|unhandled|econnrefused|etimedout)\b/.test(lower)) {
    return SEVERITY_LEVELS.ERROR;
  }
  if (/"level"\s*:\s*"warn(?:ing)?"|\b(warn|warning)\b/.test(lower)) return SEVERITY_LEVELS.WARN;
  if (/"level"\s*:\s*"debug"|\bdebug\b/.test(lower)) return SEVERITY_LEVELS.DEBUG;
  return stream === 'stderr' ? SEVERITY_LEVELS.ERROR : SEVERITY_LEVELS.INFO;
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
 * Supports multiple containers, independent error isolation, persistent checkpoints,
 * duplicate prevention, and automatic daemon reconnection.
 */
export class DockerConnector extends BaseConnector {
  constructor({
    socketPath,
    dockerClient = null,
    pollIntervalMs = 15000,
    reconnectIntervalMs = 3000,
    maxReconnectDelayMs = 30000,
    initialTail = 50,
    checkpointFile = '',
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
    this.initialTail = initialTail;
    this.checkpointFile = checkpointFile;

    this.attached = new Map(); // containerId -> { stream, name, shortId, serviceName }
    this.containerCheckpoints = new Map(); // containerId -> { lastTimestampNs, seenKeys: Set }
    this.eventStream = null;
    this.pollTimer = null;
    this.reconnectTimer = null;
    this.checkpointSaveTimer = null;
    this.stopped = false;
    this.onLogCallback = null;
    this.lastError = null;
    this.lastCollectionAt = null;

    this.loadCheckpoint();
  }

  loadCheckpoint() {
    if (!this.checkpointFile) return;
    try {
      if (!fs.existsSync(this.checkpointFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.checkpointFile, 'utf8'));
      const containers = raw?.containers || {};
      for (const [id, entry] of Object.entries(containers)) {
        this.containerCheckpoints.set(id, {
          lastTimestampNs: entry.lastTimestampNs || null,
          seenKeys: new Set(Array.isArray(entry.recentKeys) ? entry.recentKeys : [])
        });
      }
    } catch {
      // Ignore corrupt Docker checkpoint file
    }
  }

  saveCheckpointNow() {
    if (!this.checkpointFile) return;
    try {
      fs.mkdirSync(path.dirname(this.checkpointFile), { recursive: true });
      const containers = {};
      for (const [id, state] of this.containerCheckpoints.entries()) {
        containers[id] = {
          lastTimestampNs: state.lastTimestampNs,
          recentKeys: [...state.seenKeys].slice(-100)
        };
      }
      fs.writeFileSync(
        this.checkpointFile,
        JSON.stringify({ containers, updatedAt: new Date().toISOString() }),
        'utf8'
      );
    } catch (err) {
      this.logger?.warn?.('Failed to persist Docker checkpoint', { message: err.message });
    }
  }

  scheduleCheckpointSave() {
    if (!this.checkpointFile || this.checkpointSaveTimer || this.stopped) return;
    this.checkpointSaveTimer = setTimeout(() => {
      this.checkpointSaveTimer = null;
      this.saveCheckpointNow();
    }, 1000);
    this.checkpointSaveTimer.unref?.();
  }

  getOrCreateContainerState(containerId) {
    let state = this.containerCheckpoints.get(containerId);
    if (!state) {
      state = { lastTimestampNs: null, seenKeys: new Set() };
      this.containerCheckpoints.set(containerId, state);
    }
    return state;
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
      this.logger?.info?.('Connected to local Docker daemon', { socketPath: this.socketPath });
    } catch (err) {
      this.connected = false;
      this.lastError = err.message;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  emitContainerLine(info, containerName, serviceName, shortId, state, attachTsNs, attachSeenKeys, occurrenceMap, lineInfo) {
    const parsed = parseDockerLogLine(lineInfo.line, lineInfo.stream);
    if (!parsed.message) return;

    const paddedTsNs = padIsoTimestampNs(parsed.rawTimestamp || parsed.timestamp);
    const dedupBase = `${shortId}:${parsed.stream}:${paddedTsNs}:${parsed.message}`;

    // Skip lines already collected prior to this attach boundary
    if (attachTsNs && paddedTsNs) {
      if (paddedTsNs < attachTsNs) return;
      if (paddedTsNs === attachTsNs && attachSeenKeys.has(dedupBase)) return;
    }

    const occCount = occurrenceMap.get(dedupBase) || 0;
    occurrenceMap.set(dedupBase, occCount + 1);
    if (occurrenceMap.size > 500) {
      const oldest = occurrenceMap.keys().next().value;
      occurrenceMap.delete(oldest);
    }

    addBoundedKey(state.seenKeys, dedupBase, 400);
    if (paddedTsNs && (!state.lastTimestampNs || paddedTsNs > state.lastTimestampNs)) {
      state.lastTimestampNs = paddedTsNs;
    }
    this.scheduleCheckpointSave();

    const eventId = createDeterministicEventId([
      this.source,
      info.Id,
      parsed.stream,
      parsed.rawTimestamp || parsed.timestamp,
      parsed.message,
      occCount
    ]);

    this.lastCollectionAt = new Date().toISOString();
    this.onLogCallback?.({
      eventId,
      source: this.source,
      service: serviceName,
      containerId: shortId,
      level: inferDockerLevel(parsed.message, parsed.stream),
      message: parsed.message,
      timestamp: parsed.timestamp,
      metadata: {
        containerName,
        containerId: shortId,
        fullContainerId: info.Id,
        serviceName,
        image: info.Image,
        containerLabels: sanitizeContainerLabels(info.Labels),
        stream: parsed.stream,
        sourceTimestamp: parsed.rawTimestamp || parsed.timestamp
      }
    });
  }

  async attachContainer(info) {
    if (this.stopped || this.attached.has(info.Id)) return;

    const container = this.docker.getContainer(info.Id);
    const containerName = (info.Names?.[0] || info.Id.slice(0, 12)).replace(/^\//, '');
    const serviceName = info.Labels?.['com.docker.compose.service'] || containerName;
    const shortId = info.Id.slice(0, 12);

    const state = this.getOrCreateContainerState(info.Id);
    const attachTsNs = state.lastTimestampNs;
    const attachSeenKeys = new Set(state.seenKeys);
    const occurrenceMap = new Map();

    const logOptions = {
      follow: true,
      stdout: true,
      stderr: true,
      timestamps: true
    };
    if (attachTsNs) {
      const epochSec = Math.floor(new Date(attachTsNs).getTime() / 1000);
      if (!Number.isNaN(epochSec)) {
        logOptions.since = Math.max(0, epochSec - 1);
      } else {
        logOptions.tail = this.initialTail;
      }
    } else {
      logOptions.tail = this.initialTail;
    }

    try {
      const stream = await container.logs(logOptions);
      const decoder = createContainerStreamDecoder();

      this.attached.set(info.Id, { stream, name: containerName, shortId, serviceName });

      stream.on('data', (chunk) => {
        const lines = decoder.decodeChunk(chunk);
        for (const lineInfo of lines) {
          this.emitContainerLine(
            info,
            containerName,
            serviceName,
            shortId,
            state,
            attachTsNs,
            attachSeenKeys,
            occurrenceMap,
            lineInfo
          );
        }
      });

      stream.on('end', () => {
        for (const lineInfo of decoder.flush()) {
          this.emitContainerLine(
            info,
            containerName,
            serviceName,
            shortId,
            state,
            attachTsNs,
            attachSeenKeys,
            occurrenceMap,
            lineInfo
          );
        }
        this.attached.delete(info.Id);
      });

      stream.on('error', (err) => {
        this.attached.delete(info.Id);
        this.logger?.warn?.('Docker container log stream error (isolated)', {
          containerId: shortId,
          containerName,
          message: err.message
        });
      });
    } catch (err) {
      this.logger?.warn?.('Failed to attach to container logs (isolated)', {
        containerId: shortId,
        containerName,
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
    const runningIds = new Set(containers.map((c) => c.Id));

    for (const id of [...this.attached.keys()]) {
      if (!runningIds.has(id)) {
        this.detachContainer(id);
      }
    }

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
        this.logger?.warn?.('Docker reconnect attempt failed; retrying', {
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
      this.eventStream?.destroy?.();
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

      stream.on('end', () => {
        if (this.stopped) return;
        this.lastError = 'Docker event stream ended';
        this.logger?.warn?.('Docker event stream ended; scheduling reconnect');
        this.scheduleReconnect(1);
      });

      stream.on('error', (err) => {
        if (this.stopped) return;
        this.lastError = err.message;
        this.logger?.warn?.('Docker event stream disconnected', { message: err.message });
        this.scheduleReconnect(1);
      });
    } catch (err) {
      this.logger?.debug?.('Docker event stream unavailable; relying on discovery polling', {
        message: err.message
      });
    }
  }

  async start(onLog) {
    this.stopped = false;
    this.onLogCallback = onLog;

    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        if (this.stopped) return;
        const run = this.connected
          ? this.discoverContainers()
          : this.connect().then(() => Promise.all([this.discoverContainers(), this.watchEvents()]));

        run.catch((err) => {
          this.connected = false;
          this.lastError = err.message;
          this.scheduleReconnect(1);
        });
      }, this.pollIntervalMs);
      this.pollTimer.unref?.();
    }

    if (!this.connected) {
      await this.connect();
    }

    await this.discoverContainers();
    await this.watchEvents();
  }

  async stop() {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.checkpointSaveTimer) {
      clearTimeout(this.checkpointSaveTimer);
      this.checkpointSaveTimer = null;
    }
    this.eventStream?.destroy?.();
    for (const id of [...this.attached.keys()]) {
      this.detachContainer(id);
    }
    this.saveCheckpointNow();
    await super.stop();
  }

  getStatus() {
    return {
      source: this.source,
      connected: this.connected,
      attachedContainers: this.attached.size,
      containers: [...this.attached.values()].map((c) => ({
        id: c.shortId,
        name: c.name,
        service: c.serviceName
      })),
      lastCollectionAt: this.lastCollectionAt,
      lastError: this.lastError
    };
  }
}
