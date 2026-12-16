// Payment-provider webhooks: record a payment against the customer it belongs to.
const crypto = require('crypto');
const pg = require('pg');

const pool = new pg.Pool();

function signatureValid(req, secret) {
  const expected = crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
  const given = String(req.headers['x-provider-signature'] || '');
  return given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

async function handlePaymentWebhook(req, res, db = pool, secret = process.env.WEBHOOK_SECRET) {
  if (!signatureValid(req, secret)) {
    return res.status(401).json({ error: 'invalid signature' });
  }
  if (typeof req.body.customer !== 'string' || req.body.customer === '') {
    return res.status(400).json({ error: 'invalid customer' });
  }
  const customer = await db.query('SELECT id, email FROM customers WHERE provider_id = $1', [
    req.body.customer,
  ]);
  if (!customer.rows.length) {
    return res.status(404).json({ error: 'unknown customer' });
  }
  await db.query('INSERT INTO payments(customer_id, amount) VALUES ($1, $2)', [
    customer.rows[0].id,
    req.body.amount,
  ]);
  return res.status(200).json({ recorded: true });
}

module.exports = { handlePaymentWebhook, signatureValid };
