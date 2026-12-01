import forge from 'node-forge';
import request from 'supertest';
import type {INestApplication} from '@nestjs/common';
import {buildPlist, parsePlist} from '../../src/mdm/apple/plist';
import {signBody} from './pki';

export const CHECKIN = 'application/x-apple-aspen-mdm-checkin';
export const CONNECT = 'application/x-apple-aspen-mdm';
export const TOPIC = 'com.apple.mgmt.External.test-topic';

/** A simulated iPhone: it installs the downloaded profile, keeps the identity from it, and signs every request exactly like iOS does. */
export class AppleDevice {
  signer!: {certificate: forge.pki.Certificate; privateKey: forge.pki.rsa.PrivateKey};
  constructor(private readonly app: INestApplication, readonly udid: string) {}

  /** `profileXml` is the body served by GET /api/mdm/apple/enroll/:token */
  install(profileXml: string) {
    const profile = parsePlist(Buffer.from(profileXml));
    const identity = (profile['PayloadContent'] as Record<string, unknown>[]).find(p => p['PayloadType'] === 'com.apple.security.pkcs12') as Record<string, unknown>;
    const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer((identity['PayloadContent'] as Buffer).toString('binary')), identity['Password'] as string);
    const key = (p12.getBags({bagType: forge.pki.oids.pkcs8ShroudedKeyBag})[forge.pki.oids.pkcs8ShroudedKeyBag] ?? [])[0].key as forge.pki.rsa.PrivateKey;
    const cert = (p12.getBags({bagType: forge.pki.oids.certBag})[forge.pki.oids.certBag] ?? []).map(b => b.cert as forge.pki.Certificate).find(c => c.subject.getField('CN')?.value.startsWith('isavecloud-')) as forge.pki.Certificate;
    this.signer = {certificate: cert, privateKey: key};
    return profile;
  }

  private async send(path: string, type: string, message: Record<string, unknown>, opts: {tamper?: boolean; sigFrom?: AppleDevice['signer']; method?: 'put' | 'post'} = {}) {
    const body = Buffer.from(buildPlist(message));
    const signature = signBody(body, opts.sigFrom ?? this.signer);
    const sent = opts.tamper ? Buffer.concat([body, Buffer.from('\n')]) : body;
    return request(this.app.getHttpServer())[opts.method ?? 'put'](path).set('content-type', type).set('mdm-signature', signature).send(sent);
  }

  authenticate(extra: Record<string, unknown> = {}) {
    return this.send('/api/mdm/apple/checkin', CHECKIN, {MessageType: 'Authenticate', UDID: this.udid, Topic: TOPIC, OSVersion: '18.1', ProductName: 'iPhone15,2', SerialNumber: 'SERIAL-001', BuildVersion: '22B83', ...extra});
  }

  tokenUpdate(over: Record<string, unknown> = {}) {
    return this.send('/api/mdm/apple/checkin', CHECKIN, {MessageType: 'TokenUpdate', UDID: this.udid, Topic: TOPIC, Token: Buffer.alloc(32, 0xab), PushMagic: 'push-magic-secret', UnlockToken: Buffer.from('unlock-token-secret'), ...over});
  }

  checkout() {
    return this.send('/api/mdm/apple/checkin', CHECKIN, {MessageType: 'CheckOut', UDID: this.udid, Topic: TOPIC});
  }

  connect(message: Record<string, unknown>, opts: Parameters<AppleDevice['send']>[3] = {}) {
    return this.send('/api/mdm/apple/connect', CONNECT, {UDID: this.udid, ...message}, opts);
  }

  idle() {
    return this.connect({Status: 'Idle'});
  }

  ack(commandUuid: string, extra: Record<string, unknown> = {}) {
    return this.connect({Status: 'Acknowledged', CommandUUID: commandUuid, ...extra});
  }

  /** Parses a command out of a connect response (`undefined` when the server had nothing to send). */
  static command(res: request.Response): {uuid: string; type: string; body: Record<string, unknown>} | undefined {
    if (!res.text && !(res.body && Buffer.isBuffer(res.body) && res.body.length)) return undefined;
    const text = res.text || Buffer.from(res.body).toString('utf8');
    if (!text.trim()) return undefined;
    const parsed = parsePlist(Buffer.from(text));
    const body = parsed['Command'] as Record<string, unknown>;
    return {uuid: String(parsed['CommandUUID']), type: String(body['RequestType']), body};
  }
}
