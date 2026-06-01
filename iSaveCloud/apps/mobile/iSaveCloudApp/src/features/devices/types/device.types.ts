export type DeviceType = "smartphone" | "tablet" | "smartwatch" | "laptop" | "other";

export type DeviceStatus = "ACTIVE" | "LOST" | "STOLEN" | "RECOVERED" | "ARCHIVED";

export interface RegisterDeviceFormValues {
  firstName: string;
  middleName?: string;
  lastName: string;

  addressLine1: string;
  addressLine2?: string;
  zipCode: string;
  city: string;
  state?: string;
  country: string;
  countryCode: string;

  phoneNumber: string;
  altPhoneNumber?: string;

  deviceType: DeviceType | "";
  brand?: string;
  modelNumber: string;
  serialNumber?: string;
  imei?: string;
  meid?: string;
  esn?: string;

  photoUri?: string | null;
  proofOfPurchaseUri?: string | null;
}

export interface DeviceRecord {
  id: string;
  userId: string;
  deviceType: DeviceType;
  brand?: string | null;
  modelNumber: string;
  serialNumber?: string | null;
  imeiMasked?: string | null;
  meidMasked?: string | null;
  esnMasked?: string | null;
  status: DeviceStatus;
  photoUrl?: string | null;
  proofOfPurchaseUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterDeviceResponse {
  success: boolean;
  message: string;
  device: DeviceRecord;
}