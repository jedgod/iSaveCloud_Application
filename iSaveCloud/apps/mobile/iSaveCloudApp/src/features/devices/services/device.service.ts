import {
  DeviceRecord,
  RegisterDeviceFormValues,
  RegisterDeviceResponse,
} from "../types/device.types";

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL || "http://localhost:4000/api";

async function getAuthToken(): Promise<string | null> {
  return null;
}

function appendIfPresent(formData: FormData, key: string, value?: string | null) {
  if (value !== undefined && value !== null && value !== "") {
    formData.append(key, value);
  }
}

function appendFile(formData: FormData, key: string, uri?: string | null) {
  if (!uri) return;

  const filename = uri.split("/").pop() || `${key}.jpg`;
  const ext = filename.split(".").pop()?.toLowerCase() || "jpg";

  formData.append(key, {
    uri,
    name: filename,
    type: ext === "png" ? "image/png" : "image/jpeg",
  } as any);
}

export async function registerDevice(
  values: RegisterDeviceFormValues
): Promise<RegisterDeviceResponse> {
  const token = await getAuthToken();

  const formData = new FormData();

  appendIfPresent(formData, "firstName", values.firstName);
  appendIfPresent(formData, "middleName", values.middleName);
  appendIfPresent(formData, "lastName", values.lastName);

  appendIfPresent(formData, "addressLine1", values.addressLine1);
  appendIfPresent(formData, "addressLine2", values.addressLine2);
  appendIfPresent(formData, "zipCode", values.zipCode);
  appendIfPresent(formData, "city", values.city);
  appendIfPresent(formData, "state", values.state);
  appendIfPresent(formData, "country", values.country);
  appendIfPresent(formData, "countryCode", values.countryCode);

  appendIfPresent(formData, "phoneNumber", values.phoneNumber);
  appendIfPresent(formData, "altPhoneNumber", values.altPhoneNumber);

  appendIfPresent(formData, "deviceType", values.deviceType);
  appendIfPresent(formData, "brand", values.brand);
  appendIfPresent(formData, "modelNumber", values.modelNumber);
  appendIfPresent(formData, "serialNumber", values.serialNumber);
  appendIfPresent(formData, "imei", values.imei);
  appendIfPresent(formData, "meid", values.meid);
  appendIfPresent(formData, "esn", values.esn);

  appendFile(formData, "photo", values.photoUri);
  appendFile(formData, "proofOfPurchase", values.proofOfPurchaseUri);

  const response = await fetch(`${API_BASE_URL}/devices/register`, {
    method: "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: formData,
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.message || "Failed to register device");
  }

  return data;
}

export async function listDevices(): Promise<DeviceRecord[]> {
  const token = await getAuthToken();

  const response = await fetch(`${API_BASE_URL}/devices`, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.message || "Failed to load devices");
  }

  return data.devices || data;
}

export async function getDeviceById(id: string): Promise<DeviceRecord> {
  const token = await getAuthToken();

  const response = await fetch(`${API_BASE_URL}/devices/${id}`, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.message || "Failed to load device");
  }

  return data.device || data;
}

export async function updateDeviceStatus(
  id: string,
  status: DeviceRecord["status"]
): Promise<DeviceRecord> {
  const token = await getAuthToken();

  const response = await fetch(`${API_BASE_URL}/devices/${id}/status`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ status }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.message || "Failed to update device status");
  }

  return data.device || data;
}