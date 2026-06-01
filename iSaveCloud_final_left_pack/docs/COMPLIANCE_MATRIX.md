# Compliance Matrix

| Area | GDPR | CCPA | SOC2 | HIPAA | PCI-DSS | ISO27001 |
|---|---:|---:|---:|---:|---:|---:|
| Audit logs | Required | Required | Required | Required | Required | Required |
| Data deletion | Required | Required | Recommended | Required | N/A | Recommended |
| Encryption at rest | Strongly recommended | Strongly recommended | Required | Required | Required | Required |
| Access reviews | Recommended | Recommended | Required | Required | Required | Required |
| Vendor risk | Recommended | Recommended | Required | Required | Required | Required |
| Incident response | Required | Required | Required | Required | Required | Required |
| DPA/BAA | Required as applicable | Required as applicable | Recommended | Required | N/A | Recommended |

## Implementation notes

- Billing data should be tokenized by Stripe. Do not store raw card data.
- Health documents require HIPAA-specific BAA/vendor controls.
- Provide user export/delete endpoints for GDPR/CCPA.
