import { Injectable } from '@nestjs/common';
import crypto from 'crypto';

@Injectable()
export class DeviceFingerprintService {
  fingerprint(input: { userAgent?: string; acceptLanguage?: string; platform?: string; deviceId?: string }) {
    const raw = [input.userAgent, input.acceptLanguage, input.platform, input.deviceId].join('|');
    return crypto.createHash('sha256').update(raw).digest('hex');
  }
}
