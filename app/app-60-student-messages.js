'use strict';
/* ============================================================
   صفحات الطلاب — المرحلة 2: الرسائل وإذن التفاعل (STUDENT-PORTAL.md §5) — جهة المعلم
   ------------------------------------------------------------
   1) الإذن (student_portal_permissions): المعلم يسمح أو يمنع لكل مستوى — كل طلابه، مرحلة، شعبة، طالب — والأخص
      يغلب، والافتراضي ممنوع. portalResolveFlags مرآة حرفية لدالة القاعدة portal_feature_flags (اختبار يتحقق).
      يُضبط من شاشة «صفحات الطلاب» (app-61): خيار واحد لكل شعبة (PI_PRESETS)، واستثناء طالب من محادثته.
   2) الرسائل (student_portal_messages): المحادثة مع كل طالب داخل الشاشة (#piBody)، والرد. فتح المحادثة يعلّم رسائل
      الطالب مقروءة. الطالب يرسل من صفحته /m (api/m.js) بدالة خادم تفحص جلسته وإذنه وحدّه اليومي.
   3) شريط «صفحات الطلاب: ينتظرك n» أعلى تبويب «اليوم» (رسائل، حلول، يريد الحديث).
   - كل استعلام بتصفية المعلم صراحةً (.eq('teacher_id', uid)) — لا اعتماد على RLS وحدها.
   - الأزرار تتعطل أثناء العملية؛ وأي نتيجة متأخرة بعد مغادرة الشاشة أو تبديل الطالب أو المستخدم تُهمل (piToken).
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

/* ============ الإذن ============ */

/* يُستدعى من spLoad: إذن المعلم كله + غير المقروء لطلاب الشعبة. لا يرمي (الميزة اختيارية قبل تحديث القاعدة). */
async function portalLoadInteract(uid, ids){
  const out = { perms: [], unread: new Map(), agreed: new Map(), selfWeek: new Map(), hwPending: new Map(), ready: true };
  const week = piWeekStart();
  try{
    const p = await sb.from('student_portal_permissions').select('id, teacher_id, scope, scope_id, messages, self_assess, followup, homework').eq('teacher_id', uid);
    if(p.error) throw p.error;
    out.perms = p.data || [];
    for(const part of chunkArray(ids, 100)){
      const u = await sb.from('student_portal_messages').select('student_id').eq('teacher_id', uid).eq('sender', 'student').is('read_at', null).in('student_id', part);
      if(u.error) throw u.error;
      (u.data || []).forEach(r => out.unread.set(r.student_id, (out.unread.get(r.student_id) || 0) + 1));
      /* ما اختاره الطالب من صفحته في متابعاته المفتوحة (ليعرف المعلم أن طالبه اتفق أو يريد الحديث) */
      const a = await sb.from('classroom_followups').select('student_id, agreement').eq('teacher_id', uid).eq('status', 'open').is('group_id', null).in('student_id', part);
      if(!a.error) (a.data || []).forEach(r => {
        const g = r.agreement;
        if(g && g.mode === 'portal' && (g.status === 'agreed' || g.status === 'wants_talk') && out.agreed.get(r.student_id) !== 'wants_talk') out.agreed.set(r.student_id, g.status);
      });
      /* من قيّم نفسه هذا الأسبوع (قبل تحديث القاعدة لا جدول: يُهمل بصمت) */
      const sa = await sb.from('student_portal_self_assessments').select('student_id, answers, note').eq('teacher_id', uid).eq('week_start', week).in('student_id', part);
      if(!sa.error) (sa.data || []).forEach(r => out.selfWeek.set(r.student_id, r));
      const hp = await sb.from('student_portal_homework_files').select('student_id').eq('teacher_id', uid).eq('review_status', 'pending').in('student_id', part);
      if(!hp.error) (hp.data || []).forEach(r => out.hwPending.set(r.student_id, (out.hwPending.get(r.student_id) || 0) + 1));
    }
  } catch(e){
    out.ready = false;
    out.missing = piMissing(e);
  }
  return out;
}

/* معرّف للاستعمال داخل onclick: UUID فقط (escapeHtml لا يحمي نص JS داخل سمة) */
function piId(x){ return /^[0-9a-f-]{36}$/i.test(String(x || '')) ? String(x) : ''; }

/* «رسالة جديدة» / «رسالتان جديدتان» / «3 رسائل جديدة» */
function piNewText(n){
  return n === 1 ? 'رسالة جديدة' : (n === 2 ? 'رسالتان جديدتان' : n + (n <= 10 ? ' رسائل جديدة' : ' رسالة جديدة'));
}

/* سياق إذن طالب (شعبته ومرحلته الحاليتان) */
function piCtx(uid, s){
  const sec = s && s.section_id ? crmSectionById(s.section_id) : null;
  return { teacherId: uid, studentId: s ? s.id : '', sectionId: s ? s.section_id : null, gradeId: sec ? sec.grade_level_id : null };
}

/* قيمة المستوى الأعلى الفعلية (لوصف «مثل …») — نفس الحساب بعد إسقاط هذا المستوى وما دونه */
function piParentValue(perms, uid, scope, ctx, feature){
  const rank = PI_RANK[scope];
  return portalResolveFlags((perms || []).filter(p => PI_RANK[p.scope] < rank), ctx)[feature || 'messages'];
}

/* الميزات التي يتحكم فيها المعلم الآن من الواجهة (تُضاف البقية مع مراحلها) */
const PI_UI_FEATURES = [['messages', 'السماح للطالب بمراسلتك', 'الرسائل'], ['self_assess', 'السماح للطالب بتقييم نفسه أسبوعيًا من صفحته', 'التقييم'],
  ['followup', 'السماح للطالب بالموافقة على اتفاق المتابعة من صفحته', 'الاتفاق'],
  ['homework', 'السماح للطالب برفع حلول واجباته من صفحته', 'الواجبات']];

/* التقييم الذاتي: مرآة حرفية لـSA_ITEMS/SA_SCALES في api/m.js ومفاتيح portal_self_assess (اختبار يقارن) */
const SA_SCALES = {
  c: ['نادرًا', 'أحيانًا', 'غالبًا', 'دائمًا'],
  u: ['لم أفهم', 'فهمت قليلًا', 'فهمت أغلبه', 'فهمت كله']
};
const SA_ITEMS = [
  { key: 'c_attend', part: 'c', text: 'أحضر الحصة في موعدها' },
  { key: 'c_hw', part: 'c', text: 'أسلّم واجباتي في وقتها' },
  { key: 'c_part', part: 'c', text: 'أشارك وأسأل في الحصة' },
  { key: 'c_rules', part: 'c', text: 'ألتزم بقواعد الصف' },
  { key: 'u_lessons', part: 'u', text: 'فهمي لدروس هذا الأسبوع' },
  { key: 'u_alone', part: 'u', text: 'أحل التمارين وحدي', opts: ['لا أقدر', 'بمساعدة كثيرة', 'بمساعدة قليلة', 'وحدي تمامًا'] },
  { key: 'u_test', part: 'u', text: 'جاهزيتي للاختبار القادم', opts: ['لست جاهزًا', 'قليلًا', 'غالبًا', 'جاهز تمامًا'] }
];
const saOpts = it => it.opts || SA_SCALES[it.part];

/* بداية أسبوع التقييم (الأحد) بتاريخ الجهاز — كما تحسبه القاعدة بتوقيت الرياض */
function piWeekStart(d){
  const now = d ? new Date(d) : new Date();
  let iso;
  try { iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
  catch(e){ iso = localIsoDate(now); }
  const x = new Date(iso + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() - x.getUTCDay());
  return x.toISOString().slice(0, 10);
}

/* متوسط جزء (c التزام / u فهم) من 4، بمنزلة عشرية، أو null */
function saAvg(answers, part){
  const v = SA_ITEMS.filter(it => it.part === part).map(it => answers && answers[it.key]).filter(x => [1, 2, 3, 4].includes(x));
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null;
}

/* يحتاج انتباهك: متوسط فهمه 2 فأقل أو بند فهم بـ«1» */
function saStruggling(answers){
  const u = saAvg(answers, 'u');
  return (u !== null && u <= 2) || SA_ITEMS.some(it => it.part === 'u' && answers && answers[it.key] === 1);
}

/* قسم «تقييمه لنفسه» في محادثة الطالب: آخر أسبوع ببنوده، وما قبله سطرًا لكل أسبوع */
function saHistoryHtml(rows){
  if(!rows || !rows.length) return '';
  const [last, ...older] = rows;
  const a = last.answers || {};
  const items = SA_ITEMS.map(it => {
    const v = a[it.key];
    const ok = [1, 2, 3, 4].includes(v);
    const label = ok ? saOpts(it)[v - 1] : '—';
    return `<div class="tlx-ans"><div class="tlx-ans-top"><span>${escapeHtml(it.text)}</span><span class="tlx-pill ${!ok ? '' : (v === 1 ? 'is-red' : (v === 2 ? 'is-gold' : 'is-ok'))}">${escapeHtml(label)}</span></div></div>`;
  }).join('');
  const line = r => `التزام ${saAvg(r.answers, 'c') ?? '—'} من 4 · فهم ${saAvg(r.answers, 'u') ?? '—'} من 4`;
  /* اتجاه الفهم عن الأسبوع السابق */
  const u0 = saAvg(a, 'u'), u1 = older.length ? saAvg(older[0].answers, 'u') : null;
  const trend = u0 !== null && u1 !== null && u0 !== u1 ? (u0 > u1 ? ' · فهمه تحسّن عن الأسبوع الماضي' : ' · فهمه أقل من الأسبوع الماضي') : '';
  return `<div class="tlx-sec">تقييمه لنفسه</div>
    <p class="sp-txt">أسبوع ${escapeHtml(shortDateAr(last.week_start))} — ${line(last)}${trend}</p>
    <div class="tlx-box">${items}</div>
    ${last.note ? `<p class="sp-txt">يريد أن تعيد شرح: <bdi>${escapeHtml(last.note)}</bdi></p>` : ''}
    ${older.length ? `<div class="tlx-grp is-calm">الأسابيع السابقة</div>${older.map(r => `<p class="sp-txt">${escapeHtml(shortDateAr(r.week_start))}: ${line(r)}${r.note ? ' · <bdi>' + escapeHtml(r.note) + '</bdi>' : ''}</p>`).join('')}` : ''}`;
}

/* شريط ثلاثي: مسموح / ممنوع / مثل الأعلى (بقيمته الحالية) */
function piSeg(scope, scopeId, value, inheritLabel, disabled, feature){
  const id = scope === 'all' ? 'all' : piId(scopeId);
  const f = feature || 'messages';
  if(!id || PI_FEATURES.indexOf(f) < 0) return '';
  const opts = [[true, 'مسموح'], [false, 'ممنوع']].concat(inheritLabel ? [[null, inheritLabel]] : []);
  return `<div class="tlx-seg sp-seg">${opts.map(([v, l]) => `<button type="button" class="${v === value ? 'is-on' : ''}" ${disabled ? 'disabled' : ''}
    onclick="portalSetPerm('${scope}', '${id}', '${f}', ${v === null ? 'null' : v})">${escapeHtml(l)}</button>`).join('')}</div>`;
}
const piOnOff = v => v ? 'مسموح' : 'ممنوع';

/* شارات تقييم الأسبوع في سطر الطالب: من يحتاج انتباهك يظهر بلا فتح محادثته */
function piSelfPills(r){
  if(!r) return '';
  return (saStruggling(r.answers) ? '<span class="tlx-pill is-gold">فهمه ضعيف هذا الأسبوع</span>' : '<span class="tlx-pill is-blue">قيّم نفسه</span>')
    + (r.note ? '<span class="tlx-pill is-gold">يطلب إعادة شرح</span>' : '');
}

/* داخل صف الطالب المفتوح (تبويب «الطلاب»): إذنه الفعلي، وما ينتظرك منه، وزر محادثته */
function portalStudentInteractHtml(st, s){
  const it = st.interact;
  if(!it || !it.ready) return '';
  const uid = currentUser.id;
  const flags = portalResolveFlags(it.perms, piCtx(uid, s));
  const own = PI_UI_FEATURES.filter(([f]) => portalPermAt(it.perms, uid, 'student', s.id, f) !== null).map(x => x[2]);
  const ag = it.agreed && it.agreed.get(s.id);
  const hasAcc = !!(st.accounts && st.accounts.get(s.id));
  const blocked = st.busy || st.publishing || st.permBusy || st.hwBusy;
  const id = piId(s.id);
  const on = PI_UI_FEATURES.filter(([f]) => flags[f]).map(x => x[2]);
  return `<div class="sp-int"><small>${on.length ? 'مسموح له: ' + on.join('، ') : 'اطلاع فقط'}${own.length ? ' · استثناء: ' + own.join('، ') : ''}</small>
    ${piSelfPills(it.selfWeek && it.selfWeek.get(s.id))}
    ${it.hwPending && it.hwPending.get(s.id) ? `<span class="tlx-pill is-blue">واجب للمراجعة (${it.hwPending.get(s.id)})</span>` : ''}
    ${ag ? `<span class="tlx-pill ${ag === 'agreed' ? 'is-ok' : 'is-gold'}">${ag === 'agreed' ? 'اتفق من صفحته' : 'يريد الحديث معك'}</span>` : ''}</div>
    ${hasAcc && id ? `<button type="button" class="tlx-btn is-navy sp-main sp-chat" ${blocked ? 'disabled' : ''} onclick="phOpenThread('${id}')">المحادثة وواجباته وأذوناته</button>` : ''}`;
}

/* حفظ إذن مستوى. يعمل من نافذة صفحات الطلاب (spState) أو من محادثة طالب (piState). */
async function portalSetPerm(scope, scopeId, feature, value){
  if(!currentUser || !PI_RANK[scope] || PI_FEATURES.indexOf(feature) < 0) return;
  /* المحادثة مفتوحة داخل الشاشة: الإذن لها؛ وإلا للشاشة نفسها */
  const pi = piOpen() ? piState : null;
  const sp = !pi && typeof spState !== 'undefined' && spState && spOpen() ? spState : null;
  const host = sp || pi;
  if(!host || host.busy || host.publishing || host.permBusy || host.sending) return;
  if(scope === 'all') value = value === true; /* «كل طلابي» لا أعلى منه */
  else if(!piId(scopeId)) return;
  const uid = currentUser.id;
  host.permBusy = true; /* التعطيل قبل أي await */
  sp ? spRender() : piRender();
  try{
    const row = { teacher_id: uid, scope, scope_id: scope === 'all' ? uid : scopeId, updated_at: new Date().toISOString() };
    row[feature] = value;
    const { error } = await sb.from('student_portal_permissions').upsert(row, { onConflict: 'teacher_id,scope,scope_id' });
    if(error) throw error;
    if(currentUser && currentUser.id === uid){
      /* إعادة القراءة من القاعدة (تعديل من جهاز آخر لا يُمحى بنسخة محلية قديمة) */
      if(sp && spState === sp){
        const fresh = await portalLoadInteract(uid, phStudents(sp).map(x => x.id));
        if(spState === sp) sp.interact = fresh;
      } else if(pi && piState === pi){
        const p = await sb.from('student_portal_permissions').select('id, teacher_id, scope, scope_id, messages, self_assess, followup, homework').eq('teacher_id', uid);
        if(!p.error) pi.perms = p.data || [];
      }
      const where = { all: 'كل طلابك', grade: 'المرحلة', section: 'الشعبة', student: 'هذا الطالب' }[scope];
      const what = { messages: 'الرسائل', self_assess: 'التقييم الذاتي', followup: 'اتفاق المتابعة', homework: 'الواجبات' }[feature];
      showToast(value === true ? 'سُمح بـ' + what + ' لـ' + where : (value === false ? 'مُنع ' + what + ' عن ' + where : 'رجع ' + where + ' لإعداد المستوى الأعلى في ' + what), 'ok');
    }
  } catch(e){
    showToast(piMissing(e) ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    host.permBusy = false;
    if(sp && spState === sp) spRender();
    if(pi && piState === pi) piRender();
  }
}

/* ============ المحادثة داخل شاشة «صفحات الطلاب» (app-61) ============ */

function piOpen(){ return !!piState && piState.token === piToken && (typeof phVisible !== 'function' || phVisible()); }

/* تبويبات المحادثة: المحادثة | واجباته | تقييمه | أذوناته */
const PI_TABS = [['chat', 'المحادثة'], ['hw', 'واجباته'], ['self', 'تقييمه'], ['perm', 'أذوناته']];

/* حالة المحادثة فوق حالة الشاشة (spState تبقى: الرموز الصادرة لا تضيع) */
function piStart(sectionId, tab){
  piToken++;
  piState = { token: piToken, sectionId: piId(sectionId) || null, view: 'thread', tab: PI_TABS.some(([k]) => k === tab) ? tab : null,
    studentId: null, thread: [], perms: [], hwDrafts: (typeof spState !== 'undefined' && spState && spState.piHwDrafts) || {},
    drafts: (piState && piState.drafts) || (typeof spState !== 'undefined' && spState && spState.piDrafts) || Object.create(null), busy: false, sending: false, permBusy: false, error: null, loaded: false };
  if(typeof phShowPane === 'function') phShowPane('pi');
}

async function openPortalInbox(sectionId){
  if(!currentUser) return;
  return showPortalHub(piId(sectionId) ? sectionId : null, 'inbox');
}

async function openPortalThread(studentId, sectionId){
  if(!currentUser || !piId(studentId)) return;
  if(!(typeof spState !== 'undefined' && spState && spOpen())) await showPortalHub(sectionId, 'inbox');
  if(!spState || !spOpen()) return;
  piStart(spState.sectionId);
  await piShowThread(studentId);
}

function piSetTab(tab){
  const st = piState;
  if(!st || !piOpen() || !PI_TABS.some(([k]) => k === tab)) return;
  piKeepDraft(st);
  st.tab = tab;
  piRender();
}

/* نص الرد المكتوب يُحفظ لطالبه قبل أي إعادة رسم (لا يضيع، ولا ينتقل لطالب آخر) */
function piKeepDraft(st){
  const box = typeof document !== 'undefined' ? document.getElementById('piText') : null;
  const sid = box && box.dataset ? box.dataset.sid : '';
  if(sid && typeof box.value === 'string') st.drafts[sid] = box.value;
  /* ملاحظات مراجعة الواجبات المكتوبة (لا تضيع بإعادة الرسم) */
  if(typeof document !== 'undefined' && document.querySelectorAll){
    st.hwDrafts = st.hwDrafts || {};
    document.querySelectorAll('textarea[id^="piFb-"]').forEach(t => { st.hwDrafts[t.id.slice(5)] = t.value; });
  }
}

function piStudentAny(id){
  return piStudent(id) || (typeof crmArchivedStudents !== 'undefined' ? crmArchivedStudents.find(s => s.id === id) : null) || null;
}

async function piShowThread(studentId){
  const st = piState;
  if(!st || !currentUser || !piId(studentId)) return;
  const uid = currentUser.id;
  piKeepDraft(st);
  st.view = 'thread'; st.studentId = studentId; st.thread = []; st.selfRows = []; st.hwFiles = []; st.loaded = false; st.error = null;
  piRender();
  let rows = [], error = null, perms = st.perms || [], selfRows = [], hwFiles = [], unreadN = 0;
  try{
    const r = await sb.from('student_portal_messages').select('id, student_id, sender, body, created_at, read_at')
      .eq('teacher_id', uid).eq('student_id', studentId).order('created_at', { ascending: false }).limit(100);
    if(r.error) throw r.error;
    rows = (r.data || []).filter(m => m.student_id === studentId).reverse();
    /* «قرأها» لما عُرض فعلًا فقط (لا لرسالة وصلت بعد التحميل) */
    const unreadIds = rows.filter(m => m.sender === 'student' && !m.read_at).map(m => m.id);
    unreadN = unreadIds.length;
    if(unreadIds.length){
      await sb.from('student_portal_messages').update({ read_at: new Date().toISOString() })
        .eq('teacher_id', uid).eq('student_id', studentId).eq('sender', 'student').in('id', unreadIds);
    }
    const p = await sb.from('student_portal_permissions').select('id, teacher_id, scope, scope_id, messages, self_assess, followup, homework').eq('teacher_id', uid);
    if(!p.error) perms = p.data || [];
    const sa = await sb.from('student_portal_self_assessments').select('student_id, week_start, answers, note, updated_at')
      .eq('teacher_id', uid).eq('student_id', studentId).order('week_start', { ascending: false }).limit(6);
    if(!sa.error) selfRows = (sa.data || []).filter(r => r.student_id === studentId);
    hwFiles = await piLoadHwFiles(uid, studentId);
  } catch(e){ error = e; }
  if(piState !== st || !piOpen() || !currentUser || currentUser.id !== uid || st.studentId !== studentId) return;
  st.thread = rows; st.perms = perms; st.selfRows = selfRows; st.hwFiles = hwFiles; st.error = error; st.loaded = true;
  /* أول تبويب: ما ينتظرك منه (رسالة لم تُقرأ قبل الحل المرفوع) */
  if(!st.tab) st.tab = !unreadN && hwFiles.some(f => f.review_status === 'pending') ? 'hw' : 'chat';
  piRender();
}

/* ============ واجباته المرفوعة (المرحلة 2-ج) ============ */
const PI_HW_REVIEW = { pending: 'بانتظار مراجعتك', accepted: 'مقبول', returned: 'أعدته للتصحيح' };
/* يوم الرفع بتوقيت الرياض (موعد الواجب تاريخ بلا وقت) */
const piRiyadhDay = iso => { const t = Date.parse(String(iso || '')); return isFinite(t) ? new Date(t + 3 * 3600000).toISOString().slice(0, 10) : ''; };

/* آخر ملفات الطالب بعناوين واجباتها — مصفّاة بالمعلم والطالب. قبل تحديث القاعدة لا جدول: قائمة فارغة. */
async function piLoadHwFiles(uid, studentId){
  const r = await sb.from('student_portal_homework_files').select('id, student_id, homework_id, object_path, mime, note, created_at, review_status, feedback')
    .eq('teacher_id', uid).eq('student_id', studentId).order('created_at', { ascending: false }).limit(12);
  if(r.error) return [];
  const rows = (r.data || []).filter(x => x.student_id === studentId);
  const ids = [...new Set(rows.map(x => x.homework_id))];
  const titles = new Map();
  if(ids.length){
    const h = await sb.from('classroom_homework').select('id, title, due_date').eq('teacher_id', uid).in('id', ids);
    (h.data || []).forEach(x => titles.set(x.id, x));
  }
  return rows.map(x => Object.assign({}, x, { hw: titles.get(x.homework_id) || null }));
}

/* بطاقة حل مرفوع — في محادثة الطالب (pre 'pi') وفي تبويب «الواجبات» (pre 'ph'؛ معرّفات حقول مختلفة: الاثنان في الصفحة معًا).
   o: { pre, dis, drafts, open: Set, who } */
function portalHwCardHtml(f, o){
  const id = piId(f.id);
  if(!id || (o.pre !== 'pi' && o.pre !== 'ph')) return '';
  const dis = o.dis ? 'disabled' : '';
  const draft = o.drafts && o.drafts[id];
  const late = f.hw && piRiyadhDay(f.created_at) > f.hw.due_date;
  const showFb = !(f.review_status === 'accepted' && !draft && !(o.open && o.open.has(id)));
  return `<div class="tlx-ans"><div class="tlx-ans-top"><span>${o.who ? `<b>${escapeHtml(o.who)}</b> · ` : ''}${escapeHtml(f.hw ? f.hw.title : 'واجب')}</span>
      <span class="tlx-pill ${f.review_status === 'accepted' ? 'is-ok' : (f.review_status === 'returned' ? 'is-gold' : 'is-new')}">${escapeHtml(PI_HW_REVIEW[f.review_status] || '')}</span></div>
    <small>${f.mime === 'application/pdf' ? 'PDF' : 'صورة'} · ${escapeHtml(piTime(f.created_at))}${late ? ' · بعد الموعد' : ''}</small>
    ${f.note ? `<p class="sp-txt">ملاحظته: <bdi>${escapeHtml(f.note)}</bdi></p>` : ''}
    ${f.feedback ? `<p class="sp-txt">ملاحظتك: <bdi>${escapeHtml(f.feedback)}</bdi></p>` : ''}
    <div class="tlx-btns sp-gap"><button type="button" class="tlx-btn is-ghost" ${dis} onclick="${o.pre}HwOpen('${id}')">فتح الملف</button></div>
    <div class="tlx-seg sp-seg">
      <button type="button" class="${f.review_status === 'accepted' ? 'is-on' : ''}" ${dis} onclick="${o.pre}HwReview('${id}', 'accepted')">مقبول</button>
      <button type="button" class="${f.review_status === 'returned' ? 'is-on' : ''}" ${dis} onclick="${o.pre}HwReview('${id}', 'returned')">أعده بملاحظة</button>
    </div>
    ${showFb ? `<textarea id="${o.pre}Fb-${id}" class="tlx-inp pi-inp" maxlength="1000" placeholder="ملاحظة للطالب تظهر في صفحته (لازمة عند الإعادة)" ${dis}>${escapeHtml(draft || f.feedback || '')}</textarea>` : ''}
  </div>`;
}

function piHwHtml(st){
  const files = st.hwFiles || [];
  if(!files.length) return '<p class="sp-txt">لم يرفع حلولًا بعد.</p>';
  return files.map(f => portalHwCardHtml(f, { pre: 'pi', dis: st.sending || st.permBusy || st.hwBusy, drafts: st.hwDrafts, open: st.hwOpen })).join('');
}

/* فتح الملف برابط موقّع قصير (الحاوية خاصة؛ سياسة القراءة لمجلد المعلم وحده) */
async function portalHwOpenFile(f){
  if(!f || !currentUser || !String(f.object_path).startsWith(currentUser.id + '/')) return;
  const win = typeof window !== 'undefined' && window.open ? window.open('', '_blank') : null; /* قبل await كي لا يحجبه المتصفح */
  const { data, error } = await sb.storage.from('portal-homework').createSignedUrl(f.object_path, 300);
  if(error || !data || !data.signedUrl){ if(win) win.close(); showToast('تعذّر فتح الملف', 'error'); return; }
  if(win){ win.opener = null; win.location.href = data.signedUrl; } else showToast('اسمح بالنوافذ المنبثقة لفتح الملف', 'error');
}

async function piHwOpen(fileId){
  const st = piState;
  if(!st || !piOpen() || st.hwBusy) return;
  return portalHwOpenFile((st.hwFiles || []).find(x => x.id === fileId));
}

async function piHwReview(fileId, status){
  const st = piState;
  if(!st || !currentUser || st.hwBusy || st.sending || st.permBusy || !piId(fileId) || !PI_HW_REVIEW[status]) return;
  const box = document.getElementById('piFb-' + fileId);
  if(!box && status === 'returned'){ /* ملف مقبول: مربع الملاحظة مطويّ — يُفتح أولًا */
    st.hwOpen = st.hwOpen || new Set(); st.hwOpen.add(fileId); piRender();
    showToast('اكتب للطالب سبب الإعادة ثم اضغط «أعده بملاحظة»', 'ok'); return;
  }
  const fb = String((box && box.value) || '').trim().slice(0, 1000);
  if(status === 'returned' && !fb){ showToast('اكتب للطالب سبب الإعادة أولًا', 'error'); return; }
  const uid = currentUser.id, sid = st.studentId;
  st.hwDrafts = st.hwDrafts || {};
  st.hwDrafts[fileId] = fb;
  st.hwBusy = true; /* التعطيل قبل أي await */
  piRender();
  try{
    const { error } = await sb.from('student_portal_homework_files').update({ review_status: status, feedback: fb || null, reviewed_at: new Date().toISOString() })
      .eq('teacher_id', uid).eq('student_id', sid).eq('id', fileId);
    if(error) throw error;
    delete st.hwDrafts[fileId];
    showToast(status === 'accepted' ? 'سُجّل: مقبول ✓' : 'أُعيد للطالب مع ملاحظتك', 'ok');
    if(piState === st && piOpen() && st.studentId === sid && currentUser && currentUser.id === uid){
      const files = await piLoadHwFiles(uid, sid);
      if(piState === st && st.studentId === sid) st.hwFiles = files;
    }
  } catch(e){
    showToast('تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.hwBusy = false;
    if(piState === st && piOpen()) piRender();
  }
}

async function piSend(){
  const st = piState;
  if(!st || st.sending || st.permBusy || st.view !== 'thread' || !currentUser) return;
  const box = document.getElementById('piText');
  const sid = st.studentId;
  const body = String((box && box.value) || '').replace(/\r\n?/g, '\n').trim();
  if(!body){ showToast('اكتب ردك أولًا', 'error'); return; }
  if(body.length > PI_MAX){ showToast('الرسالة أطول من ' + PI_MAX + ' حرف', 'error'); return; }
  if(typeof navigator !== 'undefined' && navigator.onLine === false){ showToast('لا يوجد اتصال بالإنترنت', 'error'); return; }
  const uid = currentUser.id;
  st.sending = true; /* التعطيل قبل أي await */
  st.drafts[sid] = body;
  piRender();
  let ok = false;
  try{
    const { error } = await sb.from('student_portal_messages').insert({ teacher_id: uid, student_id: sid, sender: 'teacher', body });
    if(error) throw error;
    ok = true;
    if(st.drafts[sid] === body) delete st.drafts[sid];
    showToast('أُرسل الرد ✓', 'ok');
  } catch(e){
    showToast(piMissing(e) ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّر الإرسال: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.sending = false;
  }
  if(piState === st && piOpen() && st.studentId === sid){
    if(ok) await piShowThread(sid); else piRender();
  }
}

function piRender(){
  const st = piState;
  const box = document.getElementById('piBody');
  if(!st || !box) return;
  piKeepDraft(st);
  const err = st.error ? `<p class="tlx-note">${piMissing(st.error) ? 'الرسائل تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول).' : 'تعذّر التحميل — تحقق من الاتصال.'}</p>` : '';
  const uid = currentUser ? currentUser.id : '';
  const s = piStudentAny(st.studentId);
  const sid = piId(st.studentId);
  const tab = st.tab || 'chat';
  const nPend = (st.hwFiles || []).filter(f => f.review_status === 'pending').length;
  const tabs = `<div class="tlx-seg ph-tabs" role="tablist">${PI_TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === tab}" class="${k === tab ? 'is-on' : ''}" onclick="piSetTab('${k}')">${l}${k === 'hw' && nPend ? ` <span class="ph-n">${nPend}</span>` : ''}</button>`).join('')}</div>`;
  let body = '';
  if(!st.loaded) body = '<div class="loading-state">جارِ التحميل...</div>';
  else if(tab === 'hw') body = piHwHtml(st);
  else if(tab === 'self') body = saHistoryHtml(st.selfRows) || '<p class="sp-txt">لم يقيّم نفسه بعد. يظهر تقييمه الأسبوعي هنا حين يُسمح له بـ«تفاعل كامل».</p>';
  else if(tab === 'perm'){
    if(s && !st.error){
      const ctx = piCtx(uid, s);
      body = '<p class="sp-txt">يغلب ما تختاره هنا خيار شعبته لهذا الطالب وحده.</p>' + PI_UI_FEATURES.map(([f, label]) => `<div class="tlx-grp is-calm">${escapeHtml(label)}</div>${piSeg('student', s.id, portalPermAt(st.perms, uid, 'student', s.id, f), 'مثل الشعبة (' + piOnOff(piParentValue(st.perms, uid, 'student', ctx, f)) + ')', st.permBusy || st.sending, f)}`).join('');
    }
  }
  const sending = st.sending || st.permBusy;
  /* حقل الرد يبقى في الصفحة في كل التبويبات (مخفيًا خارج المحادثة) كي لا يضيع ما كُتب */
  const msgs = st.thread.slice().reverse().map(m => `<div class="pi-bub ${m.sender === 'student' ? 'is-st' : 'is-me'}"><bdi>${escapeHtml(m.body)}</bdi><small>${m.sender === 'student' ? 'الطالب' : 'أنت' + (m.read_at ? ' · قرأها' : '')} · ${escapeHtml(piTime(m.created_at))}</small></div>`).join('');
  const chat = `<div${tab === 'chat' ? '' : ' hidden'}>
      ${st.loaded ? `<div class="pi-chat">${msgs || '<p class="sp-txt">لا رسائل بعد. اكتب أول رسالة له.</p>'}</div>` : ''}
      <label class="tlx-lbl" for="piText">ردك</label>
      <textarea id="piText" data-sid="${sid}" class="tlx-inp pi-inp" maxlength="${PI_MAX}" ${sending ? 'disabled' : ''}>${escapeHtml(st.drafts[st.studentId] || '')}</textarea>
      <button type="button" class="tlx-btn is-navy sp-main" ${sending ? 'disabled' : ''} onclick="piSend()">${st.sending ? 'جارٍ الإرسال...' : 'إرسال'}</button>
      <p class="sp-txt">يظهر ردك في صفحة الطالب عند دخوله، حتى لو كانت الرسائل ممنوعة عليه.</p></div>`;
  box.innerHTML = `<button type="button" class="tlx-crumb" onclick="phBack()">› صفحات الطلاب</button>
    <h3 class="ph-name">${escapeHtml(s ? s.full_name : 'طالب')}</h3>
    ${s && s.section_id ? `<div class="crm-gs-sub">${escapeHtml(crmSectionLabel(s.section_id))}</div>` : ''}
    ${err}
    ${tabs}
    ${tab === 'chat' && !st.loaded ? body : ''}
    ${chat}
    ${tab !== 'chat' ? body : ''}`;
}

/* ============ شريط «صفحات الطلاب» في تبويب اليوم ============ */

/* دالة صرفة: سطر الشريط من الأعداد */
function portalBannerText(c){
  const parts = [];
  if(c.msgs) parts.push(piNewText(c.msgs));
  if(c.hw) parts.push(c.hw === 1 ? 'حل واجب للمراجعة' : c.hw + ' حلول واجبات للمراجعة');
  if(c.talk) parts.push(c.talk === 1 ? 'طالب يريد الحديث معك' : c.talk + ' طلاب يريدون الحديث معك');
  return parts.join('، ');
}

/* ما ينتظرك من صفحات الطلاب: رسائل لم تُقرأ، وحلول تنتظر المراجعة، و«يريد الحديث معك» في متابعة مفتوحة.
   ثلاثة عدّادات مصفّاة بالمعلم؛ أي عدّاد يفشل (قبل تحديث القاعدة) يُعدّ صفرًا. */
async function portalInboxBannerRefresh(){
  const host = document.getElementById('spInboxBanner');
  if(!host || !currentUser) return;
  const uid = currentUser.id;
  const tok = ++piBannerToken;
  /* طلاب الشاشة نفسها (مربوطون بشعبة قائمة): ما لا تعرضه الشاشة لا يُعدّ، وإلا بقي العدد بلا طريق لمسحه */
  const ids = typeof phStudents === 'function' ? phStudents(null).map(x => x.id) : [];
  const cnt = async mk => {
    let n = 0;
    for(const part of chunkArray(ids, 100)){
      try{ const r = await mk().in('student_id', part); n += r && !r.error ? (r.count || 0) : 0; } catch(e){ /* قبل تحديث القاعدة: صفر */ }
    }
    return n;
  };
  const [msgs, hw, talk] = await Promise.all([
    cnt(() => sb.from('student_portal_messages').select('id', { count: 'exact', head: true }).eq('teacher_id', uid).eq('sender', 'student').is('read_at', null)),
    cnt(() => sb.from('student_portal_homework_files').select('id', { count: 'exact', head: true }).eq('teacher_id', uid).eq('review_status', 'pending')),
    cnt(() => sb.from('classroom_followups').select('id', { count: 'exact', head: true }).eq('teacher_id', uid).eq('status', 'open').is('group_id', null)
      .eq('agreement->>mode', 'portal').eq('agreement->>status', 'wants_talk'))
  ]);
  if(tok !== piBannerToken || !currentUser || currentUser.id !== uid) return;
  const n = msgs + hw + talk;
  if(!n){ host.style.display = 'none'; host.innerHTML = ''; return; }
  host.innerHTML = `<button type="button" class="tlx-row" onclick="showPortalHub(null, 'inbox')"><span class="tlx-row-main"><b>صفحات الطلاب: ينتظرك ${n}</b>
    <small>${escapeHtml(portalBannerText({ msgs, hw, talk }))}</small></span><span class="tlx-pill is-new">${n}</span><span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  host.style.display = '';
}
