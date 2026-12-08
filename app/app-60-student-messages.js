'use strict';
/* ============================================================
   صفحات الطلاب — المرحلة 2: الرسائل وإذن التفاعل (STUDENT-PORTAL.md §5) — جهة المعلم
   ------------------------------------------------------------
   1) الإذن (student_portal_permissions): المعلم يسمح أو يمنع لكل مستوى — كل طلابه، مرحلة، شعبة، طالب — والأخص
      يغلب، والافتراضي ممنوع. portalResolveFlags مرآة حرفية لدالة القاعدة portal_feature_flags (اختبار يتحقق).
      يُضبط من نافذة «صفحات الطلاب» (app-58): ثلاثة مستويات للشعبة المفتوحة، وزر لكل طالب.
   2) الرسائل (student_portal_messages): صندوق في نافذة، والمحادثة مع كل طالب، والرد. فتح المحادثة يعلّم رسائل
      الطالب مقروءة. الطالب يرسل من صفحته /m (api/m.js) بدالة خادم تفحص جلسته وإذنه وحدّه اليومي.
   3) شريط «رسائل جديدة من طلابك» أعلى تبويب «اليوم».
   - كل استعلام بتصفية المعلم صراحةً (.eq('teacher_id', uid)) — لا اعتماد على RLS وحدها.
   - الأزرار تتعطل أثناء العملية؛ وأي نتيجة متأخرة بعد إغلاق النافذة أو تبديل الطالب أو المستخدم تُهمل (piToken).
   - كل نص من الطالب يمرّ بـescapeHtml.
   ============================================================ */

const PI_FEATURES = ['messages', 'self_assess', 'followup', 'homework'];
const PI_RANK = { student: 4, section: 3, grade: 2, all: 1 };
const PI_MAX = 2000;

let piState = null;   /* { token, sectionId|null, view: 'list'|'thread', studentId, rows, thread, busy, sending, error } */
let piToken = 0;
let piBannerToken = 0;

/* ============ دوال صرفة ============ */

/* الإذن الفعلي لطالب: لكل ميزة أخص مستوى ضبطه المعلم (طالب ← شعبة ← مرحلة ← الكل)، والافتراضي false.
   ctx: { teacherId, studentId, sectionId, gradeId } — مرآة portal_feature_flags في القاعدة. */
function portalResolveFlags(perms, ctx){
  const match = p => p && p.teacher_id === ctx.teacherId && (
    (p.scope === 'all' && p.scope_id === ctx.teacherId)
    || (p.scope === 'grade' && !!ctx.gradeId && p.scope_id === ctx.gradeId)
    || (p.scope === 'section' && !!ctx.sectionId && p.scope_id === ctx.sectionId)
    || (p.scope === 'student' && p.scope_id === ctx.studentId));
  const rows = (perms || []).filter(match).sort((a, b) => PI_RANK[b.scope] - PI_RANK[a.scope]);
  const out = {};
  PI_FEATURES.forEach(f => { const r = rows.find(p => p[f] === true || p[f] === false); out[f] = r ? r[f] : false; });
  return out;
}

/* قيمة مستوى واحد كما ضبطه المعلم: true / false / null (كالأعلى) */
function portalPermAt(perms, teacherId, scope, scopeId, feature){
  const r = (perms || []).find(p => p.teacher_id === teacherId && p.scope === scope && p.scope_id === scopeId);
  return r && (r[feature] === true || r[feature] === false) ? r[feature] : null;
}

/* رسائل المعلم (آخرها أولًا) ← محادثات لكل طالب: غير المقروء أولًا ثم الأحدث */
function portalThreads(msgs){
  const by = new Map();
  (msgs || []).forEach(m => {
    let t = by.get(m.student_id);
    if(!t){ t = { studentId: m.student_id, last: m, unread: 0, count: 0 }; by.set(m.student_id, t); }
    t.count++;
    if(m.sender === 'student' && !m.read_at) t.unread++;
    if(String(m.created_at) > String(t.last.created_at)) t.last = m;
  });
  return [...by.values()].sort((a, b) => (b.unread > 0) - (a.unread > 0) || String(b.last.created_at).localeCompare(String(a.last.created_at)));
}

function piTime(iso){
  const t = Date.parse(String(iso || ''));
  if(!isFinite(t)) return '';
  const d = new Date(t);
  const day = typeof shortDateAr === 'function' ? shortDateAr(localIsoDate(d)) : localIsoDate(d);
  return day + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function piStudent(id){
  return (typeof crmStudents !== 'undefined' ? crmStudents : []).find(s => s.id === id) || null;
}

function piMissing(e){
  const m = String((e && e.message) || '') + ' ' + String((e && e.code) || '');
  return /student_portal_(messages|permissions)|42P01|PGRST205/.test(m) && /does not exist|schema cache|could not find|42P01|PGRST205/i.test(m);
}

/* ============ الإذن: من نافذة «صفحات الطلاب» (app-58) ============ */

/* يُستدعى من spLoad: إذن المعلم كله + غير المقروء لطلاب الشعبة. لا يرمي (الميزة اختيارية قبل تحديث القاعدة). */
async function portalLoadInteract(uid, ids){
  const out = { perms: [], unread: new Map(), ready: true };
  try{
    const p = await sb.from('student_portal_permissions').select('id, teacher_id, scope, scope_id, messages, self_assess, followup, homework').eq('teacher_id', uid);
    if(p.error) throw p.error;
    out.perms = p.data || [];
    for(const part of chunkArray(ids, 100)){
      const u = await sb.from('student_portal_messages').select('student_id').eq('teacher_id', uid).eq('sender', 'student').is('read_at', null).in('student_id', part);
      if(u.error) throw u.error;
      (u.data || []).forEach(r => out.unread.set(r.student_id, (out.unread.get(r.student_id) || 0) + 1));
    }
  } catch(e){
    out.ready = false;
    out.missing = piMissing(e);
  }
  return out;
}

function piSeg(scope, scopeId, value, withInherit){
  const opts = [[true, 'مسموح'], [false, 'ممنوع']].concat(withInherit ? [[null, 'كالأعلى']] : []);
  const st = spState;
  const dis = st && (st.busy || st.publishing || st.permBusy) ? 'disabled' : '';
  return `<div class="tlx-seg sp-seg">${opts.map(([v, l]) => `<button type="button" class="${v === value ? 'is-on' : ''}" ${dis}
    onclick="portalSetPerm('${scope}', '${escapeHtml(scopeId)}', 'messages', ${v === null ? 'null' : v})">${l}</button>`).join('')}</div>`;
}

/* قسم «التفاعل» في نافذة صفحات الطلاب */
function portalInteractHtml(st){
  const it = st.interact;
  if(!it) return '';
  if(!it.ready) return `<div class="tlx-sec">رسائل الطلاب</div><p class="tlx-note">${it.missing ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول).' : 'تعذّر تحميل الرسائل — تحقق من الاتصال.'}</p>`;
  const uid = currentUser.id;
  const sec = crmSectionById(st.sectionId);
  const gradeId = sec && sec.grade_level_id;
  const grade = gradeId ? crmGradeLevels.find(g => g.id === gradeId) : null;
  const unread = [...it.unread.values()].reduce((a, b) => a + b, 0);
  const allV = portalPermAt(it.perms, uid, 'all', uid, 'messages');
  return `<div class="tlx-sec">رسائل الطلاب</div>
    <p class="sp-txt">يرسل الطالب لك من صفحته سؤالًا أو أي أمر بينك وبينه، إن سمحت له. الأخص يغلب: الطالب ثم الشعبة ثم المرحلة ثم كل طلابك.</p>
    <div class="tlx-box">
      <div class="tlx-ans"><div class="tlx-ans-top"><span>كل طلابي</span></div>${piSeg('all', uid, allV === null ? false : allV, false)}</div>
      ${grade ? `<div class="tlx-ans"><div class="tlx-ans-top"><span>المرحلة: ${escapeHtml(grade.name)}</span></div>${piSeg('grade', gradeId, portalPermAt(it.perms, uid, 'grade', gradeId, 'messages'), true)}</div>` : ''}
      <div class="tlx-ans"><div class="tlx-ans-top"><span>هذه الشعبة</span></div>${piSeg('section', st.sectionId, portalPermAt(it.perms, uid, 'section', st.sectionId, 'messages'), true)}</div>
    </div>
    <button type="button" class="tlx-btn is-ghost sp-gap" onclick="openPortalInbox('${escapeHtml(st.sectionId)}')">صندوق رسائل الشعبة${unread ? ` (${unread} ${unread === 1 ? 'جديدة' : 'جديدة'})` : ''}</button>`;
}

/* سطر الطالب في النافذة: إذنه الفعلي، وغير المقروء، وتخصيصه */
function portalStudentInteractHtml(st, s){
  const it = st.interact;
  if(!it || !it.ready) return '';
  const uid = currentUser.id;
  const sec = crmSectionById(s.section_id);
  const eff = portalResolveFlags(it.perms, { teacherId: uid, studentId: s.id, sectionId: s.section_id, gradeId: sec && sec.grade_level_id }).messages;
  const own = portalPermAt(it.perms, uid, 'student', s.id, 'messages');
  const n = it.unread.get(s.id) || 0;
  return `<div class="sp-int"><small>الرسائل: ${eff ? 'مسموحة' : 'ممنوعة'}${own === null ? ' (كالشعبة)' : ' (له خاصة)'}</small>
    ${n ? `<span class="tlx-pill is-new">${n} جديدة</span>` : ''}</div>
    ${piSeg('student', s.id, own, true)}
    <div class="tlx-btns"><button type="button" class="tlx-btn is-ghost" onclick="openPortalThread('${escapeHtml(s.id)}', '${escapeHtml(st.sectionId)}')">المحادثة</button></div>`;
}

async function portalSetPerm(scope, scopeId, feature, value){
  const st = spState;
  if(!st || st.busy || st.publishing || st.permBusy || !currentUser) return;
  if(!PI_RANK[scope] || PI_FEATURES.indexOf(feature) < 0) return;
  if(scope === 'all' && value === null) value = false; /* «كل طلابي» لا أعلى منه */
  const uid = currentUser.id;
  st.permBusy = true; /* التعطيل قبل أي await */
  spRender();
  try{
    const row = { teacher_id: uid, scope, scope_id: scope === 'all' ? uid : scopeId, updated_at: new Date().toISOString() };
    row[feature] = value;
    const { error } = await sb.from('student_portal_permissions').upsert(row, { onConflict: 'teacher_id,scope,scope_id' });
    if(error) throw error;
    if(spState === st && currentUser && currentUser.id === uid){
      /* إعادة القراءة من القاعدة (تعديل من جهاز آخر لا يُمحى بنسخة محلية قديمة) */
      const ids = crmStudentsOfSection(st.sectionId).map(x => x.id);
      st.interact = await portalLoadInteract(uid, ids);
      showToast(value === true ? 'سُمح بالرسائل ✓' : (value === false ? 'مُنعت الرسائل' : 'صار كالمستوى الأعلى'), 'ok');
    }
  } catch(e){
    showToast(piMissing(e) ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.permBusy = false;
    if(spState === st) spRender();
  }
}

/* ============ صندوق الرسائل والمحادثة (نافذة) ============ */

function piOpen(){ return !!piState && piState.token === piToken; }

function piStartModal(sectionId){
  if(typeof spState !== 'undefined') spState = null; /* نافذة صفحات الطلاب تُستبدل بهذه */
  piToken++;
  piState = { token: piToken, sectionId: sectionId || null, view: 'list', studentId: null, rows: [], thread: [], busy: false, sending: false, error: null, loaded: false };
  showInfoModal('<div id="piBody" style="text-align:right;"><div class="loading-state">جارِ التحميل...</div></div>', '480px');
  const cancel = document.getElementById('confirmCancelBtn');
  const tok = piToken;
  if(cancel){
    const onClose = () => { if(piState && piState.token === tok) piState = null; cancel.removeEventListener('click', onClose); portalInboxBannerRefresh(); };
    cancel.addEventListener('click', onClose);
  }
}

async function openPortalInbox(sectionId){
  if(!currentUser) return;
  piStartModal(sectionId);
  await piLoadList();
}

async function openPortalThread(studentId, sectionId){
  if(!currentUser || !studentId) return;
  piStartModal(sectionId);
  await piShowThread(studentId);
}

async function piLoadList(){
  const st = piState;
  if(!st || !currentUser) return;
  const uid = currentUser.id;
  st.view = 'list'; st.studentId = null; st.loaded = false; st.error = null;
  piRender();
  let rows = [], error = null;
  try{
    let q = sb.from('student_portal_messages').select('id, student_id, sender, body, created_at, read_at').eq('teacher_id', uid);
    if(st.sectionId){
      const ids = crmStudentsOfSection(st.sectionId).map(s => s.id);
      if(!ids.length){ rows = []; q = null; }
      else q = q.in('student_id', ids.slice(0, 200));
    }
    if(q){
      const r = await q.order('created_at', { ascending: false }).limit(500);
      if(r.error) throw r.error;
      rows = r.data || [];
    }
  } catch(e){ error = e; }
  if(piState !== st || !piOpen() || !currentUser || currentUser.id !== uid || st.view !== 'list') return;
  st.rows = portalThreads(rows); st.error = error; st.loaded = true;
  piRender();
}

async function piShowThread(studentId){
  const st = piState;
  if(!st || !currentUser) return;
  const uid = currentUser.id;
  st.view = 'thread'; st.studentId = studentId; st.thread = []; st.loaded = false; st.error = null;
  piRender();
  let rows = [], error = null;
  try{
    const r = await sb.from('student_portal_messages').select('id, student_id, sender, body, created_at, read_at')
      .eq('teacher_id', uid).eq('student_id', studentId).order('created_at', { ascending: false }).limit(100);
    if(r.error) throw r.error;
    rows = (r.data || []).filter(m => m.student_id === studentId).reverse();
    if(rows.some(m => m.sender === 'student' && !m.read_at)){
      await sb.from('student_portal_messages').update({ read_at: new Date().toISOString() })
        .eq('teacher_id', uid).eq('student_id', studentId).eq('sender', 'student').is('read_at', null);
    }
  } catch(e){ error = e; }
  if(piState !== st || !piOpen() || !currentUser || currentUser.id !== uid || st.studentId !== studentId) return;
  st.thread = rows; st.error = error; st.loaded = true;
  piRender();
}

async function piSend(){
  const st = piState;
  if(!st || st.sending || st.view !== 'thread' || !currentUser) return;
  const box = document.getElementById('piText');
  const body = String((box && box.value) || '').trim();
  if(!body){ showToast('اكتب ردك أولًا', 'error'); return; }
  if(body.length > PI_MAX){ showToast('الرسالة أطول من ' + PI_MAX + ' حرف', 'error'); return; }
  if(typeof navigator !== 'undefined' && navigator.onLine === false){ showToast('لا يوجد اتصال بالإنترنت', 'error'); return; }
  const uid = currentUser.id, sid = st.studentId;
  st.sending = true; /* التعطيل قبل أي await */
  st.draft = body;
  piRender();
  try{
    const { error } = await sb.from('student_portal_messages').insert({ teacher_id: uid, student_id: sid, sender: 'teacher', body });
    if(error) throw error;
    if(piState === st && st.studentId === sid){ st.draft = ''; showToast('أُرسل الرد ✓', 'ok'); }
  } catch(e){
    showToast(piMissing(e) ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّر الإرسال: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.sending = false;
  }
  if(piState === st && piOpen() && st.studentId === sid) await piShowThread(sid);
}

function piRender(){
  const st = piState;
  const box = document.getElementById('piBody');
  if(!st || !box) return;
  const back = st.sectionId ? `<button type="button" class="tlx-crumb" onclick="openStudentPortal('${escapeHtml(st.sectionId)}')">› صفحات الطلاب</button>` : '';
  const err = st.error ? `<p class="tlx-note">${piMissing(st.error) ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول).' : 'تعذّر التحميل — تحقق من الاتصال.'}</p>` : '';
  if(st.view === 'thread'){
    const s = piStudent(st.studentId);
    const msgs = st.thread.map(m => `<div class="pi-bub ${m.sender === 'student' ? 'is-st' : 'is-me'}">${escapeHtml(m.body)}
      <small>${m.sender === 'student' ? 'الطالب' : 'أنت' + (m.read_at ? ' · قرأها' : '')} · ${escapeHtml(piTime(m.created_at))}</small></div>`).join('');
    box.innerHTML = `<button type="button" class="tlx-crumb" onclick="piLoadList()">› الرسائل</button>
      <h3 style="margin:0 0 2px;font-size:15px;color:var(--navy);">${escapeHtml(s ? s.full_name : 'طالب')}</h3>
      ${s && s.section_id ? `<div class="crm-gs-sub">${escapeHtml(crmSectionLabel(s.section_id))}</div>` : ''}
      ${err}
      ${!st.loaded ? '<div class="loading-state">جارِ التحميل...</div>' : `<div class="pi-chat">${msgs || '<p class="sp-txt">لا رسائل بعد. اكتب أول رسالة له.</p>'}</div>`}
      <label class="tlx-lbl" for="piText">ردك</label>
      <textarea id="piText" class="tlx-inp pi-inp" maxlength="${PI_MAX}" ${st.sending ? 'disabled' : ''}>${escapeHtml(st.draft || '')}</textarea>
      <button type="button" class="tlx-btn is-navy sp-main" ${st.sending ? 'disabled' : ''} onclick="piSend()">${st.sending ? 'جارٍ الإرسال...' : 'إرسال'}</button>
      <p class="sp-txt">يظهر ردك في صفحة الطالب عند دخوله، حتى لو كانت الرسائل ممنوعة عليه.</p>`;
    return;
  }
  const rows = st.rows.map(t => {
    const s = piStudent(t.studentId);
    const who = t.last.sender === 'student' ? '' : 'أنت: ';
    return `<button type="button" class="tlx-row" onclick="piShowThread('${escapeHtml(t.studentId)}')"><span class="tlx-row-main">
      <b>${escapeHtml(s ? s.full_name : 'طالب')}</b><small>${escapeHtml(who + String(t.last.body).slice(0, 80))} · ${escapeHtml(piTime(t.last.created_at))}</small></span>
      ${t.unread ? `<span class="tlx-pill is-new">${t.unread} جديدة</span>` : ''}<span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  }).join('');
  const unread = st.rows.filter(t => t.unread).length;
  box.innerHTML = `${back}<h3 style="margin:0 0 2px;font-size:15px;color:var(--navy);">رسائل الطلاب</h3>
    <div class="crm-gs-sub">${st.sectionId ? escapeHtml(crmSectionLabel(st.sectionId)) : 'كل طلابي'}</div>
    ${err}
    ${!st.loaded ? '<div class="loading-state">جارِ التحميل...</div>'
      : (rows ? `${unread ? `<div class="tlx-grp">تحتاج ردك (${unread})</div>` : ''}<div class="tlx-box">${rows}</div>`
        : '<div class="tlx-box tlx-empty"><b>لا رسائل بعد</b><small>اسمح بالرسائل من «صفحات الطلاب» في كشف الدرجات، أو افتح محادثة طالب واكتب له.</small></div>')}`;
}

/* ============ شريط «رسائل جديدة» في تبويب اليوم ============ */

async function portalInboxBannerRefresh(){
  const host = document.getElementById('spInboxBanner');
  if(!host || !currentUser) return;
  const uid = currentUser.id;
  const tok = ++piBannerToken;
  let n = 0;
  try{
    const r = await sb.from('student_portal_messages').select('id', { count: 'exact', head: true })
      .eq('teacher_id', uid).eq('sender', 'student').is('read_at', null);
    n = r && !r.error ? (r.count || 0) : 0;
  } catch(e){ n = 0; }
  if(tok !== piBannerToken || !currentUser || currentUser.id !== uid) return;
  if(!n){ host.style.display = 'none'; host.innerHTML = ''; return; }
  host.innerHTML = `<button type="button" class="tlx-row" onclick="openPortalInbox(null)"><span class="tlx-row-main"><b>رسائل جديدة من طلابك</b>
    <small>من صفحاتهم — افتح لتقرأ وترد</small></span><span class="tlx-pill is-new">${n}</span><span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  host.style.display = '';
}
