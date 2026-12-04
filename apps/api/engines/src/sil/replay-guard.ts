import { SecurityPorts } from "./ports";
import { CommandPayload } from "./types";

/** Device-side verifier must independently verify signature, audience, expiry and nonce. */
export async function reserveCommandNonce(ports: SecurityPorts, p: CommandPayload, now = Date.now()): Promise<void> {
  if (p.version !== 1) throw new Error("UNSUPPORTED_COMMAND_VERSION");
  if (p.issuedAt > now + 30_000 || p.expiresAt <= now || p.expiresAt - p.issuedAt > 90_000)
    throw new Error("COMMAND_EXPIRED_OR_INVALID_TIME");
  if (!p.commandId || !p.nonce || !p.deviceId || !p.tenantId || !p.audience)
    throw new Error("MALFORMED_COMMAND");
  const reserved = await ports.reserveNonce({
    tenantId: p.tenantId, deviceId: p.deviceId, nonce: p.nonce,
    expiresAt: new Date(p.expiresAt)
  });
  if (!reserved) throw new Error("COMMAND_REPLAY_DETECTED");
}
