const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const Module = require('node:module');

// The handler takes its database as an argument; stub the driver so tests need no install.
const load = Module._load;
Module._load = (request, ...rest) => (request === 'pg' ? { Pool: class {} } : load(request, ...rest));
const { handlePaymentWebhook } = require('../src/webhooks/billing');

const secret = 'test-secret';
function request(body) {
  const rawBody = JSON.stringify(body);
  const signature = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return { body, rawBody, headers: { 'x-provider-signature': signature } };
}
function response() {
  return { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}
function database(rows) {
  const calls = [];
  return { calls, async query(sql, params) { calls.push({ sql, params }); return { rows }; } };
}

test('records a signed payment for a known customer', async () => {
  const db = database([{ id: 7, email: 'a@example.com' }]);
  const res = response();
  await handlePaymentWebhook(request({ customer: 'cus_1', amount: 500 }), res, db, secret);
  assert.strictEqual(res.code, 200);
  assert.deepStrictEqual(db.calls.at(-1).params, [7, 500]);
});

test('rejects an unsigned webhook', async () => {
  const req = request({ customer: 'cus_1', amount: 500 });
  req.headers['x-provider-signature'] = 'forged';
  const res = response();
  await handlePaymentWebhook(req, res, database([{ id: 7 }]), secret);
  assert.strictEqual(res.code, 401);
});

test('reports an unknown customer', async () => {
  const res = response();
  await handlePaymentWebhook(request({ customer: 'cus_x', amount: 1 }), res, database([]), secret);
  assert.strictEqual(res.code, 404);
});

test('rejects a signed webhook whose customer is not a non-empty string', async () => {
  for (const customer of [undefined, null, '', 42, { $ne: '' }, ['cus_1']]) {
    const db = database([{ id: 7 }]);
    const res = response();
    await handlePaymentWebhook(request({ customer, amount: 1 }), res, db, secret);
    assert.strictEqual(res.code, 400);
    assert.deepStrictEqual(res.body, { error: 'invalid customer' });
    assert.strictEqual(db.calls.length, 0);
  }
});

test('runs no query for a forged signature, even with a quote-laden customer', async () => {
  const req = request({ customer: "x' OR '1'='1' --", amount: 1 });
  req.headers['x-provider-signature'] = 'forged';
  const db = database([{ id: 7 }]);
  const res = response();
  await handlePaymentWebhook(req, res, db, secret);
  assert.strictEqual(res.code, 401);
  assert.strictEqual(db.calls.length, 0);
});

test('passes a signed quote-laden customer only as a bind parameter', async () => {
  const customer = "x' OR '1'='1' --";
  const db = database([]);
  const res = response();
  await handlePaymentWebhook(request({ customer, amount: 1 }), res, db, secret);
  assert.strictEqual(res.code, 404);
  assert.strictEqual(db.calls.length, 1);
  assert.strictEqual(db.calls[0].sql, 'SELECT id, email FROM customers WHERE provider_id = $1');
  assert.deepStrictEqual(db.calls[0].params, [customer]);
});
