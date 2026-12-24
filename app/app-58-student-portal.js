'use strict';
/* ============================================================
   صفحات الطلاب (STUDENT-PORTAL.md) — جهة المعلم
   ------------------------------------------------------------
   الطالب يدخل /m (api/m.js) برقم دخول وكلمة مرور، ويرى صفحته للاطلاع فقط. هنا:
   1) «نشر للطلاب»: لكل طالب في الشعبة تُحفظ صورة (student_portal_snapshots) من نفس جمع تقريره التحليلي
      (srCollect، app-36) — فالطالب يرى أرقام معلمه حرفيًا، ومتى نشرها هو. وتُنشر تلقائيًا بعد قفل أي فترة
      (للشعب التي لطلابها حسابات). الصورة حقول مسمّاة فقط (portalPayload): بلا ملاحظات المعلم الخاصة ولا متوسط
      الشعبة ولا ما يقارن الطالب بزملائه، ويعيد الخادم تصفيتها (normalizePayload) قبل العرض.
   2) «رموز الدخول»: portal_issue_codes يصدر رقم الدخول والرمز الأول (يظهر هنا مرة واحدة فقط، ثم لا يُستعاد:
      مخزَّن مشفّرًا). الإصدار لطالب مفعَّل يُبطل كلمة مروره وجلساته (بتأكيد). البطاقات تُطبع أو تُرسل بواتساب.
   3) إيقاف صفحة طالب أو إعادتها (portal_set_disabled) — الإيقاف فوري.
   - كل استعلام بتصفية المعلم صراحةً (.eq('teacher_id', uid)). الأزرار تتعطل أثناء العملية.
   - تُعرض في شاشة «صفحات الطلاب» (app-61)؛ وأي نتيجة متأخرة بعد مغادرتها أو تبديل الشعبة أو المستخدم تُهمل (spToken).
   ============================================================ */

const SP_PATH = '/m';
const SP_CHUNK = 20;

let spState = null;   /* { token, sectionId, accounts: Map, snaps: Map, issued: Map, busy, publishing, error } */
let spToken = 0;
let spAutoTimer = null;
let spAutoBusy = false;

function portalUrl(){
  const origin = (typeof location !== 'undefined' && location.origin && /^https?:/.test(location.origin)) ? location.origin : '';
  return origin + SP_PATH;
}

/* «K7Q2X9M4» ← «K7Q2-X9M4» للقراءة على البطاقة (الطالب يكتبه بأي شكل: الخادم يزيل الشرطة) */
function portalLoginText(id){
  const s = String(id || '');
  return s.length === 8 ? s.slice(0, 4) + '-' + s.slice(4) : s;
}

/* ============ دوال صرفة: الصورة المنشورة ============ */

const spNum = v => (v === null || v === undefined || !isFinite(Number(v))) ? null : Math.round(Number(v) * 100) / 100;
const spShortPeriod = k => String((typeof PERIOD_NAMES !== 'undefined' && PERIOD_NAMES[k]) || '').replace('الفترة ', '');

/* صفوف البنود (srBuildRows) ← بند لكل مكوّن: درجته المحسوبة وفتراته؛ متوسط الشعبة لا ينتقل أبدًا */
function portalItems(rows){
  const out = [];
  const list = rows || [];
  for(let i = 0; i < list.length; i++){
    const r = list[i];
    if(r.row === 'period'){
      let j = i; const periods = [];
      while(j < list.length && list[j].row === 'period' && list[j].id === r.id){ periods.push(list[j]); j++; }
      const total = list[j] && list[j].row === 'sub' && list[j].id === r.id ? list[j] : null;
      const t = total || periods[periods.length - 1];
      out.push({ name: r.name, category: r.category, measures: r.measures || '', score: spNum(t.score), max: spNum(t.max), pct: spNum(t.pct),
        periods: periods.map(p => ({ label: spShortPeriod(p.period), score: spNum(p.score), max: spNum(p.max), pct: spNum(p.pct) })) });
      i = total ? j : j - 1;
    } else if(r.row === 'item'){
      out.push({ name: r.name, category: r.category, measures: r.measures || '', score: spNum(r.score), max: spNum(r.max), pct: spNum(r.pct),
        periods: r.period ? [{ label: spShortPeriod(r.period), score: spNum(r.score), max: spNum(r.max), pct: spNum(r.pct) }] : [] });
    }
  }
  return out;
}

/* التشخيص نصًا (مرآة srDiagnosisHtml) — بلا ما يقوم على مقارنة الطالب بمتوسط شعبته (classOnly) */
function portalDxRows(dx){
  if(!dx) return [];
  const rows = [];
  const r0 = n => Math.round(n);
  const recBy = d => (dx.recommendations || []).find(r => r.diagnosis === d);
  const tah = dx.tahsili || {};
  if(tah.recorded){
    if(!tah.enough) rows.push({ domain: 'تحصيلي', item: 'التحصيل', kind: 'n', label: '', evidence: `لا بيانات كافية للحكم على التحصيل بعد.` });
    else {
      if(tah.weak){ const rec = recBy('ضعف تحصيلي في البنود المذكورة'); rows.push({ domain: 'تحصيلي', item: 'عدة بنود', kind: 'w', label: 'ضعف مثبت', evidence: tah.weak.names.join('، '), action: rec ? rec.action : '' }); }
      if(tah.persistent){ const rec = recBy('ضعف تحصيلي مستمر'); rows.push({ domain: 'تحصيلي', item: tah.persistentInfo.label, kind: 'w', label: 'ضعف مستمر', evidence: tah.persistentInfo.text + ' — دون حدّ الضعف', action: rec ? rec.action : '' }); }
      (tah.strengths || []).filter(x => !x.classOnly).forEach(x => rows.push({ domain: 'تحصيلي', item: x.name || '', kind: 'm', label: 'نقطة قوة', evidence: x.text }));
      (tah.facts || []).filter(x => !x.classOnly).forEach(x => rows.push({ domain: 'تحصيلي', item: x.name || '', kind: 'j', label: 'نتيجة منخفضة', evidence: x.text }));
    }
  }
  ((dx.taalumi && dx.taalumi.indicators) || []).forEach(i => {
    if(i.status === 'strength') rows.push({ domain: 'تعلّمي', item: i.name, kind: 'm', label: 'نقطة قوة', evidence: i.text });
    else if(i.status === 'weak') rows.push({ domain: 'تعلّمي', item: i.name, kind: 'w', label: 'ضعف مثبت', evidence: i.evidence || i.text, action: i.action || '' });
    else if(i.status === 'nodata') rows.push({ domain: 'تعلّمي', item: i.name, kind: 'n', label: '', evidence: i.text });
  });
  (dx.progress || []).forEach(p => {
    const t = p.trend === 'up' ? 'تحسّن' : p.trend === 'down' ? 'تراجع' : 'مستقر';
    const ev = p.kind === 'tests' ? `من «${p.fromLabel}» ${r0(p.from)}% إلى «${p.toLabel}» ${r0(p.to)}%` : `${p.name} من ${r0(p.from)}% إلى ${r0(p.to)}%`;
    rows.push({ domain: 'التقدّم', item: p.label, kind: p.trend === 'up' ? 'm' : p.trend === 'down' ? 'w' : 'j', label: t, evidence: ev });
  });
  (dx.recommendations || []).filter(r => r.parent).forEach(r => rows.push({ domain: 'عام', item: 'التواصل مع ولي الأمر', kind: 'j', label: 'توصية', evidence: r.evidence + ' — ' + r.diagnosis, action: r.action }));
  return rows;
}

/* c = srCollect(…, 'analytical'); more = { label, teacher, subject, school, hw: {homeworks, statusRows} | null, notes: Map(columnId → نص), today } */
function portalPayload(c, more){
  more = more || {};
  const ex = c.extra || {};
  const o = c.overall || {};
  const hwIdx = more.hw ? homeworkStatusIndex(more.hw.statusRows) : null;
  const hwList = c.homework && more.hw
    ? countedHomework(more.hw.homeworks, more.hw.statusRows, more.today).slice().sort((a, b) => String(b.due_date).localeCompare(String(a.due_date)))
      .map(h => ({ title: h.title, due: h.due_date || '', status: (hwIdx.get(h.id) && hwIdx.get(h.id).get(c.student.id)) || 'missing' }))
    : [];
  const ip = ex.improve;
  const ipAdded = ip ? [ip.tests > 0 ? `الاختبارات +${spNum(ip.tests)}` : '', ip.task > 0 ? `المهام الأدائية +${spNum(ip.task)}` : ''].filter(Boolean) : [];
  const at = ex.attendance;
  return {
    v: 1,
    student: { name: c.student.full_name, label: more.label || '' },
    teacher: more.teacher || '', subject: more.subject || '', school: more.school || '',
    term: { year: String((c.term && c.term.year) || ''), semester: Number(c.term && c.term.semester) || null },
    rules: { pass: c.rules.pass, top: c.rules.top },
    overall: { pts: spNum(o.pts), max: spNum(o.max), pct: spNum(o.pct), incomplete: !!o.incomplete, judged: !!(c.dx && c.dx.overallJudged) },
    items: portalItems(c.rows),
    testsNote: gradeTestsModeNote(),
    dx: (c.rows || []).length ? portalDxRows(c.dx) : [],
    tasks: (ex.tasks || []).map(t => ({ title: t.title, due: t.due || '', result: t.result })),
    homework: c.homework ? { counts: { total: c.homework.total, submitted: c.homework.submitted || 0, partial: c.homework.partial || 0, late: c.homework.late || 0, missing: c.homework.missing || 0 }, list: hwList } : null,
    improve: ip && ip.items && ip.items.length ? { items: ip.items.map(x => ({ name: x.name, type: x.type || x.targetLabel || '', score: spNum(x.score), max: spNum(x.max) })),
      note: 'نشاط اختياري لتحسين درجتك: الزيادة لا تتجاوز الدرجة العظمى للبند.' + (ipAdded.length ? ' أُضيف فعلًا: ' + ipAdded.join('، ') + '.' : '') } : null,
    partExtra: ex.partExtra ? { extra: spNum(ex.partExtra.extra), used: spNum(ex.partExtra.used), avail: spNum(ex.partExtra.avail),
      moves: (ex.partExtra.moves || []).map(m => ({ target: m.target, used: spNum(m.used), given: spNum(m.given) })) } : null,
    rubric: (ex.rubric || []).map(t => ({ name: t.name, score: spNum(t.score), max: spNum(t.max), note: (more.notes && more.notes.get(t.id)) || '',
      criteria: (t.items || []).map(k => ({ name: k.name, got: spNum(typeof rubricPointsAt === 'function' ? rubricPointsAt(k.points, k.level) : null), points: spNum(k.points),
        level: (typeof RUBRIC_LEVELS !== 'undefined' && RUBRIC_LEVELS[k.level]) ? RUBRIC_LEVELS[k.level].label : '' })) })),
    attendance: at && (at.recorded || (at.list || []).length) ? { recorded: at.recorded || 0, counts: at.counts,
      list: (at.list || []).map(a => ({ date: a.date || '', period: a.period === null || a.period === undefined ? null : Number(a.period), status: a.status, prev: !!a.prevSection })) } : null,
    incidents: (ex.incidents || []).map(i => ({ date: i.incident_date || '', type: i.typeName || 'مخالفة', occurrence: i.occurrence_number || null, notes: i.notes || '',
      stage: i.current_stage || '', letter: !!i.referral_letter_generated })),
    cases: (ex.cases || []).map(k => ({ subject: k.subject || '', weakness: k.weakness_description || '', plan: k.plan_description || '', started: k.plan_started_at || '',
      status: k.status || '', letter: !!k.referral_letter_generated })),
    positives: (ex.positives || []).map(p => ({ date: p.note_date || '', text: p.note_text || 'ملاحظة إيجابية' })),
    followups: (ex.followups || []).map(f => {
      const ba = typeof followupBeforeAfter === 'function' ? followupBeforeAfter(f) : { before: null, after: null };
      const ag = f.agreement && typeof f.agreement === 'object' ? { status: f.agreement.status || '', commitment: f.agreement.commitment || '', support: f.agreement.support || '' } : null;
      return { date: String(f.created_at || '').slice(0, 10), reason: f.reason_text || '', open: f.status === 'open', review: f.review_date || '',
        outcome: f.outcome || '', next: f.next_step || '', before: ba.before || '', after: ba.after || '', agreement: ag };
    })
  };
}

/* دالة صرفة: نص رسالة واتساب للطالب */
function portalWaText(o){
  return `مرحبًا ${o.name}، هذه بيانات دخولك لصفحتك في مادة ${o.subject || 'المادة'} (درجاتك وكل ما يخصك):\n${o.url}\nرقم الدخول: ${portalLoginText(o.login)}\nالرمز لأول مرة: ${o.code}\nستختار بعده كلمة مرور خاصة بك. لا تعطِ رمزك لأحد.`;
}

/* دالة صرفة: حالة حساب الطالب للعرض */
function portalStatusOf(acc, nowMs){
  if(!acc) return { key: 'none', label: 'لا رمز له', cls: '' };
  if(acc.disabled) return { key: 'stopped', label: 'موقوفة', cls: 'is-red' };
  if(acc.activated_at) return { key: 'active', label: 'مفعّل', cls: 'is-ok' };
  if(acc.setup_expires_at && Date.parse(acc.setup_expires_at) <= nowMs) return { key: 'expired', label: 'انتهى الرمز', cls: 'is-red' };
  return { key: 'pending', label: 'لم يدخل بعد', cls: 'is-gold' };
}

/* ============ النشر ============ */

/* ينشر صفحات طلاب شعبة. يرجع عدد المنشور. يرمي عند الفشل. */
async function portalPublishSection(sectionId, onSaved){
  if(!currentUser) throw new Error('انتهت الجلسة');
  const uid = currentUser.id;
  const students = crmStudentsOfSection(sectionId);
  if(!students.length) return 0;
  const ids = students.map(s => s.id);
  const g = await loadCrmGradeSheet(sectionId);
  if(g && g.error) throw g.error;
  const term = g ? { year: g.year, semester: g.semester } : crmCurrentTerm();
  if(!crmIncidentTypes.length) await loadCrmIncidentTypes();
  if(!currentUser || currentUser.id !== uid) throw new Error('انتهت الجلسة');
  /* كل ما يلزم الشعبة يُقرأ معًا مرة واحدة، ثم تُحسب صفحة كل طالب بلا انتظار */
  const [hw, noteRes, profiles, marks] = await Promise.all([
    loadSectionHomework(sectionId, term).catch(() => null),
    Promise.all(chunkArray(ids, 100).map(part => sb.from('classroom_rubric_notes').select('column_id, student_id, note').eq('teacher_id', uid).in('student_id', part))),
    loadCrmSectionProfiles(sectionId, students),
    g ? rubricMarksOfStudents(g, ids) : null
  ]);
  const notes = new Map();
  noteRes.forEach(({ data, error }) => {
    if(error) throw error;
    (data || []).forEach(n => { if(!notes.has(n.student_id)) notes.set(n.student_id, new Map()); notes.get(n.student_id).set(n.column_id, n.note); });
  });
  const prefs = gradeReportPrefsNow();
  const base = { teacher: gradeReportTeacherName(prefs), subject: gradeReportSubject(prefs), school: gradeReportSchool(prefs), hw, today: localIsoDate() };
  const rows = [];
  for(const st of students){
    if(!currentUser || currentUser.id !== uid) throw new Error('انتهت الجلسة');
    const c = await srCollect(st.id, 'analytical', { g, hw, profiles, marks });
    const lbl = studentClassLabel(st, crmGradeLevels, crmSections);
    rows.push({ teacher_id: uid, student_id: st.id,
      payload: portalPayload(c, Object.assign({}, base, { label: lbl.grade + ' — الشعبة ' + lbl.section, notes: notes.get(st.id) || new Map() })) });
  }
  if(onSaved) onSaved(0, rows.length);
  let saved = 0;
  for(const part of chunkArray(rows, SP_CHUNK)){
    const { error } = await sb.from('student_portal_snapshots').upsert(part, { onConflict: 'teacher_id,student_id' });
    if(error) throw error;
    saved += part.length;
    if(onSaved) onSaved(saved, rows.length); /* بعد تأكيد الحفظ فقط: العدّاد لا يسبق ما نُشر فعلًا */
  }
  return rows.length;
}

/* بعد قفل فترة (app-27): تُنشر تلقائيًا صفحات الشعب التي لطلابها حسابات، بعد ثوانٍ (قفل عدة فترات = نشر واحد).
   لا يكتب أي درجة؛ وفشله لا يمسّ القفل. */
function portalAutoPublishSoon(){
  if(typeof setTimeout !== 'function') return;
  if(spAutoTimer) clearTimeout(spAutoTimer);
  spAutoTimer = setTimeout(() => { spAutoTimer = null; portalAutoPublish(); }, 4000);
}

async function portalAutoPublish(){
  if(spAutoBusy || !currentUser) return;
  const uid = currentUser.id;
  spAutoBusy = true;
  try{
    const { data, error } = await sb.from('student_portal_accounts').select('student_id').eq('teacher_id', uid).eq('disabled', false);
    if(error || !data || !data.length) return;
    const ids = new Set(data.map(a => a.student_id));
    const sections = [...new Set((typeof crmStudents !== 'undefined' ? crmStudents : []).filter(s => ids.has(s.id) && s.section_id).map(s => s.section_id))];
    let n = 0;
    for(const sid of sections){
      if(!currentUser || currentUser.id !== uid) return;
      n += await portalPublishSection(sid);
    }
    if(n) showToast('حُدّثت صفحات الطلاب بعد قفل الفترة ✓', 'ok');
  } catch(e){
    showToast('تعذّر تحديث صفحات الطلاب تلقائيًا — انشرها من «صفحات الطلاب»', 'error');
  } finally {
    spAutoBusy = false;
  }
}

/* ============ رموز البطاقات محفوظة في حساب المعلم (قرار المالك 2026-12-22) ============
   الجدول student_portal_card_codes: تكتبه دالة الإصدار نفسها، ولا يقرؤه إلا صاحب الحساب، فتُطبع البطاقة من أي جهاز.
   القاعدة تحذف الرمز متى دخل الطالب أو صدر له أحدث؛ وspCodeState يتحقق هنا أيضًا فلا تُطبع بطاقة لا تعمل.
   sp_codes_*: ما حفظه 4.14 على الجهاز — يُنقل إلى الحساب مرة ثم يُمحى (spCodesMigrate)، ولا يُكتب فيه شيء بعد الآن. */
const SP_CODES_KEY = 'sp_codes_';
const SP_CODE_LIFE_MS = 30 * 864e5; /* مدة الرمز في portal_issue_codes */

function spCodesForget(exceptUid){
  try{
    for(let i = localStorage.length - 1; i >= 0; i--){
      const k = localStorage.key(i);
      if(k && k.indexOf(SP_CODES_KEY) === 0 && k !== SP_CODES_KEY + exceptUid) localStorage.removeItem(k);
    }
  } catch(e){ /* تخزين معطّل: لا شيء محفوظ أصلًا */ }
}
function spCodesLocal(uid){
  try{ const o = JSON.parse(localStorage.getItem(SP_CODES_KEY + uid) || '{}'); return o && typeof o === 'object' ? o : {}; } catch(e){ return {}; }
}
/* دالة صرفة: 'ok' صالح للطباعة · 'drop' لم يعد يعمل · 'wait' لا يُعرض ولا يُمحى (صفحة موقوفة، أو قراءة أقدم من الإصدار) */
function spCodeState(c, acc, nowMs){
  const exp = Date.parse(c && c.exp);
  if(!c || !c.login || !c.code || !(exp > nowMs)) return 'drop';
  if(!acc) return 'wait';
  if(acc.login_id !== c.login) return 'drop';
  if(acc.activated_at) return Date.parse(acc.activated_at) > exp - SP_CODE_LIFE_MS ? 'drop' : 'wait';
  const now = Date.parse(acc.setup_expires_at);
  return now === exp ? (acc.disabled ? 'wait' : 'ok') : (now > exp ? 'drop' : 'wait');
}
/* المحفوظ لطلاب الشاشة ← st.issued، بعد كل قراءة للحسابات */
function spCodesApply(st, uid, ids){
  spCodesForget(uid);
  const local = spCodesLocal(uid), nowMs = Date.now();
  ids.forEach(id => {
    const c = st.codes.get(id) || (Object.prototype.hasOwnProperty.call(local, id) ? local[id] : null) || st.issued.get(id);
    if(!c) return;
    const acc = st.accounts.get(id), s = spCodeState(c, acc, nowMs);
    if(s === 'ok') st.issued.set(id, { login: c.login, code: c.code, exp: c.exp, printed: !!c.printed });
    else if(s === 'drop' || (acc && acc.disabled)) st.issued.delete(id); /* وغيرها قراءة أقدم: ما صدر الآن يبقى */
  });
}
/* الخادم يقبل ما يطابق حساب الطالب الآن وحده؛ والفشل يُبقي نسخة الجهاز للمرة القادمة. لا يرمي */
async function spCodesMigrate(st, uid){
  if(!currentUser || currentUser.id !== uid) return;
  const local = spCodesLocal(uid);
  const rows = Object.keys(local).filter(id => local[id] && local[id].code).map(id => ({ student_id: id, code: String(local[id].code), printed: !!local[id].printed }));
  try{
    for(const part of chunkArray(rows, 200)){
      const { error } = await sb.rpc('portal_keep_codes', { p_codes: part });
      if(error) return;
    }
    localStorage.removeItem(SP_CODES_KEY + uid);
  } catch(e){ return; }
  Object.keys(local).forEach(id => { const c = st.issued.get(id); if(c && !st.codes.has(id)) st.codes.set(id, c); });
}
function spCodesPrinted(st, uid, ids){
  const left = ids.filter(id => st.issued.has(id) && !st.issued.get(id).printed);
  left.forEach(id => { st.issued.get(id).printed = true; const c = st.codes.get(id); if(c) c.printed = true; });
  /* علامة «طُبعت» للعرض فقط: فشلها لا يعطّل الطباعة */
  chunkArray(left, 100).forEach(part => Promise.resolve(sb.from('student_portal_card_codes').update({ printed_at: new Date().toISOString() })
    .eq('teacher_id', uid).in('student_id', part)).catch(() => {}));
}

/* ============ الشاشة (app-61) ============ */

/* الشاشة ظاهرة وحالتها هي الأحدث (مغادرة الشاشة أو فتحها لشعبة أخرى تُهمل أي نتيجة متأخرة) */
function spOpen(){ return !!spState && spState.token === spToken && (typeof phVisible !== 'function' || phVisible()); }

/* المدخل القديم (قائمة ＋ في الكشف): الشاشة على الشعبة وتبويب الإعداد */
async function openStudentPortal(sectionId){
  if(!currentUser || !sectionId) return;
  return showPortalHub(sectionId, 'setup');
}

async function spLoad(){
  const st = spState;
  if(!st || !currentUser) return;
  const uid = currentUser.id;
  const seq = st.loadSeq = (st.loadSeq || 0) + 1; /* تحميلان متداخلان: الأحدث وحده يُرسم */
  const ids = phStudents(st).map(s => s.id);
  let error = null;
  const accounts = new Map(), snaps = new Map(), codes = new Map();
  /* كل الطلبات معًا: كانت واحدًا بعد الآخر (17 طلبًا، نحو 7 ثوانٍ على الجوال — فيديو المالك 2026-12-22) */
  const base = async () => {
    try{
      const res = await Promise.all(chunkArray(ids, 100).flatMap(part => [
        sb.from('student_portal_accounts').select('student_id, login_id, disabled, activated_at, last_login_at, setup_expires_at, locked_until').eq('teacher_id', uid).in('student_id', part),
        sb.from('student_portal_snapshots').select('student_id, published_at').eq('teacher_id', uid).in('student_id', part),
        sb.from('student_portal_card_codes').select('student_id, login_id, code, expires_at, printed_at').eq('teacher_id', uid).in('student_id', part)
      ]));
      /* تعذّر الرموز خطأ كغيره: بدونها يظهر «رموز جديدة» لمن رموزه محفوظة */
      const bad = res.find(r => r.error);
      if(bad) throw bad.error;
      const put = [x => accounts.set(x.student_id, x), x => snaps.set(x.student_id, x.published_at),
        x => codes.set(x.student_id, { login: x.login_id, code: x.code, exp: x.expires_at, printed: !!x.printed_at })];
      res.forEach((r, i) => (r.data || []).forEach(put[i % 3]));
    } catch(e){ error = e; }
  };
  /* الإذن والرسائل والحلول (app-60/61): لا يرمي، ويُعلَم غيابه قبل تحديث القاعدة */
  const [, interact, queue, review] = await Promise.all([base(),
    typeof portalLoadInteract === 'function' ? portalLoadInteract(uid, ids) : null,
    typeof phLoadQueue === 'function' ? phLoadQueue(uid, ids, st.sectionId) : null,
    typeof rvLoad === 'function' ? rvLoad(uid) : null]);
  if(spState !== st || !spOpen() || !currentUser || currentUser.id !== uid || st.loadSeq !== seq) return;
  /* تعذّر التحديث وعلى الشاشة بيانات: تبقى مع التنبيه، فلا يظهر الجميع «لا رمز له» */
  if(!error || !st.loaded){ st.accounts = accounts; st.snaps = snaps; }
  if(!error){ st.codes = codes; spCodesApply(st, uid, ids); if(Object.keys(spCodesLocal(uid)).length) spCodesMigrate(st, uid); }
  st.error = error; st.loaded = true; st.interact = interact; st.queue = queue; st.review = review; /* المراجعة قبل الاختبار (app-63) */
  if(typeof phCacheAdd === 'function') phCacheAdd(st, uid, ids);
  spRender();
}

function spMissing(e){
  const m = String((e && e.message) || '');
  return /student_portal|portal_issue_codes|portal_set_disabled/.test(m) && /does not exist|schema cache|could not find/i.test(m);
}

/* حالة الأقسام المطوية والصف المفتوح: النافذة تُعاد كتابتها بعد كل عملية، فتُحفظ هنا كي لا تنطوي */
function spFold(key, title, sub, body){
  const st = spState;
  const open = !!(st && st.fold && st.fold[key]);
  return `<details class="gs-acc sp-fold"${open ? ' open' : ''} ontoggle="spSetFold('${key}', this.open)"><summary><span class="gs-acc-t">${title}</span>${sub ? `<span class="gs-acc-s">${sub}</span>` : ''}</summary><div class="sp-fold-b">${body}</div></details>`;
}
function spSetFold(key, open){ const st = spState; if(!st) return; st.fold = st.fold || {}; st.fold[key] = !!open; }
function spToggleRow(studentId){ const st = spState; if(!st) return; st.openRow = st.openRow === studentId ? null : studentId; st.confirmIssue = null; spRender(); }

function spRender(){ return phRender(); }

/* صف طالب في تبويب «الطلاب»: مختصر، ويُفتح في مكانه لخياراته */
function spStudentRowHtml(st, s, nowMs){
  const acc = st.accounts.get(s.id);
  const ps = portalStatusOf(acc, nowMs);
  const iss = st.issued.get(s.id);
  const sid = phId(s.id);
  if(!sid) return '';
  const open = st.openRow === s.id;
  const it = st.interact && st.interact.ready ? st.interact : null;
  const n = (it && it.unread.get(s.id)) || 0;
  const dis = st.busy || st.publishing || st.permBusy ? 'disabled' : '';
  const head = `<button type="button" class="tlx-row" aria-expanded="${open}" onclick="spToggleRow('${sid}')"><span class="tlx-row-main"><b>${escapeHtml(s.full_name)}</b>${acc ? `<small dir="auto">رقم الدخول ${escapeHtml(portalLoginText(acc.login_id))}</small>` : ''}</span>${n ? `<span class="tlx-pill is-new">${escapeHtml(piNewText(n))}</span>` : ''}<span class="tlx-pill ${ps.cls}">${escapeHtml(ps.label)}</span><span class="tlx-chev" aria-hidden="true">${open ? '⌄' : '‹'}</span></button>`;
  if(!open) return head;
  const sub = [acc && acc.last_login_at ? 'آخر دخول ' + spDate(acc.last_login_at) : '', acc && !st.snaps.has(s.id) ? 'لم تُنشر صفحته بعد' : ''].filter(Boolean).join(' · ');
  const subject = gradeReportSubject(gradeReportPrefsNow());
  const wa = iss ? waChatUrl(s.student_phone, portalWaText({ name: String(s.full_name || '').split(' ')[0], subject, url: portalCardUrl(iss.login), login: iss.login, code: iss.code })) : '';
  return head + `<div class="tlx-ans sp-open">
    ${sub ? `<small>${escapeHtml(sub)}</small>` : ''}
    ${iss ? `<div class="tlx-link"><span dir="ltr">${escapeHtml(portalLoginText(iss.login))} · ${escapeHtml(iss.code)}</span></div>
      <div class="tlx-btns">${wa ? `<a class="tlx-btn is-wa" href="${escapeHtml(wa)}" target="_blank" rel="noopener noreferrer">إرسال للطالب بواتساب</a>` : '<small>لا رقم جوال محفوظ للطالب — اطبع بطاقته</small>'}</div>` : ''}
    ${typeof portalStudentInteractHtml === 'function' ? portalStudentInteractHtml(st, s) : ''}
    <div class="tlx-btns sp-acts">
      <button type="button" class="tlx-btn is-ghost${st.confirmIssue === s.id ? ' is-confirm' : ''}" ${dis} onclick="spIssueOne('${sid}')">${st.confirmIssue === s.id ? 'تأكيد: الرمز الجديد يُلغي كلمة مروره' : (acc ? (acc.activated_at ? 'رمز جديد (نسي كلمة مروره)' : 'رمز جديد') : 'إصدار رمز')}</button>
      ${acc ? `<button type="button" class="tlx-btn is-ghost${acc.disabled ? '' : ' is-confirm'}" ${dis} onclick="spToggle('${sid}', ${acc.disabled ? 'false' : 'true'})">${acc.disabled ? 'إعادة فتح صفحته' : 'إيقاف صفحته'}</button>` : ''}
    </div>
  </div>`;
}

function spDate(iso){
  const d = String(iso || '').slice(0, 10);
  return typeof shortDateAr === 'function' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? shortDateAr(d) : d;
}

async function spRun(flag, work){
  const st = spState;
  if(!st || st.busy || st.publishing || st.permBusy || !currentUser) return null;
  if(typeof navigator !== 'undefined' && navigator.onLine === false){ showToast('لا يوجد اتصال بالإنترنت', 'error'); return null; }
  const uid = currentUser.id;
  st[flag] = true; /* التعطيل قبل أي await (CLAUDE.md §6) */
  spRender();
  try{
    const out = await work(uid);
    return (spState === st && currentUser && currentUser.id === uid) ? out : null;
  } catch(e){
    showToast(spMissing(e) ? 'الميزة تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّرت العملية: ' + ((e && e.message) || ''), 'error');
    return null;
  } finally {
    st[flag] = false;
    if(spState === st) spRender();
  }
}

/* ============ عدّاد التجهيز والنشر (طلب المالك 2026-12-22) ============
   حلقة تمتلئ بخطوات حقيقية: base = ما اكتمل فعلًا، وcap = سقف الخطوة الجارية (تزحف الحلقة نحوه ولا تبلغه)،
   و100% وعلامة ✓ بعد نجاح الحفظ وحده. الحاوية #spProg داخل portalView: تختفي مع الشاشة، وتحت الشريط السفلي فلا تحبس المعلم. */
const SPG_STEPS = { codes: ['الرموز', 'نجهّز رموز الدخول'], read: ['الدرجات', 'نجمع درجات الشعبة'], save: ['النشر', 'ننشر صفحات الطلاب'] };
const SPG_DONE_MS = 1100;
let spProg = null; /* { st, steps, at, base, cap, shown, n, total, nShown, title, done } */

/* دالة صرفة: موضع الحلقة بعد dt مللي ثانية: يلحق بما اكتمل سريعًا، ثم يزحف ببطء نحو السقف دون بلوغه */
function spgNext(shown, base, cap, dt){
  if(shown < base) return Math.min(base, shown + Math.max((base - shown) * (1 - Math.exp(-dt / 180)), dt * 0.02));
  return Math.max(shown, shown + (cap - shown) * (1 - Math.exp(-dt / 6000)));
}

function spProgOpen(st, steps){
  if(spProg && spProg.st === st) return false; /* مفتوح من عملية أكبر (رموز ثم نشر) */
  spProg = { st, steps, at: 0, base: 0, cap: 0, shown: 0, n: 0, total: 0, nShown: 0, title: '', done: false };
  const el = document.getElementById('spProg');
  if(el){
    el.innerHTML = `<div class="spg-card" role="status"><div class="spg-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="spg-t" cx="60" cy="60" r="52"/><circle class="spg-f" id="spgFill" cx="60" cy="60" r="52" pathLength="100"/></svg>
      <b id="spgPct" dir="ltr" aria-hidden="true">0%</b><svg class="spg-ok" viewBox="0 0 48 48" aria-hidden="true"><path pathLength="1" d="M12 25l8 8 16-18"/></svg></div>
      <div class="spg-title" id="spgTitle"></div><div class="spg-sub" id="spgSub"></div>
      <div class="spg-steps">${steps.map(k => `<span data-k="${k}">${SPG_STEPS[k][0]}</span>`).join('')}</div></div>`;
    el.classList.remove('is-done');
    el.hidden = false;
  }
  spProgStep(st, steps[0]);
  spProgTick(spProg, 0);
  return true;
}

function spProgStep(st, key){
  const p = spProg;
  if(!p || p.st !== st || p.done || p.steps.indexOf(key) < p.at) return;
  p.at = p.steps.indexOf(key);
  const part = 100 / p.steps.length;
  p.base = p.at * part; p.cap = p.base + part * 0.9;
  p.title = SPG_STEPS[key][1];
  spProgPaint(p);
}

function spProgSaved(st, n, total){
  const p = spProg;
  if(!p || p.st !== st || p.done) return;
  spProgStep(st, 'save');
  const part = 100 / p.steps.length;
  p.n = n; p.total = total;
  p.base = 100 - part + (total ? n / total : 0) * part * 0.95;
  p.cap = Math.min(99, p.base + part * 0.1);
  spProgPaint(p);
}

/* اكتمل فعلًا: تُكمل الحلقة وتظهر ✓ لحظة قبل الإغلاق. ask = عدد بطاقات لم تُطبع: يبقى حتى يختار المعلم، ويعيد true للطباعة */
function spProgDone(st, title, ask){
  const p = spProg;
  if(!p || p.st !== st) return Promise.resolve(false);
  p.done = true; p.base = p.cap = 100; p.title = title;
  spProgPaint(p);
  const el = document.getElementById('spProg');
  if(!ask || !el) return new Promise(r => setTimeout(() => r(false), SPG_DONE_MS));
  return new Promise(r => {
    p.answer = r;
    const box = document.createElement('div');
    box.className = 'spg-ask';
    box.innerHTML = `<button type="button" class="tlx-btn is-navy" id="spgPrint" onclick="spProgAnswer(true)">${phIcon('print')}طباعة البطاقات (${Number(ask)})</button>
      <button type="button" class="tlx-btn is-ghost" onclick="spProgAnswer(false)">لاحقًا</button>`;
    const card = el.querySelector('.spg-card');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', title); /* زر الرجوع في التطبيق يضغط «لاحقًا» */
    card.appendChild(box);
  });
}
function spProgAnswer(yes){ const p = spProg; if(p && p.answer) p.answer(!!yes); }

function spProgClose(st){
  if(!spProg || spProg.st !== st) return;
  if(spProg.answer) spProg.answer(false);
  spProg = null;
  const el = document.getElementById('spProg');
  if(el){ el.hidden = true; el.innerHTML = ''; }
}

function spProgTick(p, last){
  if(typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(now => {
    if(spProg !== p) return;
    if(spState !== p.st){ spProgClose(p.st); return; } /* خرج من الشاشة أو فتحها من جديد */
    const dt = last ? Math.min(100, now - last) : 16;
    p.shown = spgNext(p.shown, p.base, p.cap, p.done ? dt * 2 : dt);
    p.nShown = Math.min(p.n, p.nShown + dt * Math.max(0.03, (p.n - p.nShown) / 250));
    spProgPaint(p);
    if(p.answer && p.shown > 99.5) return; /* ينتظر اختيار المعلم: لا حركة ولا استهلاك */
    spProgTick(p, now);
  });
}

function spProgPaint(p){
  const $ = id => document.getElementById(id), el = $('spProg'), fill = $('spgFill');
  if(!el || !fill) return;
  const full = p.done && p.shown > 99.5;
  fill.style.strokeDashoffset = String(100 - (full ? 100 : p.shown));
  $('spgPct').textContent = Math.floor(full ? 100 : p.shown) + '%';
  /* النص يُكتب عند تغيّره فقط: قارئ الشاشة يعلن كل كتابة */
  const say = (id, t) => { if($(id).textContent !== t) $(id).textContent = t; };
  say('spgTitle', p.title);
  say('spgSub', p.total ? `${full ? p.n : Math.floor(p.nShown)} من ${p.total}` : p.done ? '' : 'لحظات… لا تخرج من الصفحة');
  el.classList.toggle('is-done', full);
  el.querySelectorAll('.spg-steps span').forEach((s, i) => { s.className = p.done || i < p.at ? 'is-ok' : i === p.at ? 'is-on' : ''; });
}

async function spPublish(quiet){
  const st = spState;
  if(!st || !st.sectionId || st.busy || st.publishing || st.permBusy) return;
  const own = spProgOpen(st, ['read', 'save']);
  let print = false;
  try{
    spProgStep(st, 'read');
    print = await spPublishNow(st, own && !quiet);
  } finally { if(own) spProgClose(st); }
  if(print && spState === st && spOpen()) await spPrintCards('issued');
}

/* ask: نشر وحده (لا ضمن تجهيز البطاقات الذي يفتح الطباعة بنفسه) — يعرض الطباعة إن بقيت بطاقات لم تُطبع */
async function spPublishNow(st, ask){
  const n = await spRun('publishing', () => portalPublishSection(st.sectionId, (done, total) => spProgSaved(st, done, total)));
  if(n === null) return false;
  const left = ask ? crmStudentsOfSection(st.sectionId).filter(s => st.issued.has(s.id) && !st.issued.get(s.id).printed).length : 0;
  const shown = n ? spProgDone(st, 'اكتمل النشر', left) : false;
  if(!n || !left) showToast(n ? `نُشرت صفحات ${arabicCountPhrase(n, CRM_STUDENT_COUNT_FORMS)} ✓` : 'لا طلاب في الشعبة', 'ok'); /* وإلا فالعدّاد يقولها */
  return (await Promise.all([spLoad(), shown]))[1] === true;
}

async function spIssue(ids){
  const st = spState;
  if(!st || !ids.length) return;
  const out = await spRun('busy', async uid => {
    const { data, error } = await sb.rpc('portal_issue_codes', { p_student_ids: ids });
    if(error) throw error;
    return data || [];
  });
  if(!out) return;
  out.forEach(r => st.issued.set(r.student_id, { login: r.login_id, code: r.code, exp: r.expires_at }));
  /* صفحة لم تُنشر بعد: تُنشر مع أول رمز ليجد الطالب صفحته عند أول دخول */
  const unpublished = ids.some(id => !st.snaps.has(id));
  if(out.length === 1) st.openRow = out[0].student_id; /* رمزه وزر واتساب ظاهران */
  await spLoad();
  showToast(`صدر ${out.length} ${out.length === 1 ? 'رمز' : 'رموز'} — اطبعها أو أرسلها الآن`, 'ok');
  if(unpublished && spState === st) await spPublish(true); /* رمز لطالب: يُرسل أو يُطبع من صفّه، بلا سؤال الطباعة */
}

function spIssueMissing(){
  const st = spState;
  if(!st || !st.sectionId) return;
  const nowMs = Date.now();
  return spIssue(crmStudentsOfSection(st.sectionId).filter(s => spNeedsCode(st.accounts.get(s.id), 'new', nowMs)).map(s => s.id));
}

/* من يُصدر له «بطاقات الدخول» رمزًا (دالة صرفة على الحساب كما قُرئ للتو):
   'new'   = ليس بيده رمز صالح (لا حساب، أو رمز انتهى ولم يُستعمل) — آمن بلا تأكيد: لا يُلغي شيئًا يعمل؛
   'unused'= بيده رمز صالح لم يستعمله — رمز جديد يُلغي بطاقته الموزّعة، فبتأكيد.
   من فعّل حسابه لا يُمسّ أبدًا (رمز جديد يُلغي كلمة مروره)، ولا الموقوف. */
function spNeedsCode(acc, kind, nowMs){
  if(!acc) return kind === 'new';
  if(acc.activated_at || acc.disabled) return false;
  const expired = !!(acc.setup_expires_at && Date.parse(acc.setup_expires_at) <= nowMs);
  return kind === 'new' ? expired : !expired;
}

/* رموز لمن يحتاجها (دفعات 100 — حد الدالة 200)، ثم طباعة بطاقاتهم وحدهم. قبل الإصدار تُقرأ الحسابات من القاعدة
   مباشرة: من فعّل حسابه من جهاز آخر بعد فتح الشاشة لا يُمسّ. */
async function spCardsAll(kind){
  const st = spState;
  kind = kind === 'unused' ? 'unused' : 'new';
  if(!st || !spOpen() || !st.sectionId || st.busy || st.publishing || st.permBusy) return;
  if(kind === 'unused' && st.confirmAll !== 'unused'){ st.confirmAll = 'unused'; spRender(); return; }
  st.confirmAll = null;
  spProgOpen(st, ['codes', 'read', 'save']);
  let fresh = null;
  try{ fresh = await spCardsIssue(st, kind); }
  finally { spProgClose(st); }
  if(fresh && spState === st && spOpen()) await spPrintCards('issued', fresh);
}

/* الإصدار ثم النشر إن لزم؛ يعيد معرّفات من صدرت رموزهم الآن (بطاقاتهم وحدها تُطبع)، أو null */
async function spCardsIssue(st, kind){
  const out = await spRun('busy', async uid => {
    const ids = crmStudentsOfSection(st.sectionId).map(s => s.id);
    const fresh = new Map();
    for(const part of chunkArray(ids, 100)){
      const a = await sb.from('student_portal_accounts').select('student_id, activated_at, disabled, setup_expires_at').eq('teacher_id', uid).in('student_id', part);
      if(a.error) throw a.error;
      (a.data || []).forEach(r => fresh.set(r.student_id, r));
    }
    const nowMs = Date.now();
    const need = ids.filter(id => spNeedsCode(fresh.get(id), kind, nowMs));
    let rows = [];
    for(const part of chunkArray(need, 100)){
      const { data, error } = await sb.rpc('portal_issue_codes', { p_student_ids: part });
      if(error) throw error;
      rows = rows.concat(data || []);
    }
    return { rows, need };
  });
  if(!out) return null;
  out.rows.forEach(r => st.issued.set(r.student_id, { login: r.login_id, code: r.code, exp: r.expires_at }));
  if(spState !== st || !spOpen()) return null; /* غادر الشاشة أثناء الإصدار: لا نشر ولا طباعة، والرموز محفوظة في حسابه */
  if(!out.rows.length){ showToast('لا أحد يحتاج رمزًا الآن', 'ok'); await spLoad(); return null; }
  const unpublished = out.need.some(id => !st.snaps.has(id));
  await spLoad();
  if(spState !== st || !spOpen()) return null;
  showToast(`صدر ${out.rows.length} ${out.rows.length === 1 ? 'رمز' : 'رموز'} — تُفتح الطباعة الآن`, 'ok');
  if(unpublished) await spPublish();
  else await spProgDone(st, 'الرموز جاهزة');
  return out.rows.map(r => r.student_id); /* فشل النشر لا يمنع الطباعة */
}

async function spIssueOne(studentId){
  const st = spState;
  if(!st || st.busy || st.publishing) return;
  const acc = st.accounts.get(studentId);
  if(acc && acc.activated_at){
    /* تأكيد فوق النافذة كان يستبدلها (درس 3.38): النقرة الثانية على الزر نفسه هي التأكيد */
    if(st.confirmIssue !== studentId){
      st.confirmIssue = studentId;
      spRender();
      return;
    }
  }
  st.confirmIssue = null;
  return spIssue([studentId]);
}

async function spToggle(studentId, disable){
  const st = spState;
  if(!st) return;
  const ok = await spRun('busy', async () => {
    const { error } = await sb.rpc('portal_set_disabled', { p_student_ids: [studentId], p_disabled: !!disable });
    if(error) throw error;
    return true;
  });
  if(!ok) return;
  showToast(disable ? 'أُوقفت صفحة الطالب' : 'أُعيدت صفحة الطالب', 'ok');
  await spLoad();
}

/* ============ البطاقات المطبوعة ============ */

/* رابط البطاقة: /m?u=رقم الدخول — يفتح صفحة الدخول برقمه جاهزًا. الرمز الأول لا يدخل الرابط أبدًا
   (الروابط تبقى في سجلات الخادم وتاريخ المتصفح، والرمز سرّ)؛ والجلسة المحفوظة على جوال الطالب تفتح صفحته مباشرة. */
function portalCardUrl(login){
  return portalUrl() + '?u=' + encodeURIComponent(String(login || ''));
}

/* دالة صرفة: رمز QR بصيغة SVG (qrcode-generator من vendor/، يُحمَّل بـensureQrLib). مسار واحد من أرقام فقط —
   لا نص من المستخدم داخله. يعيد '' إن لم تُحمَّل المكتبة (البطاقة تبقى صالحة بالرابط المكتوب). */
function portalQrSvg(text){
  if(typeof qrcode !== 'function') return '';
  const q = qrcode(0, 'M');
  q.addData(String(text));
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for(let r = 0; r < n; r++) for(let c = 0; c < n; c++) if(q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  const w = n + 8; /* منطقة هادئة 4 وحدات حول الرمز (معيار QR) */
  return `<svg class="spc-q" xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${w} ${w}" shape-rendering="crispEdges" role="img" aria-label="رمز الدخول السريع">`
    + `<rect x="-4" y="-4" width="${w}" height="${w}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

/* دالة صرفة: بطاقات A4 (8 بالصفحة) — أصناف spc- فريدة لا تتعارض مع style.css.
   x.code اختياري: بطاقة من صدر رمزه الآن فيها الرمز الأول؛ وبطاقة من فعّل حسابه بلا رمز («ادخل بكلمة مرورك»). */
function portalCardsHtml(list, o){
  const e = escapeHtml;
  const css = '.spc{direction:rtl;font-family:\'Helvetica Neue W23 for SKY\',\'Cairo\',sans-serif;color:#15445a;display:grid;grid-template-columns:1fr 1fr;gap:6mm}'
    + '.spc-c{border:1.5px dashed #c2c1c1;border-radius:4mm;padding:4mm 5mm;break-inside:avoid;page-break-inside:avoid;font-size:11px;line-height:1.7}'
    + '.spc-c h4{margin:0 0 1mm;font-size:13px}.spc-c .spc-s{color:#51636d;font-size:10px}.spc-c .spc-k{display:flex;justify-content:space-between;border-top:1px solid #dfe6ea;margin-top:2mm;padding-top:2mm}'
    + '.spc-c b{font-size:14px;letter-spacing:1px}.spc-c .spc-u{font-size:11px}.spc-c .spc-w{color:#7258a4;font-size:9.5px;margin-top:1mm}'
    + '.spc-h{display:flex;gap:3mm;align-items:flex-start}.spc-h>div{flex:1;min-width:0}.spc-q{width:24mm;height:24mm;flex:none}.spc-c .spc-u bdi{font-size:9.5px;white-space:nowrap}';
  return `<style>${css}</style><div class="spc">${list.map(x => {
    const qr = portalQrSvg(portalCardUrl(x.login));
    return `<div class="spc-c"><div class="spc-h"><div><h4>صفحتي — ${e(o.subject || 'المادة')}</h4>
    <div>${e(x.name)}</div><div class="spc-s">${e(o.section || '')}</div>
    ${qr ? '<div class="spc-s">امسح الرمز بكاميرا الجوال</div>' : ''}
    <div class="spc-u">أو ادخل: <bdi dir="ltr">${e(o.url)}</bdi></div></div>${qr}</div>
    <div class="spc-k"><span>رقم الدخول<br><b dir="ltr">${e(portalLoginText(x.login))}</b></span>${x.code ? `<span>الرمز لأول مرة<br><b dir="ltr">${e(x.code)}</b></span>` : '<span>كلمة المرور<br>التي اخترتها أنت</span>'}</div>
    <div class="spc-w">${x.code ? 'بعد أول دخول تختار كلمة مرور خاصة بك. لا تعطِ رمزك لأحد.' : 'نسيت كلمة المرور؟ اطلب من معلمك رمزًا جديدًا.'}</div></div>`;
  }).join('')}</div>`;
}

/* من تُطبع بطاقته: 'issued' من صدر رمزه الآن (بالرمز)؛ 'active' من فعّل حسابه وليس موقوفًا (بلا رمز: يدخل بكلمة مروره)؛
   'all' الاثنان. حساب لم يُفعَّل ولا رمز له الآن لا بطاقة له: رمزه القديم لا يُستعاد، فيحتاج «رمز جديد». */
function spCardable(st, studentId, mode){
  if(mode !== 'active' && st.issued.has(studentId)) return true;
  if(mode === 'issued') return false;
  const acc = st.accounts.get(studentId);
  return !st.issued.has(studentId) && !!(acc && acc.activated_at && !acc.disabled);
}

let spCardsSavedTitle = null;

async function spPrintCards(mode, only){
  const st = spState;
  const area = document.getElementById('printArea');
  if(mode === true) mode = 'all';
  if(!st || !area || st.printing || !st.sectionId || !['issued', 'active', 'all'].includes(mode)) return;
  const students = crmStudentsOfSection(st.sectionId).filter(s => spCardable(st, s.id, mode) && (!Array.isArray(only) || only.includes(s.id)));
  if(!students.length) return;
  st.printing = true;
  try{ await ensureQrLib(); }
  catch(e){ showToast('تعذّر تحميل رمز QR — ستُطبع البطاقات بالرابط المكتوب', 'error'); }
  finally{ st.printing = false; }
  if(spState !== st || !spOpen()) return;
  const prefs = gradeReportPrefsNow();
  const html = portalCardsHtml(students.map(s => {
    const iss = st.issued.get(s.id);
    return iss ? { name: s.full_name, login: iss.login, code: iss.code } : { name: s.full_name, login: st.accounts.get(s.id).login_id };
  }), { subject: gradeReportSubject(prefs), section: crmSectionLabel(st.sectionId), url: portalUrl() });
  if(mode !== 'active'){
    st.printedN = st.issued.size; /* طُبعت: لا تنبيه «لم تُطبع» بعدها */
    if(currentUser) spCodesPrinted(st, currentUser.id, students.map(s => s.id));
  }
  printCleanupNow();
  area.innerHTML = html;
  /* عنوان الصفحة أثناء الطباعة = اسم ملف PDF المقترح: «بطاقات-الدخول-<الشعبة>-<التاريخ>» */
  if(spCardsSavedTitle === null) spCardsSavedTitle = document.title;
  document.title = printFileTitle('بطاقات-الدخول-' + crmSectionLabel(st.sectionId));
  /* الرموز لا تبقى في الصفحة بعد الطباعة */
  printNow(() => {
    area.innerHTML = '';
    if(spCardsSavedTitle !== null){ document.title = spCardsSavedTitle; spCardsSavedTitle = null; }
  });
  if(spState === st && spOpen()) spRender(); /* «الطباعة» صارت مكتملة في الخطوات */
}
