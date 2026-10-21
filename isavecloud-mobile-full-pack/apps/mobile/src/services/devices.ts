import * as DeviceInfo from "expo-device";
import { Platform } from "react-native";
import { api } from "./api";
export async function getDevices() { const { data } = await api.get("/devices"); return data.devices; }
export async function lookupDevice(payload: any) { const { data } = await api.post("/devices/lookup", payload); return data; }
export async function registerDevice(payload: any) { const { data } = await api.post("/devices/register", payload); return data.device; }
export function buildMobileAutoPayload() { return { registrationSource: "mobile_auto", deviceType: "phone", deviceName: `${DeviceInfo.brand ?? "Mobile"} ${DeviceInfo.modelName ?? "Device"}`, brand: DeviceInfo.brand ?? "Unknown", model: DeviceInfo.modelName ?? "Unknown", modelNumber: DeviceInfo.modelId ?? undefined, osFamily: Platform.OS, osVersion: String(DeviceInfo.osVersion ?? ""), deviceImageUrl: "/devices/generic-phone.png" }; }
