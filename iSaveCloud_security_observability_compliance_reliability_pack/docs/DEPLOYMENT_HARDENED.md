# Hardened Deployment Guide

1. Provision Terraform resources.
2. Enable S3 versioning, object lock, lifecycle, and replication.
3. Configure KMS key aliases and automatic key rotation.
4. Configure WAF/ModSecurity or cloud WAF.
5. Deploy API with HPA and PodDisruptionBudget.
6. Enable Prometheus, Grafana, OpenTelemetry, Sentry, and ELK.
7. Enable CI security scans and SBOM export.
8. Run load and chaos tests before production cutover.
9. Use blue/green or canary rollout.
10. Confirm audit export to SIEM.
