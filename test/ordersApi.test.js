const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const Staff = require('../models/Staff');
const Restaurant = require('../models/Restaurant');
const Menu = require('../models/Menu');
const Table = require('../models/Table');
const Order = require('../models/Order');
const KitchenTicket = require('../models/KitchenTicket');
const OrderTransaction = require('../models/OrderTransaction');
const Counter = require('../models/Counter');
const AuditLog = require('../models/AuditLog');

class FakeQuery {
  constructor(getter) {
    this.getter = getter;
    this.sortSpec = null;
    this.offset = 0;
    this.max = Infinity;
  }

  session() { return this; }
  select() { return this; }
  populate() { return this; }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(count) { this.offset = count; return this; }
  limit(count) { this.max = count; return this; }
  async distinct(field) { return [...new Set((await this.getter()).map((document) => document[field]))]; }

  then(resolve, reject) {
    return Promise.resolve().then(this.getter).then((value) => {
      if (!Array.isArray(value)) return value;
      const sorted = [...value];
      if (this.sortSpec) {
        const [field, direction] = Object.entries(this.sortSpec)[0];
        sorted.sort((a, b) => {
          const left = a[field] instanceof Date ? a[field].getTime() : a[field];
          const right = b[field] instanceof Date ? b[field].getTime() : b[field];
          return left < right ? -direction : left > right ? direction : 0;
        });
      }
      return sorted.slice(this.offset, this.offset + this.max);
    }).then(resolve, reject);
  }
}

const toId = (value) => String(value?._id || value);

function matchesValue(value, expected) {
  if (expected instanceof RegExp) return expected.test(String(value || ''));
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !mongoose.isValidObjectId(expected)) {
    let hasOperator = false;
    if ('$in' in expected) return expected.$in.some((entry) => toId(value) === toId(entry));
    if ('$nin' in expected) return !expected.$nin.some((entry) => toId(value) === toId(entry));
    if ('$ne' in expected) {
      hasOperator = true;
      if (toId(value) === toId(expected.$ne)) return false;
    }
    if ('$gte' in expected) {
      hasOperator = true;
      if (value < expected.$gte) return false;
    }
    if ('$lte' in expected) {
      hasOperator = true;
      if (value > expected.$lte) return false;
    }
    if ('$regex' in expected) {
      const expression = new RegExp(expected.$regex, expected.$options || '');
      return expression.test(String(value || ''));
    }
    if (hasOperator) return true;
    return Object.entries(expected).every(([key, entry]) => value?.[key] === entry);
  }
  return toId(value) === toId(expected);
}

function matches(document, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((condition) => matches(document, condition));
    return matchesValue(document[key], expected);
  });
}

function assignPath(target, path, value) {
  const parts = path.split('.');
  let current = target;
  while (parts.length > 1) current = current[parts.shift()] ||= {};
  current[parts[0]] = value;
}

function applyUpdate(document, update) {
  const values = update.$set || (
    Object.keys(update).some((key) => key.startsWith('$')) ? {} : update
  );
  for (const [path, value] of Object.entries(values)) assignPath(document, path, value);
  for (const [path, amount] of Object.entries(update.$inc || {})) {
    const parts = path.split('.');
    const key = parts.pop();
    const parent = parts.reduce((value, part) => value[part], document);
    parent[key] = (parent[key] || 0) + amount;
  }
  for (const [path, value] of Object.entries(update.$push || {})) {
    const parts = path.split('.');
    const key = parts.pop();
    const parent = parts.reduce((current, part) => current[part], document);
    parent[key].push(value);
  }
  return document;
}

function makeDocument(data) {
  const document = { ...data, _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date() };
  Object.defineProperty(document, 'save', {
    enumerable: false,
    value: async () => {
      document.updatedAt = new Date();
      return document;
    },
  });
  return document;
}

test('orders and KOT APIs enforce pricing, roles, isolation, payments and audit history', async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'orders-api-test-secret';
  const originalMethods = [];
  const patch = (target, key, value) => {
    originalMethods.push([target, key, target[key]]);
    target[key] = value;
  };

  const restaurantA = new mongoose.Types.ObjectId();
  const restaurantB = new mongoose.Types.ObjectId();
  const users = [
    { _id: new mongoose.Types.ObjectId(), restaurant: restaurantA, role: 'owner', name: 'Owner A', username: 'owner-a', orderPermissions: {} },
    { _id: new mongoose.Types.ObjectId(), restaurant: restaurantA, role: 'manager', name: 'Manager A', username: 'manager-a', orderPermissions: { canApplyDiscount: false } },
    { _id: new mongoose.Types.ObjectId(), restaurant: restaurantA, role: 'waiter', name: 'Waiter A', username: 'waiter-a', orderPermissions: {} },
    { _id: new mongoose.Types.ObjectId(), restaurant: restaurantA, role: 'cashier', name: 'Cashier A', username: 'cashier-a', orderPermissions: {} },
    { _id: new mongoose.Types.ObjectId(), restaurant: restaurantA, role: 'kitchen', name: 'Kitchen A', username: 'kitchen-a', orderPermissions: {} },
    { _id: new mongoose.Types.ObjectId(), restaurant: restaurantB, role: 'owner', name: 'Owner B', username: 'owner-b', orderPermissions: {} },
  ];
  const usersById = new Map(users.map((user) => [toId(user), user]));
  const restaurants = [
    { _id: restaurantA, taxRate: 5 },
    { _id: restaurantB, taxRate: 5 },
  ];
  const menuA = { _id: new mongoose.Types.ObjectId(), restaurantId: restaurantA, status: 'active', name: 'Tea', cat: 'Drinks', price: 10 };
  const tableA = { _id: new mongoose.Types.ObjectId(), restaurantId: restaurantA, status: 'available', tableNumber: 'T1', tableName: 'Window', capacity: 4 };
  const menuB = { _id: new mongoose.Types.ObjectId(), restaurantId: restaurantB, status: 'active', name: 'Coffee', cat: 'Drinks', price: 20 };
  const orders = [];
  const tickets = [];
  const transactions = [];
  const auditEntries = [];
  const counters = new Map();

  patch(User, 'findById', (id) => new FakeQuery(() => usersById.get(toId(id)) || null));
  patch(User, 'find', (filter) => new FakeQuery(() => users.filter((user) => matches(user, filter))));
  patch(Staff, 'find', () => new FakeQuery(() => []));
  patch(User, 'findOneAndUpdate', (filter, update) => new FakeQuery(() => {
    const user = users.find((entry) => matches(entry, filter));
    return user ? applyUpdate(user, update) : null;
  }));
  patch(Restaurant, 'findById', (id) => new FakeQuery(() => restaurants.find((entry) => toId(entry) === toId(id)) || null));
  patch(Restaurant, 'findByIdAndUpdate', (id, update) => new FakeQuery(() => {
    const restaurant = restaurants.find((entry) => toId(entry) === toId(id));
    return restaurant ? applyUpdate(restaurant, update) : null;
  }));
  patch(Menu, 'find', (filter) => new FakeQuery(() => [menuA, menuB].filter((entry) => matches(entry, filter))));
  patch(Table, 'find', (filter) => new FakeQuery(() => [tableA].filter((entry) => matches(entry, filter))));
  patch(Table, 'findOne', (filter) => new FakeQuery(() => [tableA].find((entry) => matches(entry, filter)) || null));
  patch(Table, 'updateOne', async (filter, update) => {
    const table = [tableA].find((entry) => matches(entry, filter));
    if (table) applyUpdate(table, update);
    return { matchedCount: table ? 1 : 0 };
  });
  patch(Table, 'findOneAndUpdate', (filter, update) => new FakeQuery(() => {
    const table = [tableA].find((entry) => matches(entry, filter));
    return table ? applyUpdate(table, update) : null;
  }));
  patch(Table, 'exists', (filter) => new FakeQuery(() => [tableA].some((entry) => matches(entry, filter))));
  patch(Table, 'findOneAndDelete', (filter) => new FakeQuery(() => {
    const table = [tableA].find((entry) => matches(entry, filter));
    return table || null;
  }));
  patch(Order, 'create', async (documents) => documents.map((data) => {
    const order = makeDocument(data);
    orders.push(order);
    return order;
  }));
  patch(Order, 'findOne', (filter) => new FakeQuery(() => orders.find((entry) => matches(entry, filter)) || null));
  patch(Order, 'find', (filter) => new FakeQuery(() => orders.filter((entry) => matches(entry, filter))));
  patch(Order, 'countDocuments', (filter) => new FakeQuery(() => orders.filter((entry) => matches(entry, filter)).length));
  patch(Order, 'exists', (filter) => new FakeQuery(() => orders.some((entry) => matches(entry, filter))));
  patch(OrderTransaction, 'create', async (documents) => documents.map((data) => {
    if (transactions.some((entry) => entry.restaurantId.toString() === data.restaurantId.toString() && entry.requestId === data.requestId)) {
      const error = new Error('duplicate key');
      error.code = 11000;
      throw error;
    }
    const transaction = makeDocument(data);
    transactions.push(transaction);
    return transaction;
  }));
  patch(OrderTransaction, 'findOne', (filter) => new FakeQuery(() => transactions.find((entry) => matches(entry, filter)) || null));
  patch(OrderTransaction, 'find', (filter) => new FakeQuery(() => transactions.filter((entry) => matches(entry, filter))));
  patch(OrderTransaction, 'countDocuments', (filter) => new FakeQuery(() => transactions.filter((entry) => matches(entry, filter)).length));
  patch(AuditLog, 'find', (filter) => new FakeQuery(() => auditEntries.filter((entry) => matches(entry, filter))));
  patch(AuditLog, 'countDocuments', (filter) => new FakeQuery(() => auditEntries.filter((entry) => matches(entry, filter)).length));
  patch(KitchenTicket, 'create', async (documents) => documents.map((data) => {
    const ticket = makeDocument({ reissueCount: 0, reissueHistory: [], ...data });
    tickets.push(ticket);
    return ticket;
  }));
  patch(KitchenTicket, 'findOne', (filter) => new FakeQuery(() => tickets.find((entry) => matches(entry, filter)) || null));
  patch(KitchenTicket, 'find', (filter) => new FakeQuery(() => tickets.filter((entry) => matches(entry, filter))));
  patch(KitchenTicket, 'countDocuments', (filter) => new FakeQuery(() => tickets.filter((entry) => matches(entry, filter)).length));
  patch(KitchenTicket, 'findOneAndUpdate', (filter, update) => new FakeQuery(() => {
    const ticket = tickets.find((entry) => matches(entry, filter));
    return ticket ? applyUpdate(ticket, update) : null;
  }));
  patch(Counter, 'nextCode', async (key, prefix) => {
    const sequence = (counters.get(key) || 1000) + 1;
    counters.set(key, sequence);
    return `${prefix}-${sequence}`;
  });
  patch(mongoose, 'startSession', async () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  }));

  const app = express();
  app.use(express.json());
  app.use('/api/orders', require('../routes/orderRoutes'));
  app.use('/api/kots', require('../routes/kitchenTicketRoutes'));
  app.use('/api/menu', require('../routes/menuRoutes'));
  app.use('/api/tables', require('../routes/tableRoutes'));
  app.use('/api/reports', require('../routes/reportsRoutes'));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const tokenFor = (role, restaurant = restaurantA) => {
    const user = users.find((entry) => entry.role === role && toId(entry.restaurant) === toId(restaurant));
    return jwt.sign({ id: toId(user), restaurant: toId(restaurant), role }, process.env.JWT_SECRET);
  };
  const request = async (path, { role = 'owner', restaurant = restaurantA, method = 'GET', body, key } = {}) => {
    const headers = { Authorization: `Bearer ${tokenFor(role, restaurant)}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    for (const [target, key, value] of originalMethods.reverse()) target[key] = value;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const taxDefault = await request('/api/orders/settings/tax');
  assert.equal(taxDefault.status, 200);
  assert.equal(taxDefault.body.taxRate, 5);
  assert.equal((await request('/api/orders/settings/tax', { method: 'PATCH', role: 'manager', body: { taxRate: 8 } })).status, 403);
  assert.equal((await request('/api/orders/settings/tax', { method: 'PATCH', body: { taxRate: 8 } })).body.taxRate, 8);

  assert.equal((await request('/api/menu')).status, 200);
  assert.equal((await request('/api/tables')).status, 200);
  assert.equal((await request('/api/menu', { role: 'manager' })).status, 200);
  assert.equal((await request('/api/tables', { role: 'manager' })).status, 200);
  assert.equal((await request('/api/menu', { role: 'waiter' })).status, 200);
  assert.equal((await request('/api/tables', { role: 'waiter' })).status, 200);
  assert.equal((await request('/api/menu', { role: 'kitchen' })).status, 403);
  assert.equal((await request('/api/tables', { role: 'kitchen' })).status, 403);
  assert.equal((await request('/api/menu', { role: 'manager', method: 'POST', body: {} })).status, 403);
  assert.equal((await request('/api/tables', { role: 'manager', method: 'POST', body: {} })).status, 403);

  const managerId = toId(users[1]);
  assert.equal((await request('/api/orders/discount-permissions', { role: 'owner' })).body.managers[0].canApplyDiscount, false);
  const deniedDiscount = await request('/api/orders', {
    role: 'manager',
    method: 'POST',
    body: { orderType: 'takeaway', items: [{ menuItemId: toId(menuA), quantity: 2 }], discount: { type: 'percentage', value: 10 } },
  });
  assert.equal(deniedDiscount.status, 403);
  assert.equal((await request(`/api/orders/discount-permissions/${managerId}`, {
    method: 'PATCH',
    body: { canApplyDiscount: true },
  })).status, 200);

  const created = await request('/api/orders', {
    role: 'waiter',
    method: 'POST',
    body: {
      orderType: 'dine-in',
      tableId: toId(tableA),
      items: [{ menuItemId: toId(menuA), quantity: 2, unitPrice: 999 }],
    },
  });
  assert.equal(created.status, 201);
  const orderId = toId(created.body.order);
  assert.equal(created.body.order.items[0].unitPrice, 10);
  assert.equal(created.body.order.subtotal, 20);
  assert.equal(created.body.order.taxRate, 8);
  assert.equal(created.body.order.grandTotal, 21.6);
  assert.equal(tableA.status, 'occupied');
  const activeOrderList = await request('/api/orders?active=true');
  assert.ok(activeOrderList.body.orders.some((order) => toId(order) === orderId));

  const invalidTakeaway = await request('/api/orders', {
    method: 'POST',
    body: { orderType: 'takeaway', tableId: toId(tableA), items: [{ menuItemId: toId(menuA), quantity: 1 }] },
  });
  assert.equal(invalidTakeaway.status, 400);

  const discounted = await request('/api/orders', {
    role: 'manager',
    method: 'POST',
    body: {
      orderType: 'takeaway',
      items: [{ menuItemId: toId(menuA), quantity: 2 }],
      discount: { type: 'percentage', value: 10 },
    },
  });
  assert.equal(discounted.status, 201);
  assert.equal(discounted.body.order.discountAmount, 2);
  assert.equal(discounted.body.order.grandTotal, 19.44);

  const flatDiscount = await request('/api/orders', {
    method: 'POST',
    body: {
      orderType: 'takeaway',
      items: [{ menuItemId: toId(menuA), quantity: 1 }],
      discount: { type: 'flat', value: 1.5 },
    },
  });
  assert.equal(flatDiscount.status, 201);
  assert.equal(flatDiscount.body.order.discountAmount, 1.5);
  assert.equal(flatDiscount.body.order.grandTotal, 9.18);
  const fullyDiscounted = await request('/api/orders', {
    method: 'POST',
    body: {
      orderType: 'takeaway',
      items: [{ menuItemId: toId(menuA), quantity: 1 }],
      discount: { type: 'percentage', value: 100 },
    },
  });
  assert.equal(fullyDiscounted.body.order.grandTotal, 0);
  assert.equal(fullyDiscounted.body.order.paymentStatus, 'Paid');

  assert.equal((await request(`/api/orders/${orderId}`, {
    role: 'manager',
    method: 'PATCH',
    body: { customerName: 'Guest' },
  })).status, 200);
  assert.equal((await request(`/api/orders/${orderId}`, {
    role: 'manager',
    method: 'PATCH',
    body: { items: [{ menuItemId: toId(menuA), quantity: 2 }] },
  })).status, 200);

  const confirmed = await request(`/api/orders/${orderId}/confirm`, { role: 'waiter', method: 'POST', body: {} });
  assert.equal(confirmed.status, 201);
  const ticketId = toId(confirmed.body.ticket);
  assert.equal((await request(`/api/orders/${orderId}/confirm`, { role: 'waiter', method: 'POST', body: {} })).status, 200);
  assert.equal((await request(`/api/kots/${ticketId}`, { role: 'kitchen' })).status, 200);
  assert.equal((await request('/api/kots', { role: 'kitchen' })).body.total, 1);
  assert.equal((await request(`/api/kots/${ticketId}/status`, {
    role: 'kitchen',
    method: 'PATCH',
    body: { status: 'Preparing' },
  })).status, 200);
  assert.notEqual((await request(`/api/orders/${orderId}/status`, {
    role: 'waiter', method: 'PATCH', body: { status: 'Served' },
  })).status, 200);
  assert.equal((await request(`/api/kots/${ticketId}/status`, {
    role: 'kitchen',
    method: 'PATCH',
    body: { status: 'Ready' },
  })).status, 200);
  assert.equal((await request(`/api/orders/${orderId}/payments`, {
    role: 'waiter',
    method: 'POST',
    key: 'waiter-pay-denied',
    body: { amount: 5, method: 'Cash' },
  })).status, 403);
  assert.equal((await request('/api/orders', { role: 'kitchen' })).status, 403);
  const storedOrder = orders.find((entry) => toId(entry) === orderId);
  const storedTicket = tickets.find((entry) => toId(entry) === ticketId);
  storedOrder.items.forEach((item) => { item._id = new mongoose.Types.ObjectId(); });
  storedTicket.items.forEach((item) => { item._id = new mongoose.Types.ObjectId(); });
  const [firstOrderItem] = storedOrder.items;
  assert.equal((await request(`/api/orders/${orderId}/items/${firstOrderItem._id}/status`, {
    role: 'waiter', method: 'PATCH', body: { status: 'Picked Up' },
  })).body.order.status, 'Picked Up');
  assert.equal((await request(`/api/orders/${orderId}/items/${firstOrderItem._id}/status`, {
    role: 'waiter', method: 'PATCH', body: { status: 'Served' },
  })).body.order.status, 'Served');
  assert.equal(tickets.find((ticket) => toId(ticket) === ticketId).status, 'Served');
  assert.equal((await request(`/api/kots?orderId=${orderId}`, { role: 'kitchen' })).body.total, 0);
  assert.equal((await request(`/api/kots?orderId=${orderId}&status=Served`, { role: 'kitchen' })).body.total, 1);
  const billRequest = await request(`/api/orders/${orderId}/bill-request`, { role: 'waiter', method: 'POST' });
  assert.equal(billRequest.status, 200);
  assert.ok(billRequest.body.order.billRequestedAt);

  const partialPayment = await request(`/api/orders/${orderId}/payments`, {
    role: 'cashier',
    method: 'POST',
    key: 'payment-order-001',
    body: { amount: 5, method: 'Cash' },
  });
  assert.equal(partialPayment.status, 201);
  assert.equal(partialPayment.body.order.paymentStatus, 'Partial');
  assert.equal((await request(`/api/orders/${orderId}/payments`, {
    role: 'cashier',
    method: 'POST',
    key: 'payment-order-001',
    body: { amount: 5, method: 'Cash' },
  })).status, 200);
  assert.equal((await request(`/api/orders/${orderId}/payments`, {
    role: 'cashier',
    method: 'POST',
    key: 'payment-order-001',
    body: { amount: 6, method: 'Cash' },
  })).status, 409);
  const fullPayment = await request(`/api/orders/${orderId}/payments`, {
    role: 'cashier',
    method: 'POST',
    key: 'payment-order-002',
    body: { amount: 16.6, method: 'UPI' },
  });
  assert.equal(fullPayment.body.order.paymentStatus, 'Paid');
  assert.equal(tableA.status, 'occupied');
  assert.equal((await request(`/api/orders/${orderId}/status`, {
    role: 'cashier',
    method: 'PATCH',
    body: { status: 'Completed' },
  })).body.order.status, 'Completed');

  const partialRefund = await request(`/api/orders/${orderId}/refunds`, {
    method: 'POST',
    key: 'refund-order-partial',
    body: { amount: 3, method: 'Cash', reason: 'Partial customer refund' },
  });
  assert.equal(partialRefund.status, 201);
  assert.equal(partialRefund.body.order.paymentStatus, 'Partial');
  assert.equal((await request(`/api/orders/${orderId}/refunds`, {
    method: 'POST',
    key: 'refund-order-partial',
    body: { amount: 3, method: 'Cash', reason: 'Partial customer refund' },
  })).status, 200);
  assert.equal((await request(`/api/orders/${orderId}/refunds`, {
    method: 'POST',
    key: 'refund-order-partial',
    body: { amount: 3, method: 'Cash', reason: 'Changed reason' },
  })).status, 409);
  const fullRefund = await request(`/api/orders/${orderId}/refunds`, {
    method: 'POST',
    key: 'refund-order-full',
    body: { amount: 18.6, method: 'UPI', reason: 'Remaining refund' },
  });
  assert.equal(fullRefund.body.order.paymentStatus, 'Refunded');

  const history = await request(`/api/orders/${orderId}/history`);
  assert.equal(history.status, 200);
  assert.equal(history.body.transactions.length, 4);
  const paymentHistory = await request('/api/orders/transactions?kind=Payment&limit=1');
  assert.equal(paymentHistory.status, 200, JSON.stringify(paymentHistory.body));
  assert.equal(paymentHistory.body.total, 2);
  assert.equal(paymentHistory.body.transactions.length, 1);
  auditEntries.push(makeDocument({ restaurantId: restaurantA, actorId: users[2]._id, actorName: 'Waiter A', actorRole: 'waiter', method: 'PATCH', resource: '/api/orders/:id/status', statusCode: 200 }));
  auditEntries.push(makeDocument({ restaurantId: restaurantB, actorId: users[5]._id, actorName: 'Owner B', actorRole: 'owner', method: 'POST', resource: '/api/orders', statusCode: 201 }));
  const auditPage = await request('/api/reports/audit-logs?role=waiter&limit=1');
  assert.equal(auditPage.status, 200);
  assert.equal(auditPage.body.total, 1);
  assert.equal(auditPage.body.entries[0].actorName, 'Waiter A');
  assert.equal((await request(`/api/orders/${orderId}`)).body.order._id, orderId);
  assert.equal((await request(`/api/orders?search=ORD-1001&status=Completed`)).body.total, 1);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal((await request(`/api/orders?from=${today}&to=${today}`)).body.total, 4);
  const reissue = await request(`/api/kots/${ticketId}/reissue`, {
    role: 'kitchen',
    method: 'POST',
    body: { reason: 'Printer retry' },
  });
  assert.equal(reissue.status, 200, JSON.stringify(reissue.body));
  assert.equal(reissue.body.ticket.reissueCount, 1);

  assert.equal((await request(`/api/orders/${orderId}`, { restaurant: restaurantB })).status, 404);
  assert.equal((await request('/api/orders', { restaurant: restaurantB })).body.total, 0);

  const cancelledOrder = await request('/api/orders', {
    method: 'POST',
    body: { orderType: 'dine-in', tableId: toId(tableA), items: [{ menuItemId: toId(menuA), quantity: 1 }] },
  });
  const cancelledId = toId(cancelledOrder.body.order);
  assert.equal((await request(`/api/tables/${toId(tableA)}`, { method: 'DELETE' })).status, 409);
  const cancelledTicket = await request(`/api/orders/${cancelledId}/confirm`, { method: 'POST', body: {} });
  const cancelledTicketId = toId(cancelledTicket.body.ticket);
  await request(`/api/orders/${cancelledId}/payments`, {
    method: 'POST',
    key: 'payment-cancelled-order',
    body: { amount: cancelledOrder.body.order.grandTotal, method: 'Card' },
  });
  const cancelled = await request(`/api/orders/${cancelledId}/status`, {
    method: 'PATCH',
    body: { status: 'Cancelled', reason: 'Guest changed plans' },
  });
  assert.equal(cancelled.body.order.status, 'Cancelled');
  assert.equal(tableA.status, 'available');
  assert.equal(tickets.find((ticket) => toId(ticket) === cancelledTicketId).status, 'Cancelled');
  const refund = await request(`/api/orders/${cancelledId}/refunds`, {
    method: 'POST',
    key: 'refund-cancelled-order',
    body: { amount: cancelledOrder.body.order.grandTotal, method: 'Cash', reason: 'Order cancelled' },
  });
  assert.equal(refund.status, 201);
  assert.equal(refund.body.order.paymentStatus, 'Refunded');
  assert.equal((await request(`/api/kots/${cancelledTicketId}/reissue`, {
    role: 'kitchen',
    method: 'POST',
    body: {},
  })).status, 404);
});
