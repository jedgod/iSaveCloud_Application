export class DeviceEntity {
  id!: string;
  userId!: string;
  deviceType!: string;
  brand!: string | null;
  modelNumber!: string;
  serialNumber!: string | null;
  imeiMasked!: string | null;
  meidMasked!: string | null;
  esnMasked!: string | null;
  status!: 'ACTIVE' | 'LOST' | 'STOLEN' | 'RECOVERED' | 'ARCHIVED';
  photoUrl!: string | null;
  proofOfPurchaseUrl!: string | null;
  createdAt!: string;
  updatedAt!: string;
}