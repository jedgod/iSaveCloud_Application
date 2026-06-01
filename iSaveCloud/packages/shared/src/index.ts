export const APP_NAME = "iSave Cloud";
export const DEVICE_STATUSES = ["SAFE", "WATCHING", "LOST", "STOLEN", "RECOVERED"] as const;
export type DeviceStatus = typeof DEVICE_STATUSES[number];
