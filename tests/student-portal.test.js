'use strict';
/* صفحة الطالب (STUDENT-PORTAL.md): حساب الطالب للاطلاع على درجاته /m (api/m.js) + شاشة المعلم والنشر (app-58).
   القاعدة: جدولان مستقلان عن حسابات المعلمين، وكل تحقق في دوال لا ينفّذها إلا مفتاح الخادم. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const root = path.join(__dirname, '..');
const SQL = fs.readFileSync(path.join(root, 'sql-updates-run-in-supabase.sql'), 'utf8');
const START = '-- ============ صفحة الطالب: حسابه للاطلاع على درجاته';
const blockOf = src => { const i = src.indexOf(START); return src.slice(i, src.indexOf('-- النسخة الاحتياطية الشاملة للمسؤول', i)); };
const BLK = blockOf(SQL);
const fnDef = name => { const i = BLK.indexOf('function public.' + name + '('); return BLK.slice(i, BLK.indexOf('end $b$;', i)); };

/* ============ القاعدة ============ */

test('الكتلة موجودة قبل قائمة التعطيل وبمرآة buildSchemaSql حرفيًا', () => {
  assert.ok(BLK.length > 1000);
  assert.ok(SQL.indexOf(START) < SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'), 'قبل حلقة التعطيل (وإلا تُتخطّى الجداول في أول تشغيل)');
  assert.ok(runInAppContext(loadApp({}), 'buildSchemaSql()').includes(BLK.trim()));
});

test('الجدولان داخل سياسة تعطيل الحساب وخارج النسخ الاحتياطية', () => {
  const dis = SQL.slice(SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'));
  ['student_portal_accounts', 'student_portal_snapshots'].forEach(t => {
    assert.match(dis, new RegExp(`'${t}'`), t);
    const wl = /function public\.admin_backup_tables\(\)[\s\S]*?\]::text\[\]/.exec(SQL)[0];
    assert.doesNotMatch(wl, new RegExp(`'${t}'`), t + ' خارج النسخة عمدًا');
  });
});

test('الحسابات: المعلم يقرأ أعمدة آمنة فقط ولا يكتب مباشرة؛ التشفير لا يُقرأ', () => {
  assert.match(BLK, /create policy "[^"]+" on public\.student_portal_accounts for select using \(auth\.uid\(\) = teacher_id\);/);
  assert.doesNotMatch(BLK, /on public\.student_portal_accounts for (all|insert|update|delete)/);
  assert.match(BLK, /revoke all on public\.student_portal_accounts from anon, authenticated;/);
  const g = /grant select \(([^)]*)\)\s*on public\.student_portal_accounts to authenticated;/.exec(BLK);
  assert.ok(g, 'منح أعمدة محددة');
  ['password_hash', 'setup_hash', 'session_version', 'failed_count'].forEach(c => assert.ok(!g[1].includes(c), c + ' لا يُمنح'));
  assert.match(BLK, /foreign key \(student_id, teacher_id\) references public\.classroom_students\(id, teacher_id\) on update cascade on delete cascade/);
});

test('الصور المنشورة: للمالك وحده بحجم محدود وبلا سياسة مسؤول', () => {
  assert.match(BLK, /on public\.student_portal_snapshots for all using \(auth\.uid\(\) = teacher_id\) with check \(auth\.uid\(\) = teacher_id\)/);
  assert.match(BLK, /octet_length\(payload::text\) <= 262144/);
  assert.doesNotMatch(BLK, /is_admin/);
});

test('دوال التحقق للخادم وحده (لا زائر ولا معلم)، ودوال المعلم بلا زائر وتفحص التعطيل', () => {
  [['portal_login', 'text, text'], ['portal_activate', 'text, text, text'], ['portal_change_password', 'uuid, integer, text, text']].forEach(([f, sig]) => {
    assert.match(BLK, new RegExp(`revoke execute on function public\\.${f}\\(${sig}\\) from public, anon, authenticated;`), f);
    assert.match(BLK, new RegExp(`grant execute on function public\\.${f}\\(${sig}\\) to service_role;`), f);
    assert.doesNotMatch(BLK, new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to (anon|authenticated)`), f);
    assert.match(fnDef(f), /security definer set search_path = ''/, f);
  });
  [['portal_issue_codes', 'uuid\\[\\]'], ['portal_set_disabled', 'uuid\\[\\], boolean']].forEach(([f, sig]) => {
    assert.match(BLK, new RegExp(`revoke execute on function public\\.${f}\\(${sig}\\) from public, anon;`), f);
    const d = fnDef(f);
    assert.match(d, /security definer set search_path = ''/, f);
    assert.match(d, /if public\.am_disabled\(\) then raise exception 'forbidden'/, f + ': المعطَّل لا يصدر (الدالة تتجاوز RLS)');
    assert.match(d, /teacher_id = v_uid/, f + ': طلاب المعلم نفسه فقط');
  });
  ['portal_new_login_id', 'portal_new_code'].forEach(f => assert.match(BLK, new RegExp(`revoke execute on function public\\.${f}\\(\\) from public, anon, authenticated;`)));
});

test('التحقق: تشفير bcrypt، عدّاد أخطاء وقفل متصاعد، ورد واحد للخاطئ والمجهول', () => {
  const d = fnDef('portal_login');
  assert.match(d, /extensions\.crypt\(p_secret, a\.password_hash\) = a\.password_hash/);
  assert.match(d, /a\.setup_expires_at > now\(\)/, 'الرمز الأول ينتهي');
  assert.match(d, /v_n % 5 = 0 then now\(\) \+ least\(interval '24 hours'/);
  assert.match(d, /perform extensions\.crypt\(p_secret, extensions\.gen_salt\('bf', 8\)\)/, 'زمن مقارب للرقم المجهول');
  assert.match(d, /for update/, 'العدّاد بلا سباق بين طلبين');
  /* «موقوف» لا يُكشف إلا بعد سرٍّ صحيح */
  assert.ok(d.indexOf("'stopped'") > d.indexOf('if not (v_ok or v_setup) then'));
  const iss = fnDef('portal_issue_codes');
  assert.match(iss, /password_hash = null, session_version = a\.session_version \+ 1/, 'الرمز الجديد يُبطل كلمة المرور والجلسات');
  assert.match(iss, /extensions\.crypt\(v_code, extensions\.gen_salt\('bf', 8\)\)/, 'الرمز لا يُخزَّن نصًا');
  assert.match(fnDef('portal_activate'), /char_length\(p_password\) < 6 or octet_length\(p_password\) > 72/);
});

test('ملف staging لا يمسّ إلا staging (pgcrypto من extensions كما هي)', () => {
  const stg = blockOf(runInAppContext(loadApp({}), "buildSchemaSql('staging')").replace(/staging\./g, 'public.'));
  const raw = runInAppContext(loadApp({}), "buildSchemaSql('staging')");
  assert.match(raw, /create table if not exists staging\.student_portal_accounts/);
  assert.match(raw, /references staging\.classroom_students\(id, teacher_id\)/);
  assert.ok(stg.length > 1000);
});

/* ============ صفحة الطالب api/m.js ============ */
const M = require('../api/m.js');
const KEY = 'service-key-for-tests';
const ACC = '11111111-2222-4333-8444-555555555555';
const T1 = 'aaaaaaaa-0000-4000-8000-000000000001', S1 = 'bbbbbbbb-0000-4000-8000-000000000001';

function fakeSb(o){
  o = o || {};
  const log = [];
  return { log, client: {
    from(table){
      const q = { table, filters: [], cols: '' };
      log.push(q);
      const api = {
        select(c){ q.cols = c; return api; },
        eq(c, v){ q.filters.push([c, v]); return api; },
        async maybeSingle(){
          if(o.fail === table) return { data: null, error: { message: 'x' } };
          const d = (o.tables || {})[table];
          return { data: typeof d === 'function' ? d(q) : (d === undefined ? null : d), error: null };
        }
      };
      return api;
    },
    async rpc(name, args){ log.push({ rpc: name, args }); const r = (o.rpc || {})[name]; return typeof r === 'function' ? r(args) : { data: r || null, error: null }; }
  } };
}
function run(handlerOpts, req){
  const res = { headers: {}, statusCode: 0, body: '',
    status(c){ this.statusCode = c; return this; }, setHeader(k, v){ this.headers[k.toLowerCase()] = v; }, send(b){ this.body = b; } };
  const sb = handlerOpts.sb;
  const h = M.createHandler({ url: 'https://x.supabase.co', key: KEY, createClient: () => sb.client, limiter: handlerOpts.limiter || require('../api/s.js').createFailureLimiter({ max: 60 }) });
  return h(Object.assign({ method: 'GET', headers: { host: 'shahid.example' }, query: {} }, req), res).then(() => res);
}
const form = (o, cookie) => ({ method: 'POST', headers: Object.assign({ host: 'shahid.example', 'content-type': 'application/x-www-form-urlencoded' }, cookie ? { cookie } : {}),
  body: new URLSearchParams(o).toString() });
const cookieFor = (sv, now) => 'sp=' + M.signSession(M.sessionKey(KEY), ACC, sv, now);
const ACCOUNT = { id: ACC, teacher_id: T1, student_id: S1, session_version: 3, disabled: false };
const PAYLOAD = { v: 1, student: { name: 'فهد <b>العتيبي</b>', label: 'الثاني — الشعبة 3' }, teacher: 'أ. سالم', subject: 'الرياضيات', term: { year: '1447', semester: 1 },
  rules: { pass: 50, top: 90 }, overall: { pts: 72, max: 100, pct: 72, judged: true },
  items: [{ name: 'المشاركة', category: 'performance', score: 8, max: 10, pct: 80, periods: [{ label: 'الأولى', score: 4, max: 5, pct: 80 }, { label: 'الثانية', score: 4, max: 5, pct: 80 }] },
    { name: 'اختبار <script>alert(1)</script>', category: 'tests', score: 12, max: 20, pct: 60, classPct: 77 }],
  privateNotes: [{ body: 'سرّي جدًا' }], classAvg: 77, dx: [{ domain: 'تحصيلي', item: 'x', kind: 'w', label: 'ضعف مثبت', evidence: 'دليل', action: 'إجراء' }],
  rubric: [{ name: 'القراءة', score: 7, max: 10, note: 'يتعثر في الراء', criteria: [{ name: 'النطق', got: 3, points: 5, level: 'جيد' }] }],
  incidents: [{ date: '2026-11-01', type: 'تأخر', stage: 'warning_1' }], followups: [{ date: '2026-11-02', reason: 'واجبات', open: true, agreement: { status: 'agreed', commitment: 'أسلّم قبل الحصة' } }] };

test('normalizePayload: الحقول المسمّاة فقط (لا ملاحظات خاصة ولا متوسط شعبة ولا مفاتيح غريبة)، والإصدار غير المعروف يُرفض', () => {
  const n = M.normalizePayload(PAYLOAD);
  const js = JSON.stringify(n);
  assert.doesNotMatch(js, /سرّي|privateNotes|classAvg|classPct|77/);
  assert.equal(n.items.length, 2);
  assert.equal(M.normalizePayload({ v: 2 }), null);
  assert.equal(M.normalizePayload(null), null);
  assert.equal(M.normalizePayload([]), null);
  assert.deepEqual(M.normalizePayload({ v: 1, items: [{ name: 'x', score: 'abc' }], incidents: [{ stage: 'evil' }] }).items, []);
});

test('صفحة الطالب: كل نص مهرَّب، بلا سكربت ولا تنسيق مضمَّن، وبأقسامها', () => {
  const html = M.buildStudentPage(M.normalizePayload(PAYLOAD), 'NONCE', { publishedAt: '2026-11-30' });
  assert.doesNotMatch(html, /<script|<b>العتيبي/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, / style="/, 'CSP تمنع style المضمَّن');
  ['درجاتي بالبنود', 'معايير الاختبارات', 'ملاحظة المعلم: يتعثر في الراء', 'التشخيص والتوصيات', 'المواقف السلوكية', 'المتابعات', 'اتفاقك: أسلّم قبل الحصة', 'آخر تحديث من المعلم: <bdi dir="ltr">2026-11-30</bdi>', 'الأولى'].forEach(t => assert.ok(html.includes(t), t));
  assert.doesNotMatch(html, /متوسط الشعبة/);
});

test('الجلسة: التوقيع يكشف أي تعديل، وتنتهي بعد 30 يومًا، وبمفتاح آخر لا تصح', () => {
  const k = M.sessionKey(KEY), now = Date.UTC(2026, 10, 30);
  const v = M.signSession(k, ACC, 3, now);
  assert.deepEqual(M.verifySession(k, v, now), { account: ACC, sv: 3 });
  assert.equal(M.verifySession(k, v.replace('.3.', '.4.'), now), null, 'رقم جلسة معدَّل');
  assert.equal(M.verifySession(k, v.replace(ACC, ACC.replace('1111', '9999')), now), null, 'حساب آخر');
  assert.equal(M.verifySession(k, v, now + 31 * 86400000), null, 'منتهية');
  assert.equal(M.verifySession(M.sessionKey('another'), v, now), null);
  assert.equal(M.verifySession(k, 'garbage', now), null);
});

test('تطبيع الإدخال: رقم الدخول بأي كتابة، والأرقام العربية في السر', () => {
  assert.equal(M.normLogin(' k7q2-x9m4 '), 'K7Q2X9M4');
  assert.equal(M.normLogin('٢٣٤٥abcd'), '2345ABCD');
  assert.equal(M.normSecret('٤٨٢٩١٧'), '482917');
  assert.equal(M.normSecret('۴۸۲'), '482');
});

test('الدخول: بلا جلسة نموذج الدخول؛ الخاطئ رسالة واحدة ويُحتسب؛ الصحيح جلسة آمنة ثم إعادة توجيه', async () => {
  let sb = fakeSb();
  let res = await run({ sb }, {});
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /رقم الدخول/);
  assert.match(res.headers['content-security-policy'], /form-action 'self'/);
  assert.equal(res.headers['cache-control'], 'no-store, max-age=0');

  const lim = require('../api/s.js').createFailureLimiter({ max: 2 });
  sb = fakeSb({ rpc: { portal_login: { status: 'fail' } } });
  res = await run({ sb, limiter: lim }, form({ a: 'login', u: 'k7q2-x9m4', p: 'x' }));
  assert.match(res.body, /رقم الدخول أو كلمة المرور غير صحيحة/);
  assert.deepEqual(sb.log.find(l => l.rpc).args, { p_login: 'K7Q2X9M4', p_secret: 'x' });
  res = await run({ sb, limiter: lim }, form({ a: 'login', u: 'bad!', p: 'x' }));
  assert.equal(sb.log.filter(l => l.rpc).length, 1, 'الشكل الخاطئ لا يصل القاعدة');
  res = await run({ sb, limiter: lim }, form({ a: 'login', u: 'K7Q2X9M4', p: 'x' }));
  assert.equal(res.statusCode, 429, 'محدِّد العنوان');

  sb = fakeSb({ rpc: { portal_login: { status: 'ok', account: ACC, sv: 3 } } });
  res = await run({ sb }, form({ a: 'login', u: 'K7Q2X9M4', p: 'secret77' }));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/m');
  const c = res.headers['set-cookie'];
  assert.match(c, /^sp=v1\./);
  ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/m', 'Max-Age=2592000'].forEach(a => assert.ok(c.includes(a), a));
});

test('الدخول الأول: الرمز يفتح نموذج كلمة المرور، والتفعيل يعيد التحقق من الرمز في القاعدة', async () => {
  let sb = fakeSb({ rpc: { portal_login: { status: 'setup', account: ACC, sv: 1 } } });
  let res = await run({ sb }, form({ a: 'login', u: 'K7Q2X9M4', p: '٤٨٢٩١٧' }));
  assert.match(res.body, /name="a" value="activate"/);
  assert.match(res.body, /name="c" value="482917"/);
  assert.ok(!res.headers['set-cookie'], 'لا جلسة قبل اختيار كلمة المرور');

  sb = fakeSb({ rpc: { portal_activate: { status: 'ok', account: ACC, sv: 2 } } });
  res = await run({ sb }, form({ a: 'activate', u: 'K7Q2X9M4', c: '482917', n1: 'abc123', n2: 'abc124' }));
  assert.match(res.body, /غير متطابقتين/);
  assert.ok(!sb.log.some(l => l.rpc));
  res = await run({ sb }, form({ a: 'activate', u: 'K7Q2X9M4', c: '482917', n1: 'abc123', n2: 'abc123' }));
  assert.deepEqual(sb.log.find(l => l.rpc).args, { p_login: 'K7Q2X9M4', p_code: '482917', p_password: 'abc123' });
  assert.equal(res.statusCode, 303);
});

test('صفحة الجلسة: تُقرأ بحساب الجلسة وحده ثم صورته لمعلمه وطالبه؛ رقم جلسة قديم أو موقوف = خروج', async () => {
  const now = Date.now();
  const sb = fakeSb({ tables: { student_portal_accounts: ACCOUNT, profiles: { disabled: false },
    student_portal_snapshots: { teacher_id: T1, student_id: S1, payload: PAYLOAD, published_at: '2026-11-30T08:00:00Z' } } });
  let res = await run({ sb }, { headers: { host: 'shahid.example', cookie: cookieFor(3, now) } });
  assert.match(res.body, /درجاتي بالبنود/);
  const acc = sb.log.find(l => l.table === 'student_portal_accounts');
  assert.deepEqual(acc.filters, [['id', ACC]]);
  assert.doesNotMatch(acc.cols, /hash/);
  const snap = sb.log.find(l => l.table === 'student_portal_snapshots');
  assert.deepEqual(snap.filters, [['teacher_id', T1], ['student_id', S1]]);

  res = await run({ sb: fakeSb({ tables: { student_portal_accounts: ACCOUNT } }) }, { headers: { host: 'shahid.example', cookie: cookieFor(2, now) } });
  assert.match(res.body, /name="a" value="login"/, 'جلسة قديمة بعد رمز جديد أو تغيير كلمة المرور');
  assert.match(res.headers['set-cookie'], /Max-Age=0/);

  res = await run({ sb: fakeSb({ tables: { student_portal_accounts: Object.assign({}, ACCOUNT, { disabled: true }) } }) }, { headers: { host: 'shahid.example', cookie: cookieFor(3, now) } });
  assert.match(res.body, /صفحتك موقوفة/);
  res = await run({ sb: fakeSb({ tables: { student_portal_accounts: ACCOUNT, profiles: { disabled: true } } }) }, { headers: { host: 'shahid.example', cookie: cookieFor(3, now) } });
  assert.match(res.body, /صفحتك موقوفة/, 'حساب معلم معطَّل');

  /* صورة لطالب آخر (لو أخطأ الاستعلام): لا تُعرض */
  res = await run({ sb: fakeSb({ tables: { student_portal_accounts: ACCOUNT, profiles: {}, student_portal_snapshots: { teacher_id: T1, student_id: 'other', payload: PAYLOAD } } }) },
    { headers: { host: 'shahid.example', cookie: cookieFor(3, now) } });
  assert.match(res.body, /لم ينشر معلمك/);
  assert.match(res.body, /name="a" value="logout"/, 'صفحة الانتظار فيها خروج (لا طريق مسدود)');
  assert.doesNotMatch(res.body, /فهد/);
});

test('تغيير كلمة المرور: بجلسة فقط، ويجدد الجلسة برقمها الجديد؛ والخروج يمسح الجلسة', async () => {
  const now = Date.now();
  let sb = fakeSb({ rpc: { portal_change_password: { status: 'ok', account: ACC, sv: 4 } },
    tables: { student_portal_accounts: Object.assign({}, ACCOUNT, { session_version: 4 }), profiles: {}, student_portal_snapshots: { teacher_id: T1, student_id: S1, payload: PAYLOAD } } });
  let res = await run({ sb }, form({ a: 'password', o: 'old123', n1: 'new123', n2: 'new123' }));
  assert.ok(!sb.log.some(l => l.rpc), 'بلا جلسة لا شيء');
  res = await run({ sb }, form({ a: 'password', o: 'old123', n1: 'new123', n2: 'new123' }, cookieFor(3, now)));
  assert.deepEqual(sb.log.find(l => l.rpc).args, { p_account: ACC, p_sv: 3, p_old: 'old123', p_new: 'new123' });
  assert.match(res.body, /تغيّرت كلمة المرور/);
  assert.equal(M.verifySession(M.sessionKey(KEY), res.headers['set-cookie'].split(';')[0].slice(3), now).sv, 4);
  res = await run({ sb }, form({ a: 'logout' }, cookieFor(3, now)));
  assert.match(res.headers['set-cookie'], /^sp=; Path=\/m; Max-Age=0/);
});

/* ============ app-58: الصورة المنشورة والنافذة ============ */
const sampleCollect = () => ({
  student: { id: 'st1', full_name: 'فهد سالم العتيبي' },
  term: { year: '1447', semester: 1 },
  rules: { pass: 50, top: 90, edge: 10, severe: 30 },
  overall: { pts: 30, max: 40, pct: 75, incomplete: false, classPts: 33 },
  rows: [
    { id: 'c1', name: 'المشاركة', category: 'performance', kind: 'participation', row: 'period', period: 1, score: 4, max: 5, pct: 80, classPct: 91 },
    { id: 'c1', name: 'المشاركة', category: 'performance', kind: 'participation', row: 'period', period: 2, score: 3, max: 5, pct: 60, classPct: 92 },
    { id: 'c1', name: 'المشاركة', category: 'performance', kind: 'participation', row: 'sub', score: 7, max: 10, pct: 70, classPct: 93 },
    { id: 'c2', name: 'الواجبات', category: 'performance', kind: 'homework', row: 'item', score: 3, max: 10, pct: 30, classPct: 94 },
    { id: 'c3', name: 'اختبار 1', category: 'tests', kind: 'manual', row: 'item', period: 1, score: 20, max: 20, pct: 100, classPct: 95, measures: 'الكسور' }
  ],
  homework: { total: 2, submitted: 1, partial: 0, late: 0, missing: 1 },
  dx: { overallJudged: true, tahsili: { recorded: 2, enough: true, strengths: [{ name: 'اختبار 1', text: 'اختبار 1 100% (متفوق)' }, { name: 'س', text: 'أعلى من متوسط الشعبة (96%)', classOnly: true }],
    facts: [{ name: 'ص', text: 'دون متوسط الشعبة (97%)', classOnly: true }], weak: null, persistent: false },
    taalumi: { indicators: [{ name: 'الواجبات', status: 'weak', evidence: 'لم يسلّم 1 من 2', action: 'متابعة أسبوعية' }] }, progress: [], recommendations: [] },
  extra: {
    attendance: { recorded: 10, counts: { present: 9, absent: 1, late: 0, permitted_exit: 0 }, list: [{ status: 'absent', date: '2026-11-03', period: 2, prevSection: false }] },
    incidents: [{ incident_date: '2026-11-01', typeName: 'تأخر', occurrence_number: 1, current_stage: 'warning_1', notes: '', referral_letter_generated: false }],
    positives: [{ note_date: '2026-11-02', note_text: 'متعاون' }],
    followups: [{ created_at: '2026-11-04T10:00:00Z', reason_text: 'الواجبات', status: 'open', review_date: '2026-11-18', agreement: { status: 'agreed', commitment: 'أسلّم قبل الحصة' } }],
    tasks: [{ title: 'مشروع', result: '9 من 10', due: '2026-11-05' }], cases: [],
    rubric: [{ id: 'c3', name: 'اختبار 1', max: 20, score: 20, items: [{ name: 'النطق', points: 10, level: 0 }] }],
    privateNotes: [{ body: 'ملاحظة خاصة سرية' }]
  }
});

test('portalPayload: بنود بفتراتها، تشخيص بلا مقارنة بالشعبة، ولا متوسط ولا ملاحظات خاصة', () => {
  const app = loadApp();
  const p = JSON.parse(JSON.stringify(app.portalPayload(sampleCollect(), { label: 'الثاني — الشعبة 3', teacher: 'سالم', subject: 'رياضيات',
    hw: { homeworks: [{ id: 'h1', title: 'تمارين', due_date: '2026-11-01' }, { id: 'h2', title: 'ورقة', due_date: '2026-11-02' }], statusRows: [{ homework_id: 'h1', student_id: 'st1', status: 'submitted' }] },
    notes: new Map([['c3', 'نطق ممتاز']]), today: '2026-11-30' })));
  const js = JSON.stringify(p);
  assert.doesNotMatch(js, /classPct|classPts|9[1-7]|متوسط الشعبة|سرية|privateNotes/);
  assert.equal(p.items.length, 3);
  assert.deepEqual(p.items[0].periods.map(x => x.label), ['الأولى', 'الثانية']);
  assert.equal(p.items[0].score, 7, 'المكوّن بدرجته المحسوبة في المجموع');
  assert.deepEqual(p.homework.list.map(h => h.status), ['missing', 'submitted']);
  assert.equal(p.rubric[0].note, 'نطق ممتاز');
  assert.equal(p.rubric[0].criteria[0].got, 10);
  assert.ok(p.dx.some(r => r.kind === 'w' && r.action === 'متابعة أسبوعية'));
  /* الخادم يقبل ما ينشره التطبيق كما هو، ويعرضه */
  const n = M.normalizePayload(JSON.parse(js));
  assert.equal(n.items.length, 3);
  assert.equal(n.followups[0].agreement.commitment, 'أسلّم قبل الحصة');
  const html = M.buildStudentPage(n, 'x', {});
  ['نطق ممتاز', 'لم يسلّم', 'متعاون', 'تأخر', 'مشروع', 'الكسور'].forEach(t => assert.ok(html.includes(t), t));
});

test('portalStatusOf وportalWaText وportalCardsHtml', () => {
  const app = loadApp();
  const now = Date.UTC(2026, 10, 30);
  assert.equal(app.portalStatusOf(null, now).key, 'none');
  assert.equal(app.portalStatusOf({ disabled: true, activated_at: 'x' }, now).key, 'stopped');
  assert.equal(app.portalStatusOf({ activated_at: 'x' }, now).key, 'active');
  assert.equal(app.portalStatusOf({ setup_expires_at: '2026-11-01T00:00:00Z' }, now).key, 'expired');
  assert.equal(app.portalStatusOf({ setup_expires_at: '2026-12-20T00:00:00Z' }, now).key, 'pending');
  const t = app.portalWaText({ name: 'فهد', subject: 'رياضيات', url: 'https://s.example/m', login: 'K7Q2X9M4', code: '482917' });
  assert.match(t, /K7Q2-X9M4/); assert.match(t, /482917/); assert.match(t, /https:\/\/s\.example\/m/);
  const h = app.portalCardsHtml([{ name: '<img src=x>', login: 'K7Q2X9M4', code: '482917' }], { subject: 'ر', section: 'ش', url: 'u' });
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /K7Q2-X9M4/);
});

function portalClient(log){
  return {
    from(table){
      const f = []; let op = 'select', values = null;
      const run = () => { log.push({ table, op, filters: f.slice(), values }); return { data: [], error: null }; };
      const api = {
        select(){ return api; }, order(){ return api; },
        eq(c, v){ f.push([c, v]); return api; }, in(c, v){ f.push([c, v]); return api; },
        upsert(v, o){ op = 'upsert'; values = { rows: v, opts: o }; return api; },
        then(a, b){ return Promise.resolve(run()).then(a, b); }
      };
      return api;
    },
    async rpc(name, args){ log.push({ rpc: name, args }); await new Promise(r => setTimeout(r, 5)); return { data: args.p_student_ids ? args.p_student_ids.map(id => ({ student_id: id, login_id: 'K7Q2X9M4', code: '123456', expires_at: 'x' })) : null, error: null }; },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) },
    storage: { from: () => ({}) }
  };
}

test('النشر: صفوف باسم المعلم وحده لكل طلاب الشعبة، وكل قراءة مصفّاة بالمعلم', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: portalClient(log), currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {};
    crmStudentsOfSection = () => [{ id: 'st1', full_name: 'أ', section_id: 'sec1' }, { id: 'st2', full_name: 'ب', section_id: 'sec1' }];
    loadCrmGradeSheet = async () => ({ sectionId: 'sec1', year: '1447', semester: 1, columns: [], scores: [] });
    loadSectionHomework = async () => ({ homeworks: [], statusRows: [] });
    studentClassLabel = () => ({ grade: 'الثاني', section: '3' });
    window.__collect = [];
    srCollect = async (id, v, o) => { window.__collect.push([id, v, !!o.g]); const c = window.__sample(); c.student = { id, full_name: id }; return c; };`);
  app.__sample = sampleCollect;
  runInAppContext(app, 'window.__sample = this.__sample;');
  const r = await runInAppContext(app, `portalPublishSection('sec1')`);
  assert.equal(r.n, 2);
  assert.equal(r.failed, 0);
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(window.__collect)')), [['st1', 'analytical', true], ['st2', 'analytical', true]]);
  const up = log.find(l => l.op === 'upsert');
  assert.equal(up.table, 'student_portal_snapshots');
  assert.equal(up.values.opts.onConflict, 'teacher_id,student_id');
  assert.ok(up.values.rows.every(r => r.teacher_id === 'u1'));
  assert.doesNotMatch(JSON.stringify(up.values.rows), /سرية/);
  log.filter(l => l.table && l.op === 'select' && l.table !== 'classroom_incident_types' /* فهرس مشترك بلا مالك */).forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
});

test('رموز الدخول: نقرتان = إصدار واحد؛ ورمز جديد لطالب مفعَّل يحتاج نقرة تأكيد ثانية', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: portalClient(log), currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {};
    crmStudentsOfSection = () => [{ id: 'st1', full_name: 'أ', section_id: 'sec1' }];
    crmSectionLabel = () => 'ش'; portalPublishSection = async () => 1;`);
  await runInAppContext(app, `openStudentPortal('sec1')`);
  await runInAppContext(app, 'Promise.all([spIssueMissing(), spIssueMissing()])');
  assert.equal(log.filter(l => l.rpc === 'portal_issue_codes').length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(log.find(l => l.rpc).args)), { p_student_ids: ['st1'] });
  runInAppContext(app, `spState.accounts.set('st1', { student_id: 'st1', login_id: 'K7Q2X9M4', activated_at: 'x' })`);
  log.length = 0;
  await runInAppContext(app, `spIssueOne('st1')`);
  assert.equal(log.filter(l => l.rpc).length, 0, 'النقرة الأولى تأكيد فقط');
  await runInAppContext(app, `spIssueOne('st1')`);
  assert.equal(log.filter(l => l.rpc === 'portal_issue_codes').length, 1);
});

test('القفل ينشر تلقائيًا (app-27)، وقائمة الكشف فيها «صفحات الطلاب»', () => {
  const p27 = fs.readFileSync(path.join(root, 'app', 'app-27-grade-periods.js'), 'utf8');
  assert.match(p27, /if\(locked && typeof portalAutoPublishSoon === 'function'\) portalAutoPublishSoon\(\);/);
  assert.match(p27, /if\(ok && typeof portalAutoPublishSoon === 'function'\) portalAutoPublishSoon\(\);/);
  assert.match(fs.readFileSync(path.join(root, 'app', 'app-17-grades.js'), 'utf8'), /openStudentPortal\('\$\{g\.sectionId\}'\)/);
});

test('التفعيل بنقرة مزدوجة: الثانية تجد الرمز مستهلكًا فتُدخله بكلمة المرور التي اختارها للتو', async () => {
  const sb = fakeSb({ rpc: { portal_activate: { status: 'fail' }, portal_login: a => ({ data: a.p_secret === 'abc123' ? { status: 'ok', account: ACC, sv: 2 } : { status: 'fail' }, error: null }) } });
  let res = await run({ sb }, form({ a: 'activate', u: 'K7Q2X9M4', c: '482917', n1: 'abc123', n2: 'abc123' }));
  assert.equal(res.statusCode, 303);
  assert.match(res.headers['set-cookie'], /^sp=v1\./);
  res = await run({ sb }, form({ a: 'activate', u: 'K7Q2X9M4', c: '482917', n1: 'zzz999', n2: 'zzz999' }));
  assert.match(res.body, /غير صحيحة/);
});

/* حادثة 4.00 (2026-11-30): 65 حسابًا وصفر صفحات — الحفظ كان بعد آخر طالب، فتوقف التطبيق في منتصف الشعبة أضاع كل شيء */
function publishApp(nStudents, opts){
  opts = opts || {};
  const log = [];
  const client = portalClient(log);
  const realFrom = client.from;
  let ups = 0;
  client.from = t => { const api = realFrom(t); const up = api.upsert; api.upsert = (v, o) => { ups++; if(opts.failUpsertAt && ups >= opts.failUpsertAt){ api.then = (a, b) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(a, b); } return up(v, o); }; return api; };
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {};
    crmStudentsOfSection = () => Array.from({ length: ${nStudents} }, (_, i) => ({ id: 'st' + i, full_name: 'ط' + i, section_id: 'sec1' }));
    loadCrmGradeSheet = async () => ({ sectionId: 'sec1', year: '1447', semester: 1, columns: [], scores: [] });
    loadSectionHomework = async () => ({ homeworks: [], statusRows: [] });
    studentClassLabel = () => ({ grade: 'الثاني', section: '3' });
    srCollect = async (id) => { ${opts.badId ? `if(id === '${opts.badId}') throw new Error('بيانات تالفة');` : ''} const c = window.__sample(); c.student = { id, full_name: id }; return c; };`);
  app.__sample = sampleCollect;
  runInAppContext(app, 'window.__sample = this.__sample;');
  return { app, log };
}

test('النشر يحفظ تدريجيًا (كل 5 طلاب)، فما جُهّز يبقى منشورًا لو توقف الباقي', async () => {
  const { app, log } = publishApp(12, { failUpsertAt: 2 });
  await assert.rejects(runInAppContext(app, `portalPublishSection('sec1')`));
  const ups = log.filter(l => l.op === 'upsert'); /* الحفظ الثاني فشل (لا يُسجَّل)؛ الأول نجح قبل تجهيز الباقين */
  assert.equal(ups.length, 1);
  assert.equal(ups[0].values.rows.length, 5, 'أول 5 حُفظت فور تجهيزها، لا بعد آخر طالب');
});

test('النشر: طالب تتعذّر صفحته لا يوقف الباقين، ويُبلَّغ المعلم بعدده وسببه', async () => {
  const { app, log } = publishApp(7, { badId: 'st3' });
  const r = await runInAppContext(app, `portalPublishSection('sec1').then(r => ({ n: r.n, failed: r.failed, msg: r.error && r.error.message }))`);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { n: 6, failed: 1, msg: 'بيانات تالفة' });
  const saved = log.filter(l => l.op === 'upsert').flatMap(l => l.values.rows.map(x => x.student_id));
  assert.equal(saved.length, 6);
  assert.ok(!saved.includes('st3'));
});

test('جمع التقرير لا يعيد تحميل كشف الشعبة لكل طالب (noGrades)', () => {
  const p36 = fs.readFileSync(path.join(root, 'app', 'app-36-student-report.js'), 'utf8');
  assert.match(p36, /loadCrmStudentProfileData\(student, \{ noGrades: true \}\)/);
  const p15 = fs.readFileSync(path.join(root, 'app', 'app-15-student-profile.js'), 'utf8');
  assert.match(p15, /typeof crmCurrentTerm === 'function' && !\(opts && opts\.noGrades\)/);
});
