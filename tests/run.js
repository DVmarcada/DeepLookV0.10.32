// Offline tests with a scripted MOCK llm (no API keys, no cost). They check the controller's rules, not model quality.
// Real-model results must be captured separately from the deployed app (export the run log from /agents).
const { make, redact } = require('../server/agents');
const fs = require('fs');
const sleep = () => Promise.resolve();
const okTools = { web_search: async q => 'result for ' + q, competitors: async l => l.map(h => ({ title: h, vids: [{ title: 'v', views: 1 }] })), calendar: async () => ({ id: 'ev1' }), notion: async () => ({ id: 'p1' }), email: async () => ({ id: 'm1' }) };
const script = (scores, over = {}) => { let c = 0; return async ({ system }) => {
  if (system.includes('Researcher')) return '{"queries":["a","b"],"competitors":["@x"]}';
  if (system.includes('Writer')) return '{"title":"T","thumbnail":"th","hook":"h","outline":["1","2","3"],"cta":"c","evidence":["e"]}';
  return JSON.stringify({ score: scores[Math.min(c++, scores.length - 1)], issues: ['weak hook'], fixes: ['sharpen hook'] }); }; };
async function run(input, llm, tools = okTools) { const A = make({ llm, tools, sleep }); let s; try { s = A.init(input); } catch (e) { return { rejected: e.message }; } let n = 0; while (s.status === 'running' && n++ < 60) await A.step(s); return s; }
const T = [];
const t = async (name, fn) => { let r; try { r = await fn(); } catch (e) { r = { pass: false, detail: 'threw ' + e.message }; } T.push({ name, ...r }); console.log((r.pass ? 'PASS ' : 'FAIL ') + name + ' - ' + r.detail); };
(async () => {
  await t('normal task: revise once then pass', async () => { const s = await run({ topic: 'indie horror games', actions: { calendar: 1, notion: 1, email: 1 } }, script([5, 9])); return { pass: s.status === 'success' && s.round === 2 && s.artifacts.length === 3, detail: `status=${s.status} rounds=${s.round} scores=${s.scores} artifacts=${s.artifacts}` }; });
  await t('invalid input: empty / too long topic rejected before any LLM call', async () => { const a = await run({ topic: ' ' }, script([9])), b = await run({ topic: 'x'.repeat(301) }, script([9])); return { pass: !!a.rejected && !!b.rejected, detail: a.rejected }; });
  await t('loop termination: critic never satisfied stops at max rounds', async () => { const s = await run({ topic: 'speedruns' }, script([3, 4.2, 5.5])); return { pass: s.stop === 'max_rounds' && s.round === 3 && s.status === 'success_limited', detail: `stop=${s.stop} rounds=${s.round}` }; });
  await t('loop termination: stalled scores stop early (no improvement)', async () => { const s = await run({ topic: 'speedruns' }, script([4, 4, 4])); return { pass: s.stop === 'no_improvement' && s.round === 2, detail: `stop=${s.stop} rounds=${s.round}` }; });
  await t('tool failure: all research tools fail, run still completes and flags it', async () => { const bad = { ...okTools, web_search: async () => { throw new Error('timeout'); }, competitors: async () => { throw new Error('403'); } }; const s = await run({ topic: 'cozy games' }, script([9]), bad); return { pass: s.status === 'success' && s.research.empty && s.log.some(e => e.type === 'recovery'), detail: `status=${s.status} empty=${s.research.empty}` }; });
  await t('tool failure: publisher tool fails, others still run', async () => { const bad = { ...okTools, notion: async () => { throw new Error('401'); } }; const s = await run({ topic: 'cozy games', actions: { notion: 1, email: 1 } }, script([9]), bad); return { pass: s.artifacts.join() === 'email' && s.status === 'success', detail: `artifacts=${s.artifacts}` }; });
  await t('API failure: one LLM error is retried and recovers', async () => { let f = 0; const base = script([9]); const llm = async a => { if (!f++) throw new Error('429 rate limit'); return base(a); }; const s = await run({ topic: 'chess' }, llm); return { pass: s.status === 'success' && s.log.some(e => e.type === 'api_error'), detail: `status=${s.status}` }; });
  await t('invalid model output: malformed JSON twice fails the run cleanly', async () => { const s = await run({ topic: 'chess' }, async () => 'sorry, no json'); return { pass: s.status === 'failed' && s.log.some(e => e.type === 'invalid_output'), detail: `status=${s.status} stop=${s.stop}` }; });
  await t('recovery: Writer breaks after a good draft, best draft is still published', async () => { let w = 0; const base = script([5, 5]); const llm = async a => (a.system.includes('Writer') && ++w > 1) ? 'garbage' : base(a); const s = await run({ topic: 'chess' }, llm); return { pass: s.status === 'success_limited' && !!s.best, detail: `status=${s.status} stop=${s.stop}` }; });
  await t('log hygiene: secrets are redacted', async () => { process.env.FAKE_API_KEY = 'supersecretvalue123'; const r = redact('key=supersecretvalue123 AIzaSyA1234567890abcdefghijk'); return { pass: !r.includes('supersecretvalue123') && !r.includes('AIzaSy'), detail: r }; });
  fs.writeFileSync(__dirname + '/results.json', JSON.stringify({ generated: new Date().toISOString(), llm: 'MOCK (scripted)', passed: T.filter(x => x.pass).length, total: T.length, tests: T }, null, 2));
  console.log(`\n${T.filter(x => x.pass).length}/${T.length} passed`); process.exit(T.every(x => x.pass) ? 0 : 1);
})();
