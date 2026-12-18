const listeners = new Map();
let nextClientId = 1;

const subscribeRestaurant = (restaurantId, response) => {
  const key = String(restaurantId);
  const clientId = nextClientId++;
  if (!listeners.has(key)) listeners.set(key, new Map());
  listeners.get(key).set(clientId, response);
  return () => {
    const clients = listeners.get(key);
    clients?.delete(clientId);
    if (clients?.size === 0) listeners.delete(key);
  };
};

const publishRestaurantEvent = (restaurantId, type, payload = {}) => {
  const clients = listeners.get(String(restaurantId));
  if (!clients) return;
  const event = `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`;
  for (const response of clients.values()) {
    try { response.write(event); } catch { /* close handler removes disconnected clients */ }
  }
};

module.exports = { subscribeRestaurant, publishRestaurantEvent };
