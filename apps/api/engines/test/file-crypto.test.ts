import { describe, it, expect } from "vitest";
import { FileEncryptionService, KeyWrapper } from "../src/dfe/crypto";

const wrapper: KeyWrapper = {
  async wrapDataKey(_t, _o, key) { return { kid: "test-kid", wrappedKey: Buffer.from(key.toString("base64")) }; },
  // (tenant, object, kid, wrappedKey): the original took the kid as the wrapped key
  async unwrapDataKey(_t, _o, _kid, wrapped) { return Buffer.from(wrapped.toString(), "base64"); }
};

describe("application file encryption", () => {
  it("round-trips encrypted content", async () => {
    const svc = new FileEncryptionService(wrapper);
    const plaintext = Buffer.from("private iSaveCloud content");
    const encrypted = await svc.encrypt({ tenantId: "t1", objectId: "o1", plaintext });
    expect(encrypted.ciphertext.equals(plaintext)).toBe(false);
    expect((await svc.decrypt(encrypted)).equals(plaintext)).toBe(true);
  });
  it("rejects tampered ciphertext", async () => {
    const svc = new FileEncryptionService(wrapper);
    const encrypted = await svc.encrypt({ tenantId: "t1", objectId: "o1", plaintext: Buffer.from("secret") });
    encrypted.ciphertext[0] ^= 1;
    await expect(svc.decrypt(encrypted)).rejects.toThrow("CIPHERTEXT_AUTHENTICATION_FAILED");
  });
});
