import type {Device} from '../../data/models/Device';

export interface IDeviceRepository {
  registerDevice(name: string, platform: Device['platform']): Promise<Device>;
  listDevices(): Promise<Device[]>;
}
