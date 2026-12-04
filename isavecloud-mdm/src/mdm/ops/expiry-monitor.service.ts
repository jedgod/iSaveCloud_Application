import {Inject, Injectable, Logger} from '@nestjs/common';
import forge from 'node-forge';
import {PrismaService} from '../../common/prisma.service';
import {SECRET_PROVIDER, SecretProvider} from '../../common/secrets/secret-provider';

export type ExpiryLevel = 'ok' | 'warn' | 'critical' | 'expired' | 'unreadable';
export type CredentialStatus = {kind: 'apns-certificate' | 'identity-ca' | 'profile-signing-certificate'; serverId: string | null; expiresAt: string | null; daysLeft: number | null; level: ExpiryLevel};

/** An APNs MDM certificate that lapses silently makes every enrolled Apple device unreachable, so this is watched, not remembered. */
export function levelFor(daysLeft: number): ExpiryLevel {
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 7) return 'critical';
  if (daysLeft <= 45) return 'warn';
  return 'ok';
}

const CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;

@Injectable()
export class ExpiryMonitorService {
  private readonly logger = new Logger(ExpiryMonitorService.name);
  private last: {at: Date; credentials: CredentialStatus[]} | null = null;

  constructor(private readonly prisma: PrismaService, @Inject(SECRET_PROVIDER) private readonly secrets: SecretProvider) {}

  /** Last scan result for /health. Never contains a secret, only names, dates and a level. */
  snapshot() {
    const credentials = this.last?.credentials ?? [];
    return {checkedAt: this.last?.at.toISOString() ?? null, // `checkedAt: null` means no scan has run yet (unknown, not failing). A warning level still counts as ok; critical, expired and unreadable do not.
    ok: credentials.every(c => c.level === 'ok' || c.level === 'warn'), credentials};
  }

  /** Reads every enabled Apple server's certificates, records the real expiry, and returns the statuses. Safe to run repeatedly. */
  async scan(now = new Date()): Promise<CredentialStatus[]> {
    const servers = await this.prisma.asSystem(tx => tx.appleMdmServer.findMany({where: {enabled: true}}));
    const credentials: CredentialStatus[] = [];
    const seen = new Map<string, CredentialStatus>();

    const inspect = async (kind: CredentialStatus['kind'], serverId: string | null, ref: string | null | undefined): Promise<CredentialStatus | null> => {
      if (!ref) return null;
      const cached = seen.get(`${kind}:${ref}`);
      if (cached) return {...cached, serverId};
      let status: CredentialStatus;
      try {
        const pem = CERT.exec((await this.secrets.resolve(ref)).toString('utf8'))?.[0];
        if (!pem) throw new Error('no certificate in secret');
        const expires = forge.pki.certificateFromPem(pem).validity.notAfter;
        const daysLeft = Math.floor((expires.getTime() - now.getTime()) / 86_400_000);
        status = {kind, serverId, expiresAt: expires.toISOString(), daysLeft, level: levelFor(daysLeft)};
      } catch {
        // A credential that cannot be read is itself an alert; the reason is deliberately not echoed (it could name a path).
        status = {kind, serverId, expiresAt: null, daysLeft: null, level: 'unreadable'};
      }
      seen.set(`${kind}:${ref}`, status);
      return status;
    };

    for (const server of servers) {
      const results = [
        await inspect('apns-certificate', server.id, server.apnsCertificateRef),
        await inspect('identity-ca', server.id, server.identityCaRef),
        await inspect('profile-signing-certificate', server.id, process.env.APPLE_PROFILE_SIGNING_CERT_SECRET_REF),
      ].filter((s): s is CredentialStatus => s !== null);
      credentials.push(...results);
      const apns = results.find(r => r.kind === 'apns-certificate');
      if (apns?.expiresAt) {
        await this.prisma.asSystem(tx => tx.appleMdmServer.update({where: {id: server.id}, data: {certificateExpires: new Date(apns.expiresAt as string)}}));
      }
    }
    for (const c of credentials) {
      if (c.level === 'ok') continue;
      const line = `credential ${c.kind} ${c.level}${c.daysLeft != null ? ` (${c.daysLeft} days)` : ''}`;
      if (c.level === 'warn') this.logger.warn(line);
      else this.logger.error(line);
    }
    this.last = {at: now, credentials};
    return credentials;
  }
}
