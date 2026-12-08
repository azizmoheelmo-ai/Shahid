'use strict';
/* صفحة الطالب — المرحلة 2: الرسائل وإذن التفاعل (STUDENT-PORTAL.md §5): القاعدة، صفحة الطالب /m، وجهة المعلم (app-60). */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const root = path.join(__dirname, '..');
const SQL = fs.readFileSync(path.join(root, 'sql-updates-run-in-supabase.sql'), 'utf8');
const START = '-- ============ صفحة الطالب — المرحلة 2: الرسائل وصلاحيات التفاعل';
const BLK = SQL.slice(SQL.indexOf(START), SQL.indexOf('-- النسخة الاحتياطية الشاملة للمسؤول', SQL.indexOf(START)));
const fnDef = name => { const i = BLK.indexOf('function public.' + name + '('); return BLK.slice(i, BLK.indexOf('$b$;', BLK.indexOf('$b$', i) + 3)); };

/* ============ القاعدة ============ */

test('الكتلة بمرآة buildSchemaSql حرفيًا، وقبل حلقة التعطيل', () => {
  assert.ok(BLK.length > 2000);
  assert.ok(SQL.indexOf(START) < SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'));
  assert.ok(runInAppContext(loadApp({}), 'buildSchemaSql()').includes(BLK.trim()));
});

test('الجدولان: تعطيل الحساب، النسخ الاحتياطية (الشاملة والمعلم)، والسلة تسترجع الرسائل مع الطالب', () => {
  const dis = SQL.slice(SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'));
  const wl = /function public\.admin_backup_tables\(\)[\s\S]*?\]::text\[\]/.exec(SQL)[0];
  const full = fs.readFileSync(path.join(root, 'app', 'app-07-backup-export.js'), 'utf8');
  const mine = fs.readFileSync(path.join(root, 'app', 'app-08-admin.js'), 'utf8');
  ['student_portal_permissions', 'student_portal_messages'].forEach(t => {
    assert.match(dis.slice(0, dis.indexOf('end loop')), new RegExp(`'${t}'`), t + ' تعطيل');
    assert.match(wl, new RegExp(`'${t}'`), t + ' النسخة الشاملة');
    assert.match(full, new RegExp(`const tables = \\[[^\\]]*'${t}'`), t + ' exportFullBackup');
    assert.match(mine, new RegExp(`sb\\.from\\('${t}'\\)\\.select\\('\\*'\\)\\.eq\\('teacher_id', uid\\)`), t + ' exportBackup');
    assert.match(full, new RegExp(`${t}\\.csv`), t + ' دليل الاستعادة');
  });
  const restore = /v_allowed text\[\] := array\[[\s\S]*?\];/.exec(SQL)[0];
  assert.match(restore, /'student_portal_messages'/);
  assert.match(fs.readFileSync(path.join(root, 'app', 'app-32-trash.js'), 'utf8'), /trashRowsRubric\('student_portal_messages', f\)[\s\S]*\{ t: 'student_portal_messages', rows: portalMsgs \}/);
});

test('الرسائل: المعلم يقرأ طلابه ويرسل باسمه فقط، ويعلّم رسائل الطالب مقروءة؛ لا تعديل نص ولا حذف ولا تاريخ مزوَّر؛ ولا سياسة مسؤول', () => {
  assert.match(BLK, /for insert with check \(auth\.uid\(\) = teacher_id and sender = 'teacher' and read_at is null\)/);
  assert.match(BLK, /for update using \(auth\.uid\(\) = teacher_id and sender = 'student'\)/);
  assert.match(BLK, /revoke all on public\.student_portal_messages from anon, authenticated;/);
  assert.match(BLK, /grant insert \(teacher_id, student_id, sender, body\) on public\.student_portal_messages to authenticated;/);
  assert.match(BLK, /grant update \(read_at\) on public\.student_portal_messages to authenticated;/);
  assert.doesNotMatch(BLK, /for delete|grant delete|is_admin/);
  assert.match(BLK, /foreign key \(student_id, teacher_id\) references public\.classroom_students\(id, teacher_id\) on update cascade on delete cascade/);
  assert.match(BLK, /check \(char_length\(btrim\(body\)\) between 1 and 2000\)/);
});

test('دوال الطالب للخادم وحده؛ الإرسال يفحص الجلسة والإذن والحد ويقفل صف الحساب', () => {
  ['portal_feature_flags(uuid, uuid)', 'portal_session_account(uuid, integer)', 'portal_student_inbox(uuid, integer)', 'portal_send_message(uuid, integer, text)'].forEach(sig => {
    const esc = sig.replace(/[()]/g, '\\$&');
    assert.match(BLK, new RegExp(`revoke execute on function public\\.${esc} from public, anon, authenticated;`), sig);
    assert.match(BLK, new RegExp(`grant execute on function public\\.${esc} to service_role;`), sig);
  });
  assert.doesNotMatch(BLK, /grant execute on function public\.portal_(send_message|student_inbox|feature_flags|session_account)\([^)]*\) to (anon|authenticated)/);
  const send = fnDef('portal_send_message');
  ['portal_session_account(p_account, p_sv)', "->>'messages'", "interval '1 day'", "interval '10 minutes'", 'v_day >= 20', 'v_recent >= 5', 'for update', "'student'"].forEach(t => assert.ok(send.includes(t), t));
  const sess = fnDef('portal_session_account');
  ['a.session_version = p_sv', 'not a.disabled', 'p.disabled'].forEach(t => assert.ok(sess.includes(t), t));
  const inbox = fnDef('portal_student_inbox');
  assert.ok(inbox.includes("x.sender = 'teacher' and x.read_at is null"), 'يعلّم رسائل المعلم وحدها مقروءة');
  assert.ok(inbox.includes('x.teacher_id = a.teacher_id and x.student_id = a.student_id'), 'رسائل حسابه وحده');
});

test('الإذن: «كل طلابي» صفّه للمعلم نفسه، والافتراضي ممنوع، والأخص يغلب (SQL)', () => {
  assert.match(BLK, /check \(scope <> 'all' or scope_id = teacher_id\)/);
  assert.match(BLK, /unique \(teacher_id, scope, scope_id\)/);
  const f = fnDef('portal_feature_flags');
  assert.match(f, /when 'student' then 4 when 'section' then 3 when 'grade' then 2 else 1/);
  assert.match(f, /order by p\.rk desc limit 1\), false\)/);
  assert.match(f, /st\.teacher_id = p_teacher/);
});

/* ============ المرآة في التطبيق ============ */

test('portalResolveFlags: مرآة الدالة — الافتراضي ممنوع، والطالب ← الشعبة ← المرحلة ← الكل، وصفوف معلم آخر لا تُحسب', () => {
  const app = loadApp({});
  const ctx = { teacherId: 'T', studentId: 'S', sectionId: 'SEC', gradeId: 'G' };
  const R = perms => JSON.parse(JSON.stringify(app.portalResolveFlags(perms, ctx)));
  assert.deepEqual(R([]), { messages: false, self_assess: false, followup: false, homework: false });
  const all = { teacher_id: 'T', scope: 'all', scope_id: 'T', messages: true };
  assert.equal(R([all]).messages, true);
  assert.equal(R([all, { teacher_id: 'T', scope: 'grade', scope_id: 'G', messages: false }]).messages, false);
  assert.equal(R([all, { teacher_id: 'T', scope: 'grade', scope_id: 'G', messages: false }, { teacher_id: 'T', scope: 'section', scope_id: 'SEC', messages: true }]).messages, true);
  assert.equal(R([all, { teacher_id: 'T', scope: 'student', scope_id: 'S', messages: false }]).messages, false, 'إيقاف طالب بعينه');
  assert.equal(R([all, { teacher_id: 'T', scope: 'section', scope_id: 'SEC', messages: null }]).messages, true, 'null = كالأعلى');
  assert.equal(R([{ teacher_id: 'X', scope: 'all', scope_id: 'X', messages: true }]).messages, false, 'صف معلم آخر');
  assert.equal(R([{ teacher_id: 'T', scope: 'all', scope_id: 'X', messages: true }]).messages, false, '«الكل» بمعرّف غير المعلم');
  assert.equal(R([{ teacher_id: 'T', scope: 'grade', scope_id: 'OTHER', messages: true }]).messages, false, 'مرحلة أخرى');
  assert.equal(JSON.parse(JSON.stringify(app.portalResolveFlags([{ teacher_id: 'T', scope: 'grade', scope_id: 'G', messages: true }], Object.assign({}, ctx, { gradeId: null })))).messages, false, 'شعبة بلا مرحلة');
});

test('portalThreads: محادثة لكل طالب، غير المقروء أولًا ثم الأحدث', () => {
  const app = loadApp({});
  const t = JSON.parse(JSON.stringify(app.portalThreads([
    { student_id: 'a', sender: 'teacher', body: '1', created_at: '2026-12-03' },
    { student_id: 'b', sender: 'student', body: '2', created_at: '2026-12-01', read_at: null },
    { student_id: 'a', sender: 'student', body: '0', created_at: '2026-12-02', read_at: '2026-12-02' }
  ])));
  assert.deepEqual(t.map(x => [x.studentId, x.unread, x.count, x.last.body]), [['b', 1, 1, '2'], ['a', 0, 2, '1']]);
});

/* ============ جهة المعلم ============ */

function msgClient(log, data){
  data = data || {};
  return {
    from(table){
      const f = []; let op = 'select', values = null, opts = null;
      const run = () => { log.push({ table, op, filters: f.slice(), values, opts }); const d = (op === 'select' || op === 'count') ? (data[table] || []).filter(r => f.every(([c, v]) => c === 'in' || r[c] === undefined || r[c] === v)) : null; return { data: d, error: null, count: d ? d.length : 0 }; };
      const api = {
        select(c, o){ if(o && o.head) op = 'count'; return api; }, order(){ return api; }, limit(){ return api; },
        eq(c, v){ f.push([c, v]); return api; }, in(c, v){ f.push(['in', c]); return api; }, is(c, v){ f.push(['is:' + c, v]); return api; },
        upsert(v, o){ op = 'upsert'; values = v; opts = o; return api; },
        insert(v){ op = 'insert'; values = v; return api; },
        update(v){ op = 'update'; values = v; return api; },
        then(a, b){ const slow = data.__slow && f.some(([c, v]) => c === 'student_id' && v === data.__slow); return new Promise(r => setTimeout(r, slow ? 40 : 5)).then(run).then(a, b); }
      };
      return api;
    },
    async rpc(){ return { data: [], error: null }; },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) },
    storage: { from: () => ({}) }
  };
}
const setup = app => runInAppContext(app, `showToast = () => {};
  crmStudents = [{ id: 'st1', full_name: 'فهد <b>', section_id: 'sec1' }, { id: 'st2', full_name: 'سعد', section_id: 'sec1' }];
  crmStudentsOfSection = () => crmStudents; crmSectionLabel = () => 'ش';
  crmSectionById = () => ({ id: 'sec1', grade_level_id: 'g1' }); crmGradeLevels = [{ id: 'g1', name: 'الثاني' }];`);

test('الإذن من النافذة: صف باسم المعلم وحده (الكل = معرّف المعلم)، والنقرة المزدوجة حفظ واحد، ثم إعادة قراءة مصفّاة', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openStudentPortal('sec1')`);
  log.length = 0;
  await runInAppContext(app, `Promise.all([portalSetPerm('all', 'ignored', 'messages', true), portalSetPerm('all', 'ignored', 'messages', true)])`);
  const ups = log.filter(l => l.op === 'upsert');
  assert.equal(ups.length, 1, 'نقرة مزدوجة');
  assert.deepEqual([ups[0].values.teacher_id, ups[0].values.scope, ups[0].values.scope_id, ups[0].values.messages], ['u1', 'all', 'u1', true]);
  assert.equal(ups[0].opts.onConflict, 'teacher_id,scope,scope_id');
  log.filter(l => l.op === 'select' || l.op === 'count').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
  log.length = 0;
  await runInAppContext(app, `portalSetPerm('student', 'st2', 'messages', null)`);
  const s = log.find(l => l.op === 'upsert').values;
  assert.deepEqual([s.scope, s.scope_id, s.messages], ['student', 'st2', null]);
  await runInAppContext(app, `portalSetPerm('evil', 'x', 'messages', true)`);
  await runInAppContext(app, `portalSetPerm('all', 'x', 'password_hash', true)`);
  assert.equal(log.filter(l => l.op === 'upsert').length, 1, 'نطاق أو ميزة غريبة لا تُكتب');
});

test('المحادثة: قراءة مصفّاة بالمعلم والطالب، وتعليم المقروء لرسائل الطالب وحده، والرد باسم المعلم مرة واحدة، والاسم مهرَّب', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log, { student_portal_messages: [{ id: 'm1', student_id: 'st1', sender: 'student', body: '<img src=x onerror=1>', created_at: '2026-12-01T08:00:00Z', read_at: null }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openPortalThread('st1', 'sec1')`);
  const rd = log.find(l => l.op === 'select');
  assert.deepEqual(rd.filters.slice(0, 2), [['teacher_id', 'u1'], ['student_id', 'st1']]);
  const up = log.find(l => l.op === 'update');
  assert.deepEqual(up.filters, [['teacher_id', 'u1'], ['student_id', 'st1'], ['sender', 'student'], ['is:read_at', null]]);
  const html = runInAppContext(app, `document.getElementById('piBody').innerHTML`);
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;img/);
  log.length = 0;
  runInAppContext(app, `document.getElementById('piText').value = '  أهلًا بك  '`);
  await runInAppContext(app, 'Promise.all([piSend(), piSend()])');
  const ins = log.filter(l => l.op === 'insert');
  assert.equal(ins.length, 1, 'نقرة مزدوجة');
  assert.deepEqual(JSON.parse(JSON.stringify(ins[0].values)), { teacher_id: 'u1', student_id: 'st1', sender: 'teacher', body: 'أهلًا بك' });
});

test('سباق: فتح طالب آخر قبل وصول محادثة الأول لا يرسم محادثة الأول', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log, { __slow: 'st1', student_portal_messages: [{ id: 'm1', student_id: 'st1', sender: 'student', body: 'رسالة فهد', created_at: '2026-12-01T08:00:00Z', read_at: 'x' }] }), currentUser: { id: 'u1' } });
  setup(app);
  runInAppContext(app, `piStartModal('sec1')`);
  const first = runInAppContext(app, `piShowThread('st1')`);
  const second = runInAppContext(app, `piShowThread('st2')`);
  await Promise.all([first, second]);
  assert.equal(runInAppContext(app, 'piState.studentId'), 'st2');
  assert.doesNotMatch(runInAppContext(app, `document.getElementById('piBody').innerHTML`), /رسالة فهد/);
});

test('شريط «رسائل جديدة»: عدّ مصفّى بالمعلم ورسائل الطالب غير المقروءة، ويختفي عند الصفر', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log, { student_portal_messages: [{ id: 'm1' }, { id: 'm2' }] }), currentUser: { id: 'u1' } });
  await runInAppContext(app, 'portalInboxBannerRefresh()');
  const c = log.find(l => l.op === 'count');
  assert.deepEqual(c.filters, [['teacher_id', 'u1'], ['sender', 'student'], ['is:read_at', null]]);
  const host = runInAppContext(app, `document.getElementById('spInboxBanner')`);
  assert.match(host.innerHTML, /رسائل جديدة من طلابك/);
  assert.equal(host.style.display, '');
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /id="spInboxBanner"/);
});

/* ============ صفحة الطالب /m ============ */

const M = require('../api/m.js');
const KEY = 'service-key-for-tests';
const ACC = '11111111-2222-4333-8444-555555555555';
const T1 = 'aaaaaaaa-0000-4000-8000-000000000001', S1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const ACCOUNT = { id: ACC, login_id: 'K7Q2X9M4', teacher_id: T1, student_id: S1, session_version: 3, disabled: false };
function fakeSb(o){
  const log = [];
  return { log, client: {
    from(table){
      const q = { table, filters: [] };
      log.push(q);
      const api = { select(){ return api; }, eq(c, v){ q.filters.push([c, v]); return api; },
        async maybeSingle(){ const d = (o.tables || {})[table]; return { data: d === undefined ? null : d, error: null }; } };
      return api;
    },
    async rpc(name, args){ log.push({ rpc: name, args }); const r = (o.rpc || {})[name]; if(r instanceof Error) throw r; return typeof r === 'function' ? r(args) : { data: r || null, error: null }; }
  } };
}
function run(sb, req){
  const res = { headers: {}, statusCode: 0, body: '',
    status(c){ this.statusCode = c; return this; }, setHeader(k, v){ this.headers[k.toLowerCase()] = v; }, send(b){ this.body = b; } };
  const h = M.createHandler({ url: 'https://x.supabase.co', key: KEY, createClient: () => sb.client, limiter: require('../api/s.js').createFailureLimiter({ max: 60 }) });
  return h(Object.assign({ method: 'GET', headers: { host: 'shahid.example' }, query: {} }, req), res).then(() => res);
}
const cookie = () => 'sp=' + M.signSession(M.sessionKey(KEY), ACC, 3, Date.now());
const post = o => ({ method: 'POST', headers: { host: 'shahid.example', cookie: cookie(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
const PAY = { v: 1, student: { name: 'فهد' }, items: [{ name: 'المشاركة', category: 'performance', score: 8, max: 10, pct: 80 }] };
const tables = () => ({ student_portal_accounts: ACCOUNT, profiles: { disabled: false }, student_portal_snapshots: { teacher_id: T1, student_id: S1, payload: PAY, published_at: '2026-12-01T08:00:00Z' } });

test('صفحة الطالب: الرسائل مهرَّبة بفقاعاتها، ونموذج الإرسال حين يسمح المعلم فقط', async () => {
  const inbox = { status: 'ok', features: { messages: true }, messages: [{ sender: 'teacher', body: '<script>x</script>', at: '2026-12-08T17:00:00Z' }, { sender: 'student', body: 'سؤال', at: '2026-12-08T17:05:00Z' }] };
  let sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: inbox } });
  let res = await run(sb, { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.deepEqual(sb.log.find(l => l.rpc).args, { p_account: ACC, p_sv: 3 });
  assert.match(res.body, /رسائلي مع المعلم/);
  assert.doesNotMatch(res.body, /<script>x/);
  assert.match(res.body, /&lt;script&gt;/);
  assert.match(res.body, /name="a" value="msg"/);
  assert.match(res.body, /2026-12-08 20:00/, 'بتوقيت السعودية');
  assert.doesNotMatch(res.body, / style="/, 'CSP');

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: Object.assign({}, inbox, { features: { messages: false } }) } });
  res = await run(sb, { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /الإرسال مغلق حاليًا/);
  assert.doesNotMatch(res.body, /value="msg"/);

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: { status: 'ok', features: { messages: false }, messages: [] } } });
  res = await run(sb, { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.doesNotMatch(res.body, /رسائلي مع المعلم/, 'لا قسم بلا إذن ولا رسائل');

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: new Error('function does not exist') } });
  res = await run(sb, { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /درجاتي بالبنود/, 'تعذّر الرسائل لا يمنع الدرجات');

  const t = tables(); delete t.student_portal_snapshots;
  sb = fakeSb({ tables: t, rpc: { portal_student_inbox: inbox } });
  res = await run(sb, { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /رسائلي مع المعلم/, 'قبل أول نشر: الرسائل تظهر');
});

test('إرسال الطالب: بجلسة فقط، ثم إعادة توجيه (لا إعادة إرسال بالتحديث)، والرفض يُبقي نصه', async () => {
  let sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status: 'ok' } } });
  let res = await run(sb, post({ a: 'msg', t: 'متى الاختبار؟' }));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/m?ok=sent#chat');
  assert.deepEqual(sb.log.find(l => l.rpc).args, { p_account: ACC, p_sv: 3, p_body: 'متى الاختبار؟' });

  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: { status: 'ok', features: { messages: true }, messages: [] } } }), { query: { ok: 'sent' }, headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /وصلت رسالتك لمعلمك/);

  for(const [status, re] of [['off', /الإرسال مغلق/], ['limit', /أرسلت رسائل كثيرة/], ['bad', /اكتب رسالتك/]]){
    sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status }, portal_student_inbox: { status: 'ok', features: { messages: true }, messages: [] } } });
    res = await run(sb, post({ a: 'msg', t: 'نص <b>مسودتي</b>' }));
    assert.match(res.body, re, status);
    assert.match(res.body, /نص &lt;b&gt;مسودتي&lt;\/b&gt;<\/textarea>/, status + ': النص يبقى مهرَّبًا');
  }

  sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status: 'gone' } } });
  res = await run(sb, post({ a: 'msg', t: 'x' }));
  assert.match(res.headers['set-cookie'], /Max-Age=0/);

  sb = fakeSb({ tables: tables() });
  res = await run(sb, { method: 'POST', headers: { host: 'shahid.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=msg&t=x' });
  assert.equal(sb.log.filter(l => l.rpc).length, 0, 'بلا جلسة لا يصل القاعدة');
  assert.match(res.body, /value="login"/);

  sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status: 'ok' } } });
  res = await run(sb, post({ a: 'msg', t: 'ب'.repeat(2000) }));
  assert.equal(res.statusCode, 303, '2000 حرف عربي تمر بحجم الطلب');
});
