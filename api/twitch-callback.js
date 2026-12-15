const crypto = require('crypto');

const esc = s => String(s).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

module.exports = async (req, res) => {
  const pw = process.env.APP_PASSWORD;
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  const redirectUri = process.env.TWITCH_REDIRECT_URI;
  const { code, state, error, error_description } = req.query;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (!pw || !clientId || !clientSecret || !redirectUri) {
    return res.status(500).send('<h2>Twitch setup incomplete</h2><p>Set APP_PASSWORD, TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET, and TWITCH_REDIRECT_URI in Vercel, then redeploy.</p>');
  }

  const parts = String(state || '').split('.');
  if (parts.length !== 3) return res.status(401).send('Invalid sign-in state. Start again from DeepLook.');

  const payload = parts.slice(0, 2).join('.');
  const suppliedSignature = parts[2];
  const expectedSignature = crypto.createHmac('sha256', pw).update(payload).digest('hex');
  const a = Buffer.from(suppliedSignature);
  const b = Buffer.from(expectedSignature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).send('Invalid sign-in state. Start again from DeepLook.');
  }

  const timestamp = Number(parts[0]);
  if (!Number.isFinite(timestamp) || Date.now() - timestamp > 10 * 60 * 1000 || timestamp > Date.now() + 60 * 1000) {
    return res.status(401).send('This Twitch sign-in link expired. Start again from DeepLook.');
  }

  if (error || !code) {
    return res.status(400).send('<h2>Twitch connection cancelled or failed</h2><p>' + esc(error_description || error || 'No authorization code returned') + '</p>');
  }

  try {
    const tokenResponse = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code: String(code),
        grant_type: 'authorization_code',
        redirect_uri: redirectUri
      })
    });
    const tokens = await tokenResponse.json();

    if (!tokenResponse.ok || !tokens.access_token || !tokens.refresh_token) {
      return res.status(400).send('<h2>Twitch token exchange failed</h2><p>' + esc(tokens.message || tokens.error_description || tokens.error || 'Twitch did not return tokens') + '</p>');
    }

    const tokenText = esc(tokens.access_token);
    const refreshText = esc(tokens.refresh_token);
    return res.status(200).send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>DeepLook Twitch connection</title></head><body style="font:16px system-ui;max-width:760px;margin:40px auto;padding:0 18px;line-height:1.5"><h2>Twitch authorized</h2><p>Copy these values directly into <b>Vercel → DeepLook → Settings → Environment Variables</b>. Do not share them or commit them to GitHub.</p><h3>TWITCH_ACCESS_TOKEN</h3><textarea readonly rows="3" style="width:100%" onclick="this.select()">${tokenText}</textarea><h3>TWITCH_REFRESH_TOKEN</h3><textarea readonly rows="3" style="width:100%" onclick="this.select()">${refreshText}</textarea><p>Also verify that <b>TWITCH_REDIRECT_URI</b> is set to <code>${esc(redirectUri)}</code>.</p><p><b>Important:</b> Twitch access tokens expire. Refresh tokens can rotate when refreshed, so this manual setup is only a first connection; reliable long-term automatic reconnection needs secure persistent token storage.</p><p>After adding the variables, redeploy the project in Vercel.</p></body></html>`);
  } catch (e) {
    return res.status(500).send('<h2>Twitch connection error</h2><p>' + esc(e && e.message || 'Unexpected error') + '</p>');
  }
};
