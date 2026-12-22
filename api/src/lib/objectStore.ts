/**
 * Venturelyx :: object storage (MinIO, S3-compatible).
 *
 * infra/docker-compose.data.yml has run a MinIO container since before
 * this file existed (MINIO_ROOT_USER/MINIO_ROOT_PASSWORD have been in
 * infra/.env.example the whole time, and db/migrations/* already has a
 * `files` table shaped around a bucket+object_key pair) — nothing in the
 * app actually wrote to it until now. This is that first writer.
 *
 * Uses the root MinIO credentials directly rather than a scoped IAM
 * user/policy — MinIO's S3 API port (9000) is bound to 127.0.0.1 only
 * (never reachable outside the host), and this is the only service that
 * talks to it, so the usual argument for a least-privilege service
 * account is weaker here than it would be for a credential that left
 * this network. Worth tightening with a real service account later if
 * a second, less-trusted consumer of this bucket ever shows up.
 *
 * No bucket is assumed to exist — ensureBucket() is called before every
 * write path exercises a bucket for the first time, and does nothing
 * (one cheap HeadBucket) once it already does.
 */
import {
  S3Client, HeadBucketCommand, CreateBucketCommand, PutObjectCommand,
  GetObjectCommand, DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';

const ENDPOINT = process.env.MINIO_ENDPOINT ?? 'http://minio:9000';
const ACCESS_KEY = process.env.MINIO_ACCESS_KEY ?? '';
const SECRET_KEY = process.env.MINIO_SECRET_KEY ?? '';

let client: S3Client | null = null;

/** Null means object storage isn't configured in this environment (e.g.
 *  staging, which runs no MinIO container at all — infra/staging/docker-
 *  compose.yml's own header lists it among the services deliberately left
 *  out). Callers treat that the same way lib/email.ts treats no SMTP
 *  configured: report it clearly, never throw past it. */
export function getObjectStoreClient(): S3Client | null {
  if (!ACCESS_KEY || !SECRET_KEY) return null;
  if (!client) {
    client = new S3Client({
      endpoint: ENDPOINT,
      region: 'us-east-1', // meaningless to MinIO, required by the SDK
      forcePathStyle: true, // MinIO needs path-style (bucket in the path), not virtual-hosted
      credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
    });
  }
  return client;
}

const ensuredBuckets = new Set<string>();

async function ensureBucket(s3: S3Client, bucket: string): Promise<void> {
  if (ensuredBuckets.has(bucket)) return;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  }
  ensuredBuckets.add(bucket);
}

export async function putObject(
  bucket: string, key: string, body: Buffer, contentType: string,
): Promise<void> {
  const s3 = getObjectStoreClient();
  if (!s3) throw new Error('Object storage is not configured in this environment');
  await ensureBucket(s3, bucket);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
}

export async function getObjectStream(bucket: string, key: string): Promise<Readable> {
  const s3 = getObjectStoreClient();
  if (!s3) throw new Error('Object storage is not configured in this environment');
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return res.Body as Readable;
}

export async function deleteObject(bucket: string, key: string): Promise<void> {
  const s3 = getObjectStoreClient();
  if (!s3) return; // nothing to clean up if storage was never configured
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
