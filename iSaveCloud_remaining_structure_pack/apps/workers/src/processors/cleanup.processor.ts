export async function processCleanup(job: any) {
  console.log('[cleanup]', job.name, job.data);
  // TODO: delete expired shares, purge trash after retention, revoke expired vault sessions.
}
