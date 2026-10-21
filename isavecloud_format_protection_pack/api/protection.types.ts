
export type ProtectionActivationRequest = {
  deviceId: string;
  protection: "prevent_format_wipe";
  userConfirmationToken: string;
};
