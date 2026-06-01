import type {Device} from '../../data/models/Device';

type DeviceState = {
  devices: Device[];
};

const state: DeviceState = {
  devices: [],
};

export const deviceStore = {
  getState: () => ({...state, devices: [...state.devices]}),
  setDevices: (devices: Device[]) => {
    state.devices = [...devices];
  },
  addDevice: (device: Device) => {
    state.devices = [...state.devices, device];
  },
};
