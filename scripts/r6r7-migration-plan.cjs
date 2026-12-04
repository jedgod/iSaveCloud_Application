'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const directory=path.resolve(__dirname,'../apps/api/db/migrations');
const names=['20261123_r6_device_attestation.sql','20261125_r6_rate_limits.sql','20261124_r7_zero_trust.sql','20261125_r7_audit_checkpoints.sql','20261124_assessment_hardening.sql'];
console.log(JSON.stringify({mode:'plan-only',databaseConnections:0,productionApproved:false,
 prerequisites:['Confirm actual production host and workflow','Record approved baseline schema fingerprint and backup/restore evidence','Rehearse against isolated staging with genuine device evidence','Separate production approval'],
 migrations:names.map(name=>({file:`apps/api/db/migrations/${name}`,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex')})),
 rollback:{application:'Redeploy previous approved immutable image; retain additive security schema and audit evidence.',schema:'No automatic destructive down migration. Stop rollout if schema or previous-code compatibility is unverified.',commands:'Quiesce issuance before rollback; reconcile queued/leased commands and device receipts without deleting audit evidence.'}},null,2));
