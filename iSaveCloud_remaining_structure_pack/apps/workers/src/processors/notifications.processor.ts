export async function processNotification(job: any) {
  const { userId, channel, template, payload } = job.data;
  console.log('[notification]', { userId, channel, template, payload });
  // TODO: send email, push, SMS, or in-app notification.
}
