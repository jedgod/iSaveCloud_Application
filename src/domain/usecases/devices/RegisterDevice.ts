import type {IDeviceRepository} from '../../contracts/IDeviceRepository';
import type {Device} from '../../../data/models/Device';

export class RegisterDevice {
  constructor(private deviceRepository: IDeviceRepository) {}

  execute(name: string, platform: Device['platform']) {
    return this.deviceRepository.registerDevice(name, platform);
  }
}
