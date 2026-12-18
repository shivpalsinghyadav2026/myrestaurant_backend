const assert = require('node:assert/strict');
const test = require('node:test');
const { publishRestaurantEvent, subscribeRestaurant } = require('../utils/realtime');

test('restaurant events are isolated and subscriptions can be cleaned up', () => {
  const outputA = [];
  const outputB = [];
  const restaurantA = 'restaurant-a-test';
  const restaurantB = 'restaurant-b-test';
  const unsubscribeA = subscribeRestaurant(restaurantA, { write: (message) => outputA.push(message) });
  const unsubscribeB = subscribeRestaurant(restaurantB, { write: (message) => outputB.push(message) });

  publishRestaurantEvent(restaurantA, 'order:changed', { orderId: 'order-a' });
  assert.equal(outputA.length, 1);
  assert.equal(outputB.length, 0);
  assert.match(outputA[0], /order-a/);

  unsubscribeA();
  unsubscribeB();
  publishRestaurantEvent(restaurantA, 'order:changed', { orderId: 'order-a-2' });
  assert.equal(outputA.length, 1);
});
