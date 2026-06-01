import type {IDeviceRepository} from '../../domain/contracts/IDeviceRepository';
import type {Device} from '../models/Device';

export class DeviceRepository implements IDeviceRepository {
  private devices: Device[] = [];
  private idCounter = 1;

  async registerDevice(name: string, platform: Device['platform']): Promise<Device> {
    const device: Device = {
      id: this.idCounter++,
      name,
      platform,
      registeredAt: new Date().toISOString(),
    };
    this.devices.push(device);
    return device;
  }

  async listDevices(): Promise<Device[]> {
    return [...this.devices];
  }
}
