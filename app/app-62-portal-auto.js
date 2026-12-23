'use strict';
/* ============================================================
   صفحات الطلاب — التحديث التلقائي بعد تعديل الدرجات (4.22، STUDENT-PORTAL.md)
   ------------------------------------------------------------
   المعلم يعدّل درجة فتصل لصفحة الطالب بعد دقيقة أو دقيقتين من آخر تعديل، بلا «نشر».
   كيف يُعرف التعديل: من سجل الدرجات نفسه (grade_history، تكتبه القاعدة لكل تغيير) مقارنًا بوقت آخر نشر — لا من
   أماكن الحفظ في التطبيق. فلا يفوته مكان حفظ جديد، ولا تعديل من جهاز آخر أو من الموصل، ولا ما أُغلق التطبيق قبل نشره.
   وما لا يدخل السجل (ترحيل الرصيد، التحسين، إعداد الدرجات) يعلّمه موضعه بـportalPagesStale.
   القواعد:
   - لا يكتب درجة: يستدعي portalPublishSection كما يفعل زر النشر.
   - الشعبة التي لم ينشرها المعلم قط لا تُنشر تلقائيًا، ولا صفحات فصل غير المختار الآن في التطبيق.
   - لا نشر أثناء الرصد: ينتظر حتى يمرّ SPA_SETTLE_MS بلا تعديل جديد في الشعبة.
   - يعمل والتطبيق مفتوح و«إدارة الصف» محمّلة فقط. ما فاته يُكتشف عند الفتح التالي.
   - المعلم يطفئه من «صفحات الطلاب ← الإعداد» (features.portalAuto === false).
   ============================================================ */

const SPA_KEY = 'sp_auto_';
const SPA_EVERY_MS = 30000;
const SPA_OPEN_MS = 3000; /* بعد فتح «إدارة الصف»: ما فات يُنشر فورًا، فجلسة قصيرة على الجوال تكفي */
const SPA_SETTLE_MS = 55000;
const SPA_RETRY_MS = 5 * 60000;
const SPA_NO_PAGES_MS = 10 * 60000;
const SPA_OVERLAP_MS = 60000; /* تعديل وقع أثناء نشر سابق: وقته قبل وقت النشر لكن الصفحة لم تشمله */

let spaRun = null; /* { uid, idleTop, seen: Map(شعبة → { sig, at }), retryAt, warned } */

function portalAutoOn(){
  return !(typeof appFeatures !== 'undefined' && appFeatures && appFeatures.portalAuto === false);
}

/* على الجهاز لكل معلم: through = آخر سطر سجل شمله نشر الشعبة، marks = وقت آخر تغيير لا يدخل السجل. أرقام فقط بلا درجات */
function spaStore(uid){
  let o = null;
  try{ o = JSON.parse(localStorage.getItem(SPA_KEY + uid) || '{}'); } catch(e){}
  const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  return { through: obj(o && o.through), marks: obj(o && o.marks) };
}
function spaSave(uid, s){
  try{ localStorage.setItem(SPA_KEY + uid, JSON.stringify(s)); } catch(e){ /* تخزين معطّل: يبقى المقارنة بوقت النشر */ }
}

/* sectionId فارغ = كل الشعب (إعداد الدرجات) */
function portalPagesStale(sectionId){
  if(!currentUser) return;
  const ids = sectionId ? [sectionId] : (typeof crmSections !== 'undefined' ? crmSections : []).map(s => s.id);
  if(!ids.length) return;
  const s = spaStore(currentUser.id);
  ids.forEach(id => { s.marks[id] = Math.max(Date.now(), (Number(s.marks[id]) || 0) + 1); });
  spaSave(currentUser.id, s);
}

/* دالة صرفة: الشعب المنشورة سابقًا لهذا الفصل ← أقدم وقت نشر بين طلابها (نشر انقطع في منتصفه يُستكمل) */
function spaPublishedSections(students, snaps, term){
  const secOf = new Map((students || []).filter(s => s.section_id).map(s => [s.id, s.section_id]));
  const out = new Map();
  (snaps || []).forEach(r => {
    const sec = secOf.get(r.student_id), at = Date.parse(r.published_at), t = r.term || {};
    if(!sec || !(at > 0) || String(t.year) !== String(term.year) || Number(t.semester) !== Number(term.semester)) return;
    if(!out.has(sec) || at < out.get(sec)) out.set(sec, at);
  });
  return out;
}

/* دالة صرفة: هل في الشعبة تعديل لم يصل للصفحات؟ */
function spaIsStale(latest, publishedAt, through, mark){
  if(Number(mark) > 0) return true;
  return !!latest && Number(latest.id) > (Number(through) || 0) && Date.parse(latest.changed_at) > publishedAt - SPA_OVERLAP_MS;
}

/* دالة صرفة: هدأ الرصد؟ آخر تغيير مضى عليه SPA_SETTLE_MS بساعة الجهاز، أو رأيناه نفسه قبلها (ساعة جهاز متأخرة لا توقف النشر) */
function spaSettled(latest, mark, seenAt, nowMs){
  const last = Math.max(latest ? Date.parse(latest.changed_at) || 0 : 0, Number(mark) || 0);
  return nowMs - last >= SPA_SETTLE_MS || (seenAt !== null && nowMs - seenAt >= SPA_SETTLE_MS);
}

async function spaLatest(uid, sectionId){
  let q = sb.from('grade_history').select('id, changed_at').eq('teacher_id', uid);
  if(sectionId) q = q.eq('section_id', sectionId);
  const { data, error } = await q.order('changed_at', { ascending: false }).order('id', { ascending: false }).limit(1);
  if(error) throw error;
  return (data && data[0]) || null;
}

function spaMine(uid){ return !!currentUser && currentUser.id === uid; }

async function portalAutoTick(){
  if(!currentUser || !portalAutoOn() || spAutoBusy) return;
  if(typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if(spState && (spState.publishing || spState.busy)) return; /* نشر أو إصدار بطاقات بيد المعلم الآن */
  const uid = currentUser.id;
  const students = (typeof crmStudents !== 'undefined' ? crmStudents : []).filter(s => s.teacher_id === uid);
  if(!students.length) return;
  if(!spaRun || spaRun.uid !== uid) spaRun = { uid, idleTop: null, seen: new Map(), retryAt: 0, warned: false };
  const run = spaRun, now = Date.now();
  if(now < run.retryAt) return;
  const term = crmCurrentTerm(), termKey = term.year + '|' + term.semester;
  const store = spaStore(uid);
  spAutoBusy = true;
  let publishing = false;
  try{
    const top = await spaLatest(uid);
    if(!spaMine(uid)) return;
    const idleKey = (top ? top.id : 0) + '|' + termKey + '|' + JSON.stringify(store.marks);
    if(run.idleTop === idleKey) return; /* لا جديد منذ آخر فحص: استعلام صغير واحد في الدقيقة */
    const { data: snaps, error } = await sb.from('student_portal_snapshots').select('student_id, published_at, term:payload->term').eq('teacher_id', uid);
    if(error) throw error;
    if(!spaMine(uid)) return;
    if(!snaps || !snaps.length){ spaSave(uid, { through: {}, marks: {} }); run.retryAt = now + SPA_NO_PAGES_MS; return; } /* لا ينشر لطلابه أصلًا */
    let waiting = false;
    for(const [sec, publishedAt] of spaPublishedSections(students, snaps, term)){
      const latest = await spaLatest(uid, sec);
      if(!spaMine(uid)) return;
      const s = spaStore(uid), mark = Number(s.marks[sec]) || 0;
      if(!spaIsStale(latest, publishedAt, s.through[sec], mark)){ run.seen.delete(sec); continue; }
      const sig = (latest ? latest.id : 0) + '|' + mark, was = run.seen.get(sec);
      waiting = true;
      const seenAt = was && was.sig === sig ? was.at : null;
      if(seenAt === null) run.seen.set(sec, { sig, at: now });
      if(!spaSettled(latest, mark, seenAt, now)) continue;
      const t = crmCurrentTerm();
      if(t.year + '|' + t.semester !== termKey || !portalAutoOn()) return; /* بدّل الفصل أو أطفأ التحديث أثناء الفحص */
      publishing = true;
      const n = await portalPublishSection(sec);
      publishing = false;
      if(!spaMine(uid)) return;
      const after = spaStore(uid); /* ما عُلّم أثناء النشر يبقى للدورة التالية */
      if(latest) after.through[sec] = Number(latest.id);
      if((Number(after.marks[sec]) || 0) === mark) delete after.marks[sec];
      spaSave(uid, after);
      run.seen.delete(sec);
      run.warned = false;
      if(n) showToast(`وصلت آخر الدرجات لصفحات ${crmSectionLabel(sec)} ✓`, 'ok');
    }
    if(!waiting) run.idleTop = idleKey;
  } catch(e){
    run.retryAt = Date.now() + SPA_RETRY_MS;
    /* انقطاع الشبكة أثناء الفحص صامت؛ أما نشر بدأ ولم يكتمل فيُقال مرة واحدة ويُعاد وحده */
    if(publishing && spaMine(uid) && !run.warned){
      run.warned = true;
      showToast('تعذّر تحديث صفحات الطلاب تلقائيًا — سيُعاد بعد دقائق، أو انشرها من «صفحات الطلاب»', 'error');
    }
  } finally {
    spAutoBusy = false;
  }
}

/* من فتح «إدارة الصف» بعد تحميل الطلاب (app-04) */
function portalAutoOnOpen(){
  if(typeof setTimeout === 'function') setTimeout(portalAutoTick, SPA_OPEN_MS);
}

/* المفتاح في «صفحات الطلاب ← الإعداد» */
let spaToggling = false;
function portalAutoSwitchHtml(){
  const on = portalAutoOn();
  return `<div class="tlx-box ph-auto"><div class="cust-row${on ? '' : ' is-off'}"><div class="cust-text"><b>تحديث تلقائي بعد تعديل الدرجات</b>
      <small>${on ? 'يرى الطالب التعديل بعد دقيقة أو دقيقتين من آخر رصد، والتطبيق مفتوح' : 'لا يصل التعديل للطلاب حتى تنشر'} (لكل شعبك)</small></div>
    <button type="button" class="cust-switch${on ? ' is-on' : ''}" role="switch" aria-checked="${on}" aria-label="تحديث صفحات الطلاب تلقائيًا بعد تعديل الدرجات" ${spaToggling ? 'disabled' : ''} onclick="togglePortalAuto()"><span></span></button></div></div>`;
}
async function togglePortalAuto(){
  if(!currentUser || spaToggling) return;
  const next = normalizeFeatures(appFeatures);
  if(portalAutoOn()) next.portalAuto = false; else delete next.portalAuto;
  appFeatures = next;
  spaToggling = true;
  const paint = () => { if(spState && spOpen()) spRender(); };
  paint();
  try{ await saveAppFeatures(); } finally { spaToggling = false; paint(); }
}

/* في المتصفح فقط (بيئة الاختبار لا تطلق DOMContentLoaded) */
document.addEventListener('DOMContentLoaded', () => {
  setInterval(portalAutoTick, SPA_EVERY_MS);
  document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') portalAutoTick(); });
});
