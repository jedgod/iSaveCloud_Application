import { describe, it, expect } from "vitest";
import { evaluateEvent } from "../src/rep/rules";

const event = (type: any, severity: any = "HIGH") => ({
  eventId: "evt1", occurredAt: new Date().toISOString(), sequence: 1,
  type, severity, summary: "test", evidence: {}
});

describe("endpoint detection rules", () => {
  it("creates critical ransomware signal", () => {
    expect(evaluateEvent(event("RANSOMWARE_BEHAVIOR"))?.severity).toBe("CRITICAL");
  });
  it("detects agent tampering", () => {
    expect(evaluateEvent(event("AGENT_TAMPER"))?.incidentType).toBe("ENDPOINT_DEFENSE_TAMPERING");
  });
  it("does not create incident for heartbeat", () => {
    expect(evaluateEvent(event("HEARTBEAT", "INFO"))).toBeNull();
  });
});
