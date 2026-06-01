import { createWorker, addJob } from './queues';
import { processFile } from './processors/file-processing.processor';
import { processBackup } from './processors/backup.processor';
import { processNotification } from './processors/notifications.processor';
import { processCleanup } from './processors/cleanup.processor';
import { processQuota } from './processors/quota.processor';

createWorker('file-processing', processFile);
createWorker('backup', processBackup);
createWorker('notifications', processNotification);
createWorker('cleanup', processCleanup);
createWorker('quota', processQuota);

await addJob('cleanup', 'expired-shares', {}, { repeat: { pattern: '*/15 * * * *' } });
await addJob('quota', 'quota-refresh', {}, { repeat: { pattern: '0 * * * *' } });
console.log('iSaveCloud workers online');
