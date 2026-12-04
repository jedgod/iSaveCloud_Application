import { describe, it, expect, vi } from "vitest";
import { reserveCommandNonce } from "../src/sil/replay-guard";
import { SecurityPorts } from "../src/sil/ports";
import { CommandPayload } from "../src/sil/types";

const payload: CommandPayload = {
  version: 1, commandId: "c1", tenantId: "t1", ownerId: "u1", deviceId: "d1",
  action: "DEVICE_LOCK", issuedAt: Date.now(), expiresAt: Date.now() + 30_000,
  nonce: "nonce-1", audience: "isavecloud-device-agent", reason: "test", policyVersion: "1"
};

describe("command replay guard", () => {
  it("rejects reused nonce", async () => {
    const ports = { reserveNonce: vi.fn().mockResolvedValue(false) } as unknown as SecurityPorts;
    await expect(reserveCommandNonce(ports, payload)).rejects.toThrow("COMMAND_REPLAY_DETECTED");
  });
  it("rejects expired command", async () => {
    const ports = { reserveNonce: vi.fn() } as unknown as SecurityPorts;
    await expect(reserveCommandNonce(ports, { ...payload, expiresAt: Date.now() - 1 })).rejects.toThrow();
    expect(ports.reserveNonce).not.toHaveBeenCalled();
  });
});
