import { Router } from 'express';
import {
  listNotifications,
  markNotificationRead,
  sendTestNotification,
} from '../controllers/notification.controller';
import { authMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.use(authMiddleware);
router.get('/', listNotifications);
router.post('/send', sendTestNotification);
router.patch('/:id/read', markNotificationRead);

export default router;
