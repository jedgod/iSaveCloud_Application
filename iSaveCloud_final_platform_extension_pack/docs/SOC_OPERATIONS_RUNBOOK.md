# iSaveCloud SOC Operations Runbook

Severity:
- SEV1: breach, active exploitation, payment compromise, production outage
- SEV2: auth attack, partial storage outage, billing webhook failure
- SEV3: degraded worker queue, increased error rate
- SEV4: minor alert

Incident flow:
1. Detect alert from SIEM/PagerDuty.
2. Assign incident commander.
3. Freeze risky deploys.
4. Capture logs and audit snapshots.
5. Contain impact.
6. Notify customers if required.
7. Produce postmortem.

Required dashboards:
- Auth anomaly dashboard
- Upload/download error dashboard
- Vault access dashboard
- Billing webhook dashboard
- Storage object lock dashboard
- Admin action audit dashboard
