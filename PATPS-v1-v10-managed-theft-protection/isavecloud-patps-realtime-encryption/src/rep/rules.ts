import { EndpointEvent, Severity } from "../shared/types";

const rank: Record<Severity, number> = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

export interface Detection {
  incidentType: string;
  severity: Severity;
  rationale: string;
  recommendedResponse: "OBSERVE" | "ALERT_OWNER" | "REVIEW_AND_CONTAIN";
}

export function evaluateEvent(event: EndpointEvent): Detection | null {
  if (event.type === "RANSOMWARE_BEHAVIOR")
    return { incidentType: "POSSIBLE_RANSOMWARE", severity: "CRITICAL",
      rationale: "Agent reported a ransomware behavior signal; validate supporting evidence.",
      recommendedResponse: "REVIEW_AND_CONTAIN" };

  if (event.type === "AGENT_TAMPER" || event.type === "SECURITY_CONTROL_DISABLED")
    return { incidentType: "ENDPOINT_DEFENSE_TAMPERING", severity: "HIGH",
      rationale: "Endpoint protection integrity may have been altered.",
      recommendedResponse: "ALERT_OWNER" };

  if (event.type === "MALWARE_DETECTION")
    return { incidentType: "MALWARE_SIGNAL", severity: event.severity,
      rationale: "A trusted endpoint security source reported a malware detection.",
      recommendedResponse: "REVIEW_AND_CONTAIN" };

  if (event.type === "FILE_BURST_MODIFICATION" && rank[event.severity] >= rank.HIGH)
    return { incidentType: "SUSPICIOUS_FILE_ACTIVITY", severity: "HIGH",
      rationale: "Unusually high file modification activity was reported.",
      recommendedResponse: "ALERT_OWNER" };

  return null;
}
