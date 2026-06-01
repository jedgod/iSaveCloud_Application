# iSaveCloud Architecture

```txt
Web Portal      Mobile App       Admin Portal
    \              |              /
     \             |             /
              API Gateway
                  |
  Auth | Files | Vault | Sharing | Billing | Devices
                  |
        PostgreSQL + Object Storage + Redis
                  |
        BullMQ Workers + Notifications
```

Security principles:
- Zero plaintext vault secrets
- Signed upload/download URLs
- Device trust and session revocation
- Audit every privileged action
- Quota enforcement by subscription plan
