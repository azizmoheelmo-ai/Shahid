'use strict';
/* ============================================================
   «الشواهد» تُظهر آخر قائمة نزلت فورًا ثم تحدّثها بالخلفية (طلب المالك 2026-12-02:
   «جارِ التحميل» كانت تظهر كل مرة يُفتح التبويب، في الموقع وتطبيق أندرويد).
   يحرس: العرض الفوري، وأن القائمة لا تُعرض لغير صاحبها، وأن الردّ القديم لا يكتب فوق الأحدث،
   وأن ما يكتبه المعلم بالبحث أثناء التحديث لا يُمسح، وأن فشل التحديث لا يمحو المعروض، وتفريغها عند الخروج.
   ============================================================ */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');

/* عميل تتحكم بوقت ردّه: كل طلب ينتظر في الطابور حتى يُحلّ بيد الاختبار */
function deferredClient(){
  const queue = [];
  const client = {
    from(){ const q = { uid: null }; const a = { select: () => a, eq: (k, v) => { if(k === 'user_id') q.uid = v; return a; }, order: () => a, range: () => a,
      then: (res, rej) => new Promise(r => { q.resolve = r; queue.push(q); }).then(res, rej) }; return a; },
    rpc(){ return Promise.resolve({ data: null, error: null }); },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }), signOut: async () => ({}) },
    storage: { from: () => ({}) }
  };
  return { client, queue };
}
function live(){
  return { style: {}, dataset: {}, innerHTML: '', textContent: '', value: '',
    classList: { add(){}, remove(){}, contains(){ return false; }, toggle(){} },
    addEventListener(){}, appendChild(){}, querySelector: () => live(), querySelectorAll: () => [], setAttribute(){}, getAttribute: () => null };
}
function setup(){
  const { client, queue } = deferredClient();
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  const reg = {};
  app.document.getElementById = id => (reg[id] = reg[id] || live());
  const renders = [], toasts = [];
  app.renderShawahidGroups = recs => renders.push(JSON.stringify(recs.map(r => r.id)));
  app.showToast = (m, t) => toasts.push([m, t]);
  const flush = () => new Promise(r => setImmediate(r));
  return { app, queue, reg, renders, toasts, flush };
}
const rec = (id, extra) => Object.assign({ id, user_id: 'u1', element_key: 'a', lesson_title: id, created_at: '2026-10-01', cycle_stage: 'planning', cycle_year: 'x' }, extra || {});

test('أول فتح: «جارِ التحميل»، والفتح التالي: آخر قائمة فورًا قبل وصول الردّ، ثم تتحدّث', async () => {
  const { app, queue, reg, renders, flush } = setup();
  const p1 = app.loadMyShawahid(); await flush();
  assert.match(reg.listBody.innerHTML, /جارِ التحميل/);
  assert.equal(renders.length, 0);
  assert.equal(queue[0].uid, 'u1', 'فلترة صريحة بمعرّف المستخدم');
  queue[0].resolve({ data: [rec('1')], error: null }); await p1;
  assert.equal(renders.at(-1), JSON.stringify(['1']));

  reg.listBody.innerHTML = '';
  const p2 = app.loadMyShawahid(); await flush();
  assert.equal(reg.listBody.innerHTML, '', 'لا «جارِ التحميل» مع قائمة معروفة');
  assert.equal(renders.at(-1), JSON.stringify(['1']), 'القائمة السابقة فورًا');
  queue[1].resolve({ data: [rec('2'), rec('1')], error: null }); await p2; await flush();
  assert.equal(renders.at(-1), JSON.stringify(['2', '1']));
});

test('قائمة حساب لا تُعرض لحساب آخر (تبديل الحساب، أو الخروج ثم دخول غيره)', async () => {
  const { app, queue, reg, renders, flush } = setup();
  const p1 = app.loadMyShawahid(); await flush(); queue[0].resolve({ data: [rec('1')], error: null }); await p1;
  runInAppContext(app, `currentUser = { id: 'u2' };`);
  const before = renders.length;
  const p2 = app.loadMyShawahid(); await flush();
  assert.equal(renders.length, before, 'لا عرض فوري لشواهد u1 عند u2');
  assert.match(reg.listBody.innerHTML, /جارِ التحميل/);
  assert.equal(queue[1].uid, 'u2');
  queue[1].resolve({ data: [], error: null }); await p2;
  assert.equal(runInAppContext(app, 'myRecordsOwner'), 'u2');

  await app.handleLogout();
  assert.equal(runInAppContext(app, 'myRecords.length'), 0, 'الخروج يفرّغ القائمة');
  assert.equal(runInAppContext(app, 'myRecordsOwner'), null);
});

test('ردّ قديم لا يكتب فوق أحدث، ولا ردّ يصل بعد تبديل الحساب', async () => {
  const { app, queue, renders, flush } = setup();
  const p1 = app.loadMyShawahid(); await flush();
  const p2 = app.loadMyShawahid(); await flush();
  queue[1].resolve({ data: [rec('new')], error: null }); await p2;
  queue[0].resolve({ data: [rec('old')], error: null }); await p1; await flush();
  assert.equal(renders.at(-1), JSON.stringify(['new']));
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(myRecords.map(r => r.id))')), ['new']);

  const p3 = app.loadMyShawahid(); await flush();
  runInAppContext(app, `currentUser = { id: 'u2' };`);
  queue[2].resolve({ data: [rec('u1-late')], error: null }); await p3;
  assert.deepEqual(JSON.parse(runInAppContext(app, 'JSON.stringify(myRecords.map(r => r.id))')), ['new']);
});

test('ما يكتبه المعلم بالبحث أثناء التحديث يبقى، والنتيجة تُعرض بفلتره', async () => {
  const { app, queue, reg, renders, flush } = setup();
  const p1 = app.loadMyShawahid(); await flush(); queue[0].resolve({ data: [rec('سورة'), rec('قصيدة')], error: null }); await p1;
  reg.shahidSearch.value = 'قديم';
  const p2 = app.loadMyShawahid(); await flush();
  assert.equal(reg.shahidSearch.value, '', 'الفتح يصفّر البحث كما كان');
  reg.shahidSearch.value = 'قصي'; /* يكتب أثناء التحديث */
  queue[1].resolve({ data: [rec('سورة'), rec('قصيدة'), rec('جديد')], error: null }); await p2;
  assert.equal(reg.shahidSearch.value, 'قصي');
  assert.equal(renders.at(-1), JSON.stringify(['قصيدة']));
});

test('فشل التحديث مع قائمة معروضة: تبقى وتنبيه؛ وبلا قائمة: رسالة الخطأ مهرّبة', async () => {
  const { app, queue, reg, renders, toasts, flush } = setup();
  const p1 = app.loadMyShawahid(); await flush(); queue[0].resolve({ data: null, error: { message: '<img src=x>' } }); await p1;
  assert.match(reg.listBody.innerHTML, /تعذّر تحميل الشواهد/);
  assert.doesNotMatch(reg.listBody.innerHTML, /<img/);

  const p2 = app.loadMyShawahid(); await flush(); queue[1].resolve({ data: [rec('1')], error: null }); await p2;
  const n = renders.length;
  reg.listBody.innerHTML = 'LIST';
  const p3 = app.loadMyShawahid(); await flush(); queue[2].resolve({ data: null, error: { message: 'net' } }); await p3;
  assert.equal(reg.listBody.innerHTML, 'LIST', 'المعروض باقٍ');
  assert.equal(renders.length, n + 1, 'عُرضت مرة فورًا ولم تُمسح');
  assert.equal(runInAppContext(app, 'myRecords.length'), 1);
  assert.match(toasts.at(-1)[0], /تعذّر تحديث الشواهد/);
});
