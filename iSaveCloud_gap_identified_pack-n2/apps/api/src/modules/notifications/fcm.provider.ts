import { Injectable } from '@nestjs/common';
import type { PushMessage, PushProvider } from './push-provider.interface';

@Injectable()
export class FcmProvider implements PushProvider {
  async send(message: PushMessage): Promise<void> {
    // TODO: wire firebase-admin messaging().send()
    console.log('FCM placeholder send', message);
  }
}
