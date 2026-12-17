# DeepLook on Vercel

1. Deploy this folder (`npx vercel --prod`, or drag it onto vercel.com/new, framework preset "Other").
2. In Vercel > Project > Settings > Environment Variables, add the variables from `.env.example`.
   `APP_PASSWORD` is required: every API call needs it, so nobody else can spend your credits.
3. Redeploy after changing any variable.
4. Open the site and enter the password when asked (it is remembered in that browser).

## Google (Calendar + YouTube)
1. Google Cloud > Credentials > Create OAuth client ID > **Web application**.
2. Authorized redirect URI: `https://YOUR-SITE.vercel.app/api/google-callback` (use your real domain).
3. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel, redeploy.
4. In DeepLook press Connect Google. A tab opens; sign in. It shows a refresh token.
5. Add it as `GOOGLE_REFRESH_TOKEN` in Vercel, redeploy. Done (enable the Calendar, YouTube Data, YouTube Analytics APIs as in the desktop README).

## Notes
- AI scans with web search can take a while. Functions are capped at 60 seconds; if one times out, use a narrower niche or a faster provider (Gemini).
- TikTok: paste an access token as `TIKTOK_TOKEN` (the loopback sign-in only works on the desktop app; these tokens expire in about a day).
- Kick often blocks server requests, so its sync may fail from Vercel; add streams by hand if so.
- App data (videos, notes, calendar) is saved in the browser you use, not on the server.

## Agents (/agents)
Researcher -> Writer <-> Critic loop, then Publisher (Calendar, Notion, email). Run `node tests/run.js` for the offline tests (mock LLM, no keys).
Stop rules: score >= 8, 3 rounds max, stop if the score stalls, 14 LLM-call budget, 10 minute wall clock. Failed tools are skipped; the best draft is always kept.
Notion: create an integration, share a database with it, set NOTION_TOKEN and NOTION_DATABASE_ID. Email: Resend key; the sandbox sender only delivers to your own Resend account email.
Use Gemini (free) while testing. Never commit .env or real keys.

## AI section text-to-speech
Completed AI output in the Ask AI chat, generated idea/outlier/pattern cards, AI Roadmap entries, Daily Briefing summary, competitor write-up, and the agent-run draft/output trace has a **Read aloud** control. Speech uses the browser's built-in SpeechSynthesis API and needs no additional environment variable or API key. Playback stays in the browser. Starting another reply stops the current playback; Clear chat stops it. Voice availability varies by browser and operating system.
