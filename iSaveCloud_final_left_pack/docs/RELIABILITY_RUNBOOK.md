# Reliability Runbook

## Incident severity

- SEV1: data loss, security incident, total outage
- SEV2: degraded uploads/downloads, billing failure
- SEV3: partial preview/search/notification failure

## Recovery flow

1. Check Grafana service health dashboard.
2. Check API error rate and latency.
3. Check queue backlog and dead-letter queue.
4. Verify primary and replica bucket replication.
5. Fail over traffic if primary region is unhealthy.
6. Export audit trail for the incident timeline.

## SLO targets

- API availability: 99.9%+
- Upload success: 99.5%+
- P95 API latency: under 400ms for metadata routes
- RPO: under 15 minutes
- RTO: under 60 minutes
