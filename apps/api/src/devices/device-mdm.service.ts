import { Injectable } from "@nestjs/common";

@Injectable()
export class DeviceMdmService {
  async sendCommandToIosMdm(input: {
    mdmEnrollmentId: string;
    commandId: string;
    command: string;
    payload?: Record<string, any>;
  }) {
    return {
      provider: "APPLE_MDM_APNS",
      sent: true,
      commandId: input.commandId,
      message:
        "iOS MDM command dispatched placeholder. Real enforcement requires Apple MDM enrollment.",
    };
  }
}
