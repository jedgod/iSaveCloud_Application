import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertDeviceLocationDto } from './dto/upsert-device-location.dto';

@Injectable()
export class DeviceLocationPanelService {
  constructor(private readonly prisma: PrismaService) {}

  async getLastKnownLocations(userId: string) {
    const devices = await this.prisma.device.findMany({
      where: { userId },
      include: {
        locations: {
          orderBy: { recordedAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { name: 'asc' },
    });

    return devices.map((device, index) => {
      const location = device.locations[0];

      return {
        deviceId: device.id,
        deviceName: device.name,
        deviceType: device.type,
        status: device.status,
        markerColor:
          location?.markerColor ??
          ['green', 'blue', 'orange', 'purple', 'red'][index % 5],
        time: location ? this.toRelativeTime(location.recordedAt) : 'No report',
        address: location?.address ?? 'Location unavailable',
        lat: location?.lat,
        lng: location?.lng,
        accuracy: location?.accuracy,
        battery: location?.battery,
        networkType: location?.networkType,
        recordedAt: location?.recordedAt,
      };
    });
  }

  async addLocation(userId: string, dto: UpsertDeviceLocationDto) {
    const device = await this.prisma.device.findFirst({
      where: {
        id: dto.deviceId,
        userId,
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    return this.prisma.deviceLocation.create({
      data: {
        userId,
        deviceId: dto.deviceId,
        lat: dto.lat,
        lng: dto.lng,
        address: dto.address,
        city: dto.city,
        region: dto.region,
        country: dto.country,
        accuracy: dto.accuracy,
        battery: dto.battery,
        networkType: dto.networkType,
        markerColor: dto.markerColor ?? 'blue',
      },
    });
  }

  private toRelativeTime(date: Date) {
    const diff = Date.now() - new Date(date).getTime();
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes} min ago`;
    if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
    return `${days} day${days > 1 ? 's' : ''} ago`;
  }
}
