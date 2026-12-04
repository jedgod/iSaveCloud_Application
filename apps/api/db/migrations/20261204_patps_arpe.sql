-- Verify real repository schema and naming before applying.
CREATE TABLE IF NOT EXISTS arpe_enrollment_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id TEXT NOT NULL, device_id TEXT NOT NULL,
 actor_id TEXT NOT NULL, challenge_id UUID NOT NULL, state TEXT NOT NULL,
 evidence_digest TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS arpe_enrollment_device_time_idx ON arpe_enrollment_events(tenant_id,device_id,created_at DESC);
CREATE TABLE IF NOT EXISTS arpe_management_signals (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id TEXT NOT NULL, device_id TEXT NOT NULL,
 signal TEXT NOT NULL, confidence TEXT NOT NULL CHECK(confidence IN ('LOW','MEDIUM','HIGH')),
 evidence_digest TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS arpe_signals_device_time_idx ON arpe_management_signals(tenant_id,device_id,created_at DESC);
CREATE TABLE IF NOT EXISTS arpe_trust_history (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id TEXT NOT NULL, device_id TEXT NOT NULL,
 previous_state TEXT, new_state TEXT NOT NULL, trust_generation INTEGER NOT NULL,
 reason TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS arpe_platform_policy_receipts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id TEXT NOT NULL, device_id TEXT NOT NULL,
 platform TEXT NOT NULL CHECK(platform IN ('ANDROID','IOS','IPADOS')), policy_version TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('QUEUED','ACKNOWLEDGED','APPLIED','FAILED','UNSUPPORTED')),
 evidence_digest TEXT, received_at TIMESTAMPTZ
);
