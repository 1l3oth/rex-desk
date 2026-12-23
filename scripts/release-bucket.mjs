// The downloads bucket, through the AWS command line: Cloudflare R2 or AWS S3; both speak the S3 API.
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const missing = /NoSuchKey|Not Found|\(404\)/i, changed = /PreconditionFailed|ConditionalRequestConflict|\(412\)|\(409\)/i;

export function openBucket(run = (args, options) => execFileSync('aws', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })) {
  const name = process.env.RELEASE_S3_BUCKET;
  if (!name) throw new Error('Set RELEASE_S3_BUCKET (and AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY; RELEASE_S3_ENDPOINT for R2) to upload.');
  const endpoint = process.env.RELEASE_S3_ENDPOINT ? ['--endpoint-url', process.env.RELEASE_S3_ENDPOINT] : [];
  // R2 has one region called "auto" and rejects the extra checksums newer AWS CLIs send by default.
  // Each installer goes up in one piece: R2 now and then loses a part of a file sent in parallel pieces, and the whole upload fails.
  const work = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-aws-')), settings = path.join(work, 'config');
  writeFileSync(settings, ['[default]', 's3 =', '  multipart_threshold = 4GB', ''].join('\n'));
  const env = { ...process.env, AWS_CONFIG_FILE: settings, AWS_DEFAULT_REGION: process.env.RELEASE_S3_REGION || process.env.AWS_DEFAULT_REGION || 'auto', AWS_PAGER: '',
    AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required', AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required' };
  const s3 = (args, stdio = 'inherit') => run(['s3', ...args, ...endpoint], { stdio, env });
  const api = args => run(['s3api', ...args, ...endpoint, '--output', 'json'], { stdio: ['ignore', 'pipe', 'pipe'], env });
  const said = error => `${error?.stderr || ''} ${error?.message || ''}`;
  return {
    get(key) {
      const file = path.join(work, 'read.json');
      let answer; try { answer = JSON.parse(api(['get-object', '--bucket', name, '--key', key, file])); } catch (error) { if (missing.test(said(error))) return null; throw error; }
      return { value: JSON.parse(readFileSync(file, 'utf8')), etag: answer.ETag };
    },
    // Writes only over the copy that was read (its ETag), or only when there is none yet. False: someone else wrote first.
    put(key, value, etag) {
      const file = path.join(work, 'write.json');
      writeFileSync(file, JSON.stringify(value, null, 2));
      try { api(['put-object', '--bucket', name, '--key', key, '--body', file, '--content-type', 'application/json', '--cache-control', 'no-cache', ...(etag ? ['--if-match', etag] : ['--if-none-match', '*'])]); return true; }
      catch (error) { if (changed.test(said(error)) || etag && missing.test(said(error))) return false; throw error; }
    },
    upload(folder, version) { s3(['cp', folder, `s3://${name}/releases/${version}`, '--recursive', '--cache-control', 'public, max-age=31536000, immutable']); },
    // Every file under releases/, as { version, at }.
    list() {
      return s3(['ls', `s3://${name}/releases/`, '--recursive'], ['ignore', 'pipe', 'inherit']).split(/\r?\n/).map(line => line.match(/^(\S+ \S+)\s+\d+\s+releases\/([^/]+)\//)).filter(Boolean)
        .map(([, at, version]) => ({ version, at: Date.parse(at.replace(' ', 'T')) }));
    },
    remove(version) { s3(['rm', `s3://${name}/releases/${version}/`, '--recursive']); },
  };
}
