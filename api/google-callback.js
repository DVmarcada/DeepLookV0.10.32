const crypto = require('crypto');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
module.exports = async (req, res) => {
  const pw = process.env.APP_PASSWORD, { code, state, error } = req.query;
  const want = pw && crypto.createHmac('sha256', pw).update('google').digest('hex');
  if (!want || state !== want) return res.status(401).send('Invalid sign-in state. Start again from DeepLook.');
  if (error || !code) return res.status(400).send('Google sign-in failed: ' + esc(error || 'no code'));
  const origin = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: origin + '/api/google-callback', grant_type: 'authorization_code' }) });
  const j = await r.json();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!j.refresh_token) return res.status(400).send('<p>Google did not return a refresh token: ' + esc(j.error_description || j.error || 'unknown') + '</p>');
  res.send('<body style="font:16px system-ui;max-width:640px;margin:40px auto;padding:0 16px"><h2>Google connected</h2><p>In Vercel, add this environment variable, then redeploy:</p><p><b>GOOGLE_REFRESH_TOKEN</b></p><textarea readonly rows=4 style="width:100%" onclick="this.select()">' + esc(j.refresh_token) + '</textarea><p>Keep it private. Anyone with it can read your calendar and YouTube data.</p></body>');
};
