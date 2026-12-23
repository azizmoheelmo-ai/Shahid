'use strict';
/* تحديث صفحات الطلاب تلقائيًا بعد تعديل الدرجات (app-62، 4.22) */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

/* قاعدة صغيرة: سجل لكل شعبة + صور منشورة. كل استعلام يُسجَّل بمرشّحاته */
function setup(o = {}){
  const db = { log: [], fail: null, hist: [], snaps: [], ...o };
  const client = {
    from(table){
      const f = {}; let lim = null;
      const run = () => {
        db.log.push({ table, f: { ...f } });
        if(db.fail === table) return { data: null, error: { message: 'x' } };
        let rows = table === 'grade_history' ? db.hist.slice().sort((a, b) => b.id - a.id) : table === 'student_portal_snapshots' ? db.snaps : [];
        rows = rows.filter(r => Object.keys(f).every(k => r[k] === f[k]));
        return { data: lim ? rows.slice(0, lim) : rows, error: null };
      };
      const api = { select(){ return api; }, order(){ return api; }, limit(n){ lim = n; return api; }, eq(c, v){ f[c] = v; return api; },
        then(a, b){ return Promise.resolve(run()).then(a, b); } };
      return api;
    },
    rpc: async () => ({ data: null, error: null }),
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) },
    storage: { from: () => ({}) }
  };
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  app.__db = db;
  runInAppContext(app, `window.__db = this.__db; window.__now = 1e12; Date.now = () => window.__now; window.__pub = []; window.__toast = [];
    showToast = (m, k) => window.__toast.push([m, k]); crmSectionLabel = id => 'ش' + id;
    window.__term = { year: '1448', semester: 1 }; crmCurrentTerm = () => Object.assign({}, window.__term);
    crmSections = [{ id: 'A' }, { id: 'B' }];
    crmStudents = [{ id: 'a1', section_id: 'A', teacher_id: 'u1' }, { id: 'a2', section_id: 'A', teacher_id: 'u1' }, { id: 'b1', section_id: 'B', teacher_id: 'u1' }];
    portalPublishSection = async id => { window.__pub.push(id); if(window.__onPub) await window.__onPub(id);
      window.__db.snaps.forEach(s => { if(s.student_id[0] === id.toLowerCase()) s.published_at = new Date(window.__now).toISOString(); }); return 2; };`);
  const at = ms => new Date(1e12 + ms).toISOString();
  const snap = (student_id, ms, semester = 1) => ({ teacher_id: 'u1', student_id, published_at: at(ms), term: { year: '1448', semester } });
  if(!o.snaps) db.snaps = [snap('a1', -9e6), snap('a2', -9e6), snap('b1', -9e6)];
  return { app, db, at, snap,
    edit: (id, section_id, ms) => db.hist.push({ id, teacher_id: 'u1', section_id, changed_at: at(ms) }),
    tick: async ms => { runInAppContext(app, `window.__now = ${1e12 + ms}`); await runInAppContext(app, 'portalAutoTick()'); },
    pub: () => JSON.parse(runInAppContext(app, 'JSON.stringify(window.__pub)')),
    toast: () => JSON.parse(runInAppContext(app, 'JSON.stringify(window.__toast)')) };
}

test('تعديل في شعبة: تُنشر هي وحدها، مرة واحدة، بعد أن يهدأ الرصد', async () => {
  const t = setup();
  t.edit(10, 'A', 0);
  await t.tick(1000);
  assert.deepEqual(t.pub(), [], 'لا نشر فور التعديل');
  await t.tick(5000);
  assert.deepEqual(t.pub(), [], 'رجوع سريع للتطبيق (فحص ثانٍ بعد ثوانٍ) لا يستعجل النشر');
  t.edit(11, 'A', 50000);
  await t.tick(61000);
  assert.deepEqual(t.pub(), [], 'رصد جديد في الدقيقة: ينتظر');
  await t.tick(121000);
  assert.deepEqual(t.pub(), ['A']);
  await t.tick(181000); await t.tick(241000); await t.tick(301000);
  assert.deepEqual(t.pub(), ['A'], 'لا يتكرر');
  assert.equal(t.toast().length, 1);
  t.edit(12, 'B', 310000);
  await t.tick(320000); await t.tick(381000);
  assert.deepEqual(t.pub(), ['A', 'B']);
});

test('انحدار (أول تجربة حية): ما عُدّل قبل فتح التطبيق يُنشر من أول فحص، فلا يلزم إبقاؤه مفتوحًا', async () => {
  const t = setup();
  t.edit(10, 'A', -3600000);
  runInAppContext(t.app, "window.__now = 1e12 - 3600000; portalPagesStale('B')");
  await t.tick(0);
  assert.deepEqual(t.pub(), ['A', 'B']);
  await t.tick(60000);
  assert.deepEqual(t.pub(), ['A', 'B']);
  assert.match(read('app/app-04-academic-crm.js'), /await Promise\.all\(\[\n    loadCrmIncidentTypes\(\),[\s\S]{0,200}portalAutoOnOpen\(\)/);
});

test('ساعة جهاز متأخرة: لا توقف النشر، يكتفي بأنه رأى التغيير نفسه دقيقة', async () => {
  const t = setup();
  t.edit(10, 'A', 9e6);
  await t.tick(0); await t.tick(30000);
  assert.deepEqual(t.pub(), []);
  await t.tick(60000);
  assert.deepEqual(t.pub(), ['A']);
});

test('تعديل يقع أثناء النشر لا يضيع: يُنشر في الدورة التالية', async () => {
  const t = setup();
  t.edit(10, 'A', 0);
  await t.tick(1000);
  t.app.__edit = () => t.edit(11, 'A', 60000);
  runInAppContext(t.app, 'window.__onPub = () => { window.__onPub = null; this.__edit(); };'.replace('this.__edit', 'window.__e'));
  runInAppContext(t.app, 'window.__e = this.__edit;');
  await t.tick(61000);
  await t.tick(121000); await t.tick(182000);
  assert.deepEqual(t.pub(), ['A', 'A']);
});

test('لا ينشر: لا تغيير، أو شعبة لم تُنشر قط، أو فصل غير المنشور، أو مطفأ، أو طلاب حساب آخر', async () => {
  const quiet = async (prep) => { const t = setup(); prep(t); await t.tick(1000); await t.tick(62000); await t.tick(123000); return t; };
  assert.deepEqual((await quiet(() => {})).pub(), []);
  assert.deepEqual((await quiet(t => { t.edit(1, 'B', 0); t.db.snaps = t.db.snaps.filter(s => s.student_id !== 'b1'); })).pub(), []);
  assert.deepEqual((await quiet(t => { t.edit(1, 'A', 0); runInAppContext(t.app, 'window.__term.semester = 2'); })).pub(), []);
  const off = await quiet(t => { t.edit(1, 'A', 0); runInAppContext(t.app, 'appFeatures = normalizeFeatures({ portalAuto: false })'); });
  assert.deepEqual(off.pub(), []);
  assert.equal(off.db.log.length, 0);
  assert.deepEqual((await quiet(t => { t.edit(1, 'A', 0); runInAppContext(t.app, "crmStudents.forEach(s => { s.teacher_id = 'u2'; })"); })).pub(), []);
});

test('كل قراءة مصفّاة بالمعلم، والهدوء استعلام واحد في الدقيقة', async () => {
  const t = setup();
  t.edit(5, 'A', -9.5e6);
  await t.tick(0);
  t.db.log.length = 0;
  await t.tick(60000); await t.tick(120000);
  assert.equal(t.db.log.length, 2);
  t.edit(6, 'A', 130000);
  await t.tick(180000); await t.tick(240000);
  assert.deepEqual(t.pub(), ['A']);
  assert.ok(t.db.log.every(l => l.f.teacher_id === 'u1'), JSON.stringify(t.db.log));
});

test('ما لا يدخل السجل (ترحيل، تحسين، إعداد): portalPagesStale ينشر، ويبقى بعد إغلاق التطبيق', async () => {
  const t = setup();
  runInAppContext(t.app, "portalPagesStale('B')");
  await t.tick(1000);
  runInAppContext(t.app, 'spaRun = null'); /* إغلاق وفتح */
  await t.tick(61000); await t.tick(122000);
  assert.deepEqual(t.pub(), ['B']);
  await t.tick(183000); await t.tick(244000);
  assert.deepEqual(t.pub(), ['B'], 'العلامة تُمحى بعد النشر');
  runInAppContext(t.app, 'portalPagesStale()');
  await t.tick(300000); await t.tick(361000);
  assert.deepEqual(t.pub(), ['B', 'A', 'B'], 'بلا شعبة = كل المنشور');
});

test('فشل النشر: رسالة واحدة، ثم يُعاد وحده بعد المهلة، والتعديل لا يضيع', async () => {
  const t = setup();
  t.edit(10, 'A', 0);
  await t.tick(1000);
  runInAppContext(t.app, "window.__onPub = () => { throw new Error('net'); }");
  await t.tick(61000);
  assert.equal(t.toast().filter(x => x[1] === 'error').length, 1);
  await t.tick(121000);
  assert.equal(t.pub().length, 1, 'لا إعادة قبل المهلة');
  await t.tick(420000);
  assert.equal(t.toast().filter(x => x[1] === 'error').length, 1, 'لا تتكرر الرسالة');
  runInAppContext(t.app, 'window.__onPub = null');
  await t.tick(800000);
  assert.deepEqual(t.toast().pop()[1], 'ok');
});

test('خروج المستخدم أثناء الفحص يوقفه بلا نشر', async () => {
  const t = setup();
  t.edit(10, 'A', 0);
  await t.tick(1000);
  runInAppContext(t.app, `window.__now = ${1e12 + 61000}`);
  const p = runInAppContext(t.app, 'portalAutoTick()');
  runInAppContext(t.app, "currentUser = { id: 'u2' }");
  await p;
  assert.deepEqual(t.pub(), []);
});

test('المفتاح: يُطفئ ويُحفظ، والإعداد الأصلي لا يُخزَّن', async () => {
  const t = setup();
  runInAppContext(t.app, 'saveAppFeatures = async () => {};');
  assert.equal(t.app.portalAutoOn(), true);
  await runInAppContext(t.app, 'togglePortalAuto()');
  assert.equal(t.app.portalAutoOn(), false);
  assert.match(t.app.portalAutoSwitchHtml(), /aria-checked="false"/);
  await runInAppContext(t.app, 'togglePortalAuto()');
  assert.equal(runInAppContext(t.app, "'portalAuto' in appFeatures"), false);
});

/* حارس: كل جدول يغيّر درجة الطالب إما في سجل الدرجات أو يعلّم الصفحات موضعُ كتابته */
test('مواضع الكتابة خارج السجل تستدعي portalPagesStale', () => {
  const fnOf = (src, name) => { const i = src.indexOf('function ' + name + '('); assert.ok(i > 0, name); return src.slice(i, src.indexOf('\n}\n', i)); };
  assert.match(fnOf(read('app/app-57-grade-extra.js'), 'gradeExtraReload'), /portalPagesStale\(ctx\.sectionId\)/);
  assert.match(fnOf(read('app/app-56-grade-improvement.js'), 'improveAfterChange'), /portalPagesStale\(sectionId\)/);
  assert.match(fnOf(read('app/app-25-grade-weights.js'), 'setGradeTestsMode'), /portalPagesStale\(\)/);
  const sql = read('sql-updates-run-in-supabase.sql');
  const m = sql.match(/foreach v_t in array array\[([^\]]+)\] loop\n\s+if to_regclass\(format\('public\.%I', v_t\)\) is null then continue; end if;\n\s+execute format\('drop trigger if exists trg_grade_history/);
  ['classroom_grade_scores', 'classroom_grade_period_scores', 'classroom_homework_status', 'classroom_task_students', 'classroom_tool_marks'].forEach(x => assert.ok(m && m[1].includes(x), x));
  assert.match(read('index.html'), /app-62-portal-auto\.js/);
});
