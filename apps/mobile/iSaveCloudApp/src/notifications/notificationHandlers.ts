import * as Notifications from 'expo-notifications';

export function onPushMfaApprovalTapped(callback: (challengeId: string) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener(response => {
    const data = response.notification.request.content.data as {type?: string; challengeId?: string} | undefined;

    if (data?.type === 'PUSH_MFA_APPROVAL' && data.challengeId) {
      callback(data.challengeId);
    }
  });

  return () => subscription.remove();
}
