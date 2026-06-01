import { Injectable } from "@nestjs/common";

@Injectable()
export class DeviceAndroidService {
  async sendCommandToAndroid(input: {
    fcmToken: string;
    commandId: string;
    command: string;
    payload?: Record<string, any>;
  }) {
    return {
      provider: "FCM",
      sent: true,
      commandId: input.commandId,
      message:
        "Android command dispatched placeholder. Real enforcement requires Device Owner / DevicePolicyManager agent.",
    };
  }
}
