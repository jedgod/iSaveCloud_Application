export type RemoteAction =
  | 'LOCK'
  | 'ENABLE_LOST_MODE'
  | 'DISABLE_LOST_MODE'
  | 'REQUEST_LOCATION'
  | 'PLAY_ALARM'
  | 'APPLY_RESET_HARDENING'
  | 'ERASE_DEVICE';

export interface RemoteActionResponse {
  id: string;
  deviceId: string;
  action: RemoteAction;
  status: 'AWAITING_APPROVAL' | 'QUEUED' | 'SENT' | 'ACKNOWLEDGED' | 'FAILED' | 'EXPIRED' | 'REJECTED';
  commandId?: string | null;
}

export class RemoteProtectionApi {
  constructor(private readonly baseUrl: string, private readonly getAccessToken: () => Promise<string>) {}

  async requestAction(input: {
    deviceId: string;
    action: RemoteAction;
    reason: string;
    idempotencyKey: string;
    confirmationPhrase?: string;
  }): Promise<RemoteActionResponse> {
    const token = await this.getAccessToken();
    const response = await fetch(`${this.baseUrl}/mdm/devices/${encodeURIComponent(input.deviceId)}/actions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({
        action: input.action,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        confirmationPhrase: input.confirmationPhrase,
      }),
    });
    if (!response.ok) throw new Error(`Remote action rejected (${response.status}).`);
    return response.json() as Promise<RemoteActionResponse>;
  }

  async approveErase(actionId: string, confirmationPhrase: string): Promise<RemoteActionResponse> {
    const token = await this.getAccessToken();
    const response = await fetch(`${this.baseUrl}/mdm/actions/${encodeURIComponent(actionId)}/approve-erase`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmationPhrase }),
    });
    if (!response.ok) throw new Error(`Erase approval rejected (${response.status}).`);
    return response.json() as Promise<RemoteActionResponse>;
  }
}
