"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendPushNotification = void 0;
const firebase_admin_1 = __importDefault(require("firebase-admin"));
const dotenv_1 = require("dotenv");
(0, dotenv_1.config)();
const projectId = process.env.FIREBASE_PROJECT_ID;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const firebaseConfigured = Boolean(projectId && privateKey && clientEmail);
if (firebaseConfigured && !firebase_admin_1.default.apps.length) {
    firebase_admin_1.default.initializeApp({
        credential: firebase_admin_1.default.credential.cert({
            projectId,
            privateKey,
            clientEmail,
        }),
    });
}
async function sendPushNotification(token, title, body) {
    if (!firebaseConfigured) {
        console.warn('Firebase is not configured. Skipping push send.');
        return false;
    }
    const message = {
        token,
        notification: { title, body },
        data: { type: 'device_alert' },
    };
    try {
        await firebase_admin_1.default.messaging().send(message);
        return true;
    }
    catch (error) {
        console.error('Push failed:', error);
        return false;
    }
}
exports.sendPushNotification = sendPushNotification;
//# sourceMappingURL=firebase.js.map