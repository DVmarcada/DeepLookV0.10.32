const crypto = require('crypto');

module.exports = (req, res) => {
  const pw = process.env.APP_PASSWORD;
  const clientId = process.env.TWITCH_CLIENT_ID;
  const redirectUri = process.env.TWITCH_REDIRECT_URI;

  if (!pw || req.query.p !== pw) {
    return res.status(401).send('Unauthorized. Start the connection from DeepLook.');
  }
  if (!clientId || !redirectUri) {
    return res.status(500).send('Set TWITCH_CLIENT_ID and TWITCH_REDIRECT_URI in Vercel, then redeploy.');
  }

  // Signed, time-limited state protects the OAuth callback against forged requests.
  const payload = Date.now() + '.' + crypto.randomBytes(18).toString('hex');
  const signature = crypto.createHmac('sha256', pw).update(payload).digest('hex');
  const state = payload + '.' + signature;

  const url = new URL('https://id.twitch.tv/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: '',
    state
  }).toString();

  res.setHeader('Cache-Control', 'no-store');
  return res.redirect(url.toString());
};
