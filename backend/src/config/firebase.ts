import admin from 'firebase-admin';
import { config } from 'dotenv';

config();

const projectId = process.env.FIREBASE_PROJECT_ID;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;

const firebaseConfigured = Boolean(projectId && privateKey && clientEmail);

if (firebaseConfigured && !admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId,
      privateKey,
      clientEmail,
    }),
  });
}

export async function sendPushNotification(token: string, title: string, body: string): Promise<boolean> {
  if (!firebaseConfigured) {
    console.warn('Firebase is not configured. Skipping push send.');
    return false;
  }

  const message: admin.messaging.Message = {
    token,
    notification: { title, body },
    data: { type: 'device_alert' },
  };

  try {
    await admin.messaging().send(message);
    return true;
  } catch (error) {
    console.error('Push failed:', error);
    return false;
  }
}
