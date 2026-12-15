const crypto = require('crypto');
const { H } = require('../server/core');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
module.exports = async (req, res) => {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return res.status(500).json({ error: 'Set APP_PASSWORD in Vercel environment variables, then redeploy.' });
  if (req.method !== 'POST' || !same(req.headers['x-app-password'] || '', pw)) return res.status(401).json({ error: 'Unauthorized' });
  const { m, a } = req.body || {};
  if (!Object.prototype.hasOwnProperty.call(H, m)) return res.status(400).json({ error: 'Unknown method' });
  try { res.status(200).json({ result: await H[m](null, ...(Array.isArray(a) ? a : [])) }); }
  catch (e) { res.status(200).json({ error: String((e && e.message) || e) }); }
};
