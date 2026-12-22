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
  assert.match(iss, /extensions\.crypt\(v_code, extensions\.gen_salt\('bf', 8\)\)/, 'التحقق من الرمز بالتشفير وحده');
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
        select(){ return api; }, range(){ return api; }, order(){ return api; },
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
    crmIncidentTypes = [{ id: 'T', problem_name: 'x' }]; /* جدول عام بلا معلم */
    loadCrmGradeSheet = async () => ({ sectionId: 'sec1', year: '1447', semester: 1, columns: [], scores: [] });
    loadSectionHomework = async () => ({ homeworks: [], statusRows: [] });
    studentClassLabel = () => ({ grade: 'الثاني', section: '3' });
    window.__collect = [];
    srCollect = async (id, v, o) => { window.__collect.push([id, v, !!o.g]); const c = window.__sample(); c.student = { id, full_name: id }; return c; };`);
  app.__sample = sampleCollect;
  runInAppContext(app, 'window.__sample = this.__sample;');
  const n = await runInAppContext(app, `portalPublishSection('sec1')`);
  assert.equal(n, 2);
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(window.__collect)')), [['st1', 'analytical', true], ['st2', 'analytical', true]]);
  const up = log.find(l => l.op === 'upsert');
  assert.equal(up.table, 'student_portal_snapshots');
  assert.equal(up.values.opts.onConflict, 'teacher_id,student_id');
  assert.ok(up.values.rows.every(r => r.teacher_id === 'u1'));
  assert.doesNotMatch(JSON.stringify(up.values.rows), /سرية/);
  log.filter(l => l.table && l.op === 'select').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
});

test('رموز الدخول: نقرتان = إصدار واحد؛ ورمز جديد لطالب مفعَّل يحتاج نقرة تأكيد ثانية', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: portalClient(log), currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {};
    crmStudentsOfSection = () => [{ id: 'st1', full_name: 'أ', section_id: 'sec1' }]; crmSectionById = id => ({ id, name: '1' });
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

/* ===== بطاقات QR (الإصدار 4.06) ===== */
test('رابط بطاقة QR (/m?u=): يملأ رقم الدخول فقط بلا أي طلب للقاعدة، والقيمة الغريبة تُهمل', async () => {
  assert.equal(M.queryLogin({ query: { u: 'k7q2-x9m4' } }), 'K7Q2X9M4');
  assert.equal(M.queryLogin({ url: '/m?u=K7Q2X9M4' }), 'K7Q2X9M4', 'بلا req.query');
  assert.equal(M.queryLogin({ query: { u: ['K7Q2X9M4', 'x'] } }), 'K7Q2X9M4');
  ['"><script>', 'K7Q2X9M', 'K7Q2X9M41', '', 'I0O1L000'].forEach(v => assert.equal(M.queryLogin({ query: { u: v } }), '', v));
  assert.equal(M.queryLogin({ query: {} }), '');

  let sb = fakeSb();
  let res = await run({ sb }, { query: { u: 'k7q2-x9m4' } });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /value="K7Q2X9M4"/);
  assert.match(res.body, /رقم دخولك جاهز/);
  assert.equal(sb.log.length, 0, 'GET لا يدخل أحدًا ولا يمسّ عدّاد الأخطاء');
  res = await run({ sb }, { query: { u: '"><script>alert(1)</script>' } });
  assert.doesNotMatch(res.body, /<script|رقم دخولك جاهز/);
});

test('رابط بطاقة QR بجلسة: نفس الحساب = صفحته مباشرة؛ بطاقة طالب آخر = نموذج دخول ولا تُعرض صفحة صاحب الجلسة', async () => {
  const now = Date.now();
  const tables = { student_portal_accounts: Object.assign({ login_id: 'K7Q2X9M4' }, ACCOUNT), profiles: { disabled: false },
    student_portal_snapshots: { teacher_id: T1, student_id: S1, payload: PAYLOAD, published_at: '2026-11-30T08:00:00Z' } };
  const headers = { host: 'shahid.example', cookie: cookieFor(3, now) };
  let res = await run({ sb: fakeSb({ tables }) }, { headers, query: { u: 'K7Q2-X9M4' } });
  assert.match(res.body, /درجاتي بالبنود/);
  res = await run({ sb: fakeSb({ tables }) }, { headers, query: { u: 'ABCD2345' } });
  assert.doesNotMatch(res.body, /درجاتي بالبنود|فهد/);
  assert.match(res.body, /حساب طالب آخر/);
  assert.match(res.body, /value="ABCD2345"/);
  assert.equal(res.headers['set-cookie'], undefined, 'لا يُخرج صاحب الجلسة');
  res = await run({ sb: fakeSb({ tables }) }, { headers });
  assert.match(res.body, /درجاتي بالبنود/, 'بلا ?u كما كان');
});

test('بطاقات QR: الرمز يحمل رابط رقم الدخول وحده (لا الرمز السري)، وبطاقة المفعَّل بلا رمز', () => {
  const app = loadApp({ location: { origin: 'https://s.example', protocol: 'https:' } });
  const fs = require('fs'), path = require('path');
  runInAppContext(app, fs.readFileSync(path.join(__dirname, '..', 'vendor', 'qrcode.js'), 'utf8'));
  assert.equal(app.portalCardUrl('K7Q2X9M4'), 'https://s.example/m?u=K7Q2X9M4');
  const h = app.portalCardsHtml([{ name: 'فهد', login: 'K7Q2X9M4', code: '482917' }, { name: 'سعد', login: 'ABCD2345' }], { subject: 'ر', section: 'ش', url: 'https://s.example/m' });
  assert.equal((h.match(/<svg class="spc-q"/g) || []).length, 2);
  assert.ok(h.includes(app.portalQrSvg('https://s.example/m?u=K7Q2X9M4')), 'QR الأول = رابط رقم دخوله');
  assert.ok(!h.includes(app.portalQrSvg('https://s.example/m?u=K7Q2X9M4&c=482917')), 'الرمز السري ليس في QR');
  assert.ok(h.includes(app.portalQrSvg('https://s.example/m?u=ABCD2345')));
  assert.match(h, /482917/);
  assert.match(h, /التي اخترتها أنت/, 'بطاقة بلا رمز');
  /* بلا مكتبة: البطاقة تبقى بالرابط المكتوب */
  const bare = loadApp({ location: { origin: 'https://s.example', protocol: 'https:' } });
  assert.equal(bare.portalQrSvg('x'), '');
  assert.match(bare.portalCardsHtml([{ name: 'فهد', login: 'K7Q2X9M4', code: '1' }], { url: 'u' }), /K7Q2-X9M4/);
});

test('من تُطبع بطاقته: «الجديدة» من صدر رمزه الآن فقط؛ «من فعّل» المفعَّل غير الموقوف بلا رمز جديد؛ «الكل» الاثنان', () => {
  const app = loadApp({});
  const st = { issued: new Map([['a', {}], ['f', {}]]), accounts: new Map([
    ['b', { activated_at: 'x', disabled: false }], ['c', { activated_at: 'x', disabled: true }], ['d', { activated_at: null }], ['f', { activated_at: 'x', disabled: false }]]) };
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(ids.filter(id => app.spCardable(st, id, 'issued')), ['a', 'f']);
  assert.deepEqual(ids.filter(id => app.spCardable(st, id, 'active')), ['b'], 'من صدر له رمز جديد لا تُطبع له بطاقة بلا رمز');
  assert.deepEqual(ids.filter(id => app.spCardable(st, id, 'all')), ['a', 'b', 'f']);
});

test('spNeedsCode: «لا رمز له» = بلا حساب أو برمز انتهى؛ «لم يستعمل رمزه» = رمز صالح؛ والمفعَّل والموقوف لا يُمسّان أبدًا', () => {
  const app = loadApp({});
  const now = Date.parse('2026-12-09T10:00:00Z');
  const past = '2026-12-01T00:00:00Z', fut = '2026-12-20T00:00:00Z';
  const k = (acc, kind) => app.spNeedsCode(acc, kind, now);
  assert.equal(k(undefined, 'new'), true);
  assert.equal(k(undefined, 'unused'), false);
  assert.equal(k({ setup_expires_at: past }, 'new'), true);
  assert.equal(k({ setup_expires_at: past }, 'unused'), false);
  assert.equal(k({ setup_expires_at: fut }, 'new'), false);
  assert.equal(k({ setup_expires_at: fut }, 'unused'), true);
  assert.equal(k({ setup_expires_at: null }, 'unused'), true);
  for(const kind of ['new', 'unused']){
    assert.equal(k({ activated_at: 'x', setup_expires_at: past }, kind), false, 'مفعَّل');
    assert.equal(k({ disabled: true, setup_expires_at: past }, kind), false, 'موقوف');
  }
});

/* «تجهيز وطباعة بطاقات الدخول» (2026-12-09): المعلم لم يستطع إصدار رموز لـ31 طالبًا «بانتظار أول دخول» — رموزهم القديمة
   لا تُستعاد، و«رموز لمن لا حساب له» كان يتجاهلهم، و«طباعة للجميع» كان يتخطاهم. */
function cardsClient(log, accounts){
  const c = portalClient(log);
  c.rpc = async (name, args) => { log.push({ rpc: name, args }); await new Promise(r => setTimeout(r, 5));
    return { data: args.p_student_ids.map(id => ({ student_id: id, login_id: 'L' + id, code: '123456', expires_at: '2099-01-21T00:00:00Z' })), error: null }; };
  const from = c.from;
  c.from = table => {
    const api = from(table);
    const then = api.then;
    api.then = (a, b) => table === 'student_portal_accounts'
      ? Promise.resolve(then((r) => r)).then(() => ({ data: accounts(), error: null })).then(a, b)
      : then(a, b);
    return api;
  };
  return c;
}

test('بطاقات الدخول: «لمن لا رمز له» بلا تأكيد ولا يمسّ من بيده رمز صالح؛ «لمن لم يستعمل رمزه» بتأكيد وقراءة حديثة؛ دفعات 100؛ ثم طباعة الجديدة وحدها', async () => {
  const log = [];
  const ids = Array.from({ length: 150 }, (_, i) => 's' + i);
  /* s0 مفعّل، s1 موقوف، s2..s9 بيدهم رمز صالح (s2 يفعّل من جهاز آخر بعد فتح الشاشة)، s10..s19 رمزهم انتهى، s20..s149 بلا حساب */
  let fresh = false;
  const accounts = () => ids.slice(0, 20).map((id, i) => ({ student_id: id, login_id: 'L' + id,
    activated_at: id === 's0' || (fresh && id === 's2') ? '2026-12-01' : null, disabled: id === 's1',
    setup_expires_at: i >= 10 ? '2026-01-01T00:00:00Z' : '2099-01-01T00:00:00Z' }));
  const app = loadApp({ supabaseClient: cardsClient(log, accounts), currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {};
    crmStudentsOfSection = () => ${JSON.stringify(ids)}.map(id => ({ id, full_name: id, section_id: 'sec1' })); crmSectionById = id => ({ id, name: '1' });
    crmSectionLabel = () => 'ش'; window.__pub = 0; window.__print = [];
    spPublish = async () => { window.__pub++; }; spPrintCards = async mode => { window.__print.push(mode); };`);
  await runInAppContext(app, `openStudentPortal('sec1')`);
  assert.equal(runInAppContext(app, 'spState.tab'), 'setup', 'من الكشف: تبويب الإعداد');
  const body = () => runInAppContext(app, `document.getElementById('spBody').innerHTML`);
  assert.match(body(), /تجهيز بطاقاتهم وطباعتها \(140\)/, '130 بلا حساب + 10 انتهى رمزهم');
  assert.match(body(), /رموز جديدة لمن لم يدخل \(8\)/);
  await runInAppContext(app, `Promise.all([spCardsAll('new'), spCardsAll('new')])`);
  let calls = log.filter(l => l.rpc === 'portal_issue_codes').map(l => l.args.p_student_ids);
  assert.deepEqual(calls.map(c => c.length), [100, 40], 'بلا تأكيد، دفعات ≤ 100، ونقرة مزدوجة = إصدار واحد');
  for(let i = 0; i < 10; i++) assert.ok(!calls.flat().includes('s' + i), 's' + i + ' لا يُمسّ (مفعّل/موقوف/بيده رمز صالح)');
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(window.__print)')), ['issued'], 'تُطبع البطاقات الجديدة وحدها');
  assert.equal(app.__pub, 1, 'من لم تُنشر صفحته تُنشر');
  assert.match(body(), /طباعة البطاقات المحفوظة \(140\)/);
  log.length = 0;
  await runInAppContext(app, `spCardsAll('unused')`);
  assert.equal(log.filter(l => l.rpc).length, 0, 'النقرة الأولى تأكيد فقط');
  assert.match(body(), /تأكيد: تُلغى رموز 8 وُزّعت/);
  fresh = true;
  await runInAppContext(app, `spCardsAll('unused')`);
  calls = log.filter(l => l.rpc === 'portal_issue_codes').map(l => l.args.p_student_ids);
  assert.deepEqual(calls.flat(), ['s3', 's4', 's5', 's6', 's7', 's8', 's9'], 's2 فعّل للتو فلا يُمسّ');
  log.filter(l => l.table === 'student_portal_accounts').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1')));
});

/* ============ رموز البطاقات في حساب المعلم (4.15) ============ */
const EXP = '2027-01-21T00:00:00+00:00', NOW = Date.parse('2026-12-23T00:00:00Z');

test('spCodeState: يُطبع الرمز المطابق لحساب الطالب الآن فقط', () => {
  const app = loadApp();
  const c = { login: 'L1', code: '123456', exp: EXP };
  const acc = o => Object.assign({ login_id: 'L1', setup_expires_at: '2027-01-21T00:00:00Z' }, o);
  const s = (x, a, n) => app.spCodeState(x, a, n || NOW);
  assert.equal(s(c, acc()), 'ok');
  assert.equal(s(c, acc({ activated_at: '2026-12-22T09:00:00Z', setup_expires_at: null })), 'drop', 'دخل الطالب');
  assert.equal(s(c, acc({ setup_expires_at: '2027-01-22T00:00:00Z' })), 'drop', 'صدر رمز أحدث من جهاز آخر');
  assert.equal(s(c, acc(), Date.parse('2027-02-01')), 'drop', 'انتهت مدته');
  assert.equal(s(c, acc({ login_id: 'L2' })), 'drop');
  assert.equal(s(c, acc({ disabled: true })), 'wait', 'موقوفة: لا تُطبع ولا تُمحى');
  assert.equal(s(c, acc({ activated_at: '2026-11-01T00:00:00Z' })), 'wait', 'قراءة أقدم من الإصدار');
  assert.equal(s(c, undefined), 'wait');
  assert.equal(s({}, acc()), 'drop');
});

test('الرموز محفوظة في الحساب: تظهر على جهاز آخر، بتصفية المعلم صراحةً، وتسقط بدخول الطالب، وتعذّر قراءتها لا يعرض «رموز جديدة»', async () => {
  const log = [], exp = new Date(Date.now() + 29 * 864e5).toISOString();
  const acc = id => ({ student_id: id, login_id: 'L' + id, setup_expires_at: exp });
  const db = { student_portal_accounts: [acc('a'), acc('b')], student_portal_snapshots: ['a', 'b'].map(id => ({ student_id: id, published_at: '2026-12-22' })),
    student_portal_card_codes: ['a', 'b'].map((id, i) => ({ student_id: id, login_id: 'L' + id, code: '11111' + i, expires_at: exp, printed_at: null })) };
  let fail = null, keep = null;
  const client = { auth: portalClient([]).auth, rpc: async (name, args) => { log.push({ rpc: name, args }); return { data: 1, error: keep }; }, from: table => {
    const q = { table, eq: [], op: 'select' }; log.push(q); const api = {};
    ['select', 'in', 'order', 'limit', 'is', 'range', 'gt', 'gte', 'neq', 'not', 'lt'].forEach(m => { api[m] = () => api; });
    api.eq = (c, v) => { q.eq.push([c, v]); return api; }; api.update = v => { q.op = 'update'; q.values = v; return api; };
    api.then = (x, y) => Promise.resolve(fail === table ? { data: null, error: { message: 'x' } } : { data: db[table] || [], error: null }).then(x, y); return api; } };
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  runInAppContext(app, `showToast = () => {}; crmSectionById = id => ({ id, name: '1' }); crmSectionLabel = () => 'ش';
    crmStudentsOfSection = () => ['a', 'b'].map(id => ({ id, full_name: id, section_id: 'sec1' }));`);
  const body = () => runInAppContext(app, `document.getElementById('spBody').innerHTML`);
  await runInAppContext(app, `openStudentPortal('sec1')`);
  assert.match(body(), /طباعة بطاقات الدخول \(2\)/, 'جهاز لم يُصدر شيئًا');
  log.filter(q => q.table === 'student_portal_card_codes').forEach(q => assert.ok(q.eq.some(([c, v]) => c === 'teacher_id' && v === 'u1')));
  log.length = 0;
  runInAppContext(app, `spCodesPrinted(spState, 'u1', ['a', 'b'])`);
  const up = log.find(q => q.op === 'update');
  assert.deepEqual([up.table, Object.keys(up.values), up.eq[0].join()], ['student_portal_card_codes', ['printed_at'], 'teacher_id,u1']);
  /* انقطاع أثناء القراءة: تبقى الطباعة ولا يُدعى المعلم لإلغاء بطاقات تعمل */
  fail = 'student_portal_card_codes';
  await runInAppContext(app, 'spLoad()');
  assert.match(body(), /طباعة بطاقات الدخول \(2\)/); assert.match(body(), /تعذّر التحميل/);
  await runInAppContext(app, `openStudentPortal('sec1')`);
  assert.doesNotMatch(body(), /id="spNewBtn"/, 'فتح جديد مع تعذّر القراءة');
  fail = null;
  db.student_portal_accounts[0] = { student_id: 'a', login_id: 'La', activated_at: new Date().toISOString() };
  await runInAppContext(app, 'spLoad()');
  assert.deepEqual([...runInAppContext(app, '[...spState.issued.keys()]')], ['b'], 'دخل: لا تُطبع بطاقته ولو تأخّر حذفها');

  /* نقل ما حفظه 4.14 على الجهاز: يبقى عند الفشل، ويُمحى بعد النجاح، ولا يُكتب جديد */
  const kept = u => app.localStorage.getItem('sp_codes_' + u);
  db.student_portal_card_codes = [];
  app.localStorage.setItem('sp_codes_u1', JSON.stringify({ b: { login: 'Lb', code: '222222', exp, printed: true } }));
  keep = { message: 'x' };
  await runInAppContext(app, 'spLoad()'); await new Promise(r => setTimeout(r, 5));
  assert.ok(kept('u1')); assert.match(body(), /طباعة بطاقات الباقين \(1\)|طباعة البطاقات المحفوظة \(1\)/);
  keep = null; log.length = 0;
  await runInAppContext(app, 'spLoad()'); await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(JSON.parse(JSON.stringify(log.find(l => l.rpc).args)), { p_codes: [{ student_id: 'b', code: '222222', printed: true }] });
  assert.equal(kept('u1'), null);
  app.localStorage.setItem('sp_codes_u1', '{تالف');
  await runInAppContext(app, 'spLoad()');
  assert.match(body(), /tlx-status/);
  app.localStorage.setItem('sp_codes_u2', '{"b":{}}'); app.localStorage.setItem('sp_codes_u1', '{}');
  await runInAppContext(app, 'sb.auth.signOut = async () => ({}); handleLogout()');
  assert.equal(kept('u1'), null); assert.equal(kept('u2'), null, 'الخروج يمحو نسخة الجهاز');
});

test('جدول رموز البطاقات: لصاحبه وحده، بلا كتابة مباشرة، ويُحذف الرمز حين يبطل، والملفان متطابقان', () => {
  const sql = fs.readFileSync(path.join(root, 'sql-updates-run-in-supabase.sql'), 'utf8');
  const cut = s => s.slice(s.indexOf('-- رموز بطاقات الدخول كما صدرت (4.15'), s.indexOf('create table if not exists public.student_portal_snapshots ('));
  const blk = cut(sql);
  assert.equal(cut(runInAppContext(loadApp(), 'buildSchemaSql()')), blk);
  assert.match(blk, /for select using \(auth\.uid\(\) = teacher_id and expires_at > now\(\)\)/);
  assert.doesNotMatch(blk, /is_admin|grant (insert|delete|all)|to anon/);
  assert.match(blk, /revoke all on public\.student_portal_card_codes from anon, authenticated;/);
  assert.match(blk, /grant update \(printed_at\) on/);
  assert.match(blk, /after update of setup_hash on public\.student_portal_accounts/);
  assert.match(sql, /revoke execute on function public\.portal_keep_codes\(jsonb\) from public, anon;/);
  const k = sql.slice(sql.indexOf('function public.portal_keep_codes'), sql.indexOf('revoke execute on function public.portal_keep_codes'));
  assert.match(k, /am_disabled\(\)/); assert.match(k, /t\.teacher_id = v_uid/); assert.match(k, /crypt\(r\.code, a\.setup_hash\) <> a\.setup_hash/);
});

test('phSetupPlan: خطوة الشعبة وزرها الرئيسي في كل حالة', () => {
  const app = loadApp();
  const p = o => { const r = app.phSetupPlan(Object.assign({ total: 33, none: 0, unused: 0, active: 0, issued: 0, printed: 0, unpub: 0 }, o)); return [r.at, r.main]; };
  assert.deepEqual(p({ none: 33 }), [0, 'new']);
  assert.deepEqual(p({ unused: 33, issued: 33, unpub: 33 }), [1, 'publish']);
  assert.deepEqual(p({ unused: 33, issued: 33 }), [2, 'print'], 'بعد النشر: الطباعة');
  assert.deepEqual(p({ unused: 33, issued: 33, printed: 33 }), [3, 'print']);
  assert.deepEqual(p({ active: 20, unused: 13, issued: 13, printed: 13 }), [3, 'print']);
  assert.deepEqual(p({ active: 20, unused: 13 }), [3, 'publish'], 'الرموز ليست هنا: إلغاؤها ليس الزر الرئيسي');
  assert.deepEqual(p({ unused: 33 }), [2, 'unused']);
  assert.deepEqual(p({ active: 33 }), [3, 'publish']);
});

/* فيديو المالك 2026-12-22: النشر يقرأ طالبًا طالبًا (نحو 2.3 ثانية لكل طالب)، فخرج المعلم قبل اكتماله ولم تُنشر أي صفحة */
function sectionDb(n){
  const ids = Array.from({ length: n }, (_, i) => 'st' + i);
  const db = {
    classroom_lessons: [1, 2, 3].map(i => ({ id: 'L' + i, section_id: i === 3 ? 'old' : 'sec1', lesson_date: '2026-10-0' + i, period: i, created_at: '2026-10-0' + i + 'T08:00:00Z' })),
    classroom_attendance: ids.flatMap((id, i) => [{ lesson_id: 'L1', status: 'absent' }, { lesson_id: 'L3', status: 'late' }].slice(0, i % 3).map(a => ({ ...a, student_id: id }))),
    classroom_incidents: [{ id: 'i1', student_id: 'st1', incident_type_id: 'T', incident_date: '2026-10-01', notes: 'x' }],
    classroom_incident_types: [{ id: 'T', problem_name: 'تأخر' }],
    classroom_positive_notes: [{ id: 'p1', student_id: 'st0', note_date: '2026-10-02', note_text: 'أحسن' }],
    classroom_followups: [{ id: 'f1', student_id: 'st2', status: 'open', reason_text: 'سبب', created_at: '2026-10-03' }],
    classroom_private_notes: [{ id: 'n1', student_id: 'st0', body: 'سرية' }],
    classroom_tasks: [{ id: 'k1', title: 'مشروع', max_score: 10, academic_year: '1447', semester: 1, created_at: '2' }, { id: 'k0', title: 'قديم', max_score: 5, academic_year: '1446', semester: 1, created_at: '1' }],
    classroom_task_students: ids.slice(0, 2).flatMap(id => [{ task_id: 'k1', student_id: id, score: id === 'st0' ? 7 : null, group_no: 2 }, { task_id: 'k0', student_id: id, score: 1 }]),
    classroom_rubric_marks: [{ student_id: 'st0', column_id: 'c1', criterion_id: 'r1', level: 3 }, { student_id: 'st1', column_id: 'c1', criterion_id: 'r1', level: 1 }],
    classroom_rubric_notes: [{ student_id: 'st0', column_id: 'c1', note: 'ملاحظة' }]
  };
  Object.values(db).forEach(rows => rows.forEach((r, i) => { r.teacher_id = 'u1'; if(!r.id) r.id = 'x' + String(i).padStart(4, '0'); }));
  /* صف لمعلم آخر على الطالب نفسه: لا يصل أبدًا */
  db.classroom_incidents.push({ id: 'i2', student_id: 'st1', teacher_id: 'u2', incident_type_id: 'T', incident_date: '2026-10-05', notes: 'غريب' });
  const s = { reads: 0, now: 0, rounds: 0, up: [] };
  s.client = { from(t){
    let rows = (db[t] || []).slice(), up = null; const q = {};
    ['select', 'order', 'limit', 'is'].forEach(m => { q[m] = () => q; });
    q.eq = (k, v) => { rows = rows.filter(r => r[k] === undefined || r[k] === v); return q; };
    q.in = (k, v) => { rows = rows.filter(r => r[k] === undefined || v.includes(r[k])); return q; };
    q.lt = (k, v) => { rows = rows.filter(r => r[k] < v); return q; };
    q.range = (a, b) => { rows = rows.slice(a, Math.min(b + 1, a + 1000)); return q; };
    q.upsert = r => { up = r; return q; };
    q.then = (ok, no) => { const d = s.now + 1; s.reads++; s.rounds = Math.max(s.rounds, d); return new Promise(r => setTimeout(r, 2)).then(() => { s.now = Math.max(s.now, d); if(up) s.up.push(...up); return { data: up ? null : rows.slice(0, 1000).map(r => ({ ...r })), count: rows.length, error: null }; }).then(ok, no); };
    return q;
  }, auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) }, storage: { from: () => ({}) } };
  return Object.assign(s, { ids, db });
}
const publishSetup = (app, ids) => runInAppContext(app, `showToast = () => {};
  crmGradeLevels = []; crmSections = []; crmStudents = ${JSON.stringify(ids.map(id => ({ id, full_name: id, section_id: 'sec1', created_at: id === 'st3' ? '2026-10-02T00:00:00Z' : '2026-09-01T00:00:00Z' })))};
  crmStudentsOfSection = () => crmStudents; crmCurrentTerm = () => ({ year: '1447', semester: 1 });
  followupsOn = () => true; appToolOn = () => true; rubricOn = () => true; rubricIsColumn = () => true; rubricCriteriaOf = () => [{ id: 'r1', name: 'المعيار', points: 10 }];
  studentClassLabel = () => ({ grade: 'الثاني', section: '3' });
  loadCrmGradeSheet = async () => ({ sectionId: 'sec1', year: '1447', semester: 1, columns: [{ id: 'c1', name: 'اختبار', category: 'tests', max_score: 10 }], scores: crmStudents.map(s => ({ column_id: 'c1', student_id: s.id, score: 7 })), breakdown: new Map() });
  loadSectionHomework = async () => ({ homeworks: [], statusRows: [] });`);

test('النشر: قراءة الشعبة دفعة واحدة تعطي صفحة كل طالب مطابقة لقراءته وحده، بلا بيانات معلم آخر ولا ملاحظات خاصة', async () => {
  const s = sectionDb(4), app = loadApp({ supabaseClient: s.client, currentUser: { id: 'u1' } });
  publishSetup(app, s.ids);
  await runInAppContext(app, `portalPublishSection('sec1')`);
  const single = JSON.parse(await runInAppContext(app, `(async () => { const g = await loadCrmGradeSheet('sec1'), hw = await loadSectionHomework(), out = [];
    for(const st of crmStudents) out.push(portalPayload(await srCollect(st.id, 'analytical', { g, hw }), { hw, today: localIsoDate() }));
    return JSON.stringify(out); })()`));
  const pick = p => ({ a: p.attendance, i: p.incidents, p: p.positives, f: p.followups, t: p.tasks, d: p.dx, r: (p.rubric || []).map(x => [x.name, x.score, x.criteria]), n: p.student.name, o: p.overall });
  const got = JSON.parse(JSON.stringify(s.up.map(r => r.payload)));
  assert.equal(got.length, 4);
  assert.deepEqual(got.map(p => p.attendance && p.attendance.recorded), [2, 2, 2, 1], 'أُضيف بعد الحصة الأولى: لا تُحسب له');
  got.forEach((p, i) => assert.deepEqual(pick(p), pick(single[i])));
  assert.equal(got[1].incidents.length, 1); assert.equal(got[1].incidents[0].type, 'تأخر');
  assert.deepEqual(got[0].tasks.map(t => t.title), ['مشروع (جماعية · المجموعة 2)']); assert.equal(got[2].followups.length, 1);
  assert.equal(got[2].attendance.list.length, 2); assert.equal(got[0].rubric.length, 1); assert.equal(got[0].rubric[0].note, 'ملاحظة');
  assert.doesNotMatch(JSON.stringify(got), /سرية|غريب/);
});

test('النشر: عدد الطلبات والجولات ثابت مهما كثر الطلاب، وحضور يتجاوز ألف صف يُقرأ كله', async () => {
  const run = async (n, more) => { const s = sectionDb(n); if(more) more(s); const app = loadApp({ supabaseClient: s.client, currentUser: { id: 'u1' } }); publishSetup(app, s.ids);
    await runInAppContext(app, `portalPublishSection('sec1')`); assert.equal(s.up.length, n); return s; };
  const big = await run(40);
  assert.ok(big.reads <= 16, 'طلبات: ' + big.reads); assert.ok(big.rounds <= 6, 'جولات متتالية: ' + big.rounds);
  const s = await run(3, x => { for(let i = 0; i < 1500; i++) x.db.classroom_attendance.push({ id: 'y' + String(i).padStart(4, '0'), teacher_id: 'u1', lesson_id: 'L2', status: 'absent', student_id: 'st2' }); });
  assert.equal(s.up.find(r => r.student_id === 'st2').payload.attendance.list.length, 1502);
});
