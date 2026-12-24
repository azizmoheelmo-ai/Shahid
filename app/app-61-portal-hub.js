'use strict';
/* ============================================================
   شاشة «صفحات الطلاب» (STUDENT-PORTAL.md «الشاشة المستقلة»، 4.08)
   ------------------------------------------------------------
   شاشة رئيسية بدل النافذة: أعلاها اختيار الشعبة (كل الشعب / شعبة)، وأربعة تبويبات:
   - الوارد: من يحتاجك مرتبًا بالأولوية (رسالة لم تُقرأ، يريد الحديث، حل واجب ينتظر، فهمه ضعيف) — والمحادثة
     تُفتح داخل الشاشة نفسها (#piBody، app-60) بلا إغلاق شيء، فلا تضيع رموز صدرت للتو.
   - الواجبات: كل الحلول المرفوعة تنتظر مراجعتك، تُقبل أو تُعاد بملاحظة من القائمة مباشرة.
   - الطلاب: القائمة المختصرة بتصفية، وتقييم الشعبة لنفسها هذا الأسبوع.
   - الإعداد: بطاقات الدخول، والنشر، وما يُسمح للطلاب (خيار واحد لكل شعبة).
   الحالة spState (app-58) والمحادثة piState (app-60)؛ هذا الملف يجمع ويرسم.
   - كل استعلام بتصفية المعلم صراحةً (.eq('teacher_id', uid)). الأزرار تتعطل أثناء العملية.
   - أي نتيجة متأخرة بعد مغادرة الشاشة أو تبديل الشعبة أو المستخدم تُهمل (spToken + spOpen).
   ============================================================ */

const PH_TABS = [['inbox', 'الوارد'], ['homework', 'الواجبات'], ['students', 'الطلاب'], ['setup', 'الإعداد']];

/* خيار واحد لكل شعبة (يُكتب صفًّا للشعبة بالميزات الأربع، فيغلب «كل طلابي» والمرحلة؛ واستثناء الطالب يبقى أخص) */
const PI_PRESETS = [
  ['view', 'اطلاع فقط', { messages: false, self_assess: false, followup: false, homework: false }, 'يرى درجاته وما نشرته فقط، بلا مراسلة ولا رفع.'],
  ['talk', 'تواصل', { messages: true, self_assess: false, followup: true, homework: false }, 'يراسلك، ويوافق على اتفاق المتابعة من صفحته.'],
  ['full', 'تفاعل كامل', { messages: true, self_assess: true, followup: true, homework: true }, 'يراسلك، ويقيّم نفسه أسبوعيًا، ويوافق على الاتفاق، ويرفع حلول واجباته.']
];

/* دالة صرفة: الخيار المطابق لإذن فعلي، أو 'custom' */
function piPresetOf(flags){
  const p = PI_PRESETS.find(([, , f]) => PI_FEATURES.every(k => !!f[k] === !!(flags && flags[k])));
  return p ? p[0] : 'custom';
}

/* معرّف للاستعمال داخل onclick: حروف وأرقام وشرطة فقط (escapeHtml لا يحمي نص JS داخل سمة) */
function phId(x){ return /^[0-9A-Za-z_-]{1,64}$/.test(String(x || '')) ? String(x) : ''; }

function phVisible(){
  const v = typeof document !== 'undefined' ? document.getElementById('portalView') : null;
  return !!v && v.style.display === 'block';
}

/* طلاب الشاشة: الشعبة المختارة، أو كل طلاب المعلم المربوطين بشعبة قائمة */
function phStudents(st){
  if(st && st.sectionId) return crmStudentsOfSection(st.sectionId);
  return (typeof crmStudents !== 'undefined' ? crmStudents : []).filter(s => s.section_id && crmSectionById(s.section_id))
    .slice().sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), 'ar'));
}

/* الشعب التي فيها طلاب (كبسولات الاختيار) */
function phSections(){
  const has = new Set((typeof crmStudents !== 'undefined' ? crmStudents : []).map(s => s.section_id));
  return (typeof crmSections !== 'undefined' ? crmSections : []).filter(s => has.has(s.id));
}

function phShortSection(sec){
  const g = (typeof crmGradeLevels !== 'undefined' ? crmGradeLevels : []).find(x => x.id === sec.grade_level_id);
  return (g ? g.name + ' ' : '') + crmDigits(sec.name);
}

async function showPortalHub(sectionId, tab, cache){
  if(!currentUser) return;
  const modal = document.getElementById('confirmModal');
  if(modal && modal.style.display === 'flex' && typeof closeCrmModal === 'function') closeCrmModal(); /* من قائمة ＋ في الكشف */
  hideAllMainViews();
  setActiveBottomTab('classroom');
  document.getElementById('portalView').style.display = 'block';
  if(typeof window !== 'undefined' && window.scrollTo) window.scrollTo({ top: 0, behavior: 'smooth' });
  const sid = sectionId && crmSectionById(sectionId) ? sectionId : null;
  spToken++;
  if(spProg) spProgClose(spProg.st);
  piState = null;
  spState = { token: spToken, hub: true, sectionId: sid, tab: PH_TABS.some(([k]) => k === tab) ? tab : 'inbox', filter: 'all',
    accounts: new Map(), snaps: new Map(), issued: new Map(), codes: new Map(), busy: false, publishing: false, error: false, loaded: false };
  phShowPane('sp');
  const box = document.getElementById('spBody');
  if(phCacheUse(spState, cache)) spRender();
  else if(box) box.innerHTML = '<div class="loading-state">جارِ التحميل...</div>';
  await spLoad();
}

function phShowPane(which){
  const a = document.getElementById('spBody'), b = document.getElementById('piBody');
  if(a) a.style.display = which === 'sp' ? 'block' : 'none';
  if(b){ b.style.display = which === 'pi' ? 'block' : 'none'; if(which === 'sp') b.innerHTML = ''; }
}

/* الخروج لإدارة الصف بلا إعادة تحميل (بياناتها في الذاكرة) */
/* رموز ستضيع بالمغادرة: لم تُطبع، ولم تُحفظ في الحساب ولا على الجهاز */
function phUnprinted(st){
  if(!st || !st.issued || !st.issued.size || st.issued.size <= (st.printedN || 0)) return false;
  const local = currentUser ? spCodesLocal(currentUser.id) : {};
  return [...st.issued.keys()].some(id => !st.codes.has(id) && !local[id]);
}

function phExit(){
  const st = spState;
  if(phUnprinted(st) && !st.confirmExit){
    st.confirmExit = true; spRender();
    showToast('الرموز الجديدة لا تُستعاد بعد الخروج — اطبعها أولًا، أو اضغط «رجوع» مرة ثانية', 'error');
    return;
  }
  if(spProg) spProgClose(spProg.st);
  spState = null; piState = null;
  hideAllMainViews();
  setActiveBottomTab('classroom');
  document.getElementById('classroomView').style.display = 'block';
  if(typeof portalInboxBannerRefresh === 'function') portalInboxBannerRefresh();
}

function phSetTab(tab){
  const st = spState;
  if(!st || !spOpen() || !PH_TABS.some(([k]) => k === tab)) return;
  phKeepDrafts(st);
  st.tab = tab; st.openRow = null; st.confirmIssue = null; st.confirmAll = null; st.confirmAllSecs = false; st.confirmExit = false; st.confirmSwitch = null; st.sheet = null;
  spRender();
}

function phSetSection(sectionId){
  const st = spState;
  if(!st || !spOpen() || st.busy || st.publishing || st.permBusy || st.hwBusy) return;
  const sid = sectionId && crmSectionById(sectionId) ? sectionId : null;
  if(sid === st.sectionId) return;
  /* رموز صدرت ولم تُطبع تضيع بتبديل الشعبة: تأكيد بنقرة ثانية */
  if(phUnprinted(st) && st.confirmSwitch !== (sid || 'all')){
    st.confirmSwitch = sid || 'all'; spRender();
    showToast('الرموز الجديدة لا تُستعاد — اطبعها أولًا، أو اضغط الشعبة مرة ثانية', 'error');
    return;
  }
  return showPortalHub(sid, st.tab === 'review' ? 'students' : st.tab, st.cache);
}

function phSetFilter(key){
  const st = spState;
  if(!st || !spOpen()) return;
  st.filter = key; st.openRow = null;
  spRender();
}

/* ============ التحميل: الرسائل والحلول المرفوعة ============ */

/* لا يرمي: قبل تحديث القاعدة لا جداول، فتبقى التبويبات فارغة مع ملاحظة */
async function phLoadQueue(uid, ids, sectionId){
  const [out, hw] = await Promise.all([phLoadThreads(uid, ids, sectionId), phLoadHw(uid, ids)]);
  return out.ready ? Object.assign(out, hw) : out;
}

async function phLoadThreads(uid, ids, sectionId){
  const out = { threads: [], hwPending: [], hwDone: [], ready: true };
  const set = new Set(ids);
  try{
    const base = () => sb.from('student_portal_messages').select('id, student_id, sender, body, created_at, read_at').eq('teacher_id', uid);
    const res = await Promise.all(sectionId
      ? chunkArray(ids, 100).map(part => base().in('student_id', part).order('created_at', { ascending: false }).limit(500))
      : [base().order('created_at', { ascending: false }).limit(1000)]);
    const bad = res.find(r => r.error);
    if(bad) throw bad.error;
    out.threads = portalThreads(res.flatMap(r => r.data || []).filter(m => set.has(m.student_id)));
  } catch(e){
    out.ready = false;
    out.missing = piMissing(e);
  }
  return out;
}

/* الحلول المرفوعة: قبل تحديث القاعدة (المرحلة ج) لا جدول — تبقى قائمتها فارغة ولا تُسقط الرسائل */
async function phLoadHw(uid, ids){
  const set = new Set(ids);
  try{
    const res = await Promise.all(chunkArray(ids, 100).map(part =>
      sb.from('student_portal_homework_files').select('id, student_id, homework_id, object_path, mime, note, created_at, review_status, feedback')
        .eq('teacher_id', uid).in('student_id', part).order('created_at', { ascending: false }).limit(300)));
    const bad = res.find(r => r.error);
    if(bad) throw bad.error;
    const files = res.flatMap(r => r.data || []).filter(f => set.has(f.student_id)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const titles = new Map();
    (await Promise.all(chunkArray([...new Set(files.map(f => f.homework_id))], 100).map(part =>
      sb.from('classroom_homework').select('id, title, due_date').eq('teacher_id', uid).in('id', part))))
      .forEach(h => (h.data || []).forEach(x => titles.set(x.id, x)));
    const withHw = files.map(f => Object.assign({}, f, { hw: titles.get(f.homework_id) || null }));
    /* الأقدم أولًا فيما ينتظر (من سلّم أولًا يُراجع أولًا)، والأحدث أولًا فيما رُوجع */
    return { hwPending: withHw.filter(f => f.review_status === 'pending').reverse(), hwDone: withHw.filter(f => f.review_status !== 'pending').slice(0, 20) };
  } catch(e){
    return { hwPending: [], hwDone: [], hwError: true };
  }
}

/* ============ تبديل الشعبة فورًا ============
   st.cache: آخر ما حُمّل في هذه الزيارة للشاشة (لا يبقى بعد مغادرتها). الشعبة المحمّلة تُرسم منه حالًا، ثم يحدّثها spLoad. */
function phCacheAdd(st, uid, ids){
  const it = st.interact, q = st.queue;
  if(st.error || !it || !it.ready || !q || !q.ready || q.hwError){ st.cache = null; return; }
  const c = st.cache && st.cache.uid === uid ? st.cache : null;
  const now = new Set(ids);
  const map = (old, add) => new Map([...(old || [])].filter(([k]) => !now.has(k)).concat([...add]));
  const list = (old, add, of) => (old || []).filter(x => !now.has(of(x))).concat(add);
  const byAt = (a, b) => String(a.created_at).localeCompare(String(b.created_at));
  const ci = c ? c.interact : {}, cq = c ? c.queue : {};
  st.cache = { uid, ids: new Set([...(c ? c.ids : []), ...ids]), accounts: map(c && c.accounts, st.accounts), snaps: map(c && c.snaps, st.snaps), codes: map(c && c.codes, st.codes),
    interact: Object.assign({}, it, { unread: map(ci.unread, it.unread), agreed: map(ci.agreed, it.agreed), selfWeek: map(ci.selfWeek, it.selfWeek), hwPending: map(ci.hwPending, it.hwPending) }),
    queue: Object.assign({}, q, { threads: list(cq.threads, q.threads, t => t.studentId).sort((a, b) => byAt(b.last, a.last)),
      hwPending: list(cq.hwPending, q.hwPending, f => f.student_id).sort(byAt), hwDone: list(cq.hwDone, q.hwDone, f => f.student_id).sort((a, b) => byAt(b, a)) }) };
}

function phCacheUse(st, cache){
  if(!cache || !currentUser || cache.uid !== currentUser.id) return false;
  st.cache = cache;
  const ids = new Set(phStudents(st).map(s => s.id));
  if([...ids].some(id => !cache.ids.has(id))) return false;
  const map = m => new Map([...m].filter(([k]) => ids.has(k)));
  const it = cache.interact, q = cache.queue;
  st.accounts = map(cache.accounts); st.snaps = map(cache.snaps);
  st.interact = Object.assign({}, it, { unread: map(it.unread), agreed: map(it.agreed), selfWeek: map(it.selfWeek), hwPending: map(it.hwPending) });
  st.queue = Object.assign({}, q, { threads: q.threads.filter(t => ids.has(t.studentId)), hwPending: q.hwPending.filter(f => ids.has(f.student_id)), hwDone: q.hwDone.filter(f => ids.has(f.student_id)).slice(0, 20) });
  st.loaded = true;
  st.codes = map(cache.codes || new Map());
  spCodesApply(st, currentUser.id, [...ids]);
  return true;
}

/* ============ ما يحتاجك (تبويب الوارد) ============ */

/* دالة صرفة: طلاب يحتاجونك مرتبين — رسالة لم تُقرأ، ثم يريد الحديث، ثم حل ينتظر، ثم فهمه ضعيف أو يطلب إعادة شرح */
function phNeeds(it, students){
  if(!it || !it.ready) return [];
  const out = [];
  students.forEach(s => {
    const unread = it.unread.get(s.id) || 0;
    const talk = it.agreed && it.agreed.get(s.id) === 'wants_talk';
    const hw = (it.hwPending && it.hwPending.get(s.id)) || 0;
    const sa = it.selfWeek && it.selfWeek.get(s.id);
    const weak = !!(sa && (saStruggling(sa.answers) || sa.note));
    const score = (unread ? 8 : 0) + (talk ? 4 : 0) + (hw ? 2 : 0) + (weak ? 1 : 0);
    if(score) out.push({ s, unread, talk, hw, weak, sa, score });
  });
  return out.sort((a, b) => b.score - a.score || b.unread - a.unread || String(a.s.full_name).localeCompare(String(b.s.full_name), 'ar'));
}

function phNeedPills(n){
  return (n.unread ? `<span class="tlx-pill is-new">${escapeHtml(piNewText(n.unread))}</span>` : '')
    + (n.talk ? '<span class="tlx-pill is-gold">يريد الحديث معك</span>' : '')
    + (n.hw ? `<span class="tlx-pill is-blue">حل للمراجعة (${n.hw})</span>` : '')
    + (n.weak ? `<span class="tlx-pill is-gold">${n.sa && n.sa.note && !saStruggling(n.sa.answers) ? 'يطلب إعادة شرح' : 'فهمه ضعيف هذا الأسبوع'}</span>` : '');
}

function phInboxHtml(st){
  const it = st.interact;
  const q = st.queue;
  if(!it || !it.ready || !q || !q.ready) return phMissingHtml(it, q);
  const students = phStudents(st);
  const needs = phNeeds(it, students);
  const lastOf = new Map(q.threads.map(t => [t.studentId, t]));
  const where = s => !st.sectionId && s.section_id ? crmSectionLabel(s.section_id) : '';
  const blocked = st.busy || st.publishing || st.permBusy || st.hwBusy;
  const row = (s, sub, pills) => {
    const id = piId(s.id);
    if(!id) return '';
    return `<button type="button" class="tlx-row" ${blocked ? 'disabled' : ''} onclick="phOpenThread('${id}')"><span class="tlx-row-main"><b>${escapeHtml(s.full_name)}</b>
      <small>${sub}</small>${pills ? `<span class="ph-pills">${pills}</span>` : ''}</span><span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  };
  const snippet = t => t ? `<bdi>${escapeHtml((t.last.sender === 'student' ? '' : 'أنت: ') + String(t.last.body).slice(0, 70))}</bdi> · ${escapeHtml(piTime(t.last.created_at))}` : '';
  const needRows = needs.map(n => {
    const t = lastOf.get(n.s.id);
    const w = where(n.s);
    const sub = [w ? escapeHtml(w) : '', n.unread && t ? snippet(t) : ''].filter(Boolean).join(' · ');
    const why = n.talk ? 'اختار في متابعته أن يتحدث معك أولًا' : (n.hw ? 'رفع حلًا ينتظر مراجعتك' : 'من تقييمه لنفسه هذا الأسبوع');
    return row(n.s, sub || [w, why].filter(Boolean).map(escapeHtml).join(' · '), phNeedPills(n));
  }).join('');
  const needIds = new Set(needs.map(n => n.s.id));
  const byId = new Map(students.map(s => [s.id, s]));
  const others = q.threads.filter(t => !needIds.has(t.studentId) && byId.has(t.studentId));
  const shown = st.showAllThreads ? others : others.slice(0, 4);
  const otherRows = shown.map(t => row(byId.get(t.studentId), (where(byId.get(t.studentId)) ? escapeHtml(where(byId.get(t.studentId))) + ' · ' : '') + snippet(t), '')).join('');
  const anyAllowed = (it.perms || []).some(p => PI_FEATURES.some(f => p[f] === true));
  if(!needRows && !otherRows){
    return `<div class="tlx-box tlx-empty"><b>لا شيء ينتظرك</b><small>${anyAllowed
      ? 'ستظهر هنا رسائل طلابك وحلول واجباتهم ومن يريد الحديث معك.'
      : 'الطلاب يطّلعون على صفحاتهم فقط الآن. اسمح لهم بالتواصل من تبويب «الإعداد».'}</small></div>`;
  }
  return (needRows ? `<div class="tlx-grp">يحتاجك الآن (${needs.length})</div><div class="tlx-box">${needRows}</div>` : '<p class="sp-txt">لا جديد ينتظرك.</p>')
    + (otherRows ? `<div class="tlx-grp is-calm">محادثات سابقة (${others.length})</div><div class="tlx-box">${otherRows}${!st.showAllThreads && others.length > 4
      ? `<button type="button" class="tlx-row" onclick="phShowAllThreads()"><span class="tlx-row-main"><b>عرض الكل (${others.length})</b></span></button>` : ''}</div>` : '');
}

function phShowAllThreads(){ const st = spState; if(!st || !spOpen()) return; st.showAllThreads = true; spRender(); }

function phMissingHtml(it, q){
  const missing = (it && it.missing) || (q && q.missing);
  if(!it && !q) return '<div class="loading-state">جارِ التحميل...</div>';
  return `<p class="tlx-note">${missing ? 'هذه الميزة تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول).' : 'تعذّر التحميل — تحقق من الاتصال.'}</p>`;
}

/* ============ تبويب الواجبات: كل الحلول المرفوعة ============ */

function phHwHtml(st){
  const q = st.queue;
  if(!q || !q.ready) return phMissingHtml(st.interact, q);
  const dis = st.hwBusy || st.busy || st.publishing || st.permBusy;
  const byId = new Map(phStudents(st).map(s => [s.id, s]));
  const card = f => portalHwCardHtml(f, { pre: 'ph', dis, drafts: st.hwDrafts, open: st.hwOpen,
    who: byId.get(f.student_id) ? byId.get(f.student_id).full_name + (!st.sectionId ? ' · ' + crmSectionLabel(byId.get(f.student_id).section_id) : '') : '' });
  const pend = q.hwPending.map(card).join('');
  const done = q.hwDone.map(card).join('');
  if(!pend && !done){
    return `<div class="tlx-box tlx-empty"><b>لا حلول مرفوعة</b><small>حين يرفع طلابك حلول واجباتهم من صفحاتهم تظهر هنا لتقبلها أو تعيدها بملاحظة. اسمح بالرفع من «الإعداد» ← «تفاعل كامل».</small></div>`;
  }
  return (pend ? `<div class="tlx-grp">تنتظر مراجعتك (${q.hwPending.length})</div><p class="sp-txt">القبول لا يغيّر كشف الواجبات: سجّل التسليم في الكشف بنفسك.</p><div class="tlx-box">${pend}</div>`
      : '<p class="sp-txt">راجعت كل الحلول المرفوعة.</p>')
    + (done ? spFold('hwDone', `رُوجعت مؤخرًا (${q.hwDone.length})`, '', `<div class="tlx-box">${done}</div>`) : '');
}

function phKeepDrafts(st){
  if(!st || typeof document === 'undefined' || !document.querySelectorAll) return;
  st.hwDrafts = st.hwDrafts || {};
  document.querySelectorAll('textarea[id^="phFb-"]').forEach(t => { st.hwDrafts[t.id.slice(5)] = t.value; });
}

async function phHwOpen(fileId){
  const st = spState;
  if(!st || !spOpen() || !st.queue) return;
  const f = st.queue.hwPending.concat(st.queue.hwDone).find(x => x.id === fileId);
  return portalHwOpenFile(f);
}

async function phHwReview(fileId, status){
  const st = spState;
  if(!st || !spOpen() || !currentUser || st.hwBusy || st.busy || st.publishing || st.permBusy || !piId(fileId) || !PI_HW_REVIEW[status] || !st.queue) return;
  const f = st.queue.hwPending.concat(st.queue.hwDone).find(x => x.id === fileId);
  if(!f) return;
  phKeepDrafts(st);
  const box = document.getElementById('phFb-' + fileId);
  if(!box && status === 'returned'){
    st.hwOpen = st.hwOpen || new Set(); st.hwOpen.add(fileId); spRender();
    showToast('اكتب للطالب سبب الإعادة ثم اضغط «أعده بملاحظة»', 'ok'); return;
  }
  const fb = String((box && box.value) || '').trim().slice(0, 1000);
  if(status === 'returned' && !fb){ showToast('اكتب للطالب سبب الإعادة أولًا', 'error'); return; }
  const uid = currentUser.id;
  st.hwDrafts[fileId] = fb;
  st.hwBusy = true; /* التعطيل قبل أي await */
  spRender();
  let ok = false;
  try{
    const { error } = await sb.from('student_portal_homework_files').update({ review_status: status, feedback: fb || null, reviewed_at: new Date().toISOString() })
      .eq('teacher_id', uid).eq('student_id', f.student_id).eq('id', fileId);
    if(error) throw error;
    ok = true;
    delete st.hwDrafts[fileId];
    if(st.hwOpen) st.hwOpen.delete(fileId);
    showToast(status === 'accepted' ? 'سُجّل: مقبول ✓' : 'أُعيد للطالب مع ملاحظتك', 'ok');
  } catch(e){
    showToast('تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.hwBusy = false;
  }
  if(spState !== st || !spOpen() || !currentUser || currentUser.id !== uid) return;
  if(ok) await spLoad(); else spRender();
}

/* ============ تبويب الطلاب ============ */

const PH_FILTERS = [['all', 'الكل'], ['needs', 'يحتاجك'], ['none', 'لا رمز له'], ['unused', 'لم يستعمل رمزه'], ['active', 'فعّل صفحته'], ['stopped', 'موقوفة']];

/* دالة صرفة: مفتاح تصفية حساب الطالب ('none' تشمل الرمز المنتهي: لا رمز صالح بيده) */
function phAccKey(acc, nowMs){
  const k = portalStatusOf(acc, nowMs).key;
  return k === 'expired' ? 'none' : (k === 'pending' ? 'unused' : k);
}

function phStudentsHtml(st){
  if(!st.sectionId) return phSectionsHtml(st, 'students');
  const nowMs = Date.now();
  const students = crmStudentsOfSection(st.sectionId);
  const it = st.interact && st.interact.ready ? st.interact : null;
  const needIds = new Set(phNeeds(it, students).map(n => n.s.id));
  const keyOf = s => phAccKey(st.accounts.get(s.id), nowMs);
  const counts = { all: students.length, needs: needIds.size };
  students.forEach(s => { const k = keyOf(s); counts[k] = (counts[k] || 0) + 1; });
  const f = PH_FILTERS.some(([k]) => k === st.filter) && (st.filter === 'all' || counts[st.filter]) ? st.filter : 'all';
  const list = students.filter(s => f === 'all' || (f === 'needs' ? needIds.has(s.id) : keyOf(s) === f));
  const chips = PH_FILTERS.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => `<button type="button" class="tlx-chip${k === f ? ' is-on' : ''}" onclick="phSetFilter('${k}')">${l} (${counts[k] || 0})</button>`).join('');
  /* من يحتاجك أولًا، ثم ترتيب الشعبة */
  const ordered = list.slice().sort((x, y) => needIds.has(y.id) - needIds.has(x.id));
  const rows = ordered.map(s => spStudentRowHtml(st, s, nowMs)).join('');
  let self = '';
  if(it && it.selfWeek){
    const done = students.filter(s => it.selfWeek.has(s.id));
    const weak = done.filter(s => saStruggling(it.selfWeek.get(s.id).answers));
    const asks = done.filter(s => it.selfWeek.get(s.id).note);
    if(done.length){
      const u = done.map(s => saAvg(it.selfWeek.get(s.id).answers, 'u')).filter(v => v !== null);
      const avg = u.length ? Math.round(u.reduce((a, b) => a + b, 0) / u.length * 10) / 10 : null;
      self = `<div class="tlx-sec">تقييمهم لأنفسهم هذا الأسبوع</div>
        <div class="tlx-strip"><span>قيّم نفسه<b>${done.length} من ${students.length}</b></span><span>متوسط الفهم<b>${avg === null ? '—' : avg + ' من 4'}</b></span><span>فهمه ضعيف<b>${weak.length}</b></span></div>
        ${weak.length ? `<p class="sp-txt">فهمهم ضعيف: ${weak.map(s => escapeHtml(s.full_name)).join('، ')}</p>` : ''}
        ${asks.length ? `<p class="sp-txt">يطلبون إعادة شرح: ${asks.map(s => escapeHtml(s.full_name)).join('، ')}</p>` : ''}`;
    }
  }
  return `${rvEntryHtml(st)}<div class="tlx-chips tlx-scroll">${chips}</div>
    <div class="tlx-box">${rows || '<div class="tlx-ans"><small>لا طلاب هنا.</small></div>'}</div>
    <p class="sp-txt">اضغط اسم الطالب لمحادثته ورمزه.</p>${self}`;
}

/* كل الشعب: صف لكل شعبة بأرقامها، والضغط يختارها */
function phSectionsHtml(st, why){
  const nowMs = Date.now();
  const it = st.interact && st.interact.ready ? st.interact : null;
  const rows = phSections().map(sec => {
    const students = crmStudentsOfSection(sec.id);
    const active = students.filter(s => phAccKey(st.accounts.get(s.id), nowMs) === 'active').length;
    const needs = phNeeds(it, students).length;
    let sub = `${students.length} طالبًا · فعّل صفحته ${active}`;
    let pill = needs ? `<span class="tlx-pill is-new">يحتاجك ${needs}</span>` : '';
    if(why === 'setup' && it){
      const p = piPresetOf(portalResolveFlags(it.perms, { teacherId: currentUser.id, studentId: '', sectionId: sec.id, gradeId: sec.grade_level_id }));
      pill = `<span class="tlx-pill">${escapeHtml(p === 'custom' ? 'مخصّص' : PI_PRESETS.find(x => x[0] === p)[1])}</span>`;
      sub = `${students.length} طالبًا · فعّل صفحته ${active}`;
    }
    return `<button type="button" class="tlx-row" onclick="phSetSection('${phId(sec.id)}')"><span class="tlx-row-main"><b>${escapeHtml(crmSectionOptionLabel(sec))}</b><small>${escapeHtml(sub)}</small></span>${pill}<span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  }).join('');
  return `${why === 'students' ? rvEntryHtml(st) : ''}<p class="sp-txt">${why === 'setup' ? 'اختر الشعبة لتجهيز بطاقاتها ونشر صفحاتها وضبط ما يُسمح لطلابها.' : 'اختر الشعبة لترى طلابها.'}</p>
    <div class="tlx-box">${rows || '<div class="tlx-ans"><small>لا شعب فيها طلاب بعد.</small></div>'}</div>`;
}

/* ============ تبويب الإعداد ============ */

function phPermHtml(st){
  const it = st.interact;
  if(!it || !it.ready) return phMissingHtml(it, st.queue);
  const uid = currentUser.id;
  const sec = crmSectionById(st.sectionId);
  const flags = portalResolveFlags(it.perms, { teacherId: uid, studentId: '', sectionId: st.sectionId, gradeId: sec && sec.grade_level_id });
  const cur = piPresetOf(flags);
  const dis = st.busy || st.publishing || st.permBusy;
  const sid = phId(st.sectionId);
  const opts = PI_PRESETS.map(([k, l, , d]) => `<button type="button" class="tlx-choice${k === cur ? ' is-on' : ''}" aria-pressed="${k === cur}" ${dis ? 'disabled' : ''} onclick="portalSetPreset('${sid}', '${k}')"><span class="tlx-ic">${phIcon(k)}</span><span class="tlx-row-main"><b>${l}</b><small>${d}</small></span><i aria-hidden="true">${k === cur ? '✓' : ''}</i></button>`).join('');
  const p = PI_PRESETS.find(x => x[0] === cur);
  const on = PI_UI_FEATURES.filter(([f]) => flags[f]).map(x => x[2]);
  const desc = p ? '' : `مخصّص: ${on.length ? 'مسموح ' + on.join('، ') : 'لا تفاعل'}. اختر واحدًا لتوحيده.`;
  const students = crmStudentsOfSection(st.sectionId);
  const exc = students.map(s => {
    const own = PI_UI_FEATURES.filter(([f]) => portalPermAt(it.perms, uid, 'student', s.id, f) !== null);
    if(!own.length) return '';
    const fl = portalResolveFlags(it.perms, piCtx(uid, s));
    return `<button type="button" class="tlx-row" ${dis ? 'disabled' : ''} onclick="phOpenThread('${piId(s.id)}', 'perm')"><span class="tlx-row-main"><b>${escapeHtml(s.full_name)}</b>
      <small>${escapeHtml(own.map(([f, , short]) => short + ' ' + (fl[f] ? 'مسموح' : 'ممنوع')).join('، '))}</small></span><span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  }).filter(Boolean);
  const others = phSections().filter(s => s.id !== st.sectionId).length;
  return `${desc ? `<p class="tlx-note">${escapeHtml(desc)}</p>` : ''}${opts}
    ${exc.length ? `<div class="tlx-grp is-calm">استثناءات طلاب (${exc.length})</div><div class="tlx-box">${exc.join('')}</div>` : '<p class="sp-txt">لاستثناء طالب: افتح محادثته ← «أذوناته».</p>'}
    ${p && others ? `<div class="tlx-btns sp-gap"><button type="button" class="tlx-btn is-ghost${st.confirmAllSecs ? ' is-confirm' : ''}" ${dis ? 'disabled' : ''} onclick="portalPresetAllSections('${cur}')">${st.confirmAllSecs ? `تأكيد: «${p[1]}» لكل الشعب` : `طبّق «${p[1]}» على كل شعبي`}</button></div>` : ''}`;
}

/* أيقونات خطية (DESIGN.md ق5). مسارات ثابتة، لا نص من المستخدم */
const PH_ICONS = {
  print: '<path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v6H7z"/>',
  publish: '<path d="M12 16V5M8 9l4-4 4 4M5 19h14"/>',
  allow: '<path d="M9 12l2 2 4-4M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>',
  view: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.6 3 5.5"/>',
  talk: '<path d="M4 5h16v11H9l-5 4z"/>',
  full: '<path d="M12 4l2.5 5 5.5.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.5-.8z"/>'
};
function phIcon(k){ return `<svg viewBox="0 0 24 24" aria-hidden="true">${PH_ICONS[k] || ''}</svg>`; }

/* دالة صرفة: أين وصلت الشعبة، وما الزر الرئيسي الواحد الآن.
   n: { total, none, unused, active, issued, printed, unpub } — issued: رموز محفوظة، وprinted منها ما طُبع. */
function phSetupPlan(n){
  const at = n.none === n.total ? 0 : (n.unpub ? 1 : (n.active || (n.issued && n.printed === n.issued) ? 3 : 2));
  if(n.none) return { at, main: 'new' };
  if(n.unpub) return { at, main: 'publish' };
  if(n.issued) return { at, main: 'print' };
  if(n.unused && !n.active) return { at, main: 'unused' };
  return { at, main: 'publish' };
}

function phSetupHtml(st){
  if(!st.sectionId) return phSectionsHtml(st, 'setup');
  const nowMs = Date.now();
  const students = crmStudentsOfSection(st.sectionId);
  if(!students.length) return '<div class="tlx-box tlx-empty"><b>لا طلاب في الشعبة</b><small>أضف طلابها أولًا من «الطلاب».</small></div>';
  const of = k => students.filter(s => phAccKey(st.accounts.get(s.id), nowMs) === k).length;
  const mine = students.filter(s => st.issued.has(s.id));
  const n = { total: students.length, none: of('none'), unused: of('unused'), active: of('active'), issued: mine.length,
    printed: mine.filter(s => st.issued.get(s.id).printed).length, unpub: students.filter(s => st.accounts.has(s.id) && !st.snaps.has(s.id)).length };
  const stopped = of('stopped');
  const { at, main } = phSetupPlan(n);
  const dis = st.busy || st.publishing || st.permBusy ? 'disabled' : '';
  const lastPub = students.map(s => st.snaps.get(s.id) || '').sort().pop() || '';
  const pubText = lastPub ? 'آخر نشر: ' + spDate(lastPub) : 'لم تُنشر بعد';
  const people = x => arabicCountPhrase(x, CRM_STUDENT_COUNT_FORMS);
  const sure = st.confirmAll === 'unused';
  const entered = n.active ? (n.active === n.total ? 'دخل كل الطلاب' : 'دخل ' + people(n.active)) : '';
  const left = n.unused ? `لم يدخل بعد: ${n.unused}` : '';

  /* زر رئيسي واحد (DESIGN.md ق1) */
  const m = {
    new: { t: n.none === n.total ? 'لنبدأ بالبطاقات' : `${n.none} بلا رمز صالح`, p: n.none === n.total ? ['ضغطة واحدة تجهّز الرموز وتنشر الصفحات وتفتح الطباعة.'] : ['أُضيفوا بعد البقية أو انتهت رموزهم.', entered],
      id: 'spCardsBtn', icon: 'print', b: st.busy ? 'جارٍ تجهيز الرموز...' : `${n.none === n.total ? 'تجهيز البطاقات وطباعتها' : 'تجهيز بطاقاتهم وطباعتها'} (${n.none})`, go: "spCardsAll('new')", h: n.none === n.total ? 'لا تحتاج أي خطوة قبلها' : 'لا يمسّ بطاقات غيرهم' },
    publish: { t: n.unpub ? 'بقي نشر الصفحات' : (entered || 'الصفحات منشورة'), p: n.unpub ? [`لم تُنشر صفحة ${people(n.unpub)}`] : [pubText, left],
      id: 'spPublishBtn', icon: 'publish', b: st.publishing ? 'جارٍ النشر...' : (n.unpub ? 'نشر صفحات الطلاب' : 'نشر آخر الدرجات للطلاب'), go: 'spPublish()', h: n.unpub ? 'لا يرى الطالب شيئًا قبل النشر' : (portalAutoOn() ? 'تعديل الدرجات يصل للطلاب وحده بعد دقائق' : 'تعديل الدرجات لا يصل للطلاب حتى تنشر') },
    print: { t: entered || (n.printed === n.issued ? 'بانتظار دخول الطلاب' : 'جاهزة للطباعة'), p: [pubText, entered ? left : 'لم يدخل أحد بعد'],
      id: 'spPrintBtn', icon: 'print', b: `طباعة بطاقات ${entered ? 'الباقين' : 'الدخول'} (${n.issued})`, go: "spPrintCards('issued')",
      h: n.unused > n.issued ? `بطاقات ${n.unused - n.issued} غيرهم صدرت قبل حفظ الرموز` : 'اطبعها متى شئت، من أي جهاز تدخل منه حسابك' },
    unused: { t: 'لم يدخل أحد بعد', p: [pubText, 'بطاقاتهم صدرت قبل حفظ الرموز'],
      id: 'spNewBtn', icon: 'key', b: sure ? `تأكيد: تُلغى رموز ${n.unused} وُزّعت` : `رموز جديدة وطباعتها (${n.unused})`, go: "spCardsAll('unused')", warn: sure,
      h: sure ? 'البطاقات التي وزّعتها عليهم لن تعمل بعدها. اضغط مرة ثانية للتأكيد.' : 'بطاقاتهم معهم؟ لا تحتاج شيئًا. الرموز الجديدة تُلغيها.' }
  }[main];
  const row = (icon, title, sub, go, o = {}) => `<button type="button" ${o.id ? `id="${o.id}"` : ''} class="tlx-row${o.bad ? ' is-danger' : ''}" ${o.free ? '' : dis} onclick="${go}"><span class="tlx-ic">${phIcon(icon)}</span><span class="tlx-row-main"><b>${escapeHtml(title)}</b><small>${escapeHtml(sub)}</small></span>${o.pill ? `<span class="tlx-pill ${o.cls || ''}">${escapeHtml(o.pill)}</span>` : ''}<span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  const rows = [];
  if(n.unused && n.active) rows.push(row('users', 'من لم يدخل بعد', 'اعرض أسماءهم', 'phShowUnused()', { pill: String(n.unused), cls: 'is-gold', free: true }));
  if(n.issued && main !== 'print') rows.push(row('print', `طباعة البطاقات المحفوظة (${n.issued})`, 'بلا رموز جديدة', "spPrintCards('issued')"));
  if(main !== 'publish' && at > 0) rows.push(row('publish', st.publishing ? 'جارٍ النشر...' : 'نشر آخر الدرجات للطلاب', pubText, 'spPublish()', { id: 'spPublishBtn' }));
  const it = st.interact, sec = crmSectionById(st.sectionId);
  const cur = it && it.ready ? piPresetOf(portalResolveFlags(it.perms, { teacherId: currentUser.id, studentId: '', sectionId: st.sectionId, gradeId: sec && sec.grade_level_id })) : '';
  const preset = PI_PRESETS.find(x => x[0] === cur);
  rows.push(row('allow', 'ما يُسمح للطلاب', 'المراسلة ورفع الحلول', "phSheet('perm')", { pill: cur ? (preset ? preset[1] : 'مخصّص') : '', cls: 'is-blue', free: true }));
  rows.push(row('view', 'ماذا يرى الطالب؟', 'درجاته وحضوره وواجباته', "phSheet('info')", { free: true }));
  if(n.active) rows.push(row('print', `بطاقات من دخل (${n.active})`, 'بلا رمز: يدخل بكلمة مروره', "spPrintCards('active')"));
  if(n.unused && main !== 'unused') rows.push(row('key', sure ? `تأكيد: تُلغى رموز ${n.unused} وُزّعت` : `رموز جديدة لمن لم يدخل (${n.unused})`, sure ? 'اضغط مرة ثانية للتأكيد' : 'لمن ضاعت بطاقته: تُلغي بطاقاتهم القديمة', "spCardsAll('unused')", { bad: true }));

  return `<section class="tlx-status">
      <div class="tlx-status-top"><div class="tlx-ring" role="img" aria-label="دخل ${n.active} من ${n.total}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/>${n.active ? `<circle class="is-fill${n.active === n.total ? ' is-ok' : ''}" cx="60" cy="60" r="52" pathLength="100" stroke-dasharray="${Math.round(n.active / n.total * 1000) / 10} 100"/>` : ''}</svg><span><b>${n.active}</b><small>من ${n.total}</small></span></div>
        <div><b class="tlx-status-t">${escapeHtml(m.t)}</b>${m.p.filter(Boolean).map(x => `<small>${escapeHtml(x)}</small>`).join('')}${stopped ? `<small>موقوفة: ${stopped} (تعيدها من «الطلاب»)</small>` : ''}</div></div>
      <ol class="tlx-steps">${['الرموز', 'النشر', 'الطباعة', 'دخول الطلاب'].map((x, i) => `<li class="${i < at ? 'is-ok' : i === at ? 'is-on' : ''}"${i === at ? ' aria-current="step"' : ''}><i aria-hidden="true">${i < at ? '✓' : i + 1}</i>${x}</li>`).join('')}</ol>
      <button type="button" id="${m.id}" class="tlx-btn is-navy is-main${m.warn ? ' is-confirm' : ''}" ${dis} onclick="${m.go}">${phIcon(m.icon)}${escapeHtml(m.b)}</button>
      <p class="tlx-status-h">${escapeHtml(m.h)}</p>
      ${phUnprinted(st) ? '<p class="tlx-note">تعذّر حفظ الرموز في حسابك: اطبعها قبل مغادرة الشاشة.</p>' : ''}
    </section>
    <div class="tlx-box">${rows.join('')}</div>
    ${n.total > n.none || lastPub ? portalAutoSwitchHtml() : ''}
    ${phSheetHtml(st)}`;
}

/* ورقة سفلية لخيار واحد من القائمة. داخل ما يعيد phRender رسمه، فتبقى مفتوحة أثناء الحفظ */
function phSheet(key){ const st = spState; if(!st || !spOpen()) return; st.sheet = key || null; st.confirmAllSecs = false; spRender(); }
function phSheetHtml(st){
  if(st.sheet !== 'perm' && st.sheet !== 'info') return '';
  const title = st.sheet === 'perm' ? 'ما يُسمح للطلاب' : 'ماذا يرى الطالب؟';
  const body = st.sheet === 'perm' ? phPermHtml(st) : `<p class="sp-txt">يدخل الطالب من <bdi dir="ltr">${escapeHtml(portalUrl())}</bdi> أو بمسح رمز بطاقته، ويرى آخر ما نشرته: درجاته بالبنود والاختبارات والمهام والواجبات والحضور والتشخيص والمتابعات والمواقف — عدا ملاحظاتك الخاصة.</p>
    <p class="sp-txt">${portalAutoOn() ? 'تعديل الدرجات يصل له وحده بعد دقيقة أو دقيقتين من آخر رصد، ما دام التطبيق مفتوحًا. وما عداها (كالحضور والمواقف) يصل مع أول تحديث أو نشر.' : 'تعديل الدرجات لا يصل له حتى تنشر.'} وتُنشر الصفحات تلقائيًا بعد قفل أي فترة.</p>
    <p class="sp-txt">بطاقة من دخل صفحته تُطبع بلا رمز: يدخل بكلمة مروره مرة، ثم تفتح صفحته مباشرة 30 يومًا.</p>`;
  return `<div class="crm-bsheet-overlay" onclick="if(event.target===this)phSheet(null)"><div class="crm-bsheet" role="dialog" aria-modal="true" aria-label="${title}"><div class="crm-bsheet-grab"></div>
    <div class="crm-bsheet-head"><b>${title}</b><button type="button" class="crm-bsheet-x" aria-label="إغلاق" onclick="phSheet(null)">✕</button></div>
    <div class="crm-bsheet-body ph-sheet"><p class="sp-txt">${escapeHtml(crmSectionLabel(st.sectionId))}</p>${body}</div></div></div>`;
}

function phShowUnused(){
  const st = spState;
  if(!st || !spOpen()) return;
  phSetTab('students');
  phSetFilter('unused');
}

/* ============ الإذن: خيار واحد لكل شعبة ============ */

async function portalSetPreset(sectionId, key){
  return phWritePreset([sectionId], key);
}

/* نقرة أولى تأكيد، والثانية تكتب الخيار لكل شعبة فيها طلاب */
async function portalPresetAllSections(key){
  const st = spState;
  if(!st || !spOpen() || st.busy || st.publishing || st.permBusy) return;
  if(!st.confirmAllSecs){ st.confirmAllSecs = true; spRender(); return; }
  st.confirmAllSecs = false;
  return phWritePreset(phSections().map(s => s.id), key);
}

async function phWritePreset(sectionIds, key){
  const st = spState;
  const p = PI_PRESETS.find(x => x[0] === key);
  if(!st || !spOpen() || !currentUser || !p || st.busy || st.publishing || st.permBusy) return;
  /* شعب المعلم نفسه فقط (crmSections محمّلة بتصفيته) */
  const ids = [...new Set(sectionIds)].filter(id => phId(id) && crmSectionById(id));
  if(!ids.length) return;
  if(typeof navigator !== 'undefined' && navigator.onLine === false){ showToast('لا يوجد اتصال بالإنترنت', 'error'); return; }
  const uid = currentUser.id;
  st.permBusy = true; /* التعطيل قبل أي await */
  spRender();
  try{
    const now = new Date().toISOString();
    const rows = ids.map(id => Object.assign({ teacher_id: uid, scope: 'section', scope_id: id, updated_at: now }, p[2]));
    for(const part of chunkArray(rows, 50)){
      const { error } = await sb.from('student_portal_permissions').upsert(part, { onConflict: 'teacher_id,scope,scope_id' });
      if(error) throw error;
    }
    if(spState === st && currentUser && currentUser.id === uid){
      /* إعادة القراءة من القاعدة (تعديل من جهاز آخر لا يُمحى بنسخة محلية قديمة) */
      const fresh = await portalLoadInteract(uid, phStudents(st).map(s => s.id));
      if(spState === st){ st.interact = fresh; phCacheAdd(st, uid, phStudents(st).map(s => s.id)); }
      showToast(`«${p[1]}» ${ids.length > 1 ? 'لـ' + ids.length + ' شعب' : 'لهذه الشعبة'} ✓`, 'ok');
    }
  } catch(e){
    showToast(piMissing(e) ? 'الميزة تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.permBusy = false;
    if(spState === st) spRender();
  }
}

/* ============ المحادثة داخل الشاشة ============ */

async function phOpenThread(studentId, tab){
  const st = spState;
  if(!st || !spOpen() || !piId(studentId) || st.busy || st.publishing || st.permBusy || st.hwBusy) return;
  phKeepDrafts(st);
  st.sheet = null;
  piStart(st.sectionId, tab);
  await piShowThread(studentId);
}

/* رجوع من المحادثة للتبويب نفسه (الرموز الصادرة باقية)، وإعادة العدّ (قرأ رسائل أو راجع حلولًا) */
async function phBack(){
  const st = spState;
  /* ما كُتب ولم يُرسل يبقى لطالبه إن عاد لمحادثته */
  if(piState){ piKeepDraft(piState); if(st){ st.piDrafts = piState.drafts; st.piHwDrafts = piState.hwDrafts; } }
  piState = null;
  phShowPane('sp');
  if(st && spOpen()){ spRender(); await spLoad(); }
}

/* ============ الرسم ============ */

function phRender(){
  const st = spState;
  const box = document.getElementById('spBody');
  if(!st || !box) return;
  phKeepDrafts(st);
  const it = st.interact && st.interact.ready ? st.interact : null;
  const q = st.queue && st.queue.ready ? st.queue : null;
  const students = phStudents(st);
  const nNeeds = phNeeds(it, students).length;
  const nHw = q ? q.hwPending.length : 0;
  const busy = st.busy || st.publishing || st.permBusy || st.hwBusy;
  const secs = phSections();
  const chip = (id, label) => `<button type="button" class="tlx-chip${(id || null) === st.sectionId ? ' is-on' : ''}${st.confirmSwitch && st.confirmSwitch === (id || 'all') ? ' is-confirm' : ''}" ${busy ? 'disabled' : ''} onclick="phSetSection(${id ? `'${phId(id)}'` : 'null'})">${escapeHtml(label)}</button>`;
  const count = { inbox: nNeeds, homework: nHw };
  const shown = st.tab === 'review' ? 'students' : st.tab; /* المراجعة شاشة داخل «الطلاب» (app-63) */
  const tabs = `<div class="tlx-seg ph-tabs" role="tablist">${PH_TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === shown}" class="${k === shown ? 'is-on' : ''}" onclick="phSetTab('${k}')">${l}${count[k] ? ` <span class="ph-n">${count[k]}</span>` : ''}</button>`).join('')}</div>`;
  let body;
  if(!st.loaded) body = '<div class="loading-state">جارِ التحميل...</div>';
  else if(st.tab === 'homework') body = phHwHtml(st);
  else if(st.tab === 'students') body = phStudentsHtml(st);
  else if(st.tab === 'review') body = rvHtml(st);
  else if(st.tab === 'setup') body = phSetupHtml(st);
  else body = phInboxHtml(st);
  box.innerHTML = `<button type="button" class="tlx-crumb${st.confirmExit ? ' is-confirm' : ''}" onclick="phExit()">› إدارة الصف</button>
    ${secs.length > 1 ? `<div class="tlx-chips tlx-scroll ph-secs">${chip(null, 'كل الشعب')}${secs.map(s => chip(s.id, phShortSection(s))).join('')}</div>`
      : `<div class="crm-gs-sub">${escapeHtml(st.sectionId ? crmSectionLabel(st.sectionId) : (secs[0] ? crmSectionLabel(secs[0].id) : ''))}</div>`}
    ${st.error ? `<p class="tlx-note">${spMissing(st.error) ? 'الميزة تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول).' : 'تعذّر التحميل — تحقق من الاتصال.'}</p>` : ''}
    ${phUnprinted(st) && st.tab !== 'setup' ? `<p class="tlx-note">صدرت رموز جديدة لم تُطبع بعد — <button type="button" class="tlx-crumb" onclick="phSetTab('setup')">اطبعها من «الإعداد»</button></p>` : ''}
    ${tabs}
    <div class="ph-body">${body}</div>`;
  /* الشعبة المختارة ظاهرة دائمًا في شريط الشعب */
  const on = box.querySelector && box.querySelector('.ph-secs .is-on');
  if(on && on.getBoundingClientRect && on.parentElement){
    const a = on.getBoundingClientRect(), c = on.parentElement.getBoundingClientRect();
    if(a.left < c.left || a.right > c.right) on.parentElement.scrollLeft += (a.left + a.right - c.left - c.right) / 2;
  }
}

/* ============ المداخل ============ */

/* صف في «الطلاب ← شعبي» (دائمًا) */
function portalHubEntryHtml(){
  return `<div class="tlx-box ph-entry"><button type="button" class="tlx-row" onclick="showPortalHub(null, 'inbox')"><span class="tlx-row-main"><b>صفحات الطلاب</b>
    <small>بطاقات الدخول، ورسائل طلابك وحلول واجباتهم</small></span><span class="tlx-chev" aria-hidden="true">‹</span></button></div>`;
}
