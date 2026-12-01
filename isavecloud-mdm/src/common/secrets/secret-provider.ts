import {Injectable, Logger, Optional} from '@nestjs/common';
import {readFile} from 'fs/promises';

/**
 * Secrets (APNs certificate and key, ADE token, Android service-account JSON, data-encryption keys) are referenced from the database by URI
 * and resolved here at use time. Supported references:
 *   env://NAME                       value of an environment variable (development, CI)
 *   file:///abs/path                 file contents (a mounted Kubernetes/Docker secret)
 *   gcp-secret://projects/P/secrets/S/versions/V     Google Secret Manager (Application Default Credentials / workload identity)
 *   secret-manager://name           alias for gcp-secret under MDM_SECRET_MANAGER_PROJECT (the form used in .env.example)
 * Plaintext is cached in memory for a short time only and never logged.
 */
export interface SecretProvider {
  resolve(ref: string): Promise<Buffer>;
}

export const SECRET_PROVIDER = Symbol('SECRET_PROVIDER');

type Fetcher = (resource: string) => Promise<Buffer>;

@Injectable()
export class DefaultSecretProvider implements SecretProvider {
  private readonly logger = new Logger(DefaultSecretProvider.name);
  private readonly cache = new Map<string, {value: Buffer; expires: number}>();

  // Both parameters exist for tests; in the application they are never provided, so Nest must not try to inject them.
  constructor(@Optional() private readonly fetchGcp: Fetcher = gcpFetcher, @Optional() private readonly ttlMs: number = 5 * 60_000) {}

  async resolve(ref: string): Promise<Buffer> {
    const hit = this.cache.get(ref);
    if (hit && hit.expires > Date.now()) return Buffer.from(hit.value);
    const value = await this.load(ref);
    this.cache.set(ref, {value: Buffer.from(value), expires: Date.now() + this.ttlMs});
    return value;
  }

  private async load(ref: string): Promise<Buffer> {
    const production = process.env.NODE_ENV === 'production';
    if (ref.startsWith('env://')) {
      if (production && process.env.MDM_ALLOW_ENV_SECRETS !== 'true') throw new Error('env:// secret references are not allowed in production');
      const value = process.env[ref.slice('env://'.length)];
      if (!value) throw new Error('Secret reference could not be resolved');
      return Buffer.from(value, 'utf8');
    }
    if (ref.startsWith('file://')) {
      return readFile(ref.slice('file://'.length));
    }
    if (ref.startsWith('gcp-secret://')) {
      return this.fetchGcp(ref.slice('gcp-secret://'.length));
    }
    if (ref.startsWith('secret-manager://')) {
      const project = process.env.MDM_SECRET_MANAGER_PROJECT;
      if (!project) throw new Error('MDM_SECRET_MANAGER_PROJECT is required for secret-manager:// references');
      const name = ref.slice('secret-manager://'.length).replace(/[^A-Za-z0-9_-]+/g, '-');
      return this.fetchGcp(`projects/${project}/secrets/${name}/versions/latest`);
    }
    // Never echo the reference's path or value into an error that could reach a log aggregator.
    this.logger.error('Unsupported secret reference scheme');
    throw new Error('Unsupported secret reference scheme');
  }
}

async function gcpFetcher(resource: string): Promise<Buffer> {
  const {google} = await import('googleapis');
  const auth = new google.auth.GoogleAuth({scopes: ['https://www.googleapis.com/auth/cloud-platform']});
  const secretmanager = google.secretmanager({version: 'v1', auth});
  const response = await secretmanager.projects.secrets.versions.access({name: resource});
  const data = response.data.payload?.data;
  if (!data) throw new Error('Secret has no payload');
  return Buffer.from(data, 'base64');
}
