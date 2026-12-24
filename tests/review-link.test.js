'use strict';
/* المراجعة برابط مفتوح (STUDENT-PORTAL.md §6): الخادم (/v/<رمز>، api/v.js)، القاعدة (review_links)، وشاشة المعلم (app-64).
   البنك هنا مصطنع كما في portal-review.test.js. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const V = require('../api/v.js');
const { createFailureLimiter } = require('../api/s.js');
const { loadApp, runInAppContext } = require('./load-app');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SQL = read('sql-updates-run-in-supabase.sql');
const plain = x => JSON.parse(JSON.stringify(x));
const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const BANK = {
  v: 1,
  tf: seq(3, i => ({ id: 't' + i, title: 'P' + i, passage: 'T' + i, items: seq(10, j => ({ t: `s${i}-${j}`, c: j % 2, w: 'WHY' })) })),
  grammar: seq(12, t => seq(3, i => ({ id: `g${t}-${i}`, topic: 'موضوع ' + t, t: `q${t}-${i}`, o: ['a', 'b', 'c', 'OK'], c: 3, w: 'WHY' }))).flat(),
  cloze: seq(3, i => ({ id: 'c' + i, title: 'C' + i, passage: '( 13 )', items: seq(8, j => ({ n: 13 + j, o: ['x', 'RIGHT', 'z'], c: 1, w: 'WHY' })) })),
  match: seq(16, i => ({ id: 'm' + i, t: 'expr' + i, m: 'mean' + i, w: 'WHY' }))
};
const CODE = 'abcdefgh234567', RV_ID = '22222222-2222-4222-8222-222222222222', RD = '33333333-3333-4333-8333-333333333333', DEV = '44444444-4444-4444-8444-444444444444';

/* ============ الخادم ============ */
function fakeDb(o){
  const db = Object.assign({ groups: ['ثالث 1', 'ثالث <2>'], round: null, group: null, history: [], log: [], status: null }, o);
  db.client = { from: () => { throw new Error('لا جدول'); }, rpc: async (fn, p) => {
    db.log.push([fn, p]);
    const ok = data => ({ data, error: null });
    if(db.fail) return { data: null, error: { message: 'x' } };
    if(p.p_code !== CODE) return ok({ status: 'gone' });
    if(db.status) return ok({ status: db.status });
    if(fn === 'review_link_state') return ok(Object.assign({ status: 'ok', id: RV_ID, title: 'المراجعة', groups: db.groups, group: db.group, round: db.round, count: db.history.length, history: db.history }, p.p_bank ? { bank: BANK, seen: [] } : {}));
    if(fn === 'review_link_start'){ if(!db.groups.includes(p.p_group)) return ok({ status: 'group' }); if(db.busy) return ok({ status: 'busy' }); db.group = p.p_group; db.round = { id: RD, step: 0, questions: p.p_questions, answers: [[], [], [], []] }; return ok({ status: 'ok' }); }
    if(fn === 'review_link_save'){ const r = db.round; if(!r || r.step !== p.p_step) return ok({ status: 'stale' }); r.answers[p.p_step] = p.p_answers; if(p.p_check) r.step++; return ok({ status: 'ok' }); }
    if(fn === 'review_link_finish'){ db.history.unshift({ id: RD, score: p.p_score, total: p.p_total, self: p.p_self, result: p.p_result, at: '2026-12-24T10:00:00Z' }); db.round = null; return ok({ status: 'ok' }); }
    return { data: null, error: { message: 'none' } };
  } };
  return db;
}
async function hit(db, body, query, o){
  o = o || {};
  const res = { code: 0, h: {}, body: '', status(c){ this.code = c; return this; }, setHeader(k, v){ this.h[k.toLowerCase()] = v; }, send(b){ this.body = String(b); } };
  const h = V.createHandler({ url: 'https://x', key: 'k', createClient: () => db.client, limiter: o.limiter || createFailureLimiter({ max: 60 }) });
  await h({ method: body ? 'POST' : 'GET', query: Object.assign({ c: CODE }, query), body: body ? new URLSearchParams(body).toString() : undefined,
    headers: Object.assign({ host: 'h' }, o.cookie === null ? {} : { cookie: 'rvd=' + DEV }, body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}, o.headers) }, res);
  return res;
}
const form = (db, a) => { const s = db.round.questions[db.round.step], f = { a, r: RD, st: String(db.round.step) }; s.q.forEach((q, i) => { f['q' + i] = String(q.c); }); return f; };

test('الرابط: زيارة أولى بكوكي للجهاز على /v وحدها، واختيار الفصل، ثم جولة كاملة على الرابط نفسه لا على /m', async () => {
  const db = fakeDb();
  let r = await hit(db, null, null, { cookie: null });
  assert.match(r.h['set-cookie'], /^rvd=[0-9a-f-]{36}; Path=\/v; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);
  assert.match(r.body, /<option value="ثالث &lt;2&gt;">/);
  assert.match(r.body, /أعداد كل فصل/);
  assert.match(r.h['x-robots-tag'], /noindex/);
  assert.match((await hit(db)).h['set-cookie'], new RegExp('^rvd=' + DEV + ';'), 'الجهاز المعروف: رقمه نفسه ومدته تتجدد');
  const pages = [r.body];
  assert.match((await hit(db, { a: 'rv-start', g: 'فصل آخر' })).body, /اختر فصلك من القائمة/);
  assert.match((await hit(db, { a: 'rv-start' })).body, /اختر فصلك من القائمة/);
  r = await hit(db, { a: 'rv-start', g: 'ثالث 1' });
  assert.deepEqual([r.code, r.h.location], [303, '/v/' + CODE]);
  assert.ok(db.log.every(([fn, p]) => /^review_link_/.test(fn) && p.p_code === CODE), 'لا تُنادى أي دالة أخرى');
  for(let s = 0; s < 4; s++){
    r = await hit(db); pages.push(r.body);
    assert.doesNotMatch(r.body, /WHY/, 'الصحيح لا يصل قبل التصحيح');
    assert.match(r.body, new RegExp(`action="/v/${CODE}" id="rv"`));
    if(s === 0) assert.equal((await hit(db, form(db, 'rv-auto'))).body, 'ok');
    r = await hit(db, form(db, 'rv-check'));
    assert.equal(r.h.location, `/v/${CODE}?v=${s}`);
    r = await hit(db, null, { v: String(s) }); pages.push(r.body);
    assert.match(r.body, /WHY/);
  }
  pages.push((await hit(db)).body);
  r = await hit(db, { a: 'rv-finish', r: RD, v: '1' });
  assert.equal(r.h.location, `/v/${CODE}?d=${RD}`);
  r = await hit(db, null, { d: RD }); pages.push(r.body);
  assert.match(r.body, /40 \/ 40/);
  pages.forEach(p => assert.doesNotMatch(p, /(href|action)="\/m|صفحتي/, 'لا طريق لصفحات الطلاب'));
  await hit(db, { a: 'rv-start' });
  assert.equal(db.log.filter(l => l[0] === 'review_link_start').at(-1)[1].p_group, 'ثالث 1', 'الجولة التالية في فصله بلا سؤال');
});

test('الرابط: بلا كوكي رسالة لا دورة، وطلب من موقع آخر يُرفض، والجهاز المشترك يبدأ صفحة جديدة بعد تأكيد', async () => {
  const db = fakeDb();
  assert.match((await hit(db, { a: 'rv-start', g: 'ثالث 1' }, null, { cookie: null })).body, /الكوكيز/);
  assert.equal((await hit(db, { a: 'rv-auto' }, null, { cookie: null })).code, 401);
  assert.equal((await hit(db, { a: 'rv-start', g: 'ثالث 1' }, null, { headers: { 'sec-fetch-site': 'cross-site' } })).code, 403);
  assert.equal(db.log.length, 0);
  let r = await hit(db, null, { new: '1' });
  assert.match(r.body, /name="a" value="rv-new"/);
  assert.match(r.h['set-cookie'], new RegExp('^rvd=' + DEV + ';'), 'الفتح وحده لا يمسح جولة');
  r = await hit(db, { a: 'rv-new' });
  assert.match(r.h['set-cookie'], /^rvd=/);
  assert.ok(!r.h['set-cookie'].includes(DEV));
});

test('الرابط: المغلق والعطل والزحام برسالة، والروابط الخاطئة لا تحجب الشبكة، وحد العنوان على بدء الجولات وحده', async () => {
  const limiter = createFailureLimiter({ max: 2 }), db = fakeDb();
  db.status = 'off';
  for(let i = 0; i < 5; i++) assert.match((await hit(db, null, null, { limiter })).body, /أغلقها المعلم/);
  db.status = null; db.busy = true;
  assert.match((await hit(db, { a: 'rv-start', g: 'ثالث 1' }, null, { limiter })).body, /العدد كبير/);
  db.fail = true;
  assert.equal((await hit(db, null, null, { limiter })).code, 503);
  db.fail = false; db.log.length = 0;
  assert.equal((await hit(db, null, { c: '../x' }, { limiter })).code, 404);
  assert.equal(db.log.length, 0, 'الشكل الخاطئ لا يصل للقاعدة');
  assert.equal((await hit(db, null, { c: 'zzzzzzzz222222' }, { limiter })).code, 404);
  for(let i = 0; i < 5; i++) await hit(db, null, { c: 'zzzzzzzz222222' }, { limiter });
  assert.equal((await hit(db, null, null, { limiter })).code, 200, 'شبكة فتحت روابط خاطئة كثيرة');
  db.busy = false; db.log.length = 0;
  await hit(db, { a: 'rv-start', g: 'ثالث 1' }, null, { limiter });
  db.round = null;
  assert.match((await hit(db, { a: 'rv-start', g: 'ثالث 1' }, null, { limiter })).body, /العدد كبير/);
  assert.equal(db.log.filter(l => l[0] === 'review_link_start').length, 1);
});

test('التوجيه: /v/ لها دالتها وخارج قاعدة الترويسات العامة', () => {
  const vj = JSON.parse(read('vercel.json'));
  assert.ok(vj.rewrites.some(r => r.source === '/v/:code' && r.destination === '/api/v?c=:code'));
  const re = new RegExp('^' + vj.headers[0].source + '$');
  assert.ok(!re.test('/v/' + CODE) && re.test('/version.json') && re.test('/vendor/x.js'));
});

/* ============ القاعدة ============ */
test('القاعدة: الدوال للخادم وحده، والجولات لا تُقرأ مباشرة، والرابط يفحص الإغلاق والتاريخ والتعطيل، وبنفس مرآة buildSchemaSql', () => {
  const a = SQL.indexOf('-- ============ المراجعة برابط مفتوح لفصول أخرى'), blk = SQL.slice(a, SQL.indexOf('-- النسخة الاحتياطية الشاملة للمسؤول', a));
  assert.ok(a > 0 && blk.length > 5000);
  assert.ok(runInAppContext(loadApp({}), 'buildSchemaSql()').includes(blk.trim()));
  ['review_link_live(public.review_links)', 'review_link_state(text, uuid, boolean)', 'review_link_start(text, uuid, text, jsonb, text[])', 'review_link_save(text, uuid, uuid, integer, jsonb, boolean)', 'review_link_finish(text, uuid, uuid, boolean, integer, integer, jsonb)'].forEach(sig => {
    assert.ok(blk.includes(`revoke execute on function public.${sig} from public, anon, authenticated;`), sig);
    assert.ok(blk.includes(`grant execute on function public.${sig} to service_role;`), sig);
  });
  assert.match(blk, /revoke execute on function public\.review_link_stats\(uuid\) from public, anon;/);
  assert.match(blk, /revoke all on public\.review_link_rounds from anon, authenticated;/);
  assert.doesNotMatch(blk, /grant [^;]*review_link_rounds|to anon;|is_admin|grant (delete|all)/);
  assert.doesNotMatch(blk, /classroom_|student_portal_(accounts|snapshots|review_rounds|messages)/, 'لا يقرأ أي بيانات طلاب');
  assert.match(blk, /l\.is_open and l\.closes_at > now\(\)\s+and not coalesce\(\(select p\.disabled/);
  ['state', 'start', 'save', 'finish'].forEach(n => { const i = blk.indexOf(`function public.review_link_${n}(`);
    assert.match(blk.slice(i, blk.indexOf('end $b$;', i)), /if not public\.review_link_live\(l\) then return jsonb_build_object\('status', 'off'\)/, n); });
  const i = blk.indexOf('function public.review_link_stats(');
  assert.match(blk.slice(i), /x\.teacher_id = \(select auth\.uid\(\)\)/);
  assert.doesNotMatch(blk.slice(i, blk.indexOf('$b$;', i)), /'visitor'|'at', q\.finished_at/, 'لا رقم الجهاز ولا وقت الإنهاء');
  const dis = SQL.slice(SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'));
  assert.match(dis.slice(0, dis.indexOf('end loop')), /'review_links', 'review_link_rounds'/);
});

/* ============ جهة المعلم ============ */
test('الإدخال: أسماء الفصول والتاريخ (نهاية اليوم بتوقيت السعودية)', () => {
  const app = loadApp(), now = Date.parse('2026-12-24T22:30:00Z'); /* 25 ديسمبر في الرياض */
  assert.deepEqual(plain(app.rlParseGroups(' ثالث  1، ثالث 2,ثالث 1\n')), ['ثالث 1', 'ثالث 2']);
  assert.equal(app.rlClosesAt('2027-01-07'), '2027-01-07T20:59:59.000Z');
  assert.equal(app.rlCheck(['a'], '2026-12-25', now), '');
  assert.match(app.rlCheck(['a'], '2026-12-24', now), /مضى/);
  assert.match(app.rlCheck([], '2026-12-25', now), /فصل/);
  assert.match(app.rlCheck(['a'], '', now), /تاريخ/);
  assert.match(app.rlCheck(['x'.repeat(31)], '2026-12-25', now), /حرفًا/);
});

test('أعداد الفصل: الحكم من آخر جولة حلّها بنفسه، والفصل المحذوف اسمه يبقى ظاهرًا', () => {
  const app = loadApp(), row = (v, g, score, o) => Object.assign({ v, g, step: 4, self: true, score, total: 40, t: [['used to', 2]], at: '2026-12-24T10:00:00Z' }, o);
  const g = plain(app.rlGroups({ groups: ['أ', 'ب'] }, [row(1, 'أ', 38), row(1, 'أ', null, { self: null, at: null, step: 1, t: null }), row(2, 'أ', 12), row(3, 'أ', 40, { self: false }), row(4, 'قديم', null, { self: null, at: null, step: 0, t: null })]));
  assert.deepEqual(g.map(x => [x.name, x.count, x.n.ready, x.n.not, x.n.unknown, x.n.started]), [['أ', 3, 1, 1, 1, 0], ['ب', 0, 0, 0, 0, 0], ['قديم', 1, 0, 0, 0, 1]]);
  assert.deepEqual(g[0].topics, [['used to', 3]]);
});

function teacherApp(log, link){
  const app = loadApp({ currentUser: { id: 'u1' } });
  app.__link = link; app.__log = log;
  runInAppContext(app, `crypto = { getRandomValues: a => { for(let i = 0; i < a.length; i++) a[i] = i * 7 % 248; return a; } }; sb.from = table => { const q = { table, op: 'select', f: [], val: null };
      const api = { select(){ return api; }, eq(c, v){ q.f.push([c, v]); return api; }, insert(v){ q.op = 'insert'; q.val = v; return api; }, update(v){ q.op = 'update'; q.val = v; return api; },
        maybeSingle(){ __log.push(q); return new Promise(r => setTimeout(r, 3)).then(() => ({ data: q.op === 'select' ? __link : Object.assign({ id: 'L1', is_open: true }, __link, q.val), error: null })); } }; return api; };
    sb.rpc = async (fn, p) => { __log.push({ rpc: fn, p }); return { data: [{ v: 1, g: 'ثالث <1>', step: 4, self: true, score: 38, total: 40, t: [['used <b>', 1]], at: '2026-12-24T10:00:00Z' }], error: null }; };
    showToast = m => { window.__toast = m; }; spOpen = () => true; spRender = () => {};
    spState = { sectionId: 'sec1', tab: 'review', rvId: '${RV_ID}', review: { reviews: [{ id: '${RV_ID}', title: 'مراجعة <b>', section_ids: ['sec1'], is_open: true }], rounds: [] } };`);
  return app;
}

test('شاشة المعلم: إنشاء بتأكيد وكتابة واحدة باسم صاحبها، ورمز عشوائي', async () => {
  const log = [], app = teacherApp(log, null);
  await runInAppContext(app, 'rlOpen()');
  assert.deepEqual(plain(log[0].f), [['teacher_id', 'u1'], ['review_id', RV_ID]]);
  assert.match(runInAppContext(app, 'rvHtml(spState)'), /إنشاء الرابط/);
  log.length = 0;
  runInAppContext(app, 'rlSave()');
  assert.match(app.__toast, /فصل واحد/);
  runInAppContext(app, `rlSet('names', 'ثالث 1، ثالث 2'); rlSave()`);
  assert.equal(log.length, 0, 'النقرة الأولى تأكيد فقط');
  assert.match(runInAppContext(app, 'rvHtml(spState)'), /تأكيد: يعمل الرابط فورًا/);
  await runInAppContext(app, 'Promise.all([rlSave(), rlSave()])');
  assert.equal(log.length, 1, 'نقرة مزدوجة = رابط واحد');
  const v = log[0].val;
  assert.deepEqual([log[0].op, v.teacher_id, v.review_id, plain(v.groups)], ['insert', 'u1', RV_ID, ['ثالث 1', 'ثالث 2']]);
  assert.match(v.code, V.CODE_RE);
  assert.match(runInAppContext(app, 'rvHtml(spState)'), new RegExp('/v/' + v.code));
});

test('شاشة المعلم: الأعداد مهرّبة ومنفصلة عن طلابه، والإغلاق بتأكيد وبتصفية المالك، والمنتهي لا يُعرض للإرسال', async () => {
  const link = { id: 'L1', code: CODE, groups: ['ثالث <1>'], is_open: true, closes_at: new Date(Date.now() + 864e5).toISOString() }, log = [], app = teacherApp(log, link);
  await runInAppContext(app, 'rlOpen()');
  let h = runInAppContext(app, 'rvHtml(spState)');
  assert.match(h, /ثالث &lt;1&gt;[\s\S]*جاهز 1 من 1[\s\S]*used &lt;b&gt;/);
  assert.match(h, /wa\.me/);
  assert.doesNotMatch(h, /<1>|<b>مراجعة|used <b>/);
  log.length = 0;
  await runInAppContext(app, 'rlToggle()');
  assert.equal(log.length, 0);
  await runInAppContext(app, 'rlToggle()');
  assert.deepEqual(plain([log[0].op, log[0].val, log[0].f]), ['update', { is_open: false }, [['teacher_id', 'u1'], ['id', 'L1']]]);
  h = runInAppContext(app, 'rvHtml(spState)');
  assert.doesNotMatch(h, /wa\.me/);
  assert.match(h, /فتح الرابط/);
  /* تحديث بدأ قبل تعديل وانتهى بعده: لا يعيد الحال القديم */
  await runInAppContext(app, `(async () => { const p = rlLoad(); rlToggle(); await rlToggle(); await p; })()`);
  assert.equal(runInAppContext(app, 'spState.rl.link.is_open'), true);
  await runInAppContext(app, `(async () => { __link = Object.assign({}, __link, { is_open: false }); let go; const rpc = sb.rpc; sb.rpc = (f, p) => new Promise(r => { go = () => r(rpc(f, p)); });
    spState.rl.link = Object.assign({}, spState.rl.link, { is_open: false }); const p = rlLoad(); rlToggle(); await rlToggle(); while(!go) await new Promise(r => setTimeout(r, 2)); go(); await p; })()`);
  assert.equal(runInAppContext(app, 'spState.rl.link.is_open'), true, 'المقروء أقدم من الحفظ فيُهمل');
  runInAppContext(app, `spState.rl.link = Object.assign({}, spState.rl.link, { is_open: true, closes_at: '2020-01-01T00:00:00Z' })`);
  assert.match(runInAppContext(app, 'rvHtml(spState)'), /انتهى تاريخه[\s\S]*غيّر تاريخ الإغلاق/);
  assert.doesNotMatch(read('app/app-34-grade-report.js') + read('app/app-58-student-portal.js'), /review_link/, 'لا تدخل التقارير ولا الصفحات المنشورة');
});

test('لا تقول الصفحتان ولا نص الواتساب إن المراجعة على مواضيع الاختبار أو بطريقته (قرار المالك 2026-12-24)', async () => {
  const R = require('../api/_review.js'), re = /مواضيع الاختبار|بطريقته/;
  const rv = R.normalizeReview({ status: 'ok', id: RV_ID, title: 'المراجعة', history: [] });
  const page = R.reviewBody(rv, {}).html;
  assert.match(page, /40 سؤالًا في أربعة أقسام\. هذه مراجعة/);
  [page, R.entryHtml(rv), (await hit(fakeDb())).body, loadApp().rlWaText('المراجعة', CODE)].forEach(t => assert.doesNotMatch(t, re));
});
