import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ValidationError } from '../../shared/index.js';

/**
 * Local filesystem evidence repository.
 * Uses atomic temp-file + rename writes and blocks path traversal attacks.
 */
export function createFilesystemEvidenceRepository({ baseDir = 'data/evidence' } = {}) {
  const resolvedBase = path.resolve(baseDir);

  function resolveSafePath(key) {
    if (typeof key !== 'string' || key.trim() === '' || key.includes('\0')) {
      throw new ValidationError('Invalid evidence key');
    }

    if (path.isAbsolute(key) || /^[a-zA-Z]:/.test(key) || key.includes('..')) {
      throw new ValidationError('Unsafe evidence key: path traversal or absolute path is forbidden');
    }

    const hash = crypto.createHash('sha256').update(key).digest('hex');
    const safeName = `${hash}.json`;
    const targetPath = path.resolve(resolvedBase, safeName);

    if (!targetPath.startsWith(`${resolvedBase}${path.sep}`)) {
      throw new ValidationError('Resolved evidence path escapes base directory');
    }

    return targetPath;
  }

  return {
    baseDir: resolvedBase,

    async putEvidenceBundle(_bucketName, key, data) {
      const targetPath = resolveSafePath(key);
      await fs.mkdir(resolvedBase, { recursive: true });
      const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`;

      try {
        await fs.writeFile(
          tmpPath,
          JSON.stringify({ key, storedAt: new Date().toISOString(), data }),
          'utf8'
        );
        await fs.rename(tmpPath, targetPath);
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }

      return {
        bucket: null,
        key,
        filePath: targetPath,
        mode: 'filesystem'
      };
    },

    async getEvidenceBundle(_bucketName, key) {
      const targetPath = resolveSafePath(key);
      try {
        const raw = await fs.readFile(targetPath, 'utf8');
        const parsed = JSON.parse(raw);
        return parsed.data;
      } catch (err) {
        if (err?.code === 'ENOENT') return null;
        throw err;
      }
    },

    async deleteEvidenceBundle(_bucketName, key) {
      const targetPath = resolveSafePath(key);
      try {
        await fs.unlink(targetPath);
        return { deleted: true, key };
      } catch (err) {
        if (err?.code === 'ENOENT') return { deleted: false, key };
        throw err;
      }
    },

    async listEvidenceKeys() {
      try {
        const entries = await fs.readdir(resolvedBase);
        const keys = [];
        for (const name of entries) {
          if (!name.endsWith('.json')) continue;
          try {
            const parsed = JSON.parse(await fs.readFile(path.join(resolvedBase, name), 'utf8'));
            if (parsed?.key) keys.push(parsed.key);
          } catch {
            // Skip unreadable or partial file
          }
        }
        return keys;
      } catch (err) {
        if (err?.code === 'ENOENT') return [];
        throw err;
      }
    },

    async cleanupOrphanedEvidence(referencedKeys) {
      const keep = referencedKeys instanceof Set ? referencedKeys : new Set(referencedKeys);
      const existing = await this.listEvidenceKeys();
      let deleted = 0;
      for (const key of existing) {
        if (!keep.has(key)) {
          const res = await this.deleteEvidenceBundle('', key);
          if (res.deleted) deleted += 1;
        }
      }
      return { deleted, retained: existing.length - deleted };
    }
  };
}
