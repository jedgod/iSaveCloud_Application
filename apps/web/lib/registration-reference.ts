type RegistrationReference = {uniqueDeviceId: string; registrationStatus: string; trustStatus: string};

// Explicit allowlist: caller objects may contain identifiers or credentials that must never reach a QR/export.
export function createRegistrationReference(device: RegistrationReference): string {
  return JSON.stringify({type: 'iSaveCloud registration reference', deviceId: device.uniqueDeviceId,
    registrationStatus: device.registrationStatus, trustStatus: device.trustStatus});
}
