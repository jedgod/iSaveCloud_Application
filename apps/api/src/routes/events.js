const {Router} = require('express');
const {requireAuth} = require('../middleware/auth');

const router = Router();
const clientsByUser = new Map();

router.get('/events', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const userId = String(req.auth.userId);
  const clients = clientsByUser.get(userId) || new Set();
  clients.add(res);
  clientsByUser.set(userId, clients);
  res.write(`event: connected\ndata: ${JSON.stringify({connected: true})}\n\n`);

  const heartbeat = setInterval(() => {
    res.write(`event: heartbeat\ndata: ${JSON.stringify({at: new Date().toISOString()})}\n\n`);
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
    if (clients.size === 0) clientsByUser.delete(userId);
  });
});

function publishUserEvent(userId, eventName, payload) {
  const clients = clientsByUser.get(String(userId));
  if (!clients) return;
  const message = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const response of clients) response.write(message);
}

module.exports = {eventsRouter: router, publishUserEvent};