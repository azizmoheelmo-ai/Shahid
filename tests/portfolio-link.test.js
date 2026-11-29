'use strict';
/* ============================================================
   رابط الاطلاع على الشواهد للإدارة: api/p.js (الصفحة) + app-52 (الإنشاء والإلغاء)
   ------------------------------------------------------------
   - الرمز وحده صلاحية: الخاطئ والمنتهي والملغى والحساب المعطَّل بالرد نفسه.
   - شواهد صاحب الرابط ودورته فقط، كل نص مهرَّب، والصور من حاويتنا فقط.
   - ترويسات: بلا تخزين ولا فهرسة ولا Referer، وCSP لا يسمح إلا بالتنسيق (nonce) وصور مشروعنا.
   ============================================================ */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const { loadApp, runInAppContext } = require('./load-app');
const p = require('../api/p.js');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const URL_ = 'https://abcd.supabase.co';
const PHOTO = URL_ + '/storage/v1/object/public/shawahid-photos/u1/1.jpg';
const FUTURE = new Date(Date.now() + 5 * 86400000).toISOString();

function fakeDb(seed, log){
  return {
    from(table){
      const f = [];
      let single = false;
      const run = () => {
        log && log.push({ table, filters: f.slice() });
        const rows = (seed[table] || []).filter(r => f.every(([op, c, v]) => op === 'eq' ? r[c] === v : op === 'is' ? (r[c] === v || (v === null && r[c] === undefined)) : true));
        return { data: single ? (rows[0] || null) : rows, error: null };
      };
      const api = {
        select(){ return api; }, order(){ return api; }, limit(){ return api; },
        eq(c, v){ f.push(['eq', c, v]); return api; }, is(c, v){ f.push(['is', c, v]); return api; },
        maybeSingle(){ single = true; return Promise.resolve(run()); },
        then(a, b){ return Promise.resolve(run()).then(a, b); }
      };
      return api;
    }
  };
}

const SEED = () => ({
  portfolio_shares: [
    { code: 'abcdefghjkmnpq', teacher_id: 'u1', cycle_year: '2026/2027', expires_at: FUTURE, label: 'المدير' },
    { code: 'expiredcodexyz', teacher_id: 'u1', cycle_year: '2026/2027', expires_at: '2020-01-01T00:00:00Z' },
    { code: 'disabledcodexy', teacher_id: 'u9', cycle_year: '2026/2027', expires_at: FUTURE }
  ],
  profiles: [{ id: 'u1', disabled: false }, { id: 'u9', disabled: true }],
  shawahid: [
    { id: '1', user_id: 'u1', cycle_year: '2026/2027', element_key: 'k', element_label: 'العنصر', lesson_title: '<script>x</script>', lesson_date: '2026-10-01', teacher_name: 'معلم', photo_urls: [PHOTO, 'https://evil.example/x.jpg', 'https://evil.supabase.cx/storage/v1/object/public/shawahid-photos/u1/2.jpg', URL_ + '/storage/v1/object/public/shawahid-photos/u1/../../x.jpg', URL_ + '/storage/v1/object/public/shawahid-photos/u1/f.pdf'], steps: ['خطوة'], source_type: 'task', source_note: 'رُصدت' },
    { id: '2', user_id: 'u1', cycle_year: '2025/2026', element_key: 'k', element_label: 'العنصر', lesson_title: 'دورة سابقة' },
    { id: '3', user_id: 'u1', cycle_year: null, element_key: 'k', element_label: 'العنصر', lesson_title: 'قديم بلا دورة', lesson_date: '2026-09-15' },
    { id: '4', user_id: 'u2', cycle_year: '2026/2027', element_key: 'k', element_label: 'العنصر', lesson_title: 'معلم آخر' }
  ],
  performance_elements: [{ key: 'k', label: 'العنصر', sort_order: 1 }]
});

test('resolvePortfolio: شواهد صاحب الرابط ودورته فقط (والقديم بلا دورة يُحسب من تاريخه)', async () => {
  const log = [];
  const r = await p.resolvePortfolio('abcdefghjkmnpq', fakeDb(SEED(), log));
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map(x => x.id).sort(), ['1', '3']);
  log.filter(l => l.table === 'shawahid').forEach(l => assert.ok(l.filters.some(([op, c, v]) => op === 'eq' && c === 'user_id' && v === 'u1'), 'تصفية صاحب الرابط'));
});

test('resolvePortfolio: الخاطئ والمنتهي والمعطَّل = { ok: false } بلا تمييز', async () => {
  const db = fakeDb(SEED());
  for(const code of ['nope', 'ABCDEFGHJKMNPQ', 'zzzzzzzzzzzzzz', 'expiredcodexyz', 'disabledcodexy']){
    assert.deepEqual(await p.resolvePortfolio(code, db), { ok: false }, code);
  }
});

test('الصفحة: كل نص مهرَّب، والصور من حاويتنا فقط، وختم المصدر ظاهر', async () => {
  const r = await p.resolvePortfolio('abcdefghjkmnpq', fakeDb(SEED()));
  const html = p.buildPortfolioPage(r, 'N', URL_);
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, new RegExp(PHOTO.replace(/[.\/]/g, '\\$&')));
  assert.doesNotMatch(html, /evil\.example/);
  assert.doesNotMatch(html, /evil\.supabase\.cx/, 'مشروع آخر بنفس البنية يُهمل');
  assert.doesNotMatch(html, /\.\.\/\.\.\//, 'مسار بخروج من المجلد يُهمل');
  assert.match(html, /مستند مرفق/);
  assert.match(html, /مصدره: مهمة أدائية مرصودة في التطبيق — رُصدت/);
  assert.match(html, /للاطلاع فقط/);
  assert.doesNotMatch(html, /<script/i, 'بلا سكربتات');
});

test('أسماء المصادر في الصفحة مطابقة للتطبيق', () => {
  const app = loadApp();
  assert.deepEqual(JSON.parse(JSON.stringify(runInAppContext(app, 'SHAHID_SOURCE_LABELS'))), Object.assign({}, p.SOURCE_LABELS));
});

test('cycleYearOf يطابق getCycleYear بالتطبيق', () => {
  const app = loadApp();
  for(const d of ['2026-07-31', '2026-08-01', '2026-12-15', '2027-01-10']){
    assert.equal(p.cycleYearOf(d), app.getCycleYear(d), d);
  }
});

function fakeRes(){
  const r = { headers: {}, statusCode: 0, body: '' };
  r.status = c => { r.statusCode = c; return r; };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.send = b => { r.body = b; };
  return r;
}
function limiter(){ let fails = 0; return { blockedFor: () => (fails >= 3 ? 60 : 0), fail: () => { fails++; } }; }

test('المعالج: ترويسات الحماية، و404 موحّد، ومحدّد المحاولات، وGET فقط', async () => {
  const lim = limiter();
  const h = p.createHandler({ url: URL_, key: 'k', createClient: () => fakeDb(SEED()), limiter: lim });
  const ok = fakeRes();
  await h({ method: 'GET', query: { c: 'abcdefghjkmnpq' }, headers: {} }, ok);
  assert.equal(ok.statusCode, 200);
  assert.match(ok.headers['content-security-policy'], /default-src 'none'/);
  assert.match(ok.headers['content-security-policy'], /img-src 'self' https:\/\/abcd\.supabase\.co;/, 'شعار الوزارة من الموقع نفسه + صور الشواهد');
  assert.doesNotMatch(ok.headers['content-security-policy'], /script-src/);
  assert.equal(ok.headers['referrer-policy'], 'no-referrer');
  assert.match(ok.headers['cache-control'], /no-store/);
  assert.match(ok.headers['x-robots-tag'], /noindex/);
  const bodies = [];
  for(const c of ['expiredcodexyz', 'disabledcodexy', 'bad']){
    const r = fakeRes();
    await h({ method: 'GET', query: { c }, headers: {} }, r);
    assert.equal(r.statusCode, 404, c);
    bodies.push(r.body.replace(/nonce="[^"]+"/, ''));
  }
  assert.equal(new Set(bodies).size, 1, 'لا يُكشف السبب');
  const blocked = fakeRes();
  await h({ method: 'GET', query: { c: 'abcdefghjkmnpq' }, headers: {} }, blocked);
  assert.equal(blocked.statusCode, 429);
  const post = fakeRes();
  await p.createHandler({ url: URL_, key: 'k', createClient: () => fakeDb(SEED()), limiter: limiter() })({ method: 'POST', query: {}, headers: {} }, post);
  assert.equal(post.statusCode, 405);
});

test('vercel.json: توجيه /p/ للدالة، ومستثنى من ترويسة SAMEORIGIN العامة (له ترويساته)', () => {
  const vj = JSON.parse(read('vercel.json'));
  assert.ok(vj.rewrites.some(r => r.source === '/p/:code' && r.destination === '/api/p?c=:code'));
  const rule = vj.headers.find(h => /\(\?!/.test(h.source));
  const re = new RegExp('^' + rule.source + '$');
  assert.ok(!re.test('/p/abcdefghjkmnpq'));
  assert.ok(re.test('/index.html'));
});

test('SQL: الجدول بقيوده وRLS المالك، وداخل سياسة التعطيل، وخارج النسخة الشاملة، والمرآة حرفية', () => {
  const sql = read('sql-updates-run-in-supabase.sql');
  const blk = sql.slice(sql.indexOf('-- ============ رابط الاطلاع على الشواهد للإدارة'), sql.indexOf('-- ============ استبانة رضا المستفيدين'));
  assert.match(blk, /code text not null unique check \(code ~ '\^\[a-z2-9\]\{14,32\}\$'\)/);
  assert.match(blk, /check \(expires_at <= created_at \+ interval '121 days'\)/);
  /* مراجعة (أ2): لا سياسة تعديل ولا «for all» — الرمز والمدة لا يتغيّران بعد الإنشاء */
  assert.match(blk, /for select to authenticated using \(auth\.uid\(\) = teacher_id\)/);
  assert.match(blk, /for insert to authenticated with check \(auth\.uid\(\) = teacher_id\)/);
  assert.match(blk, /for delete to authenticated using \(auth\.uid\(\) = teacher_id\)/);
  assert.doesNotMatch(blk.replace(/--[^\n]*/g, ''), /create policy[^;]*portfolio_shares for (all|update)/);
  /* الوقت من الخادم والمدة حتى 121 يومًا من الآن */
  assert.match(blk, /new\.created_at := now\(\);/);
  assert.match(blk, /new\.expires_at <= now\(\) or new\.expires_at > now\(\) \+ interval '121 days'/);
  assert.match(blk, /before insert on public\.portfolio_shares/);
  const dis = /foreach v_t in array array\[([\s\S]*?)\] loop/.exec(sql.slice(sql.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها')))[1];
  assert.match(dis, /'portfolio_shares'/);
  assert.ok(runInAppContext(loadApp(), 'buildSchemaSql()').includes(blk.trim()));
});

/* ============ app-52: الإنشاء والإلغاء ============ */

function appClient(log){
  return {
    from(table){
      const f = []; let op = 'select', values = null;
      const run = () => {
        log.push({ table, op, filters: f.slice(), values });
        if(op === 'insert') return { data: Object.assign({ id: 'L1', created_at: 'x' }, values), error: null };
        return { data: [], error: null };
      };
      const api = {
        select(){ return api; }, order(){ return api; },
        eq(c, v){ f.push([c, v]); return api; }, lt(c, v){ f.push([c, v]); return api; },
        insert(v){ op = 'insert'; values = v; return api; }, delete(){ op = 'delete'; return api; },
        single(){ return Promise.resolve(run()); },
        then(a, b){ return Promise.resolve(run()).then(a, b); }
      };
      return api;
    },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) },
    storage: { from: () => ({}) }
  };
}

test('buildPortfolioShareRow: المدة من الخيارات فقط، والاسم مقصوص', () => {
  const app = loadApp();
  const r = app.buildPortfolioShareRow({ uid: 'u1', code: 'abc', label: '  ' + 'م'.repeat(80), cycleYear: '2026/2027', days: 999, nowMs: 0 });
  assert.equal(r.expires_at, new Date(30 * 86400000).toISOString(), 'مدة غير معروفة = 30');
  assert.equal(r.label.length, 60);
  assert.equal(app.buildPortfolioShareRow({ uid: 'u1', code: 'a', label: ' ', cycleYear: 'y', days: 90, nowMs: 0 }).label, null);
});

test('pfCreate: نقرتان = رابط واحد، باسم المعلم ودورته الحالية', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: appClient(log), currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {}; reportShareCode = () => 'abcdefghjkmnpq';`);
  await runInAppContext(app, 'showPortfolioLinks()');
  await runInAppContext(app, 'Promise.all([pfCreate(), pfCreate()])');
  const ins = log.filter(l => l.table === 'portfolio_shares' && l.op === 'insert');
  assert.equal(ins.length, 1);
  assert.equal(ins[0].values.teacher_id, 'u1');
  assert.equal(ins[0].values.cycle_year, app.getCycleYear());
  log.filter(l => l.table === 'portfolio_shares' && l.op !== 'insert').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), 'تصفية المعلم: ' + l.op));
});

test('pfRevoke: نقرة أولى للتأكيد فقط، والثانية تحذف بتصفية المعلم', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: appClient(log), currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {};`);
  await runInAppContext(app, 'showPortfolioLinks()');
  runInAppContext(app, `pfState.links = [{ id: 'L9', code: 'abcdefghjkmnpq', cycle_year: 'y', expires_at: '${FUTURE}' }];`);
  const dels = () => log.filter(l => l.table === 'portfolio_shares' && l.op === 'delete' && l.filters.some(([c]) => c === 'id'));
  await runInAppContext(app, `pfRevoke('L9')`);
  assert.equal(dels().length, 0);
  await runInAppContext(app, `pfRevoke('L9')`);
  assert.equal(dels().length, 1);
  assert.ok(dels()[0].filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'));
});


/* ============ إصلاحات المراجعة المستقلة ============ */

test('مراجعة (أ1): المسار المرمّز («%2e%2e») ومسار بشرطتين لا يخرجان من حاوية الصور', () => {
  const pre = p.photoPrefix(URL_);
  assert.equal(p.safeFileUrl(pre + '%2e%2e/report-shares/a.pdf', pre), null);
  assert.equal(p.safeFileUrl(pre + '%2E%2E/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/rest/v1/x', pre), null);
  assert.equal(p.safeFileUrl(pre + 'u1//x.jpg', pre), null);
  assert.equal(p.safeFileUrl(pre + 'u1/x.jpg?download', pre), null);
  assert.equal(p.safeFileUrl(pre + 'u1/1_ab.jpg', pre), pre + 'u1/1_ab.jpg');
});

test('مراجعة (6/10): الأحدث أولًا عند القص، مع تنبيه بالصفحة', async () => {
  const seed = SEED();
  for(let i = 0; i < 502; i++) seed.shawahid.push({ id: 'n' + i, user_id: 'u1', cycle_year: '2026/2027', element_key: 'k', element_label: 'العنصر', lesson_title: 'ش' + i, lesson_date: '2026-10-' + String(1 + (i % 28)).padStart(2, '0'), created_at: '2026-10-01' });
  seed.shawahid.push({ id: 'newest', user_id: 'u1', cycle_year: '2026/2027', element_key: 'k', element_label: 'العنصر', lesson_title: 'الأحدث', lesson_date: '2027-06-01' });
  const r = await p.resolvePortfolio('abcdefghjkmnpq', fakeDb(seed));
  assert.equal(r.rows.length, 500);
  assert.equal(r.truncated, true);
  assert.ok(r.rows.some(x => x.id === 'newest'), 'الأحدث لا يُقص');
  assert.match(p.buildPortfolioPage(r, 'N', URL_), /تعرض الصفحة أحدث 500 شاهد/);
});

/* ============ تطوير الصفحة (2026-11-28): غلاف وفهرس، كل عناصر المعلم حتى بلا شاهد، تنقّل بالترتيب ============ */

test('عناصر المعلم بأوزانه مطابقة للتطبيق (computeEffectiveElements) لكل دور وتكليف', () => {
  const app = loadApp();
  assert.deepEqual(p.STANDALONE_ROLES, JSON.parse(JSON.stringify(runInAppContext(app, 'STANDALONE_ROLES'))));
  const raw = [
    { key: 'a', weight: 10, weight_with_duty: 8, required_duty_type: null },
    { key: 'act', weight: 10, weight_with_duty: 10, required_duty_type: 'student_activity' },
    { key: 'vp', weight: 20, required_duty_type: 'vice_principal' }];
  ['none', 'student_activity', 'vice_principal', 'health'].forEach(d => assert.deepEqual(
    p.computeEffectiveElements(raw, d), JSON.parse(JSON.stringify(runInAppContext(app, `computeEffectiveElements(${JSON.stringify(raw)}, ${JSON.stringify(d)})`))), d));
});

test('resolvePortfolio: عناصر دور صاحب الرابط وحده (الجدول يجمع كل الأدوار)', async () => {
  const seed = SEED();
  seed.profiles[0].duty_type = 'none';
  seed.performance_elements = [{ key: 'k', label: 'العنصر', sort_order: 1, weight: 10 }, { key: 'k2', label: 'عنصر بلا شاهد', sort_order: 2, weight: 5 },
    { key: 'وكيل: x', label: 'عنصر وكيل', sort_order: 3, weight: 20, required_duty_type: 'vice_principal' }];
  const r = await p.resolvePortfolio('abcdefghjkmnpq', fakeDb(seed, []));
  assert.deepEqual(r.elements.map(e => e.key), ['k', 'k2']);
});

test('الصفحة: كل عناصر المعلم بالترتيب حتى بلا شاهد، بفهرس وتنقّل سابق/تالٍ، والتاريخ بالصيغتين، وبلا سكربت', () => {
  const found = { share: { cycle_year: '2026/2027', expires_at: '2026-12-05T00:00:00Z' }, truncated: false,
    elements: [{ key: 'a', label: 'أداء <b>الواجبات</b> (10%)', weight: 10 }, { key: 'b', label: 'التفاعل مع أولياء الأمور', weight: 10 }, { key: 'c', label: 'الإدارة الصفية', weight: 5 }],
    rows: [{ id: '1', element_key: 'a', element_label: 'أداء الواجبات', lesson_title: 'شاهد أ', lesson_date: '2026-11-24', teacher_name: 'معلم', school: 'ثانوية', subject: 'إنجليزي' },
      { id: '2', element_key: 'c', element_label: 'الإدارة الصفية', lesson_title: 'شاهد ج', lesson_date: '2026-10-01' }] };
  const html = p.buildPortfolioPage(found, 'N', URL_);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /أداء &lt;b&gt;الواجبات&lt;\/b&gt;/, 'اسم العنصر مهرَّب');
  assert.doesNotMatch(html, /\(10%\)<\/span>/, 'الوزن يُفصل عن الاسم');
  /* الفهرس: 3 عناصر، الأوسط بلا شاهد */
  assert.equal((html.match(/<a class="it/g) || []).length, 3);
  assert.match(html, /<a class="it z" href="#e1"><span class="n">2<\/span><span class="t"><span>التفاعل مع أولياء الأمور<\/span><em>الوزن 10%<\/em><\/span><span class="c">لا شاهد<\/span>/);
  assert.match(html, /<b>2\/3<\/b><small>عنصرًا مغطّى<\/small>/);
  /* الأقسام: رأس «2/3»، والعنصر بلا شاهد يُعرض، والتنقّل بالترتيب */
  assert.match(html, /<section class="sec z" id="e1"><div class="sb"><div class="sh">/);
  assert.match(html, /<\/div><nav class="fn">/, 'الشريط خارج حاوية الرأس الثابت');
  assert.match(html, /لم يُضف المعلم شاهدًا لهذا العنصر بعد/);
  assert.match(html, /<a class="pv" href="#idx">↑ الفهرس/, 'الأول: السابق = الفهرس');
  assert.match(html, /<a class="nx" href="#e1">التالي ←<small>التفاعل مع أولياء الأمور<\/small>/);
  assert.match(html, /<a class="pv" href="#e0">→ السابق/);
  assert.match(html, /<span class="mid">3 من 3<\/span><a class="nx" href="#idx">↑ الفهرس<small>انتهت العناصر/, 'الأخير: التالي = الفهرس');
  /* التاريخ بالصيغتين، والشعار من الموقع نفسه */
  assert.match(html, /24\/11\/2026م \(14\/6\/1448هـ\)/);
  assert.match(html, /متاح حتى 5\/12\/2026م \(25\/6\/1448هـ\)/);
  assert.match(html, /<img src="\/moe-logo\.png"/);
  /* التنقّل والرؤوس ثابتة بالتصميم وحده، والطباعة: كل عنصر من صفحة جديدة بلا أزرار */
  assert.match(html, /\.sh\{position:sticky;top:0/);
  assert.match(html, /\.fn\{position:sticky;bottom:10px/);
  assert.match(html, /@media print\{[^]*\.home,\.sec\{display:block!important\}[^]*\.fn,\.go,\.hl,\.hint,\.cn i\{display:none\}[^]*\.sec\{break-before:page\}/, 'الطباعة: كل العناصر بلا أزرار');
  assert.match(html, /details::details-content\{content-visibility:visible/, 'الطباعة: البطاقات المطويّة مفتوحة');
  /* صفحة لكل عنصر بلا سكربت: الأقسام مخفية إلا المستهدف، والغلاف يختفي عند فتح عنصر */
  assert.match(html, /\.sec\{display:none;[^}]*\}\.sec:target\{display:block\}main:has\(\.sec:target\) \.home\{display:none\}/);
  assert.match(html, /<main><div class="home"><header class="top"/);
  assert.match(html, /<a class="hl" href="#idx">الفهرس<\/a>/, 'رجوع للفهرس من رأس العنصر');
  /* الشاهد بلاطة مطويّة: صورة/بلا صورة، العنوان، تاريخ قصير، رقمه — والتفاصيل داخلها */
  assert.match(html, /<details class="card" open><summary class="cs"><span class="th none" role="img" aria-label="بلا صورة"><svg[^]*?<\/svg><\/span><span class="cm"><h3>شاهد أ<\/h3><span class="meta">24\/11\/2026<\/span><\/span><span class="cn"><b>1 من 1<\/b>/, 'شاهد وحيد مفتوح');
  /* بلا شواهد إطلاقًا: العناصر كلها تظهر مع تنبيه */
  const none = p.buildPortfolioPage(Object.assign({}, found, { rows: [] }), 'N', URL_);
  assert.match(none, /لا شواهد في هذه الدورة بعد/);
  assert.equal((none.match(/<a class="it z"/g) || []).length, 3);
});

test('البلاطة المطويّة: صورة مصغّرة من حاويتنا، وسطر الأثر، وشواهد العنصر مطويّة إن تعدّدت', () => {
  const rows = [1, 2].map(i => ({ id: String(i), element_key: 'a', element_label: 'أ', lesson_title: 'ش' + i, lesson_date: '2026-11-0' + i,
    quant_impact: 'سطر أول ' + i + '\nسطر ثانٍ', photo_urls: i === 1 ? [PHOTO, 'https://evil.example/x.jpg'] : [] }));
  const html = p.buildPortfolioPage({ share: { cycle_year: 'y' }, elements: [{ key: 'a', label: 'أ', weight: 10 }], rows }, 'N', URL_);
  assert.equal((html.match(/<details class="card">/g) || []).length, 2, 'متعددة = مطويّة');
  assert.match(html, /<p class="hint">المس الشاهد لعرض تفاصيله<\/p>/);
  assert.ok(html.includes(`<img class="th" src="${PHOTO}"`), 'المصغّرة من حاويتنا');
  assert.doesNotMatch(html, /evil\.example/);
  assert.match(html, /<span class="imp">سطر أول 1<\/span>/, 'سطر الأثر الأول فقط');
  assert.match(html, /<b>2 من 2<\/b>/);
});

test('الأثر أولًا: الكمي ثم الذي لاحظه المعلم في مربعين قبل المصدر والوصف، مهرَّبين، ولا يتكرران أسفل', () => {
  const html = p.buildPortfolioPage({ share: { cycle_year: 'y' }, elements: [{ key: 'a', label: 'أ', weight: 10 }],
    rows: [{ id: '1', element_key: 'a', lesson_title: 'ش', lesson_date: '2026-11-01', quant_impact: 'رقم <b>1</b>', qual_impact: 'لاحظتُ', description: 'وصف', source_type: 'task', source_note: 'ن' }] }, 'N', URL_);
  const body = html.slice(html.indexOf('<div class="cb">'));
  const iq = body.indexOf('<div class="ibox iq"><small>الأثر الكمي</small><div>رقم &lt;b&gt;1&lt;/b&gt;</div></div>');
  const inn = body.indexOf('<div class="ibox in"><small>الأثر الذي لاحظه المعلم</small><div>لاحظتُ</div></div>');
  const src = body.indexOf('<div class="src">'), desc = body.indexOf('<small>الوصف</small>');
  assert.ok(iq > 0 && inn > iq && src > inn && desc > src, 'الترتيب: الكمي، النوعي، المصدر، الوصف');
  assert.doesNotMatch(body, /<small>الأثر الكمي<\/small><div>رقم[^]*<small>الأثر الكمي<\/small>/, 'لا تكرار');
  assert.doesNotMatch(body, /<small>الأثر النوعي<\/small>/);
  /* بلا أثر: لا مربعات فارغة */
  const none = p.buildPortfolioPage({ share: { cycle_year: 'y' }, elements: [{ key: 'a', label: 'أ' }], rows: [{ id: '1', element_key: 'a', lesson_title: 'ش' }] }, 'N', URL_);
  assert.doesNotMatch(none, /class="ibox/);
});
