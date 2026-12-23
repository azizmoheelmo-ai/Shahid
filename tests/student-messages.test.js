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
  assert.ok(inbox.includes("filter (where m.sender = 'teacher' and m.read_at is null)") && inbox.includes('x.id = any(v_ids)'), 'يعلّم رسائل المعلم التي عُرضت وحدها مقروءة');
  assert.ok(send.includes("interval '1 minute'") && send.includes('x.body = v_body'), 'النقرة المزدوجة لا تكرّر');
  assert.ok(send.includes('chr(8238)') && send.includes('chr(13)'), 'محارف الاتجاه الخفية والسطر CR تُزال');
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

const ST1 = '11111111-0000-4000-8000-0000000000a1', ST2 = '11111111-0000-4000-8000-0000000000a2', SEC = '22222222-0000-4000-8000-000000000001', G1 = '33333333-0000-4000-8000-000000000001';
function msgClient(log, data){
  data = data || {};
  return {
    from(table){
      const f = []; let op = 'select', values = null, opts = null;
      const run = () => { log.push({ table, op, filters: f.slice(), values, opts }); const d = (op === 'select' || op === 'count') ? (data[table] || []).filter(r => f.every(([c, v]) => c.startsWith('in:') ? (r[c.slice(3)] === undefined || v.includes(r[c.slice(3)])) : (c.startsWith('is:') || r[c] === undefined || r[c] === v))) : null; return { data: d, error: null, count: d ? d.length : 0 }; };
      const api = {
        select(c, o){ if(o && o.head) op = 'count'; return api; }, order(){ return api; }, limit(){ return api; },
        eq(c, v){ f.push([c, v]); return api; }, in(c, v){ f.push(['in:' + c, v]); return api; }, is(c, v){ f.push(['is:' + c, v]); return api; },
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
  crmStudents = [{ id: '${ST1}', full_name: 'فهد <b>', section_id: '${SEC}' }, { id: '${ST2}', full_name: 'سعد', section_id: '${SEC}' }];
  crmStudentsOfSection = () => crmStudents; crmSectionLabel = () => 'ش';
  crmSectionById = () => ({ id: '${SEC}', grade_level_id: '${G1}' }); crmGradeLevels = [{ id: '${G1}', name: 'الثاني' }];`);

test('الإذن من النافذة: صف باسم المعلم وحده (الكل = معرّف المعلم)، والنقرة المزدوجة حفظ واحد، ثم إعادة قراءة مصفّاة', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openStudentPortal('${SEC}')`);
  log.length = 0;
  await runInAppContext(app, `Promise.all([portalSetPerm('all', 'ignored', 'messages', true), portalSetPerm('all', 'ignored', 'messages', true)])`);
  const ups = log.filter(l => l.op === 'upsert');
  assert.equal(ups.length, 1, 'نقرة مزدوجة');
  assert.deepEqual([ups[0].values.teacher_id, ups[0].values.scope, ups[0].values.scope_id, ups[0].values.messages], ['u1', 'all', 'u1', true]);
  assert.equal(ups[0].opts.onConflict, 'teacher_id,scope,scope_id');
  log.filter(l => l.op === 'select' || l.op === 'count').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
  log.length = 0;
  await runInAppContext(app, `portalSetPerm('student', '${ST2}', 'messages', null)`);
  const s = log.find(l => l.op === 'upsert').values;
  assert.deepEqual([s.scope, s.scope_id, s.messages], ['student', ST2, null]);
  await runInAppContext(app, `portalSetPerm('evil', 'x', 'messages', true)`);
  await runInAppContext(app, `portalSetPerm('all', 'x', 'password_hash', true)`);
  assert.equal(log.filter(l => l.op === 'upsert').length, 1, 'نطاق أو ميزة غريبة لا تُكتب');
});

test('المحادثة: قراءة مصفّاة بالمعلم والطالب، وتعليم المقروء لرسائل الطالب وحده، والرد باسم المعلم مرة واحدة، والاسم مهرَّب', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log, { student_portal_messages: [{ id: 'm1', student_id: ST1, sender: 'student', body: '<img src=x onerror=1>', created_at: '2026-12-01T08:00:00Z', read_at: null }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openPortalThread('${ST1}', '${SEC}')`);
  const rd = log.find(l => l.op === 'select' && l.table === 'student_portal_messages' && l.filters.some(([c]) => c === 'student_id'));
  assert.deepEqual(rd.filters.slice(0, 2), [['teacher_id', 'u1'], ['student_id', ST1]]);
  assert.equal(runInAppContext(app, `document.getElementById('portalView').style.display`), 'block', 'المحادثة داخل الشاشة لا في نافذة');
  const up = log.find(l => l.op === 'update');
  assert.deepEqual(JSON.parse(JSON.stringify(up.filters)), [['teacher_id', 'u1'], ['student_id', ST1], ['sender', 'student'], ['in:id', ['m1']]], 'المعروضة وحدها');
  const html = runInAppContext(app, `document.getElementById('piBody').innerHTML`);
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;img/);
  log.length = 0;
  runInAppContext(app, `document.getElementById('piText').value = '  أهلًا بك  '`);
  await runInAppContext(app, 'Promise.all([piSend(), piSend()])');
  const ins = log.filter(l => l.op === 'insert');
  assert.equal(ins.length, 1, 'نقرة مزدوجة');
  assert.deepEqual(JSON.parse(JSON.stringify(ins[0].values)), { teacher_id: 'u1', student_id: ST1, sender: 'teacher', body: 'أهلًا بك' });
});

test('سباق: فتح طالب آخر قبل وصول محادثة الأول لا يرسم محادثة الأول', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log, { __slow: ST1, student_portal_messages: [{ id: 'm1', student_id: ST1, sender: 'student', body: 'رسالة فهد', created_at: '2026-12-01T08:00:00Z', read_at: 'x' }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'inbox')`);
  runInAppContext(app, `piStart('${SEC}')`);
  const first = runInAppContext(app, `piShowThread('${ST1}')`);
  const second = runInAppContext(app, `piShowThread('${ST2}')`);
  await Promise.all([first, second]);
  assert.equal(runInAppContext(app, 'piState.studentId'), ST2);
  assert.doesNotMatch(runInAppContext(app, `document.getElementById('piBody').innerHTML`), /رسالة فهد/);
});

test('شريط «اليوم»: يعدّ الرسائل غير المقروءة والحلول المنتظرة و«يريد الحديث» لطلاب الشاشة وحدهم (مصفّاة بالمعلم)، ويفتح الشاشة، ويختفي عند الصفر', async () => {
  const log = [];
  /* m3 لطالب مؤرشف/بلا شعبة: الشاشة لا تعرضه، فلا يُعدّ (وإلا بقي الشريط بلا طريق لمسحه) */
  const app = loadApp({ supabaseClient: msgClient(log, { student_portal_messages: [{ id: 'm1', student_id: ST1 }, { id: 'm2', student_id: ST2 }, { id: 'm3', student_id: 'old' }],
    student_portal_homework_files: [{ id: 'f1', student_id: ST1 }], classroom_followups: [{ id: 'x1', student_id: ST2 }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, 'portalInboxBannerRefresh()');
  const counts = log.filter(l => l.op === 'count');
  const ids = [['in:student_id', [ST1, ST2].sort()]];
  const norm = l => JSON.parse(JSON.stringify(l.filters)).map(([c, v]) => [c, Array.isArray(v) ? v.slice().sort() : v]);
  assert.deepEqual(norm(counts.find(l => l.table === 'student_portal_messages')), [['teacher_id', 'u1'], ['sender', 'student'], ['is:read_at', null]].concat(ids));
  assert.deepEqual(norm(counts.find(l => l.table === 'student_portal_homework_files')), [['teacher_id', 'u1'], ['review_status', 'pending']].concat(ids));
  assert.deepEqual(norm(counts.find(l => l.table === 'classroom_followups')), [['teacher_id', 'u1'], ['status', 'open'], ['is:group_id', null], ['agreement->>mode', 'portal'], ['agreement->>status', 'wants_talk']].concat(ids));
  const host = runInAppContext(app, `document.getElementById('spInboxBanner')`);
  assert.match(host.innerHTML, /صفحات الطلاب: ينتظرك 4/);
  assert.match(host.innerHTML, /رسالتان جديدتان، حل واجب للمراجعة، طالب يريد الحديث معك/);
  assert.match(host.innerHTML, /onclick="showPortalHub\(null, 'inbox'\)"/);
  assert.equal(host.style.display, '');
  const app2 = loadApp({ supabaseClient: msgClient([]), currentUser: { id: 'u1' } });
  setup(app2);
  await runInAppContext(app2, 'portalInboxBannerRefresh()');
  assert.equal(runInAppContext(app2, `document.getElementById('spInboxBanner').style.display`), 'none');
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /id="spInboxBanner"/);
});

test('الرجوع من المحادثة لا يضيّع ردًّا مكتوبًا لم يُرسل: يعود لطالبه وحده', async () => {
  const app = loadApp({ supabaseClient: msgClient([]), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openPortalThread('${ST1}', '${SEC}')`);
  /* الوهمي لا يبني عناصر من innerHTML: نضبط الحقل كما يرسمه piRender */
  runInAppContext(app, `document.getElementById('piText').value = 'رد لم يُرسل'; document.getElementById('piText').dataset.sid = '${ST1}'`);
  await runInAppContext(app, 'phBack()');
  runInAppContext(app, `document.getElementById('piText').value = ''; document.getElementById('piText').dataset.sid = ''`);
  await runInAppContext(app, `phOpenThread('${ST2}')`);
  assert.doesNotMatch(runInAppContext(app, `document.getElementById('piBody').innerHTML`), /رد لم يُرسل/);
  await runInAppContext(app, 'phBack()');
  await runInAppContext(app, `phOpenThread('${ST1}')`);
  assert.match(runInAppContext(app, `document.getElementById('piBody').innerHTML`), /رد لم يُرسل/);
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

/* ===== بعد مراجعة الوكلاء ===== */

test('السلة لا تسترجع رسالة طالب إلا كما حُذفت حرفيًا (شاهد الحذف)، والشاهد بلا قراءة لأحد', () => {
  const restore = SQL.slice(SQL.indexOf('create or replace function public.restore_deleted_item'), SQL.indexOf('revoke execute on function public.restore_deleted_item'));
  assert.match(restore, /if v_tab = 'student_portal_messages' then[\s\S]*student_portal_message_tombstones t[\s\S]*t\.teacher_id = v_item\.teacher_id[\s\S]*portal_message_digest\(r\.student_id, r\.sender, r\.body, r\.created_at\)/);
  assert.ok(restore.indexOf("if v_tab = 'student_portal_messages'") < restore.indexOf("execute format('insert into public.%I"), 'التصفية قبل الإدراج');
  assert.match(BLK, /create trigger trg_portal_message_tombstone before delete on public\.student_portal_messages for each row/);
  assert.match(BLK, /revoke all on public\.student_portal_message_tombstones from anon, authenticated;/);
  assert.doesNotMatch(BLK, /create policy [^\n]* on public\.student_portal_message_tombstones/);
  const app07 = fs.readFileSync(path.join(root, 'app', 'app-07-backup-export.js'), 'utf8');
  assert.ok(app07.includes(restore.trim()), 'مرآة buildSchemaSql لدالة الاسترجاع');
});

test('الرد لا ينتقل لطالب آخر: نص كل محادثة لطالبها، وفشل الإرسال يُبقيه له وحده', async () => {
  const log = [];
  const client = msgClient(log);
  const realFrom = client.from.bind(client);
  client.from = t => { const a = realFrom(t); const ins = a.insert; a.insert = v => { ins(v); a.then = (ok, bad) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(ok, bad); return a; }; return a; };
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openPortalThread('${ST1}', '${SEC}')`);
  runInAppContext(app, `document.getElementById('piText').value = 'رد خاص لفهد'; document.getElementById('piText').dataset.sid = '${ST1}'`);
  await runInAppContext(app, 'piSend()');
  assert.equal(runInAppContext(app, `piState.drafts['${ST1}']`), 'رد خاص لفهد', 'الفشل يُبقي النص لصاحبه');
  runInAppContext(app, `document.getElementById('piText').value = ''; document.getElementById('piText').dataset.sid = ''`);
  await runInAppContext(app, `piShowThread('${ST2}')`);
  assert.equal(runInAppContext(app, `piState.drafts['${ST2}'] || ''`), '', 'لا ينتقل لطالب آخر');
  assert.doesNotMatch(runInAppContext(app, `document.getElementById('piBody').innerHTML`), /رد خاص لفهد/);
});

test('الرموز الجديدة لا تضيع: المحادثة تُفتح داخل الشاشة والرجوع يُبقي الرموز؛ والمعرّف غير UUID لا يدخل onclick', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openStudentPortal('${SEC}')`);
  runInAppContext(app, `spState.issued.set('${ST1}', { login: 'K7Q2X9M4', code: '123456', exp: '2099-01-01T00:00:00Z' }); spState.accounts.set('${ST1}', { student_id: '${ST1}', login_id: 'K7Q2X9M4' }); phSetTab('students'); spToggleRow('${ST1}');`);
  const html = runInAppContext(app, `document.getElementById('spBody').innerHTML`);
  assert.match(html, new RegExp(`class="tlx-btn is-navy sp-main sp-chat"\\s+onclick="phOpenThread\\('${ST1}'\\)"`), 'المحادثة متاحة مع وجود رموز');
  await runInAppContext(app, `phOpenThread('${ST1}')`);
  assert.equal(runInAppContext(app, `document.getElementById('spBody').style.display`), 'none');
  assert.equal(runInAppContext(app, `document.getElementById('piBody').style.display`), 'block');
  await runInAppContext(app, 'phBack()');
  assert.equal(runInAppContext(app, `spState.issued.get('${ST1}').code`), '123456', 'الرموز باقية بعد المحادثة');
  assert.equal(runInAppContext(app, 'piState'), null);
  assert.equal(runInAppContext(app, `document.getElementById('spBody').style.display`), 'block');
  assert.equal(runInAppContext(app, `piSeg('student', "x');alert(1);//", null, 'مثل', false)`), '');
});

test('/m: إرسال الطالب من صفحته نفسها يُقبل حتى لو أخفى المتصفح المصدر (Origin: null)', async () => {
  /* خلل حقيقي (2026-12-23): سياسة no-referrer تجعل كل متصفح يرسل Origin: null مع نموذج الصفحة نفسها، فرُفضت كل
     رسائل الطلاب وواجباتهم بـ«غير مسموح — أرسل من صفحتك نفسها» */
  const sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status: 'ok' } } });
  const p = post({ a: 'msg', t: 'السلام عليكم' }); p.headers.origin = 'null'; p.headers['sec-fetch-site'] = 'same-origin';
  const res = await run(sb, p);
  assert.equal(res.statusCode, 303);
  assert.equal(sb.log.filter(l => l.rpc === 'portal_send_message').length, 1);
  /* المتصفحات القديمة بلا Sec-Fetch-Site: السياسة تجعلها ترسل المصدر الصحيح */
  const page = await run(fakeSb({ tables: tables() }), { method: 'GET', headers: { host: 'shahid.example', cookie: cookie() } });
  assert.equal(page.headers['referrer-policy'], 'same-origin');
  assert.doesNotMatch(page.body, /name="referrer" content="no-referrer"/);
  /* والحماية باقية */
  assert.equal(M.crossSite({ headers: { host: 'a.example', origin: 'null' } }), true);
  assert.equal(M.crossSite({ headers: { host: 'a.example', origin: 'null', 'sec-fetch-site': 'cross-site' } }), true);
  assert.equal(M.crossSite({ headers: { host: 'a.example', origin: 'null', 'sec-fetch-site': 'same-site' } }), true);
});

test('/m: أوامر الجلسة من موقع آخر تُرفض، وHEAD لا يعلّم الرسائل مقروءة، ونتيجة الإرسال داخل قسم الرسائل', async () => {
  assert.equal(M.crossSite({ headers: { host: 'a.example', origin: 'https://evil.example' } }), true);
  assert.equal(M.crossSite({ headers: { host: 'a.example', origin: 'https://a.example' } }), false);
  assert.equal(M.crossSite({ headers: { host: 'a.example', 'sec-fetch-site': 'cross-site' } }), true);
  assert.equal(M.crossSite({ headers: { host: 'a.example' } }), false, 'بلا ترويسات (متصفح قديم): يُقبل وتحميه SameSite');
  let sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status: 'ok' } } });
  const p = post({ a: 'msg', t: 'x' }); p.headers.origin = 'https://evil.example';
  let res = await run(sb, p);
  assert.equal(res.statusCode, 403);
  assert.equal(sb.log.filter(l => l.rpc).length, 0);

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: { status: 'ok', features: { messages: true }, messages: [] } } });
  await run(sb, { method: 'HEAD', headers: { host: 'shahid.example', cookie: cookie() } });
  assert.equal(sb.log.filter(l => l.rpc === 'portal_student_inbox').length, 0);

  sb = fakeSb({ tables: tables(), rpc: { portal_send_message: { status: 'off' }, portal_student_inbox: { status: 'ok', features: { messages: true }, messages: [] } } });
  res = await run(sb, post({ a: 'msg', t: 'سطر\r\nثانٍ‮مقلوب' }));
  assert.equal(sb.log.find(l => l.rpc === 'portal_send_message').args.p_body, 'سطر\nثانٍمقلوب', 'CRLF ومحارف الاتجاه');
  const chat = res.body.slice(res.body.indexOf('id="chat"'));
  assert.match(chat, /الإرسال مغلق حاليًا/, 'الرسالة داخل قسم الرسائل');
  assert.doesNotMatch(res.body, /للاطلاع فقط/);
});

/* ============ المرحلة 2-ب: اتفاق المتابعة من صفحة الطالب ============ */

const FU1 = 'cccccccc-0000-4000-8000-000000000001';
const fuInbox = (ag, extra) => Object.assign({ status: 'ok', features: { messages: false, followup: true }, messages: [],
  followups: [{ id: FU1, reason_type: 'absence', reason_text: 'سرّ المعلم <b>', focus: null, review_date: '2026-12-15', agreement: ag || null }] }, extra || {});

test('مكتبة الاتفاق في /m مرآة حرفية لمكتبة app-48 (النص يُؤخذ من هنا لا من الطلب)', () => {
  const app = loadApp({});
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(FA_LIBRARY)')), JSON.parse(JSON.stringify(M.FA_LIBRARY)));
  assert.equal(runInAppContext(app, 'FA_NO_SUPPORT'), M.FA_NO_SUPPORT);
});

test('القاعدة: الاتفاق بجلسته وإذنه، لمتابعته الفردية المفتوحة، ولا يكتب فوق «اتفقنا»؛ والصندوق لا يرسل نص السبب', () => {
  const fn = fnDef('portal_followup_agree');
  assert.match(fn, /portal_session_account\(p_account, p_sv\)/);
  assert.match(fn, /->>'followup'\)::boolean, false\)/);
  assert.match(fn, /x\.teacher_id = a\.teacher_id and x\.student_id = a\.student_id and x\.status = 'open' and x\.group_id is null\s+for update/);
  assert.match(fn, /f\.agreement->>'status' = 'agreed' then return jsonb_build_object\('status', 'done'\)/);
  assert.match(fn, /'mode', 'portal'/);
  assert.match(BLK, /revoke execute on function public\.portal_followup_agree\(uuid, integer, uuid, text, text, text\) from public, anon, authenticated;\s+grant execute on function public\.portal_followup_agree\(uuid, integer, uuid, text, text, text\) to service_role;/);
  const ib = fnDef('portal_student_inbox');
  assert.match(ib, /if coalesce\(\(v_flags->>'followup'\)::boolean, false\) then/);
  assert.doesNotMatch(ib.replace(/--[^\n]*/g, ''), /reason_text/, 'ملاحظة المعلم الخاصة لا تخرج للطالب');
});

test('صفحة الطالب: قسم الاتفاق بإذن المتابعة فقط، بعنوان عام لا بنص المعلم، وخيارات مكتبة نوعها', async () => {
  let res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox() } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /متابعة الحضور/);
  assert.doesNotMatch(res.body, /سرّ المعلم/);
  assert.match(res.body, /name="a" value="agree"/);
  assert.match(res.body, new RegExp(M.FA_LIBRARY.absence.commitments[0]));
  assert.doesNotMatch(res.body, / style="/, 'CSP');

  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(null, { features: { followup: false } }) } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.doesNotMatch(res.body, /value="agree"/, 'بلا إذن لا قسم ولو أرسلت القاعدة متابعات');

  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox({ status: 'agreed', commitment: '<i>x</i>', support: 'y' }) } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /أنا:<\/b> &lt;i&gt;x/);
  assert.match(res.body, /id="agree"[\s\S]*اتفاقي مع معلمي/, 'المتفق عليه آخر الصفحة برابط #agree');
  assert.doesNotMatch(res.body, /value="agree"/, 'المتفق عليه يُعرض ولا يُعاد');
});

test('موافقة الطالب: النص من المكتبة برقم الخيار، «أوافق» يتطلب الاختيارين، ثم إعادة توجيه؛ ومن موقع آخر مرفوض', async () => {
  const L = M.FA_LIBRARY.absence;
  let sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(), portal_followup_agree: { status: 'ok' } } });
  let res = await run(sb, post({ a: 'agree', f: FU1, k: 'absence', st: 'agreed', c: '1', s: '0' }));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/m?ok=agreed#agree');
  assert.deepEqual(sb.log.find(l => l.rpc === 'portal_followup_agree').args,
    { p_account: ACC, p_sv: 3, p_followup: FU1, p_status: 'agreed', p_commitment: L.commitments[1], p_support: L.supports[0] });

  for(const bad of [{ c: '1' }, { c: '9', s: '0' }, { c: 'نص حر', s: '0' }, { c: '-1', s: '0' }]){
    sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(), portal_followup_agree: { status: 'ok' } } });
    res = await run(sb, post(Object.assign({ a: 'agree', f: FU1, k: 'absence', st: 'agreed' }, bad)));
    assert.equal(sb.log.filter(l => l.rpc === 'portal_followup_agree').length, 0, JSON.stringify(bad));
  }

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(), portal_followup_agree: { status: 'ok' } } });
  res = await run(sb, post({ a: 'agree', f: FU1, k: 'absence', st: 'wants_talk' }));
  assert.equal(res.headers.location, '/m?ok=talk#agree');
  assert.equal(sb.log.find(l => l.rpc === 'portal_followup_agree').args.p_commitment, '');

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(), portal_followup_agree: { status: 'ok' } } });
  res = await run(sb, post({ a: 'agree', f: 'dddddddd-0000-4000-8000-000000000009', st: 'wants_talk' }));
  assert.equal(sb.log.filter(l => l.rpc === 'portal_followup_agree').length, 0, 'متابعة ليست في صندوقه');

  for(const [status, re] of [['done', /متفق عليها مسبقًا/], ['closed', /لم تعد مفتوحة/], ['off', /لم تعد مفتوحة/]]){
    sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(), portal_followup_agree: { status } } });
    res = await run(sb, post({ a: 'agree', f: FU1, k: 'absence', st: 'wants_talk' }));
    assert.equal(res.statusCode, 200, status);
    assert.match(res.body, re);
  }

  sb = fakeSb({ tables: tables(), rpc: { portal_student_inbox: fuInbox(), portal_followup_agree: { status: 'ok' } } });
  res = await run(sb, post({ a: 'agree', f: FU1, k: 'behavior', st: 'agreed', c: '0', s: '0' }));
  assert.equal(sb.log.filter(l => l.rpc === 'portal_followup_agree').length, 0, 'تغيّر نوع المتابعة بعد عرض الخيارات: لا يُحفظ نص لم يره');
  assert.match(res.body, /عدّل معلمك هذه المتابعة/);

  sb = fakeSb({ tables: tables(), rpc: { portal_followup_agree: { status: 'ok' } } });
  const req = post({ a: 'agree', f: FU1, k: 'absence', st: 'wants_talk' });
  req.headers['sec-fetch-site'] = 'cross-site';
  res = await run(sb, req);
  assert.equal(res.statusCode, 403);
  assert.equal(sb.log.filter(l => l.rpc).length, 0);
});

test('إذن الاتفاق لطالب بعينه من «أذوناته»: شريط لكل ميزة، وصف الإذن بالميزة الصحيحة', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openPortalThread('${ST1}', '${SEC}')`);
  runInAppContext(app, `piSetTab('perm')`);
  const html = runInAppContext(app, `document.getElementById('piBody').innerHTML`);
  assert.match(html, /الموافقة على اتفاق المتابعة/);
  assert.equal((html.match(/'followup', /g) || []).length, 3, 'مسموح/ممنوع/مثل الشعبة');
  assert.match(html, new RegExp(`portalSetPerm\\('student', '${ST1}', 'followup', null\\)`));
  log.length = 0;
  await runInAppContext(app, `portalSetPerm('student', '${ST1}', 'followup', true)`);
  const up = log.find(l => l.op === 'upsert').values;
  assert.deepEqual([up.scope, up.scope_id, up.followup, up.messages], ['student', ST1, true, undefined], 'لا يمسّ إذن الرسائل');
  assert.equal(runInAppContext(app, `piSeg('student', '${ST1}', null, 'مثل', false, 'password_hash')`), '');
});

test('ملخص الاتفاق عند المعلم يبيّن أنه من صفحة الطالب', () => {
  const app = loadApp({});
  assert.match(runInAppContext(app, `faSummaryLine({ status: 'agreed', mode: 'portal', commitment: 'أ', support: 'ب' })`), /\(من صفحته\)$/);
  assert.doesNotMatch(runInAppContext(app, `faSummaryLine({ status: 'agreed', mode: 'in_person', commitment: 'أ', support: 'ب' })`), /من صفحته/);
});

test('بعد المراجعة (ب): المعلم يرى في سطر الطالب أنه اتفق من صفحته، والاستثناء يسمّي ميزته؛ و«أتحدث أولًا» لا يمحو ميله السابق', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: msgClient(log, { classroom_followups: [{ student_id: ST1, status: 'open', agreement: { mode: 'portal', status: 'agreed' } }, { student_id: ST2, status: 'open', agreement: { mode: 'in_person', status: 'agreed' } }],
    student_portal_permissions: [{ id: 'p1', teacher_id: 'u1', scope: 'student', scope_id: ST1, followup: true, messages: null }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openStudentPortal('${SEC}')`);
  const fq = log.find(l => l.table === 'classroom_followups');
  assert.ok(fq.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), 'مصفّى بالمعلم');
  const r1 = runInAppContext(app, `portalStudentInteractHtml(spState, crmStudents[0])`);
  assert.match(r1, /اتفق من صفحته/);
  assert.match(r1, /استثناء: الاتفاق/);
  assert.doesNotMatch(runInAppContext(app, `portalStudentInteractHtml(spState, crmStudents[1])`), /اتفق من صفحته/, 'الاتفاق وجهًا لوجه لا يُعلَّم');
  assert.match(fnDef('portal_followup_agree'), /coalesce\(nullif\(p_commitment, ''\), case when p_status = 'wants_talk' then f\.agreement->>'commitment' end\)/);
});

test('صفحة الطالب (ب): «أوافق» لا يُرسل بلا اختيار (required) و«أتحدث أولًا» يتجاوزه، والمراجعة بتاريخ عربي، وميله السابق مختار', () => {
  const box = M.normalizeInbox(fuInbox({ status: 'wants_talk', commitment: M.FA_LIBRARY.absence.commitments[1], support: null }));
  const h = M.agreeHtml(box, null, null, 'pending');
  assert.equal((h.match(/ required/g) || []).length, 2);
  assert.match(h, /value="wants_talk" class="lite" formnovalidate/);
  assert.match(h, /نراجع معًا يوم الثلاثاء/);
  assert.match(h, /value="1" checked/);
  assert.match(h, /name="k" value="absence"/);
});

/* ============ المرحلة 2-ب: التقييم الذاتي ============ */

test('التقييم الذاتي: البنود والمقياس مرآة واحدة في /m وapp-60 ومفاتيح القاعدة', () => {
  const app = loadApp({});
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(SA_ITEMS)')), JSON.parse(JSON.stringify(M.SA_ITEMS)));
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(SA_SCALES)')), JSON.parse(JSON.stringify(M.SA_SCALES)));
  const keys = /v_keys text\[\] := array\[([^\]]*)\]/.exec(fnDef('portal_self_assess'))[1].match(/'([a-z_]+)'/g).map(x => x.slice(1, -1));
  assert.deepEqual(keys, M.SA_ITEMS.map(i => i.key));
  const mcp = fs.readFileSync(path.join(root, 'api', 'mcp.js'), 'utf8');
  M.SA_ITEMS.forEach(i => assert.ok(mcp.includes(`${i.key}: '${i.text}'`), 'الموصل: ' + i.key));
});

test('التقييم الذاتي في القاعدة: المعلم يقرأ فقط، والطالب يكتب بدالة الخادم بجلسته وإذنه، صف لكل أسبوع؛ والنسخ والتعطيل والسلة', () => {
  assert.match(BLK, /create policy "self assess: owner read" on public\.student_portal_self_assessments for select using \(auth\.uid\(\) = teacher_id\);/);
  assert.match(BLK, /revoke all on public\.student_portal_self_assessments from anon, authenticated;\s+grant select on public\.student_portal_self_assessments to authenticated;/);
  assert.doesNotMatch(BLK, /on public\.student_portal_self_assessments for (insert|update|delete|all)/);
  assert.match(BLK, /unique \(teacher_id, student_id, week_start\)/);
  const fn = fnDef('portal_self_assess');
  assert.match(fn, /portal_session_account\(p_account, p_sv\)/);
  assert.match(fn, /->>'self_assess'\)::boolean, false\)/);
  assert.match(fn, /not in \('1', '2', '3', '4'\)/);
  assert.match(fn, /where not \(k = any\(v_keys\)\)/, 'لا مفاتيح زائدة');
  assert.match(fn, /on conflict \(teacher_id, student_id, week_start\) do update/);
  assert.match(BLK, /revoke execute on function public\.portal_self_assess\(uuid, integer, jsonb, text\) from public, anon, authenticated;\s+grant execute on function public\.portal_self_assess\(uuid, integer, jsonb, text\) to service_role;/);
  assert.match(fnDef('portal_student_inbox'), /if coalesce\(\(v_flags->>'self_assess'\)::boolean, false\) then/);
  const t = 'student_portal_self_assessments';
  const dis = SQL.slice(SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'));
  assert.match(dis.slice(0, dis.indexOf('end loop')), new RegExp(`'${t}'`));
  assert.match(/function public\.admin_backup_tables\(\)[\s\S]*?\]::text\[\]/.exec(SQL)[0], new RegExp(`'${t}'`));
  const full = fs.readFileSync(path.join(root, 'app', 'app-07-backup-export.js'), 'utf8');
  assert.match(full, new RegExp(`const tables = \\[[^\\]]*'${t}'`));
  assert.match(full, new RegExp(`${t}\\.csv`));
  assert.match(fs.readFileSync(path.join(root, 'app', 'app-08-admin.js'), 'utf8'), new RegExp(`sb\\.from\\('${t}'\\)\\.select\\('\\*'\\)\\.eq\\('teacher_id', uid\\)`));
  assert.match(fs.readFileSync(path.join(root, 'app', 'app-32-trash.js'), 'utf8'), new RegExp(`trashRowsRubric\\('${t}', f\\)[\\s\\S]*\\{ t: '${t}', rows: portalSelf \\}`));
  const restore = SQL.slice(SQL.indexOf('create or replace function public.restore_deleted_item'), SQL.indexOf('revoke execute on function public.restore_deleted_item'));
  assert.match(/v_allowed text\[\] := array\[[\s\S]*?\];/.exec(restore)[0], new RegExp(`'${t}'`));
  assert.match(restore, /if v_tab = 'student_portal_self_assessments' then[\s\S]*t\.digest = public\.portal_self_digest\(r\.student_id, r\.week_start, r\.answers, r\.note, r\.updated_at\)/, 'لا يُسترجع تقييم إلا كما حُذف');
  assert.match(BLK, /create trigger trg_portal_self_tombstone before delete on public\.student_portal_self_assessments for each row/);
});

const fullSelf = { c_attend: '4', c_hw: '3', c_part: '2', c_rules: '4', u_lessons: '3', u_alone: '1', u_test: '2' };
test('صفحة الطالب: نموذج التقييم بإذنه فقط، كل بند required، ويمتلئ بتقييم هذا الأسبوع؛ والإرسال بالأرقام فقط ثم إعادة توجيه', async () => {
  const base = { status: 'ok', features: { self_assess: true }, messages: [] };
  let res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: base } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /قيّم نفسك هذا الأسبوع/);
  assert.equal((res.body.match(/type="radio" name="c_attend"/g) || []).length, 4);
  assert.equal((res.body.match(/ required/g) || []).length >= 7, true);
  assert.doesNotMatch(res.body, / style="/, 'CSP');
  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: Object.assign({}, base, { features: { self_assess: false } }) } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.doesNotMatch(res.body, /value="self"/);
  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_inbox: Object.assign({}, base, { self: { answers: { c_attend: 2 }, note: '<i>الكسور</i>', at: '2026-12-08T10:00:00Z' } }) } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /name="c_attend" value="2" checked/);
  assert.match(res.body, /&lt;i&gt;الكسور/);
  assert.match(res.body, /حفظ التعديل/);

  let sb = fakeSb({ tables: tables(), rpc: { portal_self_assess: { status: 'ok' } } });
  res = await run(sb, post(Object.assign({ a: 'self', n: ' الكسور‮ ', evil: '9' }, fullSelf)));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/m?ok=self#self');
  assert.deepEqual(sb.log.find(l => l.rpc).args, { p_account: ACC, p_sv: 3, p_answers: { c_attend: 4, c_hw: 3, c_part: 2, c_rules: 4, u_lessons: 3, u_alone: 1, u_test: 2 }, p_note: 'الكسور' });

  sb = fakeSb({ tables: tables(), rpc: { portal_self_assess: { status: 'ok' }, portal_student_inbox: base } });
  res = await run(sb, post(Object.assign({}, fullSelf, { a: 'self', u_test: '5' })));
  assert.equal(sb.log.filter(l => l.rpc === 'portal_self_assess').length, 0, 'قيمة خارج 1..4');
  assert.match(res.body, /اختر إجابة لكل بند/);
  assert.match(res.body, /name="c_hw" value="3" checked/, 'ما اختاره لا يضيع');

  sb = fakeSb({ tables: tables(), rpc: { portal_self_assess: { status: 'off' }, portal_student_inbox: base } });
  res = await run(sb, post(Object.assign({ a: 'self' }, fullSelf)));
  assert.match(res.body, /مغلق حاليًا/);

  const req = post(Object.assign({ a: 'self' }, fullSelf)); req.headers['sec-fetch-site'] = 'cross-site';
  sb = fakeSb({ tables: tables() });
  assert.equal((await run(sb, req)).statusCode, 403);
  assert.equal(sb.log.filter(l => l.rpc).length, 0);
});

test('المعلم: «قيّم نفسه» في سطر الطالب لهذا الأسبوع، وتقييمه مهرَّبًا في محادثته؛ والاستعلامات مصفّاة بالمعلم والطالب', async () => {
  const log = [];
  const week = runInAppContext(loadApp({}), 'piWeekStart()');
  const app = loadApp({ supabaseClient: msgClient(log, { student_portal_self_assessments: [{ student_id: ST1, week_start: week, answers: { c_attend: 4, c_hw: 1, c_part: 3, c_rules: 4, u_lessons: 2, u_alone: 2, u_test: 3 }, note: '<img src=x onerror=1>', updated_at: '2026-12-08T10:00:00Z' }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openStudentPortal('${SEC}')`);
  assert.match(runInAppContext(app, `portalStudentInteractHtml(spState, crmStudents[0])`), /قيّم نفسه/);
  log.length = 0;
  await runInAppContext(app, `openPortalThread('${ST1}', '${SEC}')`);
  const q = log.find(l => l.table === 'student_portal_self_assessments');
  assert.ok(q.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1') && q.filters.some(([c, v]) => c === 'student_id' && v === ST1));
  runInAppContext(app, `piSetTab('self')`);
  const html = runInAppContext(app, `document.getElementById('piBody').innerHTML`);
  assert.match(html, /تقييمه لنفسه/);
  assert.match(html, /التزام 3 من 4 · فهم 2\.3 من 4/);
  assert.doesNotMatch(html, /<img src=x/);
  const perms = log.filter(l => l.table === 'student_portal_permissions');
  assert.ok(perms.length, 'الأذونات تُقرأ');
});

test('قراءة الأذونات في النافذة والمحادثة تجلب كل الميزات (لا يظهر إذن الاتفاق أو التقييم «مثل الأعلى» خطأً)', () => {
  const src = fs.readFileSync(path.join(root, 'app', 'app-60-student-messages.js'), 'utf8');
  const sels = src.match(/from\('student_portal_permissions'\)\.select\('[^']*'\)/g);
  assert.ok(sels.length >= 3);
  sels.forEach(x => ['messages', 'self_assess', 'followup', 'homework'].forEach(f => assert.ok(x.includes(f), x + ' ← ' + f)));
});

test('بعد مراجعة التقييم الذاتي: خيارات تناسب كل بند، والبند الناقص يُعلَّم، والمقيَّم يُطوى بملخص؛ والمعلم يرى «فهمه ضعيف» و«يطلب إعادة شرح»', () => {
  const alone = M.SA_ITEMS.find(i => i.key === 'u_alone');
  assert.deepEqual(alone.opts, ['لا أقدر', 'بمساعدة كثيرة', 'بمساعدة قليلة', 'وحدي تمامًا']);
  const box = M.normalizeInbox({ status: 'ok', features: { self_assess: true }, messages: [] });
  let h = M.selfHtml(box, null, { answers: { c_attend: 2 }, note: '' });
  assert.match(h, /أحضر الحصة في موعدها<\/legend>/, 'المختار لا يُعلَّم');
  assert.match(h, /class="sa miss"><legend>أسلّم واجباتي في وقتها — لم تختر/);
  assert.match(h, /وحدي تمامًا/);
  const done = M.normalizeInbox({ status: 'ok', features: { self_assess: true }, messages: [], self: { answers: { c_attend: 4, c_hw: 4, c_part: 2, c_rules: 2, u_lessons: 1, u_alone: 2, u_test: 3 }, note: '' } });
  h = M.selfHtml(done);
  assert.match(h, /التزامي <bdi dir="ltr">3 من 4<\/bdi> · فهمي <bdi dir="ltr">2 من 4<\/bdi>/);
  assert.match(h, /<details class="sa-ed"><summary>عدّل تقييمي/);
  const app = loadApp({});
  assert.equal(runInAppContext(app, `saStruggling({ u_lessons: 3, u_alone: 1, u_test: 4 })`), true, 'بند فهم بـ1');
  assert.equal(runInAppContext(app, `saStruggling({ u_lessons: 3, u_alone: 3, u_test: 2 })`), false);
  assert.match(runInAppContext(app, `piSelfPills({ answers: { u_lessons: 2, u_alone: 2, u_test: 2 }, note: 'الكسور' })`), /فهمه ضعيف هذا الأسبوع[\s\S]*يطلب إعادة شرح/);
  assert.match(runInAppContext(app, `saHistoryHtml([{ week_start: '2026-12-06', answers: { c_attend: 4 } }])`), /<span class="tlx-pill ">—<\/span>/, 'بند بلا إجابة لا يُلوَّن');
  assert.equal(runInAppContext(app, `piWeekStart(new Date('2026-12-12T21:30:00Z'))`), '2026-12-13', 'الأحد بتوقيت الرياض ولو كان الجهاز على UTC');
});

/* ============ المرحلة 2-ج: الواجبات ============ */

test('الواجبات في القاعدة: المعلم يقرأ ويراجع ولا يُنشئ، المسار داخل مجلده وطالبه، والدوال للخادم وحده؛ والحاوية خاصة ومستبعدة من staging', () => {
  assert.match(BLK, /revoke all on public\.student_portal_homework_files from anon, authenticated;\s+grant select on public\.student_portal_homework_files to authenticated;\s+grant update \(review_status, feedback, reviewed_at\) on public\.student_portal_homework_files to authenticated;/);
  assert.doesNotMatch(BLK, /on public\.student_portal_homework_files for (insert|delete|all)/);
  assert.match(BLK, /split_part\(object_path, '\/', 1\) = teacher_id::text and split_part\(object_path, '\/', 2\) = student_id::text/);
  for(const fn of ['portal_student_homework(uuid, integer)', 'portal_homework_begin(uuid, integer, uuid, text, integer)', 'portal_homework_attach(uuid, integer, uuid, text, text, integer, text)', 'portal_homework_orphans_due(integer)', 'portal_homework_orphans_done(text[])']){
    assert.match(BLK, new RegExp(`revoke execute on function public\\.${fn.replace(/[()[\]]/g, '\\$&')} from public, anon, authenticated;\\s+grant execute on function public\\.${fn.replace(/[()[\]]/g, '\\$&')} to service_role;`), fn);
  }
  const check = fnDef('portal_homework_check');
  assert.match(check, /->>'homework'\)::boolean, false\)/);
  assert.match(check, /h\.section_id = s\.section_id/);
  assert.match(check, />= 3[\s\S]*>= 15/);
  assert.match(BLK, /revoke execute on function public\.portal_homework_check\(public\.student_portal_accounts, uuid, text, integer\) from public, anon, authenticated;/);
  assert.doesNotMatch(BLK, /grant execute on function public\.portal_homework_check/);
  assert.match(fnDef('portal_homework_begin'), /insert into public\.student_portal_homework_orphans \(object_path, teacher_id\) values \(v_path, a\.teacher_id\)/, 'المسار معلّق حتى يُسجَّل');
  const attach = fnDef('portal_homework_attach');
  assert.match(attach, /for update;\s+v_st := public\.portal_homework_check/);
  assert.match(attach, /not exists \(select 1 from public\.student_portal_homework_orphans o where o\.object_path = p_path/, 'مسار لم يُحجز لا يُسجَّل');
  assert.match(attach, /delete from public\.student_portal_homework_orphans o where o\.object_path = p_path;/);
  assert.match(attach, /split_part\(p_path, '\/', 1\) <> a\.teacher_id::text/);
  assert.match(BLK, /insert into storage\.buckets \(id, name, public, file_size_limit, allowed_mime_types\) values \('portal-homework', 'portal-homework', false,/);
  assert.match(BLK, /create policy "portal homework: teacher reads own folder" on storage\.objects for select to authenticated using \(bucket_id = 'portal-homework' and \(storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text\);/);
  assert.doesNotMatch(BLK, /on storage\.objects for (insert|update|delete)[^;]*portal-homework/, 'لا رفع من المتصفح');
  const stg = runInAppContext(loadApp({}), `buildSchemaSql('staging')`);
  assert.doesNotMatch(stg, /portal-homework/, 'staging لا يمسّ التخزين المشترك');
  assert.match(stg, /create table if not exists staging\.student_portal_homework_files/);
  const restore = SQL.slice(SQL.indexOf('create or replace function public.restore_deleted_item'), SQL.indexOf('revoke execute on function public.restore_deleted_item'));
  assert.match(restore, /if v_tab = 'student_portal_homework_files' then[\s\S]*portal_hw_digest\(r\.student_id, r\.homework_id, r\.object_path, r\.note, r\.created_at\)[\s\S]*delete from public\.student_portal_homework_orphans/);
  const t = 'student_portal_homework_files';
  const dis = SQL.slice(SQL.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها'));
  assert.match(dis.slice(0, dis.indexOf('end loop')), new RegExp(`'${t}'`));
  assert.match(/function public\.admin_backup_tables\(\)[\s\S]*?\]::text\[\]/.exec(SQL)[0], new RegExp(`'${t}'`));
  assert.match(fs.readFileSync(path.join(root, 'app', 'app-08-admin.js'), 'utf8'), new RegExp(`sb\\.from\\('${t}'\\)\\.select\\('\\*'\\)\\.eq\\('teacher_id', uid\\)`));
  const trash = fs.readFileSync(path.join(root, 'app', 'app-32-trash.js'), 'utf8');
  assert.match(trash, /trashRowsRubric\('student_portal_homework_files', f\)/, 'مع الطالب');
  assert.match(trash, /trashRowsRubric\('student_portal_homework_files', \[\['eq', 'teacher_id', ownerId\], \['eq', 'homework_id', hwId\]\]\)/, 'مع الواجب');
});

const HW1 = 'dddddddd-0000-4000-8000-000000000001';
const seg = (mk, body) => { const b = Buffer.from(body); const h = Buffer.from([0xFF, mk, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); };
const JPG_RAW = Buffer.concat([Buffer.from([0xFF, 0xD8]), seg(0xE0, 'JFIF\0' + 'x'.repeat(9)), seg(0xE1, 'Exif\0\0GPS-24.7136,46.6753'), seg(0xDB, 'q'.repeat(10)), Buffer.from([0xFF, 0xDA, 0, 4, 1, 2]), Buffer.alloc(30, 7), Buffer.from([0xFF, 0xD9])]);
const JPG = M.stripImageMeta(JPG_RAW, 'image/jpeg');
function mpReq(fields, file, extraHeaders){
  const b = 'BoUnDaRy42';
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  if(file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="f"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from('\r\n'));
  parts.push(Buffer.from(`--${b}--\r\n`));
  const body = Buffer.concat(parts);
  return { method: 'POST', body, headers: Object.assign({ host: 'shahid.example', cookie: cookie(), 'content-type': 'multipart/form-data; boundary=' + b, 'content-length': String(body.length) }, extraHeaders || {}) };
}
function hwSb(rpc){
  const sb = fakeSb({ tables: tables(), rpc });
  sb.uploads = []; sb.removed = [];
  sb.client.storage = { from: bucket => ({
    upload: async (p, data, o) => { sb.uploads.push({ bucket, p, size: data.length, type: o.contentType, upsert: o.upsert }); return { data: {}, error: null }; },
    remove: async ps => { sb.removed.push(...ps); return { data: [], error: null }; } }) };
  return sb;
}
const PATH = `${T1}/${S1}/eeeeeeee-0000-4000-8000-000000000001.jpg`;

test('رفع الواجب: إذن ومسار من القاعدة ← رفع للحاوية الخاصة بنوعه الحقيقي ← تسجيل ← إعادة توجيه؛ وفشل التسجيل يمسح الملف', async () => {
  let sb = hwSb({ portal_homework_begin: { status: 'ok', path: PATH }, portal_homework_attach: { status: 'ok' }, portal_homework_orphans_due: ['old/x.jpg'] });
  let res = await run(sb, mpReq({ a: 'hw', h: HW1, n: 'حلي‮' }, { name: 'x.png', type: 'image/png', data: JPG_RAW }));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, `/m?ok=hw&h=${HW1}#hw-${HW1}`);
  assert.ok(JPG.length < JPG_RAW.length && !JPG.includes(Buffer.from('GPS')), 'موقع الصورة يُزال قبل الحفظ');
  assert.deepEqual(sb.log.find(l => l.rpc === 'portal_homework_begin').args, { p_account: ACC, p_sv: 3, p_homework: HW1, p_mime: 'image/jpeg', p_size: JPG.length });
  assert.deepEqual(sb.uploads, [{ bucket: 'portal-homework', p: PATH, size: JPG.length, type: 'image/jpeg', upsert: false }]);
  assert.equal(sb.log.find(l => l.rpc === 'portal_homework_attach').args.p_note, 'حلي');
  assert.deepEqual(sb.removed, ['old/x.jpg'], 'تنظيف ما انتهت مدته');
  assert.ok(sb.log.find(l => l.rpc === 'portal_homework_orphans_done'));

  sb = hwSb({ portal_homework_begin: { status: 'ok', path: PATH }, portal_homework_attach: { status: 'limit' }, portal_student_inbox: { status: 'ok', features: {}, messages: [] } });
  res = await run(sb, mpReq({ a: 'hw', h: HW1 }, { name: 'x.jpg', type: 'image/jpeg', data: JPG }));
  assert.deepEqual(sb.removed, [PATH], 'رُفض بعد الرفع: يُمسح');
  assert.match(res.body, /وصلت للحد/);

  for(const [data, why] of [[Buffer.from('<html><script>alert(1)</script></html>'), 'HTML باسم صورة'], [Buffer.from('GIF89a' + 'x'.repeat(20)), 'GIF']]){
    sb = hwSb({ portal_homework_begin: { status: 'ok', path: PATH } });
    res = await run(sb, mpReq({ a: 'hw', h: HW1 }, { name: 'x.jpg', type: 'image/jpeg', data }));
    assert.equal(sb.uploads.length, 0, why);
    assert.equal(sb.log.filter(l => l.rpc === 'portal_homework_begin').length, 0, why);
    assert.match(res.body, /ارفع صورة/);
  }

  sb = hwSb({ portal_homework_begin: { status: 'ok', path: '../../etc/x.jpg' } });
  res = await run(sb, mpReq({ a: 'hw', h: HW1 }, { name: 'x.jpg', type: 'image/jpeg', data: JPG }));
  assert.equal(sb.uploads.length, 0, 'مسار غريب من القاعدة لا يُرفع إليه');

  sb = hwSb({});
  res = await run(sb, mpReq({ a: 'hw', h: HW1 }, { name: 'x.jpg', type: 'image/jpeg', data: JPG }, { 'sec-fetch-site': 'cross-site' }));
  assert.equal(res.statusCode, 403);
  assert.equal(sb.log.filter(l => l.rpc).length, 0);

  sb = hwSb({});
  res = await run(sb, mpReq({ a: 'msg', t: 'x' }, null));
  assert.equal(res.statusCode, 400, 'multipart لغير الواجب مرفوض');

  const big = mpReq({ a: 'hw', h: HW1 }, { name: 'x.jpg', type: 'image/jpeg', data: JPG });
  big.headers['content-length'] = String(5 * 1024 * 1024);
  assert.equal((await run(hwSb({}), big)).statusCode, 413);
});

test('صفحة الطالب: «واجباتي» بإذنه فقط، العنوان والملاحظات مهرَّبة، والرفع حتى 3 ملفات؛ والسكربت بالـnonce وحده', async () => {
  const hw = { status: 'ok', allowed: true, homework: [{ id: HW1, title: '<b>تمارين</b>', due: '2026-12-20', files: [{ id: 'x', mime: 'image/jpeg', at: '2026-12-08T10:00:00Z', note: '<i>n</i>', review: 'returned', feedback: '<img src=x>' }] }] };
  let res = await run(fakeSb({ tables: tables(), rpc: { portal_student_homework: hw } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /واجباتي/);
  assert.match(res.body, /&lt;b&gt;تمارين/);
  assert.match(res.body, /&lt;img src=x&gt;/);
  assert.match(res.body, /أعاده معلمك — صحّح وارفع من جديد/);
  assert.match(res.body, /ارفع التصحيح/);
  assert.match(res.body, /enctype="multipart\/form-data"/);
  const nonce = /script-src 'nonce-([^']+)'/.exec(res.headers['content-security-policy'])[1];
  assert.match(res.body, new RegExp(`<script nonce="${nonce.replace(/[+/=]/g, '\\$&')}">`));
  assert.equal((res.body.match(/<script/g) || []).length, 1);
  assert.doesNotMatch(res.body, / style="/, 'CSP');
  const three = JSON.parse(JSON.stringify(hw)); three.homework[0].files = [1, 2, 3].map(() => Object.assign({}, hw.homework[0].files[0], { review: 'pending' }));
  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_homework: three } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.doesNotMatch(res.body, /name="a" value="hw"/);
  assert.match(res.body, /الحد الأعلى/);
  res = await run(fakeSb({ tables: tables(), rpc: { portal_student_homework: { status: 'ok', allowed: false, homework: [] } } }), { headers: { host: 'shahid.example', cookie: cookie() } });
  assert.doesNotMatch(res.body, /واجباتي/);
  assert.doesNotMatch(res.body, /<script/);
});

test('المعلم: «واجب للمراجعة» في سطر الطالب، وملفاته في محادثته؛ المراجعة مصفّاة بالمعلم والطالب، والإعادة تحتاج ملاحظة، والنقرة المزدوجة حفظ واحد', async () => {
  const log = [];
  const FILE = 'ffffffff-0000-4000-8000-000000000001';
  const app = loadApp({ supabaseClient: msgClient(log, {
    student_portal_homework_files: [{ id: FILE, student_id: ST1, homework_id: 'h1', object_path: `u1/${ST1}/a.jpg`, mime: 'image/jpeg', note: '<b>n</b>', created_at: '2026-12-08T10:00:00Z', review_status: 'pending', feedback: null }],
    classroom_homework: [{ id: 'h1', title: 'تمارين <i>', due_date: '2026-12-07' }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `openStudentPortal('${SEC}')`);
  assert.match(runInAppContext(app, `portalStudentInteractHtml(spState, crmStudents[0])`), /واجب للمراجعة \(1\)/);
  log.length = 0;
  await runInAppContext(app, `openPortalThread('${ST1}', '${SEC}')`);
  const html = runInAppContext(app, `document.getElementById('piBody').innerHTML`);
  assert.equal(runInAppContext(app, 'piState.tab'), 'hw', 'حل ينتظر بلا رسالة جديدة: تُفتح على «واجباته»');
  assert.match(html, /aria-selected="true" class="is-on" onclick="piSetTab\('hw'\)">واجباته <span class="ph-n">1<\/span>/);
  assert.match(html, /تمارين &lt;i&gt;/);
  assert.match(html, /بعد الموعد/);
  assert.doesNotMatch(html, /<b>n<\/b>/);
  log.filter(l => l.table === 'student_portal_homework_files' || l.table === 'classroom_homework').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
  log.length = 0;
  await runInAppContext(app, `piHwReview('${FILE}', 'returned')`);
  assert.equal(log.filter(l => l.op === 'update').length, 0, 'الإعادة بلا ملاحظة');
  await runInAppContext(app, `document.getElementById('piFb-${FILE}').value = 'أكمل الحل'; Promise.all([piHwReview('${FILE}', 'returned'), piHwReview('${FILE}', 'returned')])`);
  const ups = log.filter(l => l.op === 'update' && l.table === 'student_portal_homework_files');
  assert.equal(ups.length, 1);
  assert.deepEqual([ups[0].values.review_status, ups[0].values.feedback], ['returned', 'أكمل الحل']);
  assert.ok(['teacher_id', 'student_id', 'id'].every(c => ups[0].filters.some(([k]) => k === c)));
});

test('بعد مراجعة الواجبات: الملف المُعاد لا يُحسب في الحد، والنتيجة على بطاقة الواجب، وPNG/WEBP بلا بيانات وصفية، والملف المكسور يُرفض', async () => {
  assert.match(fnDef('portal_homework_check'), /f\.homework_id = p_homework and f\.review_status <> 'returned'\) >= 3/);
  const hw = { status: 'ok', allowed: true, homework: [{ id: HW1, title: 'ت', due: '2026-12-20', files: [1, 2, 3].map(() => ({ mime: 'image/jpeg', at: '2026-12-08T10:00:00Z', review: 'returned', feedback: 'أعد' })) }] };
  const res = await run(fakeSb({ tables: tables(), rpc: { portal_student_homework: hw } }), { query: { ok: 'hw', h: HW1 }, headers: { host: 'shahid.example', cookie: cookie() } });
  assert.match(res.body, /name="a" value="hw"/, 'المُعاد لا يمنع رفع التصحيح');
  assert.match(res.body, new RegExp(`id="hw-${HW1}"><div class="it-h">[\\s\\S]*?وصل ملفك لمعلمك`), 'الرسالة داخل بطاقته');
  const chunk = (type, body) => { const b = Buffer.from(body); const h = Buffer.alloc(8); h.writeUInt32BE(b.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, b, Buffer.alloc(4)]); };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', 'x'.repeat(13)), chunk('eXIf', 'GPS-secret'), chunk('IDAT', 'data'), chunk('IEND', '')]);
  const cp = M.stripImageMeta(png, 'image/png');
  assert.ok(cp && !cp.includes(Buffer.from('GPS-secret')) && cp.includes(Buffer.from('IDAT')));
  const wchunk = (type, body) => { const b = Buffer.from(body); const h = Buffer.alloc(8); h.write(type, 0, 'latin1'); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b, b.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
  const wbody = Buffer.concat([wchunk('VP8X', Buffer.from([0x0C, 0, 0, 0, 0, 0, 0, 0, 0, 0])), wchunk('VP8 ', 'imgdata'), wchunk('EXIF', 'GPS-secret')]);
  const wh = Buffer.from('RIFF0000WEBP', 'latin1'); wh.writeUInt32LE(4 + wbody.length, 4);
  const cw = M.stripImageMeta(Buffer.concat([wh, wbody]), 'image/webp');
  assert.ok(!cw.includes(Buffer.from('GPS-secret')) && cw.includes(Buffer.from('imgdata')));
  assert.equal(cw.readUInt32LE(4), cw.length - 8, 'حجم RIFF صحيح');
  assert.equal(cw[20] & 0x0C, 0, 'علم EXIF/XMP أُطفئ');
  assert.equal(M.stripImageMeta(Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE1, 0xFF, 0xFF]), Buffer.alloc(10)]), 'image/jpeg'), null, 'بنية مكسورة');
});
