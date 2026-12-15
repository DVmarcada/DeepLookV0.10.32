// DeepLook Studio: Researcher -> Writer <-> Critic revision loop -> Publisher.
// Stateless step machine: each call runs ONE agent/tool step and returns the new state, so every request fits Vercel's time limit.
const LIM = { maxRounds: 3, pass: 8, minGain: 0.5, maxCalls: 14, maxWallMs: 10 * 60 * 1000 };
const SECRET = /(sk-[\w-]{8,}|AIza[\w-]{20,}|ya29\.[\w.-]+|Bearer\s+[\w.-]+|secret_[\w-]{10,}|re_[\w-]{10,})/g;
const redact = (v, env = process.env) => { let s = typeof v === 'string' ? v : JSON.stringify(v); s = s.replace(SECRET, '[REDACTED]');
  for (const k in env) if (/KEY|SECRET|TOKEN|PASSWORD/i.test(k) && env[k] && env[k].length >= 8) s = s.split(env[k]).join('[REDACTED]'); return s; };
const clip = (v, n = 400) => redact(v).slice(0, n);
const parseJSON = t => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('no JSON object'); return JSON.parse(t.slice(a, b + 1)); };
const SYS = {
  researcher: 'You are the Researcher agent for a YouTube creator. Reply with ONLY JSON.',
  writer: 'You are the Writer agent. Produce one concrete video package grounded ONLY in the research given. Reply with ONLY JSON.',
  critic: 'You are the Critic agent. Score strictly and be specific. Reply with ONLY JSON.' };

function make({ llm, tools, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const ev = (s, type, agent, d = {}) => s.log.push({ n: s.log.length + 1, t: new Date().toISOString(), type, agent, ...d });
  async function ask(s, agent, prompt, max = 1800) {
    for (let a = 0; a < 2; a++) {
      if (++s.calls > LIM.maxCalls) { const e = new Error('LLM call budget exhausted'); e.stop = 'call_budget'; throw e; }
      let txt;
      try { txt = await llm({ system: SYS[agent], messages: [{ role: 'user', content: prompt + (a ? '\nReturn ONLY valid JSON.' : '') }], max }); }
      catch (e) { ev(s, 'api_error', agent, { msg: clip(e.message), attempt: a + 1 }); if (a) throw e; await sleep(700); continue; }
      try { const j = parseJSON(txt); ev(s, 'output', agent, { out: clip(j, 700) }); return j; }
      catch (e) { ev(s, 'invalid_output', agent, { attempt: a + 1, sample: clip(txt, 120) }); }
    }
    throw new Error(agent + ' returned unusable output twice');
  }
  function init(input) {
    const topic = String((input && input.topic) || '').trim();
    if (topic.length < 3 || topic.length > 300) throw new Error('Topic must be 3 to 300 characters.');
    const acts = (input && input.actions) || {};
    const s = { id: Math.random().toString(36).slice(2, 9), phase: 'plan', status: 'running', topic, actions: { calendar: !!acts.calendar, notion: !!acts.notion, email: !!acts.email },
      date: /^\d{4}-\d{2}-\d{2}$/.test(input.date || '') ? input.date : new Date(Date.now() + 864e5).toISOString().slice(0, 10),
      round: 0, calls: 0, research: { notes: '', web: [], comps: [] }, draft: null, best: null, scores: [], critique: null, started: Date.now(), log: [], artifacts: [] };
    ev(s, 'start', 'controller', { topic, limits: LIM }); return s;
  }
  function finish(s, status, reason) { s.status = status; s.stop = reason; s.phase = 'done'; ev(s, 'stop', 'controller', { status, reason, rounds: s.round, scores: s.scores }); }
  async function step(s) {
    if (Date.now() - s.started > LIM.maxWallMs) return finish(s, s.best ? 'degraded' : 'failed', 'wall_clock');
    try {
      if (s.phase === 'plan') {
        const j = await ask(s, 'researcher', `Niche/topic: ${s.topic}\nReturn {"queries":[up to 3 web search queries],"competitors":[up to 2 YouTube @handles, optional]}`, 500);
        s.plan = { queries: (j.queries || []).slice(0, 3).map(String), competitors: (j.competitors || []).slice(0, 2).map(String) };
        ev(s, 'handoff', 'researcher', { to: 'tools', why: 'run planned searches' }); s.phase = 'tools';
      } else if (s.phase === 'tools') {
        for (const q of s.plan.queries) { try { const r = await tools.web_search(q); s.research.web.push({ q, r: String(r).slice(0, 1500) }); ev(s, 'tool_call', 'researcher', { tool: 'web_search', args: q, ok: true, result: clip(r, 200) }); }
          catch (e) { ev(s, 'tool_call', 'researcher', { tool: 'web_search', args: q, ok: false, error: clip(e.message) }); } }
        if (s.plan.competitors.length) { try { const r = await tools.competitors(s.plan.competitors); s.research.comps = r.map(c => ({ ch: c.title || c.id, err: c.error, vids: (c.vids || []).slice(0, 6).map(v => v.title + ' (' + v.views + ' views)') })); ev(s, 'tool_call', 'researcher', { tool: 'youtube_competitors', ok: true, result: clip(s.research.comps, 200) }); }
          catch (e) { ev(s, 'tool_call', 'researcher', { tool: 'youtube_competitors', ok: false, error: clip(e.message) }); } }
        s.research.empty = !s.research.web.length && !s.research.comps.length;
        if (s.research.empty) ev(s, 'recovery', 'controller', { action: 'continue_without_external_data', note: 'all research tools failed; Writer told to flag assumptions' });
        ev(s, 'handoff', 'researcher', { to: 'writer', why: 'research complete' }); s.phase = 'draft';
      } else if (s.phase === 'draft') {
        s.round++;
        const ctx = JSON.stringify(s.research).slice(0, 5000);
        const rev = s.critique ? `\nREVISION ${s.round}. Previous draft: ${JSON.stringify(s.draft)}\nCritic issues: ${JSON.stringify(s.critique.issues)}\nRequired fixes: ${JSON.stringify(s.critique.fixes)}\nFix every issue.` : '';
        s.draft = await ask(s, 'writer', `Topic: ${s.topic}\nResearch: ${ctx}${s.research.empty ? '\nNo external data was available: mark claims as assumptions.' : ''}${rev}\nReturn {"title","thumbnail","hook","outline":[3-6 beats],"cta","evidence":[facts used from research]}`);
        ev(s, 'handoff', 'writer', { to: 'critic', why: 'draft v' + s.round }); s.phase = 'critique';
      } else if (s.phase === 'critique') {
        const c = await ask(s, 'critic', `Rubric (each 1-10, return the mean as score): hook strength, title/CTR, thumbnail concept, grounding in research evidence, originality vs competitors.\nDraft: ${JSON.stringify(s.draft)}\nResearch: ${JSON.stringify(s.research).slice(0, 3000)}\nReturn {"score":number,"issues":[...],"fixes":[...]}`, 900);
        c.score = Math.max(0, Math.min(10, Number(c.score))); if (isNaN(c.score)) throw new Error('critic score not a number');
        s.critique = c; s.scores.push(c.score); if (!s.best || c.score >= s.best.score) s.best = { draft: s.draft, score: c.score, round: s.round };
        s.phase = 'decide';
      } else if (s.phase === 'decide') {
        const sc = s.scores, gain = sc.length > 1 ? sc[sc.length - 1] - sc[sc.length - 2] : Infinity;
        if (sc[sc.length - 1] >= LIM.pass) { ev(s, 'decision', 'controller', { action: 'accept', score: sc[sc.length - 1] }); ev(s, 'handoff', 'controller', { to: 'publisher', why: 'passed quality bar' }); s.phase = 'act'; s.stopReason = 'passed'; }
        else if (s.round >= LIM.maxRounds) { ev(s, 'decision', 'controller', { action: 'stop', why: 'max_rounds', keeping: 'best draft' }); s.phase = 'act'; s.stopReason = 'max_rounds'; }
        else if (gain < LIM.minGain && s.round >= 2) { ev(s, 'decision', 'controller', { action: 'stop', why: 'no_improvement', gain }); s.phase = 'act'; s.stopReason = 'no_improvement'; }
        else { ev(s, 'decision', 'controller', { action: 'revise', score: sc[sc.length - 1], round: s.round }); ev(s, 'handoff', 'critic', { to: 'writer', why: 'revision requested' }); s.phase = 'draft'; }
      } else if (s.phase === 'act') {
        const d = s.best.draft, text = `${d.title}\n\nThumbnail: ${d.thumbnail}\nHook: ${d.hook}\nOutline:\n- ${(d.outline || []).join('\n- ')}\nCTA: ${d.cta}`;
        const acts = [['calendar', () => tools.calendar({ title: 'Film: ' + d.title, date: s.date })], ['notion', () => tools.notion({ title: d.title, text })], ['email', () => tools.email({ subject: 'DeepLook plan: ' + d.title, text })]];
        for (const [name, fn] of acts) { if (!s.actions[name]) continue;
          try { const r = await fn(); if (r && r.skipped) ev(s, 'tool_call', 'publisher', { tool: name, ok: false, skipped: true, error: r.skipped }); else { s.artifacts.push(name); ev(s, 'tool_call', 'publisher', { tool: name, ok: true, result: clip(r, 160) }); } }
          catch (e) { ev(s, 'tool_call', 'publisher', { tool: name, ok: false, error: clip(e.message) }); ev(s, 'recovery', 'controller', { action: 'skip_failed_tool', tool: name }); } }
        finish(s, s.stopReason === 'passed' ? 'success' : 'success_limited', s.stopReason);
      }
    } catch (e) {
      ev(s, 'error', 'controller', { msg: clip(e.message), phase: s.phase });
      if (s.best) { s.phase = 'act'; s.stopReason = e.stop || 'agent_error'; ev(s, 'recovery', 'controller', { action: 'publish_best_so_far', score: s.best.score }); }
      else finish(s, 'failed', e.stop || 'agent_error');
    }
  }
  return { LIM, init, step };
}

function register(H, deps) {
  const E = process.env, post = async (u, h, b) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.message || (j.error && j.error.message) || j.error) || 'HTTP ' + r.status); return j; };
  const tools = {
    web_search: async q => { const r = await deps.ddg(q); if (!r) throw new Error('search returned no results'); return r; },
    competitors: l => H['comp:scan'](null, l.map((h, i) => ({ id: 'c' + i, handle: h }))),
    calendar: async o => E.GOOGLE_REFRESH_TOKEN ? H['g:create'](null, o) : { skipped: 'Google not connected' },
    notion: async o => !(E.NOTION_TOKEN && E.NOTION_DATABASE_ID) ? { skipped: 'Notion not configured' } : post('https://api.notion.com/v1/pages', { Authorization: 'Bearer ' + E.NOTION_TOKEN, 'Notion-Version': '2022-06-28' },
      { parent: { database_id: E.NOTION_DATABASE_ID }, properties: { [E.NOTION_TITLE_PROP || 'Name']: { title: [{ text: { content: o.title.slice(0, 200) } }] } },
        children: o.text.split('\n').filter(Boolean).slice(0, 80).map(t => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ text: { content: t.slice(0, 1900) } }] } })) }),
    email: async o => !(E.RESEND_API_KEY && E.EMAIL_TO) ? { skipped: 'Email not configured' } : post('https://api.resend.com/emails', { Authorization: 'Bearer ' + E.RESEND_API_KEY }, { from: 'DeepLook <onboarding@resend.dev>', to: [E.EMAIL_TO], subject: o.subject, text: o.text }) };
  const A = make({ llm: deps.llm, tools });
  H['agent:step'] = async (e, { state, input } = {}) => { const s = state || A.init(input), before = s.log.length; if (state && s.status === 'running') await A.step(s); else if (state) throw new Error('Run already finished');
    return { state: s, events: s.log.slice(before), done: s.status !== 'running' }; };
}
module.exports = { make, register, redact, LIM };
