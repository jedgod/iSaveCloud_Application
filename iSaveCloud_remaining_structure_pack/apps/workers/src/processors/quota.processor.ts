export async function processQuota(job: any) {
  const { userId } = job.data;
  console.log('[quota]', { userId });
  // TODO: compute storage usage and enforce plan quota.
}
