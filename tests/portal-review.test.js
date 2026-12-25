'use strict';
/* المراجعة قبل الاختبار (STUDENT-PORTAL.md §6): السحب والتصحيح (api/_review.js)، الخادم (/m?p=review)، القاعدة، وجهة المعلم والتقرير (app-63).
   البنك هنا مصطنع: البنك الحقيقي في القاعدة وحدها (المستودع عام). */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const R = require('../api/_review.js');
const M = require('../api/m.js');
const { loadApp, runInAppContext } = require('./load-app');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SQL = read('sql-updates-run-in-supabase.sql');
const plain = x => JSON.parse(JSON.stringify(x));

const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const BANK = {
  v: 1,
  tf: seq(3, i => ({ id: 't' + i, title: 'P' + i, passage: 'Text <b>' + i, items: seq(10, j => ({ t: `s${i}-${j}`, c: j % 2, w: 'why' })) })),
  grammar: seq(12, t => seq(3, i => ({ id: `g${t}-${i}`, topic: 'موضوع ' + t, t: `q${t}-${i} ……`, o: ['a', 'b', 'c', 'OK'], c: 3, w: 'w' }))).flat(),
  cloze: seq(3, i => ({ id: 'c' + i, title: 'C' + i, passage: '( 13 )', items: seq(8, j => ({ n: 13 + j, o: ['x', 'RIGHT', 'z'], c: 1, w: 'w' })) })),
  match: seq(16, i => Object.assign({ id: 'm' + i, t: 'expr' + i, m: 'mean' + i, w: 'w' }, i < 4 ? { g: 'near' } : {}))
};
const perfect = r => r.questions.map(s => s.q.map(q => q.c));

test('السحب: 40 سؤالًا (10/12/8/10)، موضوع واحد لكل سؤال قواعد، والصحيح يبقى صحيحًا بعد الخلط', () => {
  for(let i = 0; i < 200; i++){
    const r = R.buildRound(BANK, []);
    assert.deepEqual(r.questions.map(s => [s.kind, s.q.length]), [['tf', 10], ['grammar', 12], ['cloze', 8], ['match', 10]]);
    assert.equal(new Set(r.questions[1].q.map(q => q.k)).size, 12);
    r.questions[1].q.forEach(q => assert.equal(q.o[q.c], 'OK'));
    r.questions[2].q.forEach(q => assert.equal(q.o[q.c], 'RIGHT'));
    const m = r.questions[3];
    assert.equal(new Set(m.o).size, 11, 'معنى زائد واحد');
    m.q.forEach(q => assert.equal(m.o[q.c], 'mean' + q.t.slice(4)));
    assert.ok(m.o.filter(x => ['mean0', 'mean1', 'mean2', 'mean3'].includes(x)).length <= 1, 'المتقارب لا يجتمع، ولو كان المعنى الزائد');
    assert.equal(R.scoreRound(r.questions, perfect(r)).score, 40);
  }
});

test('السحب: عدد التعبيرات من البنك (matchN)، وبدونه أو بقيمة فاسدة يبقى 10', () => {
  const b = Object.assign({}, BANK, { matchN: 9, grammar: BANK.grammar.concat({ id: 'g12-0', topic: 'موضوع 12', t: 'q12 ……', o: ['a', 'OK'], c: 1, w: 'w' }) });
  for(let i = 0; i < 50; i++){
    const r = R.buildRound(b, []);
    assert.deepEqual(r.questions.map(s => s.q.length), [10, 13, 8, 9]);
    assert.equal(new Set(r.questions[3].o).size, 10, 'معنى زائد واحد');
    assert.equal(R.scoreRound(r.questions, perfect(r)).score, 40);
  }
  [0, 99, '9', null, 2.5].forEach(n => assert.equal(R.buildRound(Object.assign({}, BANK, { matchN: n }), []).questions[3].q.length, 10, String(n)));
});

test('السحب: لا تتكرر قطعة قبل أن تُستهلك كلها، وبنك ناقص يُرفض', () => {
  let seen = [];
  const tf = seq(3, () => { const r = R.buildRound(BANK, seen); seen = seen.concat(r.ids); return r.ids.find(x => x[0] === 't'); });
  assert.equal(new Set(tf).size, 3);
  assert.equal(new Set(seen.filter(x => x[0] === 'g')).size, 36, 'ولا سؤال قواعد');
  assert.equal(R.buildRound({ tf: [] }, []), null);
  assert.equal(R.buildRound(Object.assign({}, BANK, { match: BANK.match.slice(0, 8) }), []), null);
});

test('النتيجة: عدد كل قسم والمواضيع بترتيب الأخطاء؛ والجاهزية 90/75 ولا حكم على من استعان', () => {
  const r = R.buildRound(BANK, []), a = perfect(r);
  a[0][0] = 1 - a[0][0]; a[0][1] = 1 - a[0][1]; a[1][3] = (a[1][3] + 1) % 4;
  const s = R.scoreRound(r.questions, a);
  assert.deepEqual([s.score, s.total, s.result.s.map(x => x[1])], [37, 40, [8, 11, 8, 10]]);
  assert.deepEqual(s.result.t, [['فهم القطعة', 2], [r.questions[1].q[3].k, 1]]);
  assert.deepEqual([36, 35, 30, 29].map(n => R.levelKey(n, 40, true)), ['ready', 'near', 'near', 'not']);
  assert.equal(R.levelKey(40, 40, false), 'unknown');
  const app = loadApp();
  assert.deepEqual(plain(runInAppContext(app, '[RV_READY, RV_NEAR]')), [R.READY, R.NEAR], 'مرآة app-63');
});

/* ============ الخادم ============ */
const KEY = 'service-key-for-tests', ACC = '11111111-1111-4111-8111-111111111111', RV_ID = '22222222-2222-4222-8222-222222222222', RD = '33333333-3333-4333-8333-333333333333';
/* قاعدة صغيرة بسلوك الدوال نفسه (الدوال الحقيقية تُفحص نصًّا أدناه) */
function fakeDb(o){
  const db = Object.assign({ open: true, round: null, history: [], log: [] }, o);
  const rpc = async (fn, p) => {
    db.log.push([fn, p]);
    if(db.fail) return { data: null, error: { message: 'x' } };
    if(p.p_sv !== 3) return { data: { status: 'gone' }, error: null };
    if(!db.open) return { data: { status: 'off' }, error: null };
    const r = db.round;
    if(fn === 'portal_review_state') return { data: Object.assign({ status: 'ok', id: RV_ID, title: 'المراجعة <i>', round: r, count: db.history.length, history: db.history }, p.p_bank ? { bank: BANK, seen: [] } : {}), error: null };
    if(fn === 'portal_review_start'){ if(!r) db.round = { id: RD, step: 0, questions: p.p_questions, answers: [[], [], [], []] }; return { data: { status: 'ok' }, error: null }; }
    if(fn === 'portal_review_save'){
      if(!r || r.id !== p.p_round || r.step !== p.p_step) return { data: { status: 'stale' }, error: null };
      r.answers[p.p_step] = p.p_check ? p.p_answers : p.p_answers.map((v, i) => v === null ? (r.answers[p.p_step][i] ?? null) : v); if(p.p_check) r.step++;
      return { data: { status: 'ok' }, error: null };
    }
    if(fn === 'portal_review_finish'){ db.history.unshift({ id: r.id, score: p.p_score, total: p.p_total, self: p.p_self, result: p.p_result, at: '2026-12-24T10:00:00Z' }); db.round = null; return { data: { status: 'ok' }, error: null }; }
    return { data: null, error: { message: 'none' } };
  };
  db.client = { rpc, from: () => { throw new Error('لا جدول'); } };
  return db;
}
async function hit(db, body, query, extra){
  const res = { code: 0, h: {}, body: '', status(c){ this.code = c; return this; }, setHeader(k, v){ this.h[k.toLowerCase()] = v; }, send(b){ this.body = String(b); } };
  const cookie = 'sp=' + M.signSession(M.sessionKey(KEY), ACC, (extra && extra.sv) || 3, Date.now());
  const h = M.createHandler({ url: 'https://x', key: KEY, createClient: () => db.client, limiter: require('../api/s.js').createFailureLimiter({ max: 60 }) });
  await h({ method: body ? 'POST' : 'GET', headers: Object.assign({ host: 'h', cookie }, body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}, extra && extra.headers), query: query || {},
    body: body ? new URLSearchParams(body).toString() : undefined }, res);
  return res;
}
const answersForm = (db, a, pick) => { const s = db.round.questions[db.round.step]; const f = { a, r: db.round.id, st: String(db.round.step) }; s.q.forEach((q, i) => { const v = pick(q, i); if(v !== null) f['q' + i] = String(v); }); return f; };

test('الجولة كاملة: بدء ← حفظ جزئي ← عودة بإجاباته ← تحقق ← نتيجة؛ والصحيح لا يصل قبل التحقق', async () => {
  const db = fakeDb();
  let r = await hit(db, null, { p: 'review' });
  assert.match(r.body, /ابدأ المراجعة/);
  assert.match(r.body, /المراجعة &lt;i&gt;/);
  r = await hit(db, { a: 'rv-start' });
  assert.deepEqual([r.code, r.h.location], [303, '/m?p=review']);
  r = await hit(db, answersForm(db, 'rv-save', (q, i) => i < 3 ? q.c : null));
  assert.equal(r.h.location, '/m?p=review&ok=saved');
  r = await hit(db, null, { p: 'review', ok: 'saved' });
  assert.equal((r.body.match(/ checked/g) || []).length, 3, 'يعود بما اختاره');
  assert.doesNotMatch(r.body, /class="(why|ra)/, 'لا تصحيح قبل التحقق');
  assert.doesNotMatch(r.body, /Text <b>/);
  /* تحقق ناقص: يُحفظ ما اختاره ولا يُقفل القسم، والناقص يُعلَّم */
  r = await hit(db, answersForm(db, 'rv-check', (q, i) => i < 9 ? q.c : null));
  assert.equal((r.body.match(/class="rq miss"/g) || []).length, 1);
  assert.equal(db.round.step, 0);
  for(let s = 0; s < 4; s++){
    if(s === 3) assert.equal((await hit(db, null, { p: 'review' })).body.split('<select').length - 1, 10);
    r = await hit(db, answersForm(db, 'rv-check', (q, i) => s === 0 && i === 0 ? 1 - q.c : q.c));
    assert.equal(r.h.location, '/m?p=review&v=' + s);
    r = await hit(db, null, { p: 'review', v: String(s) });
    assert.match(r.body, s === 0 ? /9 من 10/ : /صحيح\./);
  }
  r = await hit(db, null, { p: 'review' });
  assert.match(r.body, /كيف حللت؟/);
  r = await hit(db, { a: 'rv-finish', r: RD, v: '1' });
  assert.equal(r.h.location, '/m?p=review&d=' + RD);
  r = await hit(db, null, { p: 'review', d: RD });
  assert.match(r.body, /<h2>جاهز<\/h2>/);
  assert.match(r.body, /39 \/ 40/);
  assert.match(r.body, /أقرب إلى درجة ممتازة/);
  assert.equal((await hit(db, { a: 'rv-finish', r: RD, v: '0' })).h.location, '/m?p=review&d=' + RD, 'نقرة ثانية لا تغيّر جوابه');
  assert.equal(db.log.filter(l => l[0] === 'portal_review_finish').length, 1);
});

test('الحفظ التلقائي: نص قصير؛ وقسم تجاوزه أو جولة أخرى = stale بلا كتابة؛ وموقع آخر أو جلسة منتهية يُرفض', async () => {
  const db = fakeDb();
  await hit(db, { a: 'rv-start' });
  const f = answersForm(db, 'rv-auto', () => 0);
  let r = await hit(db, f);
  assert.deepEqual([r.code, r.body], [200, 'ok']);
  assert.equal(db.log.filter(l => l[0] === 'portal_review_save').at(-1)[1].p_check, false, 'لا يُقفل القسم أبدًا');
  await hit(db, answersForm(db, 'rv-check', q => q.c));
  const before = plain(db.round.answers);
  assert.equal((await hit(db, f)).body, 'stale');
  assert.equal((await hit(db, Object.assign({}, f, { a: 'rv-check' }))).h.location, '/m?p=review&v=0', 'إعادة «صحّح» لقسم أُقفل تعرض تصحيحه');
  assert.match((await hit(db, null, { p: 'review' })).body, /href="\/m\?p=review&amp;v=0"/, 'رابط لتصحيح ما أنهاه');
  assert.deepEqual(plain(db.round.answers), before);
  assert.equal((await hit(db, f, null, { headers: { 'sec-fetch-site': 'cross-site' } })).code, 403);
  assert.equal((await hit(db, f, null, { sv: 9 })).code, 401);
});

test('قيمة خارج الخيارات تُهمل، والمراجعة المغلقة والعطل برسالة، وconnect-src لصفحة المراجعة وحدها', async () => {
  const s = { kind: 'tf', q: [{ o: ['True', 'False'] }, { o: ['True', 'False'] }, { o: ['True', 'False'] }] };
  assert.deepEqual(R.readAnswers(s, { q0: '1', q1: '2', q2: 'x' }), [1, null, null]);
  const db = fakeDb();
  assert.match((await hit(db, null, { p: 'review' })).h['content-security-policy'], /connect-src 'self'/);
  db.open = false;
  assert.match((await hit(db, null, { p: 'review' })).body, /أغلق معلمك المراجعة/);
  assert.match((await hit(db, { a: 'rv-start' })).body, /أغلق معلمك المراجعة/);
  db.fail = true;
  assert.equal((await hit(db, null, { p: 'review' })).code, 503);
  assert.doesNotMatch(M.buildLoginPage('n', null), /connect-src/);
  assert.match(R.SCRIPT, /rv-auto/);
  assert.doesNotMatch(R.SCRIPT, /<\/script/i);
});

test('بطاقة الصفحة الرئيسية: تظهر حين تُفتح المراجعة فقط، وتقول أين وصل', () => {
  const data = M.normalizePayload({ v: 1 });
  assert.doesNotMatch(M.buildStudentPage(data, 'n', {}), /p=review/);
  const rv = R.normalizeReview({ status: 'ok', id: RV_ID, title: 'مراجعة', round: { id: RD, step: 2, questions: R.buildRound(BANK, []).questions, answers: [] }, history: [] });
  assert.match(M.buildStudentPage(data, 'n', { review: rv }), /a\.btn\{[\s\S]*وصلت للقسم 3 من 4[\s\S]*أكمل من حيث وقفت/);
  assert.equal(R.normalizeReview({ status: 'off' }), null);
});

/* ============ القاعدة ============ */
const fnDef = n => { const i = SQL.indexOf('function public.' + n + '('); return SQL.slice(i, SQL.indexOf('$b$;', SQL.indexOf('$b$', i) + 3)); };

test('القاعدة: المعلم يقرأ ويفتح/يغلق فقط، والكتابة للخادم وحده، والشعبة والملكية مفحوصتان، وبنفس مرآة buildSchemaSql', () => {
  const a = SQL.indexOf('-- ============ صفحة الطالب — المراجعة قبل الاختبار'), blk = SQL.slice(a, SQL.indexOf('-- ============ المراجعة برابط مفتوح', a));
  assert.ok(blk.length > 5000);
  assert.ok(runInAppContext(loadApp({}), 'buildSchemaSql()').includes(blk.trim()));
  assert.match(blk, /grant select on public\.student_portal_reviews to authenticated;\s+grant update \(is_open\) on public\.student_portal_reviews to authenticated;/);
  assert.doesNotMatch(blk, /grant (insert|delete|all)|for (insert|delete|all) |is_admin|to anon;/);
  ['portal_review_for(uuid, uuid)', 'portal_review_state(uuid, integer, boolean)', 'portal_review_start(uuid, integer, uuid, jsonb, text[])',
    'portal_review_save(uuid, integer, uuid, integer, jsonb, boolean)', 'portal_review_finish(uuid, integer, uuid, boolean, integer, integer, jsonb)'].forEach(sig => {
    assert.ok(blk.includes(`revoke execute on function public.${sig} from public, anon, authenticated;`), sig);
    assert.ok(blk.includes(`grant execute on function public.${sig} to service_role;`), sig);
  });
  assert.match(fnDef('portal_review_for'), /r\.teacher_id = p_teacher and r\.is_open and s\.section_id = any\(r\.section_ids\)/);
  ['portal_review_save', 'portal_review_finish'].forEach(n => { const f = fnDef(n);
    assert.match(f, /x\.teacher_id = a\.teacher_id and x\.student_id = a\.student_id for update/, n);
    assert.match(f, /portal_review_for\(a\.teacher_id, a\.student_id\)/, n); });
  assert.match(fnDef('portal_review_save'), /r\.step <> p_step/);
  assert.match(fnDef('portal_review_save'), /if not coalesce\(p_check, false\) then\s+select jsonb_agg\(case when jsonb_typeof\(e\.v\) = 'null' then coalesce\(r\.answers->p_step/, 'الفارغ لا يمحو محفوظًا');
});

test('الجدولان: تعطيل الحساب، النسختان، دليل الاستعادة، والجولات في السلة بشاهد حذف', () => {
  const dis = SQL.slice(SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها')), wl = /function public\.admin_backup_tables\(\)[\s\S]*?\]::text\[\]/.exec(SQL)[0];
  const full = read('app/app-07-backup-export.js'), mine = read('app/app-08-admin.js');
  ['student_portal_reviews', 'student_portal_review_rounds'].forEach(t => {
    assert.ok(dis.slice(0, dis.indexOf('end loop')).includes(`'${t}'`), t);
    assert.ok(wl.includes(`'${t}'`), t);
    assert.match(full, new RegExp(`const tables = \\[[^\\]]*'${t}'`));
    assert.ok(full.includes(t + '.csv'));
    assert.match(mine, new RegExp(`sb\\.from\\('${t}'\\)\\.select\\('\\*'\\)\\.eq\\('teacher_id', uid\\)`));
  });
  assert.match(read('app/app-32-trash.js'), /trashRowsRubric\('student_portal_review_rounds', f\)[\s\S]*\{ t: 'student_portal_review_rounds', rows: portalRounds \}/);
  assert.match(SQL, /if v_tab = 'student_portal_review_rounds' then[\s\S]*?t\.digest = public\.portal_review_digest\(/);
});

/* ============ جهة المعلم ============ */
const round = (s, score, o) => Object.assign({ student_id: s, review_id: RV_ID, step: 4, self_solved: true, score, total: 40, finished_at: '2026-12-24T10:00:00Z', result: { s: [['القواعد', 9, 12]], t: [['used to <b>', 3]] } }, o);

test('حال الطالب من آخر جولة حلّها بنفسه (لا الأعلى)، والملخص يقدّم من يحتاج', () => {
  const app = loadApp();
  const st = (rounds) => plain(app.rvStudentState(rounds, 'a')).key;
  assert.equal(st([]), 'none');
  assert.equal(st([round('a', null, { finished_at: null, step: 1 })]), 'started');
  assert.equal(st([round('a', 40, { self_solved: false })]), 'unknown');
  assert.equal(st([round('a', 38, { finished_at: '2026-12-20' }), round('a', 20, { finished_at: '2026-12-22' }), round('a', 40, { finished_at: '2026-12-23', self_solved: false })]), 'not');
  assert.equal(st([round('b', 40)]), 'none', 'جولات غيره لا تُحسب له');
  assert.equal(app.rvDay('2026-12-24T22:30:00Z'), '2026-12-25', 'يوم الرياض لا يوم UTC');
  const sum = plain(app.rvSummary([{ id: 'a', full_name: 'أ' }, { id: 'b', full_name: 'ب' }, { id: 'c', full_name: 'ج' }], [round('a', 38), round('b', 10)]));
  assert.deepEqual(sum.list.map(x => [x.s.id, x.key]), [['b', 'not'], ['c', 'none'], ['a', 'ready']]);
  assert.deepEqual([sum.tried, sum.topics], [2, [['used to <b>', 2]]]);
});

function teacherApp(log){
  const chain = table => { const f = []; let op = 'select', val = null; const rowsOf = () => ({ student_portal_reviews: [{ id: RV_ID, title: 'مراجعة <b>', section_ids: ['sec1'], academic_year: '1448', semester: 1, is_open: false }].filter(r => f.every(([c, v]) => !(c in r) || c === 'id' || r[c] === v)), student_portal_review_rounds: [round('s1', 37, { id: 'r1' })] });
    const api = { select(){ return api; }, order(){ return api; }, range(){ return api; }, in(c, v){ f.push([c, v]); return api; }, eq(c, v){ f.push([c, v]); return api; }, update(v){ op = 'update'; val = v; return api; },
      then(a, b){ log.push({ table, op, f, val }); return new Promise(r => setTimeout(r, 3)).then(() => ({ data: op === 'update' ? [{ id: RV_ID }] : rowsOf()[table] || [], error: null })).then(a, b); } };
    return api; };
  const app = loadApp({ currentUser: { id: 'u1' } });
  app.__chain = chain;
  runInAppContext(app, `sb.from = window.__chain; showToast = () => {}; spOpen = () => true; spRender = () => {};
    crmStudents = [{ id: 's1', full_name: 'فهد <i>', section_id: 'sec1' }, { id: 's2', full_name: 'سعد', section_id: 'sec2' }];`);
  return app;
}

test('الحفظ التلقائي في المتصفح: طلب واحد في الوقت، ثم آخر حال؛ والإرسال المتعثر لا يجمّد الصفحة', async () => {
  const sent = [], timers = [], on = {}; let state = '0', prevented = 0;
  const form = { getAttribute: () => '/m', addEventListener: (k, f) => { on[k] = f; } }, status = { textContent: '' };
  const document = { getElementById: id => id === 'rv' ? form : status, addEventListener(){}, visibilityState: 'visible' };
  const window = { fetch: 1, URLSearchParams, addEventListener(){} };
  const FormData = function(){ this.forEach = cb => cb(state, 'q0'); };
  const fetch = (u, o) => new Promise(r => sent.push({ u, q0: o.body.get('q0'), ok: () => r({ ok: true, text: async () => 'ok' }) }));
  new Function('document', 'window', 'FormData', 'fetch', 'setTimeout', 'clearTimeout', R.SCRIPT)(document, window, FormData, fetch, f => timers.push(f), () => {});
  const settle = () => new Promise(r => setImmediate(r));
  on.change(); timers.pop()();
  state = '1'; on.change(); timers.pop()();
  assert.deepEqual(sent.map(x => x.q0), ['0'], 'الثاني ينتظر الأول');
  sent[0].ok(); await settle();
  assert.deepEqual(sent.map(x => x.q0), ['0', '1']);
  sent[1].ok(); await settle();
  assert.match(status.textContent, /حُفظت/);
  assert.ok(sent.every(x => x.u === '/m'), 'إلى عنوان النموذج نفسه');
  const e = { preventDefault: () => { prevented++; } };
  on.submit(e); on.submit(e);
  assert.equal(prevented, 1, 'نقرة ثانية لا ترسل');
  timers.pop()(); on.submit(e);
  assert.equal(prevented, 1, 'تعود متاحة');
});

test('شاشة المعلم: تصفية المعلم في كل استعلام، التهريب، وطلاب شعبتها فقط؛ والفتح بنقرتين وحفظ واحد', async () => {
  const log = [], app = teacherApp(log);
  await runInAppContext(app, `(async () => { spState = { sectionId: 'sec1', tab: 'students', review: await rvLoad('u1') }; })()`);
  assert.ok(log.length === 2 && log.every(l => l.f.some(([c, v]) => c === 'teacher_id' && v === 'u1')));
  assert.match(runInAppContext(app, 'rvEntryHtml(spState)'), /مراجعة &lt;b&gt;[\s\S]*أكمل جولة 1 من 1[\s\S]*مغلقة/);
  assert.equal(runInAppContext(app, `rvEntryHtml(Object.assign({}, spState, { sectionId: 'sec2' }))`), '', 'شعبة أخرى لا تراها');
  const h = runInAppContext(app, `Object.assign(spState, { tab: 'review', rvId: '${RV_ID}', rvRow: 's1' }); rvHtml(spState)`);
  assert.match(h, /فهد &lt;i&gt;/);
  assert.match(h, /37 من 40/);
  assert.match(h, /used to &lt;b&gt;/);
  assert.doesNotMatch(h, /سعد|<i>|to <b>/);
  log.length = 0;
  await runInAppContext(app, `rvToggle('${RV_ID}')`);
  assert.equal(log.length, 0, 'النقرة الأولى تأكيد فقط');
  await runInAppContext(app, `Promise.all([rvToggle('${RV_ID}'), rvToggle('${RV_ID}')])`);
  assert.equal(log.length, 1);
  assert.deepEqual(plain([log[0].val, log[0].f]), [{ is_open: true }, [['teacher_id', 'u1'], ['id', RV_ID]]]);
});

test('شاشة المعلم: مراجعة لأكثر من شعبة تُعرض أعدادها للشعبة المختارة وحدها، والفتح يقول إنه للكل', () => {
  const app = loadApp();
  runInAppContext(app, `crmGradeLevels = [{ id: 'g', name: 'ثاني' }]; crmSections = [{ id: 'a', name: '1 <i>', grade_level_id: 'g' }, { id: 'b', name: '6', grade_level_id: 'g' }];
    crmStudents = [{ id: 's1', full_name: 'أحمد', section_id: 'a' }, { id: 's2', full_name: 'بدر', section_id: 'b' }, { id: 's3', full_name: 'سعد', section_id: 'c' }];
    spState = { sectionId: 'a', tab: 'review', rvId: 'r', review: { reviews: [{ id: 'r', title: 'م', section_ids: ['a', 'b'], is_open: false }], rounds: [] } };`);
  let h = runInAppContext(app, 'rvHtml(spState)');
  assert.match(h, /أحمد[\s\S]*/);
  assert.doesNotMatch(h, /بدر|سعد/);
  assert.match(h, /للشعب الـ2 معًا/);
  assert.match(runInAppContext(app, 'spState.rvSure = true; rvHtml(spState)'), /تظهر الآن لـ2 طالبًا/);
  h = runInAppContext(app, 'spState.sectionId = null; rvHtml(spState)');
  assert.match(h, /أحمد<\/b><small>[^<]*1 &lt;i&gt;[\s\S]*بدر|بدر[\s\S]*أحمد<\/b><small>[^<]*1 &lt;i&gt;/);
  assert.doesNotMatch(h, /سعد/);
});

test('التقرير التحليلي: الجولات المكتملة خارج الدرجات، مهرّبة، ولفصل المراجعة وحده؛ ولا تدخل الصفحة المنشورة', async () => {
  const log = [], app = teacherApp(log);
  const h = await runInAppContext(app, `rvReportFetch(['s1'], { year: '1448', semester: 1 }).then(r => rvReportHtml(r, 's1'))`);
  assert.match(h, /المراجعة قبل الاختبار \(تدريب\)[\s\S]*جاهز[\s\S]*used to &lt;b&gt;[\s\S]*خارج الدرجات/);
  assert.ok(log.length === 2 && log.every(l => l.f.some(([c, v]) => c === 'teacher_id' && v === 'u1')));
  assert.ok(log[1].f.some(([c, v]) => c === 'review_id' && v[0] === RV_ID));
  log.length = 0;
  assert.equal((await runInAppContext(app, `rvReportFetch(['s1'], { year: '1447', semester: 2 })`)).length, 0);
  assert.equal(log.length, 1, 'لا تُقرأ جولات فصل آخر');
  assert.equal(runInAppContext(app, `rvReportHtml([], 's1')`), '');
  assert.doesNotMatch(read('app/app-58-student-portal.js').replace(/st\.review[^\n]*/g, ''), /review_rounds/);
  assert.match(read('app/app-34-grade-report.js'), /rvReportFetch\(list\.map\(st => st\.id\)/, 'الدفعة: تحميل واحد');
});
