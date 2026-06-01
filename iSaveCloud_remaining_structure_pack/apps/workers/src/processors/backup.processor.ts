export async function processBackup(job: any) {
  const { userId, sourceDeviceId } = job.data;
  console.log('[backup]', { userId, sourceDeviceId });
  // TODO: run delta backup, resolve conflicts, enqueue uploads, update backup status.
}
