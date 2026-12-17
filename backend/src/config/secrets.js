import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * Cached AWS Secrets Manager loader to avoid per-invocation Secrets Manager calls
 * while supporting secret rotation via TTL expiration.
 */
export function createSecretsProvider({
  region,
  smClient = null,
  cacheTtlMs = 5 * 60 * 1000
} = {}) {
  const client = smClient || new SecretsManagerClient({ region });
  const cache = new Map();

  async function getSecretString(secretArn, fallbackValue = '') {
    if (!secretArn) {
      return fallbackValue;
    }

    const cached = cache.get(secretArn);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const response = await client.send(
      new GetSecretValueCommand({ SecretId: secretArn })
    );

    let secretValue = response.SecretString || '';
    // Support JSON secrets like {"apiKey":"..."} as well as plain strings
    if (secretValue.startsWith('{')) {
      try {
        const parsed = JSON.parse(secretValue);
        secretValue = parsed.apiKey || parsed.key || parsed.secret || secretValue;
      } catch {
        // Keep raw string if not valid JSON
      }
    }

    cache.set(secretArn, {
      value: secretValue,
      expiresAt: Date.now() + cacheTtlMs
    });

    return secretValue;
  }

  function clearCache() {
    cache.clear();
  }

  return { getSecretString, clearCache };
}
