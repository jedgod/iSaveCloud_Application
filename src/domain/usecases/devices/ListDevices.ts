import type {IDeviceRepository} from '../../contracts/IDeviceRepository';

export class ListDevices {
  constructor(private deviceRepository: IDeviceRepository) {}

  execute() {
    return this.deviceRepository.listDevices();
  }
}
