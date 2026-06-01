import { create } from "zustand";
import {
  DeviceRecord,
  DeviceStatus,
  RegisterDeviceFormValues,
} from "../types/device.types";
import {
  getDeviceById,
  listDevices,
  registerDevice,
  updateDeviceStatus,
} from "../services/device.service";

interface DeviceStoreState {
  devices: DeviceRecord[];
  selectedDevice: DeviceRecord | null;
  loading: boolean;
  error: string | null;

  fetchDevices: () => Promise<void>;
  fetchDevice: (id: string) => Promise<void>;
  createDevice: (values: RegisterDeviceFormValues) => Promise<DeviceRecord>;
  setDeviceStatus: (id: string, status: DeviceStatus) => Promise<void>;
  clearError: () => void;
  reset: () => void;
}

export const useDeviceStore = create<DeviceStoreState>((set, get) => ({
  devices: [],
  selectedDevice: null,
  loading: false,
  error: null,

  fetchDevices: async () => {
    set({ loading: true, error: null });

    try {
      const devices = await listDevices();
      set({ devices, loading: false });
    } catch (error: any) {
      set({
        loading: false,
        error: error?.message || "Failed to load devices",
      });
    }
  },

  fetchDevice: async (id: string) => {
    set({ loading: true, error: null });

    try {
      const device = await getDeviceById(id);
      set({ selectedDevice: device, loading: false });
    } catch (error: any) {
      set({
        loading: false,
        error: error?.message || "Failed to load device",
      });
    }
  },

  createDevice: async (values: RegisterDeviceFormValues) => {
    set({ loading: true, error: null });

    try {
      const result = await registerDevice(values);

      set({
        devices: [result.device, ...get().devices],
        selectedDevice: result.device,
        loading: false,
      });

      return result.device;
    } catch (error: any) {
      set({
        loading: false,
        error: error?.message || "Failed to register device",
      });

      throw error;
    }
  },

  setDeviceStatus: async (id: string, status: DeviceStatus) => {
    set({ loading: true, error: null });

    try {
      const updated = await updateDeviceStatus(id, status);

      set({
        devices: get().devices.map((device) =>
          device.id === id ? updated : device
        ),
        selectedDevice:
          get().selectedDevice?.id === id ? updated : get().selectedDevice,
        loading: false,
      });
    } catch (error: any) {
      set({
        loading: false,
        error: error?.message || "Failed to update device status",
      });

      throw error;
    }
  },

  clearError: () => set({ error: null }),

  reset: () =>
    set({
      devices: [],
      selectedDevice: null,
      loading: false,
      error: null,
    }),
}));