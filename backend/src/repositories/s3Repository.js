import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export function createS3Repository({ region, s3Client = null, memoryObjects = new Map() } = {}) {
  const client = s3Client || new S3Client({ region });

  return {
    memoryObjects,

    async putEvidenceBundle(bucketName, key, data) {
      if (!bucketName) {
        memoryObjects.set(key, data);
        return { bucket: null, key, mode: 'memory-fallback' };
      }

      await client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: JSON.stringify(data),
          ContentType: 'application/json'
        })
      );

      return { bucket: bucketName, key, mode: 's3' };
    },

    async getEvidenceBundle(bucketName, key) {
      if (!bucketName) {
        return memoryObjects.get(key) || null;
      }

      const res = await client.send(
        new GetObjectCommand({
          Bucket: bucketName,
          Key: key
        })
      );
      const text = await res.Body.transformToString();
      return JSON.parse(text);
    }
  };
}
