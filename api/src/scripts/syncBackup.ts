/**
 * Venturelyx :: pushes one backup file to the "second location" nightly
 * backups sync to (Part 2 of the 2026-12-22 ops brief), and prunes/lists
 * what's there. Called from scripts/backup-postgres.sh and
 * scripts/restoreTest.sh — neither shells out to `mc` or hand-rolls S3
 * signing; this is the one place that talks to the bucket.
 *
 * Built to make "add a real second location later" a config change, not
 * a rewrite: BACKUP_SYNC_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET, each
 * falling back to the app's own MINIO_* vars (lib/objectStore.ts) when
 * unset. Today both resolve to the same local MinIO — this host has no
 * second disk yet (asked the user; MinIO-on-this-disk is the deliberate,
 * known-weaker stopgap: protects against accidental deletion/corruption,
 * NOT physical disk failure). Once a real off-host target exists
 * (another host's MinIO, a cloud S3-compatible bucket), setting these
 * four vars points every backup script at it with no code change.
 *
 *   node dist/scripts/syncBackup.js upload <localPath> <key>
 *   node dist/scripts/syncBackup.js download <key> <localPath>
 *   node dist/scripts/syncBackup.js delete <key>
 *   node dist/scripts/syncBackup.js list [prefix]   -- prints one key per line
 */
import { createReadStream, createWriteStream, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import {
  S3Client, HeadBucketCommand, CreateBucketCommand, PutObjectCommand,
  GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command,
} from '@aws-sdk/client-s3';

// || not ??: docker compose passes an unset var through as an empty string.
const ENDPOINT = process.env.BACKUP_SYNC_ENDPOINT || process.env.MINIO_ENDPOINT || 'http://minio:9000';
const ACCESS_KEY = process.env.BACKUP_SYNC_ACCESS_KEY || process.env.MINIO_ACCESS_KEY || '';
const SECRET_KEY = process.env.BACKUP_SYNC_SECRET_KEY || process.env.MINIO_SECRET_KEY || '';
const BUCKET = process.env.BACKUP_SYNC_BUCKET || 'venturelyx-backups';

function client(): S3Client {
  if (!ACCESS_KEY || !SECRET_KEY) {
    console.error('FATAL: no backup-sync credentials (BACKUP_SYNC_* or MINIO_* all unset)');
    process.exit(1);
  }
  return new S3Client({
    endpoint: ENDPOINT,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
  });
}

async function ensureBucket(s3: S3Client): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
  }
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  const s3 = client();

  if (cmd === 'upload') {
    if (!a || !b) { console.error('usage: syncBackup.js upload <localPath> <key>'); process.exit(1); }
    await ensureBucket(s3);
    const size = statSync(a).size;
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET, Key: b, Body: createReadStream(a), ContentLength: size,
    }));
    console.log(`uploaded ${a} -> ${BUCKET}/${b} (${size} bytes)`);
    return;
  }

  if (cmd === 'download') {
    if (!a || !b) { console.error('usage: syncBackup.js download <key> <localPath>'); process.exit(1); }
    const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: a }));
    await pipeline(res.Body as Readable, createWriteStream(b));
    console.log(`downloaded ${BUCKET}/${a} -> ${b}`);
    return;
  }

  if (cmd === 'delete') {
    if (!a) { console.error('usage: syncBackup.js delete <key>'); process.exit(1); }
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: a }));
    console.log(`deleted ${BUCKET}/${a}`);
    return;
  }

  if (cmd === 'list') {
    let token: string | undefined;
    const keys: string[] = [];
    try {
      do {
        const res = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: a, ContinuationToken: token }));
        for (const obj of res.Contents ?? []) if (obj.Key) keys.push(obj.Key);
        token = res.NextContinuationToken;
      } while (token);
    } catch (err) {
      // No bucket yet means no backups have ever synced — an empty list
      // is the correct answer, not a crash (the first-ever upload run
      // creates it via ensureBucket).
      if ((err as { Code?: string }).Code !== 'NoSuchBucket') throw err;
    }
    for (const k of keys) console.log(k);
    return;
  }

  console.error('usage: syncBackup.js <upload|download|delete|list> ...');
  process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
