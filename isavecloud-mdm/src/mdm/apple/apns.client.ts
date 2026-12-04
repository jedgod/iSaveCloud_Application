import {Injectable} from '@nestjs/common';
import http2 from 'http2';

export type ApnsResult = {status: number; reason?: string; apnsId?: string};
export type ApnsRequest = {deviceToken: string; topic: string; pushMagic: string; cert: Buffer; key: Buffer; sandbox?: boolean};

/** Port so the dispatcher can be tested without Apple, and so a different transport (a proxy) can be swapped in. */
export interface ApnsTransport {
  push(request: ApnsRequest): Promise<ApnsResult>;
}
export const APNS_TRANSPORT = Symbol('APNS_TRANSPORT');

/** Outcomes the dispatcher acts on. A 2xx means APNs accepted the wake-up, NOT that the device ran the command. */
export function classifyApns(result: ApnsResult): 'accepted' | 'retry' | 'device_gone' | 'rejected' {
  if (result.status === 200) return 'accepted';
  if (result.status === 410 || result.reason === 'Unregistered' || result.reason === 'BadDeviceToken') return 'device_gone';
  if (result.status === 429 || result.status >= 500) return 'retry';
  return 'rejected'; // 4xx such as a topic or certificate problem: retrying will not help, an operator must fix the provider setup
}

@Injectable()
export class Http2ApnsTransport implements ApnsTransport {
  push(request: ApnsRequest): Promise<ApnsResult> {
    const host = request.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
    return new Promise((resolve, reject) => {
      const session = http2.connect(host, {cert: request.cert, key: request.key});
      const timer = setTimeout(() => {
        session.destroy();
        reject(new Error('APNs timeout'));
      }, 10_000);
      session.on('error', error => {
        clearTimeout(timer);
        reject(error);
      });
      const stream = session.request({
        ':method': 'POST',
        ':path': `/3/device/${request.deviceToken}`,
        'apns-topic': request.topic,
        // MDM pushes carry only the PushMagic; the device then connects to the MDM server to fetch work.
        'apns-push-type': 'mdm',
        'apns-priority': '10',
      });
      let apnsId: string | undefined;
      let status = 0;
      let body = '';
      stream.on('response', headers => {
        status = Number(headers[':status']);
        apnsId = String(headers['apns-id'] ?? '');
      });
      stream.setEncoding('utf8');
      stream.on('data', chunk => (body += chunk));
      stream.on('end', () => {
        clearTimeout(timer);
        session.close();
        let reason: string | undefined;
        try {
          reason = body ? (JSON.parse(body) as {reason?: string}).reason : undefined;
        } catch {
          reason = undefined;
        }
        resolve({status, reason, apnsId});
      });
      stream.on('error', error => {
        clearTimeout(timer);
        session.destroy();
        reject(error);
      });
      stream.end(JSON.stringify({mdm: request.pushMagic}));
    });
  }
}
