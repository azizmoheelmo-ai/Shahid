'use strict';
/* شاشة «صفحات الطلاب» المستقلة (app-61، 4.08): التبويبات، والوارد، وقائمة الواجبات، والإذن بخيار واحد لكل شعبة */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

const ST1 = '11111111-0000-4000-8000-0000000000a1', ST2 = '11111111-0000-4000-8000-0000000000a2', ST3 = '11111111-0000-4000-8000-0000000000a3';
const SEC = '22222222-0000-4000-8000-000000000001', SEC2 = '22222222-0000-4000-8000-000000000002', G1 = '33333333-0000-4000-8000-000000000001';

/* عميل وهمي: يسجّل كل طلب بفلاتره، ويصفّي بيانات الجداول بفلاتر eq/in/is؛ __slow يؤخّر أي طلب فيه student_id المعطى */
function hubClient(log, data){
  data = data || {};
  return {
    from(table){
      const f = []; let op = 'select', values = null, opts = null;
      const match = r => f.every(([c, v]) => {
        if(c.startsWith('in:')){ const k = c.slice(3); return r[k] === undefined || v.includes(r[k]); }
        if(c.startsWith('is:')){ const k = c.slice(3); return r[k] === undefined || r[k] === v; }
        return r[c] === undefined || r[c] === v;
      });
      const run = () => { log.push({ table, op, filters: f.slice(), values, opts }); if(data.__err === table) return { data: null, error: { code: '42P01', message: 'relation does not exist' } }; const d = (op === 'select' || op === 'count') ? (data[table] || []).filter(match) : null; return { data: d, error: null, count: d ? d.length : 0 }; };
      const api = {
        select(c, o){ if(o && o.head) op = 'count'; return api; }, order(){ return api; }, limit(){ return api; },
        eq(c, v){ f.push([c, v]); return api; }, in(c, v){ f.push(['in:' + c, v]); return api; }, is(c, v){ f.push(['is:' + c, v]); return api; },
        upsert(v, o){ op = 'upsert'; values = v; opts = o; return api; },
        insert(v){ op = 'insert'; values = v; return api; },
        update(v){ op = 'update'; values = v; return api; },
        then(a, b){ const slow = data.__slow && f.some(([c, v]) => c === 'in:student_id' && v.includes(data.__slow)); return new Promise(r => setTimeout(r, slow ? 40 : 2)).then(run).then(a, b); }
      };
      return api;
    },
    async rpc(){ return { data: [], error: null }; },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) },
    storage: { from: () => ({}) }
  };
}
const setup = app => runInAppContext(app, `showToast = (m, k) => { (window.__toasts = window.__toasts || []).push(k + ':' + m); };
  crmGradeLevels = [{ id: '${G1}', name: 'الثاني' }];
  crmSections = [{ id: '${SEC}', name: '1', grade_level_id: '${G1}' }, { id: '${SEC2}', name: '2', grade_level_id: '${G1}' }];
  crmStudents = [{ id: '${ST1}', full_name: 'فهد <b>', section_id: '${SEC}' }, { id: '${ST2}', full_name: 'سعد', section_id: '${SEC}' }, { id: '${ST3}', full_name: 'خالد', section_id: '${SEC2}' }];`);
const body = app => runInAppContext(app, `document.getElementById('spBody').innerHTML`);

test('الشاشة: شاشة رئيسية (hideAllMainViews وإظهار حاويتها)، مسجّلة بالعنوان والإخفاء، والملف في index.html وAPP_SHELL', async () => {
  const src = read('app/app-61-portal-hub.js');
  const show = src.slice(src.indexOf('async function showPortalHub('), src.indexOf('function phShowPane('));
  assert.match(show, /hideAllMainViews\(\)/);
  assert.match(show, /getElementById\('portalView'\)\.style\.display = 'block'/);
  assert.match(read('app/app-04-academic-crm.js'), /getElementById\('portalView'\)\.style\.display = 'none'/);
  assert.match(read('app/app-03-auth-home-risk.js'), /TOP_TITLE_VIEWS = \[[^\]]*'portalView'/);
  assert.match(read('index.html'), /id="portalView"[\s\S]*id="spBody"[\s\S]*id="piBody"/);
  assert.match(read('index.html'), /<script src="app\/app-61-portal-hub\.js"><\/script>/);
  assert.match(read('sw.js'), /'\.\/app\/app-61-portal-hub\.js'/);
  /* المدخل من قائمة ＋ في الكشف ما زال يعمل، ومن «الطلاب» */
  assert.match(read('app/app-17-grades.js'), /openStudentPortal\('\$\{g\.sectionId\}'\)/);
  assert.match(read('app/app-04-academic-crm.js'), /portalHubEntryHtml\(\)/);
  /* لا نافذة بعد الآن */
  assert.doesNotMatch(read('app/app-58-student-portal.js') + read('app/app-60-student-messages.js'), /showInfoModal\(/);
});

test('piPresetOf: الخيارات الثلاثة، وأي خليط آخر «مخصّص»', () => {
  const app = loadApp({});
  const P = f => runInAppContext(app, `piPresetOf(${JSON.stringify(f)})`);
  assert.equal(P({}), 'view');
  assert.equal(P({ messages: true, followup: true }), 'talk');
  assert.equal(P({ messages: true, followup: true, self_assess: true, homework: true }), 'full');
  assert.equal(P({ messages: true }), 'custom');
  assert.equal(P({ homework: true, messages: true, followup: true }), 'custom');
});

test('phNeeds: رسالة لم تُقرأ أولًا، ثم يريد الحديث، ثم حل ينتظر، ثم فهمه ضعيف؛ ومن لا شيء له لا يظهر', () => {
  const app = loadApp({});
  const out = runInAppContext(app, `JSON.stringify(phNeeds({ ready: true,
    unread: new Map([['d', 1]]), agreed: new Map([['b', 'wants_talk'], ['e', 'agreed']]), hwPending: new Map([['c', 2]]),
    selfWeek: new Map([['a', { answers: { u_lessons: 1 } }], ['f', { answers: { u_lessons: 4, u_alone: 4, u_test: 4 } }]]) },
    ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, full_name: id }))).map(n => n.s.id))`);
  assert.deepEqual(JSON.parse(out), ['d', 'b', 'c', 'a']);
});

test('الوارد: من يحتاجك بأسمائه مهرّبة، ونص الرسالة مهرَّب؛ وفي «كل الشعب» لا تظهر رسالة طالب ليس من طلابك؛ وكل قراءة مصفّاة بالمعلم', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: hubClient(log, {
    student_portal_messages: [
      { id: 'm1', student_id: ST1, sender: 'student', body: '<img src=x onerror=1>', created_at: '2026-12-08T08:00:00Z', read_at: null },
      { id: 'm2', student_id: 'zzzzzzzz-0000-4000-8000-000000000000', sender: 'student', body: 'غريب', created_at: '2026-12-08T09:00:00Z', read_at: null }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub(null, 'inbox')`);
  const h = body(app);
  assert.match(h, /يحتاجك الآن \(1\)/);
  assert.match(h, /فهد &lt;b&gt;/);
  assert.match(h, /&lt;img src=x/);
  assert.doesNotMatch(h, /<img|غريب/);
  assert.match(h, new RegExp(`onclick="phOpenThread\\('${ST1}'\\)"`));
  assert.match(h, /الوارد <span class="ph-n">1<\/span>/);
  log.filter(l => l.op === 'select').forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
});

test('الإذن بخيار واحد: صف للشعبة بالميزات الأربع باسم المعلم، ونقرة مزدوجة = حفظ واحد، وشعبة ليست للمعلم لا تُكتب', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: hubClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'setup')`);
  assert.match(body(app), /ما يُسمح للطلاب<\/b>.*?is-blue">اطلاع فقط/, 'الافتراضي: اطلاع فقط');
  runInAppContext(app, `phSheet('perm')`);
  assert.match(body(app), /class="tlx-choice is-on"[^>]*onclick="portalSetPreset\('22222222-0000-4000-8000-000000000001', 'view'\)"/);
  log.length = 0;
  await runInAppContext(app, `Promise.all([portalSetPreset('${SEC}', 'talk'), portalSetPreset('${SEC}', 'talk')])`);
  const ups = log.filter(l => l.op === 'upsert');
  assert.equal(ups.length, 1, 'نقرة مزدوجة');
  assert.deepEqual(JSON.parse(JSON.stringify(ups[0].values)).map(r => [r.teacher_id, r.scope, r.scope_id, r.messages, r.self_assess, r.followup, r.homework]),
    [['u1', 'section', SEC, true, false, true, false]]);
  assert.equal(ups[0].opts.onConflict, 'teacher_id,scope,scope_id');
  log.length = 0;
  await runInAppContext(app, `portalSetPreset('44444444-0000-4000-8000-000000000009', 'full')`);
  await runInAppContext(app, `portalSetPreset('${SEC}', 'evil')`);
  assert.equal(log.filter(l => l.op === 'upsert').length, 0);
});

test('«طبّق على كل شعبي»: نقرة تأكيد، ثم صف لكل شعبة فيها طلاب', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: hubClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'setup')`);
  /* الإعادة بعد الحفظ تقرأ الإذن من القاعدة: الوهمي يعيده كما كُتب */
  runInAppContext(app, `portalLoadInteract = async () => ({ ready: true, perms: [{ teacher_id: 'u1', scope: 'section', scope_id: '${SEC}', messages: true, self_assess: true, followup: true, homework: true }],
    unread: new Map(), agreed: new Map(), selfWeek: new Map(), hwPending: new Map() });`);
  runInAppContext(app, `phSheet('perm')`);
  await runInAppContext(app, `portalSetPreset('${SEC}', 'full')`);
  assert.match(body(app), /طبّق «تفاعل كامل» على كل شعبي/);
  log.length = 0;
  await runInAppContext(app, `portalPresetAllSections('full')`);
  assert.equal(log.filter(l => l.op === 'upsert').length, 0, 'تأكيد أولًا');
  assert.match(body(app), /تأكيد: «تفاعل كامل» لكل الشعب/);
  await runInAppContext(app, `portalPresetAllSections('full')`);
  const rows = JSON.parse(JSON.stringify(log.find(l => l.op === 'upsert').values));
  assert.deepEqual(rows.map(r => r.scope_id).sort(), [SEC, SEC2].sort());
  assert.ok(rows.every(r => r.teacher_id === 'u1' && r.messages && r.self_assess && r.followup && r.homework));
});

test('الواجبات: الحلول المنتظرة الأقدم أولًا بعناوينها مهرّبة؛ الإعادة تحتاج ملاحظة؛ والمراجعة مصفّاة بالمعلم والطالب والملف ونقرة مزدوجة = حفظ واحد', async () => {
  const log = [];
  const F1 = 'ffffffff-0000-4000-8000-000000000001', F2 = 'ffffffff-0000-4000-8000-000000000002';
  const app = loadApp({ supabaseClient: hubClient(log, {
    student_portal_homework_files: [
      { id: F2, student_id: ST2, homework_id: 'h1', object_path: `u1/${ST2}/b.jpg`, mime: 'image/jpeg', created_at: '2026-12-08T11:00:00Z', review_status: 'pending' },
      { id: F1, student_id: ST1, homework_id: 'h1', object_path: `u1/${ST1}/a.jpg`, mime: 'image/jpeg', note: '<b>n</b>', created_at: '2026-12-08T10:00:00Z', review_status: 'pending' }],
    classroom_homework: [{ id: 'h1', title: 'تمارين <i>', due_date: '2026-12-07' }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'homework')`);
  const h = body(app);
  assert.match(h, /تنتظر مراجعتك \(2\)/);
  assert.ok(h.indexOf(F1) < h.indexOf(F2), 'الأقدم أولًا');
  assert.match(h, /تمارين &lt;i&gt;/);
  assert.doesNotMatch(h, /<b>n<\/b>|<i>/);
  assert.match(h, new RegExp(`id="phFb-${F1}"`), 'حقل الملاحظة بمعرّف الشاشة (لا يتعارض مع المحادثة)');
  log.filter(l => ['student_portal_homework_files', 'classroom_homework'].includes(l.table)).forEach(l => assert.ok(l.filters.some(([c, v]) => c === 'teacher_id' && v === 'u1'), l.table));
  log.length = 0;
  await runInAppContext(app, `phHwReview('${F1}', 'returned')`);
  assert.equal(log.filter(l => l.op === 'update').length, 0, 'الإعادة بلا ملاحظة');
  await runInAppContext(app, `document.getElementById('phFb-${F1}').value = 'أكمل الحل'; Promise.all([phHwReview('${F1}', 'returned'), phHwReview('${F1}', 'returned')])`);
  const ups = log.filter(l => l.op === 'update');
  assert.equal(ups.length, 1);
  assert.deepEqual([ups[0].values.review_status, ups[0].values.feedback], ['returned', 'أكمل الحل']);
  assert.deepEqual(JSON.parse(JSON.stringify(ups[0].filters)), [['teacher_id', 'u1'], ['student_id', ST1], ['id', F1]]);
});

test('سباق: تبديل الشعبة قبل وصول تحميل الأولى لا يرسم طلابها؛ ومغادرة الشاشة قبل وصول التحميل لا ترسم شيئًا', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: hubClient(log, { __slow: ST1 }), currentUser: { id: 'u1' } });
  setup(app);
  const first = runInAppContext(app, `showPortalHub('${SEC}', 'students')`);
  await new Promise(r => setTimeout(r, 5));
  const second = runInAppContext(app, `showPortalHub('${SEC2}', 'students')`);
  await Promise.all([first, second]);
  assert.equal(runInAppContext(app, 'spState.sectionId'), SEC2);
  assert.match(body(app), /خالد/);
  assert.doesNotMatch(body(app), /سعد/);
  const third = runInAppContext(app, `showPortalHub('${SEC}', 'students')`);
  await new Promise(r => setTimeout(r, 5));
  runInAppContext(app, `hideAllMainViews(); document.getElementById('spBody').innerHTML = 'غادر';`);
  await third;
  assert.equal(body(app), 'غادر', 'لا رسم بعد المغادرة');
});

test('الطلاب: تصفية «لا رمز له» و«لم يستعمل رمزه»، وتقييم الشعبة هذا الأسبوع بالأسماء مهرّبة', async () => {
  const log = [];
  const week = runInAppContext(loadApp({}), 'piWeekStart()');
  const app = loadApp({ supabaseClient: hubClient(log, {
    student_portal_accounts: [{ student_id: ST1, login_id: 'K7Q2X9M4', activated_at: null, disabled: false, setup_expires_at: '2099-01-01T00:00:00Z' }],
    student_portal_self_assessments: [{ student_id: ST1, week_start: week, answers: { u_lessons: 1, u_alone: 2, u_test: 2 }, note: '' }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'students')`);
  let h = body(app);
  assert.match(h, /لا رمز له \(1\)/);
  assert.match(h, /لم يستعمل رمزه \(1\)/);
  assert.match(h, /قيّم نفسه<b>1 من 2<\/b>/);
  assert.match(h, /فهمهم ضعيف: فهد &lt;b&gt;/);
  runInAppContext(app, `phSetFilter('none')`);
  h = body(app);
  assert.match(h, /سعد/);
  assert.doesNotMatch(h, /spToggleRow\('11111111-0000-4000-8000-0000000000a1'\)/);
});

test('رموز صدرت ولم تُطبع: الخروج وتبديل الشعبة يحتاجان نقرة ثانية', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: hubClient(log), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'setup')`);
  runInAppContext(app, `spState.issued.set('${ST1}', { login: 'K7Q2X9M4', code: '123456' }); spRender();`);
  runInAppContext(app, 'phExit()');
  assert.equal(runInAppContext(app, `document.getElementById('portalView').style.display`), 'block', 'النقرة الأولى تنبيه');
  await runInAppContext(app, `phSetSection('${SEC2}')`);
  assert.equal(runInAppContext(app, 'spState.sectionId'), SEC, 'النقرة الأولى تنبيه');
  await runInAppContext(app, `phSetSection('${SEC2}')`);
  assert.equal(runInAppContext(app, 'spState.sectionId'), SEC2);
});

test('قبل تحديث القاعدة بجدول الحلول: الرسائل تظهر في الوارد، وقائمة الحلول فارغة', async () => {
  const log = [];
  const app = loadApp({ supabaseClient: hubClient(log, { __err: 'student_portal_homework_files',
    student_portal_messages: [{ id: 'm1', student_id: ST1, sender: 'student', body: 'سؤال', created_at: '2026-12-08T08:00:00Z', read_at: null }] }), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'inbox')`);
  assert.match(body(app), /يحتاجك الآن \(1\)/);
  assert.match(body(app), /سؤال/);
});

/* فيديو المالك 2026-12-22: 17 طلبًا متتاليًا (7 ثوانٍ)، وتُعاد كلها عند كل تبديل شعبة */
function countRounds(client){
  /* أعمق سلسلة طلبات متتالية: الطلب يبدأ بعد انتهاء آخر طلب قبله */
  const s = { now: 0, max: 0, total: 0 }, from = client.from;
  client.from = t => { const api = from(t), then = api.then; api.then = (a, b) => { const d = s.now + 1; s.total++; s.max = Math.max(s.max, d); return then(v => { s.now = Math.max(s.now, d); return v; }).then(a, b); }; return api; };
  return s;
}
test('السرعة: كل الطلبات معًا (جولتان على الأكثر) لا واحدًا بعد الآخر، ولو زاد الطلاب عن 100', async () => {
  const log = [], client = hubClient(log, { student_portal_homework_files: [{ id: 'f1', student_id: ST1, homework_id: 'h1', created_at: '2026-12-08T11:00:00Z', review_status: 'pending' }] });
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  setup(app);
  runInAppContext(app, `for(let i = 0; i < 160; i++) crmStudents.push({ id: 'x' + i, full_name: 'ط' + i, section_id: '${SEC2}' });`);
  const c = countRounds(client);
  await runInAppContext(app, `showPortalHub(null, 'inbox')`);
  assert.ok(c.total >= 15, 'كل القراءات تمّت: ' + c.total);
  assert.ok(c.max <= 2, 'جولات متتالية: ' + c.max);
});

test('تبديل الشعبة: تُرسم فورًا من المحمّل بطلابها وحدهم، ثم تُحدَّث من القاعدة؛ ولا يُستعمل محمّل مستخدم آخر', async () => {
  const log = [], data = { student_portal_accounts: [{ student_id: ST1, activated_at: '2026-12-01', login_id: 'A' }, { student_id: ST3, activated_at: '2026-12-01', login_id: 'B' }],
    student_portal_messages: [{ id: 'm1', student_id: ST3, sender: 'student', body: 'سؤال خالد', created_at: '2026-12-08T08:00:00Z', read_at: null }] };
  const app = loadApp({ supabaseClient: hubClient(log, data), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub(null, 'inbox')`);
  data.student_portal_messages.push({ id: 'm2', student_id: ST1, sender: 'student', body: 'وصلت الآن', created_at: '2026-12-08T09:00:00Z', read_at: null });
  const p = runInAppContext(app, `phSetSection('${SEC}')`);
  assert.doesNotMatch(body(app), /جارِ التحميل|سؤال خالد/, 'فورًا، وبلا رسالة طالب من شعبة أخرى');
  assert.match(body(app), /لا شيء ينتظرك/);
  assert.deepEqual(JSON.parse(runInAppContext(app, `JSON.stringify([...spState.accounts.keys()])`)), [ST1]);
  await p;
  assert.match(body(app), /وصلت الآن/, 'التحديث من القاعدة بعدها');
  const back = runInAppContext(app, `phSetSection(null)`);
  assert.doesNotMatch(body(app), /جارِ التحميل/);
  assert.match(body(app), /سؤال خالد/, 'العودة لكل الشعب فورية');
  assert.match(body(app), /وصلت الآن/, 'وفيها ما حُدّث في الشعبة');
  await back;
  const other = runInAppContext(app, `currentUser = { id: 'u2' }; showPortalHub(null, 'inbox', spState.cache)`);
  assert.match(body(app), /جارِ التحميل/);
  await other;
});

test('تعذّر التحديث بعد تحميل سابق: تبقى حالات الطلاب مع تنبيه، ولا يظهرون «لا رمز له»', async () => {
  const log = [], data = { student_portal_accounts: [{ student_id: ST1, activated_at: '2026-12-01', login_id: 'A' }, { student_id: ST2, activated_at: '2026-12-01', login_id: 'B' }] };
  const app = loadApp({ supabaseClient: hubClient(log, data), currentUser: { id: 'u1' } });
  setup(app);
  await runInAppContext(app, `showPortalHub('${SEC}', 'setup')`);
  data.__err = 'student_portal_accounts';
  await runInAppContext(app, `spLoad()`);
  assert.match(body(app), /tlx-note/);
  assert.match(body(app), /aria-label="دخل 2 من /);
  assert.doesNotMatch(body(app), /spCardsBtn/);
  assert.equal(runInAppContext(app, 'spState.cache'), null);
});
