const crypto = require('crypto');
const { SCOPES } = require('../server/core');
module.exports = (req, res) => {
  const pw = process.env.APP_PASSWORD, id = process.env.GOOGLE_CLIENT_ID;
  if (!pw || req.query.p !== pw) return res.status(401).send('Unauthorized');
  if (!id) return res.status(500).send('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel first.');
  const origin = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
  const state = crypto.createHmac('sha256', pw).update('google').digest('hex');
  res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: id, redirect_uri: origin + '/api/google-callback', response_type: 'code', scope: SCOPES,
    access_type: 'offline', prompt: 'consent', state }));
};
