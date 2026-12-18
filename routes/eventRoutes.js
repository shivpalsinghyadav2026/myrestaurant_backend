const router = require('express').Router();
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const { subscribeRestaurant } = require('../utils/realtime');

router.get('/', authenticateRestaurantUser, (req, res) => {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ restaurantId: String(req.user.restaurant) })}\n\n`);
  const unsubscribe = subscribeRestaurant(req.user.restaurant, res);
  const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': heartbeat\n\n'); }, 25000);
  heartbeat.unref?.();
  res.on('close', () => { clearInterval(heartbeat); unsubscribe(); });
});

module.exports = router;
