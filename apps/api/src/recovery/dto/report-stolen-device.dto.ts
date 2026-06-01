export class ReportStolenDeviceDto {
  deviceId: string;
  type: "MISSING" | "STOLEN";
  description: string;
  policeCaseNo?: string;
  consentLocationTracking?: boolean;
  notifyTrustedContacts?: boolean;
  lockDevice?: boolean;
  lastKnownLocation?: {
    lat?: number;
    lng?: number;
    label?: string;
    timestamp?: string;
  };
}
