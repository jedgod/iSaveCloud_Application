export type Device = {
  id: number;
  name: string;
  platform: 'android' | 'ios' | 'web';
  registeredAt?: string;
};
