export type Command = {
  id: number;
  deviceId: number;
  type: string;
  status: 'pending' | 'sent' | 'failed';
  createdAt: string;
};
