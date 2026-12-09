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
   - نافذة (showInfoModal) لا شاشة رئيسية؛ وأي نتيجة متأخرة بعد إغلاقها أو تبديل المستخدم تُهمل (spToken).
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
async function portalPublishSection(sectionId){
  if(!currentUser) throw new Error('انتهت الجلسة');
  const uid = currentUser.id;
  const students = crmStudentsOfSection(sectionId);
  if(!students.length) return 0;
  const g = await loadCrmGradeSheet(sectionId);
  if(g && g.error) throw g.error;
  const term = g ? { year: g.year, semester: g.semester } : crmCurrentTerm();
  let hw = null;
  try{ hw = await loadSectionHomework(sectionId, term); } catch(e){ hw = null; }
  const ids = students.map(s => s.id);
  const notes = new Map();
  for(const part of chunkArray(ids, 100)){
    const { data, error } = await sb.from('classroom_rubric_notes').select('column_id, student_id, note').eq('teacher_id', uid).in('student_id', part);
    if(error) throw error;
    (data || []).forEach(n => { if(!notes.has(n.student_id)) notes.set(n.student_id, new Map()); notes.get(n.student_id).set(n.column_id, n.note); });
  }
  const prefs = gradeReportPrefsNow();
  const base = { teacher: gradeReportTeacherName(prefs), subject: gradeReportSubject(prefs), school: gradeReportSchool(prefs), hw, today: localIsoDate() };
  const rows = [];
  for(const st of students){
    if(!currentUser || currentUser.id !== uid) throw new Error('انتهت الجلسة');
    const c = await srCollect(st.id, 'analytical', { g, hw });
    const lbl = studentClassLabel(st, crmGradeLevels, crmSections);
    rows.push({ teacher_id: uid, student_id: st.id,
      payload: portalPayload(c, Object.assign({}, base, { label: lbl.grade + ' — الشعبة ' + lbl.section, notes: notes.get(st.id) || new Map() })) });
  }
  for(const part of chunkArray(rows, SP_CHUNK)){
    const { error } = await sb.from('student_portal_snapshots').upsert(part, { onConflict: 'teacher_id,student_id' });
    if(error) throw error;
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

/* ============ النافذة ============ */

function spOpen(){ return !!spState && spState.token === spToken; }

async function openStudentPortal(sectionId){
  if(!currentUser || !sectionId) return;
  spToken++;
  spState = { token: spToken, sectionId, accounts: new Map(), snaps: new Map(), issued: new Map(), busy: false, publishing: false, error: false, loaded: false };
  showInfoModal('<div id="spBody" style="text-align:right;"><div class="loading-state">جارِ التحميل...</div></div>', '480px');
  const cancel = document.getElementById('confirmCancelBtn');
  const tok = spToken;
  if(cancel){
    const onClose = () => { if(spState && spState.token === tok) spState = null; cancel.removeEventListener('click', onClose); };
    cancel.addEventListener('click', onClose);
  }
  await spLoad();
}

async function spLoad(){
  const st = spState;
  if(!st) return;
  const uid = currentUser.id;
  const ids = crmStudentsOfSection(st.sectionId).map(s => s.id);
  let error = null;
  const accounts = new Map(), snaps = new Map();
  try{
    for(const part of chunkArray(ids, 100)){
      const a = await sb.from('student_portal_accounts').select('student_id, login_id, disabled, activated_at, last_login_at, setup_expires_at, locked_until')
        .eq('teacher_id', uid).in('student_id', part);
      if(a.error) throw a.error;
      (a.data || []).forEach(r => accounts.set(r.student_id, r));
      const s = await sb.from('student_portal_snapshots').select('student_id, published_at').eq('teacher_id', uid).in('student_id', part);
      if(s.error) throw s.error;
      (s.data || []).forEach(r => snaps.set(r.student_id, r.published_at));
    }
  } catch(e){ error = e; }
  /* الرسائل وإذن التفاعل (app-60): لا يرمي، ويُعلَم غيابه قبل تحديث القاعدة */
  const interact = typeof portalLoadInteract === 'function' ? await portalLoadInteract(uid, ids) : null;
  if(spState !== st || !spOpen() || !currentUser || currentUser.id !== uid) return;
  st.accounts = accounts; st.snaps = snaps; st.error = error; st.loaded = true; st.interact = interact;
  spRender();
}

function spMissing(e){
  const m = String((e && e.message) || '');
  return /student_portal|portal_issue_codes|portal_set_disabled/.test(m) && /does not exist|schema cache|could not find/i.test(m);
}

/* من لم يدخل بعد (بلا حساب، أو برمز لم يُستعمل أو انتهى) وليس موقوفًا: هؤلاء تُصدر لهم «بطاقات الدخول» رموزًا جديدة.
   من فعّل حسابه لا يُمسّ (رمز جديد يُلغي كلمة مروره)، والموقوف لا يُعاد فتحه بالإصدار */
function spNotYet(acc){ return !acc || (!acc.activated_at && !acc.disabled); }

/* حالة الأقسام المطوية والصف المفتوح: النافذة تُعاد كتابتها بعد كل عملية، فتُحفظ هنا كي لا تنطوي */
function spFold(key, title, sub, body){
  const st = spState;
  const open = !!(st && st.fold && st.fold[key]);
  return `<details class="gs-acc sp-fold"${open ? ' open' : ''} ontoggle="spSetFold('${key}', this.open)"><summary><span class="gs-acc-t">${title}</span>${sub ? `<span class="gs-acc-s">${sub}</span>` : ''}</summary><div class="sp-fold-b">${body}</div></details>`;
}
function spSetFold(key, open){ const st = spState; if(!st) return; st.fold = st.fold || {}; st.fold[key] = !!open; }
function spToggleRow(studentId){ const st = spState; if(!st) return; st.openRow = st.openRow === studentId ? null : studentId; st.confirmIssue = null; spRender(); }

function spRender(){
  const st = spState;
  const box = document.getElementById('spBody');
  if(!st || !box) return;
  const nowMs = Date.now();
  const students = crmStudentsOfSection(st.sectionId);
  const notYet = students.filter(s => spNotYet(st.accounts.get(s.id)));
  const active = students.filter(s => { const a = st.accounts.get(s.id); return a && a.activated_at && !a.disabled; }).length;
  const stopped = students.filter(s => { const a = st.accounts.get(s.id); return a && a.disabled; }).length;
  const lastPub = [...st.snaps.values()].sort().pop() || '';
  const issued = students.filter(s => st.issued.has(s.id));
  const cardable = students.filter(s => spCardable(st, s.id, true)).length;
  const dis = st.busy || st.publishing || st.permBusy ? 'disabled' : '';
  const prefs = gradeReportPrefsNow();
  const subject = gradeReportSubject(prefs);
  const it = st.interact && st.interact.ready ? st.interact : null;
  const unreadOf = id => (it && it.unread.get(id)) || 0;
  /* من ينتظر ردك أولًا، ثم ترتيب الشعبة */
  const ordered = students.slice().sort((x, y) => (unreadOf(y.id) > 0) - (unreadOf(x.id) > 0));
  const rows = ordered.map(s => {
    const acc = st.accounts.get(s.id);
    const ps = portalStatusOf(acc, nowMs);
    const iss = st.issued.get(s.id);
    const sid = escapeHtml(s.id);
    const open = st.openRow === s.id || !!iss;
    const n = unreadOf(s.id);
    const head = `<button type="button" class="tlx-row" aria-expanded="${open}" onclick="spToggleRow('${sid}')"><span class="tlx-row-main"><b>${escapeHtml(s.full_name)}</b>${acc ? `<small dir="auto">رقم الدخول ${escapeHtml(portalLoginText(acc.login_id))}</small>` : ''}</span>${n ? `<span class="tlx-pill is-new">${escapeHtml(typeof piNewText === 'function' ? piNewText(n) : String(n))}</span>` : ''}<span class="tlx-pill ${ps.cls}">${escapeHtml(ps.label)}</span><span class="tlx-chev" aria-hidden="true">${open ? '⌄' : '‹'}</span></button>`;
    if(!open) return head;
    const sub = [acc && acc.last_login_at ? 'آخر دخول ' + spDate(acc.last_login_at) : '', st.snaps.has(s.id) ? '' : 'لم تُنشر صفحته بعد'].filter(Boolean).join(' · ');
    const wa = iss ? waChatUrl(s.student_phone, portalWaText({ name: String(s.full_name || '').split(' ')[0], subject, url: portalCardUrl(iss.login), login: iss.login, code: iss.code })) : '';
    return head + `<div class="tlx-ans sp-open">
      ${sub ? `<small>${escapeHtml(sub)}</small>` : ''}
      ${iss ? `<div class="tlx-link"><span dir="ltr">${escapeHtml(portalLoginText(iss.login))} · ${escapeHtml(iss.code)}</span></div>
        <div class="tlx-btns">${wa ? `<a class="tlx-btn is-wa" href="${escapeHtml(wa)}" target="_blank" rel="noopener noreferrer">إرسال للطالب بواتساب</a>` : '<small>لا رقم جوال محفوظ للطالب — اطبع بطاقته</small>'}</div>` : ''}
      <div class="tlx-btns sp-acts">
        <button type="button" class="tlx-btn is-ghost${st.confirmIssue === s.id ? ' is-confirm' : ''}" ${dis} onclick="spIssueOne('${sid}')">${st.confirmIssue === s.id ? 'تأكيد: الرمز الجديد يُلغي كلمة مروره' : (acc ? (acc.activated_at ? 'رمز جديد (نسي كلمة مروره)' : 'رمز جديد') : 'إصدار رمز')}</button>
        ${acc ? `<button type="button" class="tlx-btn is-ghost${acc.disabled ? '' : ' is-confirm'}" ${dis} onclick="spToggle('${sid}', ${acc.disabled ? 'false' : 'true'})">${acc.disabled ? 'إعادة فتح صفحته' : 'إيقاف صفحته'}</button>` : ''}
      </div>
      ${typeof portalStudentInteractHtml === 'function' ? portalStudentInteractHtml(st, s) : ''}
    </div>`;
  }).join('');
  /* زر رئيسي واحد (DESIGN.md ق1): بطاقات الدخول — هي ما يحتاجه المعلم أولًا */
  let main;
  if(issued.length){
    main = `<p class="tlx-note sp-gap">الرموز الجديدة تظهر الآن فقط: اطبع البطاقات قبل إغلاق النافذة.</p>
      <button type="button" class="tlx-btn is-navy sp-main" ${dis} onclick="spPrintCards(true)">طباعة البطاقات (${cardable})</button>`;
  } else if(notYet.length){
    main = `<button type="button" id="spCardsBtn" class="tlx-btn is-navy sp-main${st.confirmAll ? ' is-confirm' : ''}" ${dis} onclick="spCardsAll()">${st.busy ? 'جارٍ تجهيز الرموز...' : st.confirmAll ? `تأكيد: رموز جديدة لـ${notYet.length} لم يدخلوا بعد` : `تجهيز وطباعة بطاقات الدخول (${notYet.length})`}</button>
      <p class="sp-txt">${st.confirmAll ? 'تُلغى رموزهم القديمة غير المستعملة، ومن فعّل حسابه لا يتأثر. اضغط مرة ثانية للتأكيد.' : 'يصدر رمزًا جديدًا لكل من لم يدخل بعد، ثم يطبع بطاقات الشعبة كلها. من فعّل حسابه لا يتأثر.'}</p>`;
  } else {
    main = cardable ? `<button type="button" class="tlx-btn is-navy sp-main" ${dis} onclick="spPrintCards(true)">طباعة بطاقات الشعبة (${cardable})</button>
      <p class="sp-txt">كل طلاب الشعبة فعّلوا صفحاتهم؛ البطاقة تُطبع بلا رمز ويدخل الطالب بكلمة مروره.</p>` : '';
  }
  const flagsSub = (() => {
    if(!it || typeof portalResolveFlags !== 'function' || typeof PI_UI_FEATURES === 'undefined') return '';
    const sec = crmSectionById(st.sectionId);
    const f = portalResolveFlags(it.perms, { teacherId: currentUser.id, studentId: '', sectionId: st.sectionId, gradeId: sec && sec.grade_level_id });
    const on = PI_UI_FEATURES.filter(([k]) => f[k]).map(x => x[2]);
    return on.length ? 'مسموح للشعبة: ' + on.join('، ') : 'كل شيء ممنوع لهذه الشعبة';
  })();
  const perms = typeof portalInteractHtml === 'function' ? portalInteractHtml(st) : '';
  box.innerHTML = `
    <h3 style="margin:0 0 2px;font-size:15px;color:var(--navy);">صفحات الطلاب</h3>
    <div class="crm-gs-sub">${escapeHtml(crmSectionLabel(st.sectionId))}</div>
    ${st.error ? `<p class="tlx-note">${spMissing(st.error) ? 'الميزة تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول).' : 'تعذّر التحميل — تحقق من الاتصال.'}</p>` : ''}
    <div class="tlx-strip"><span>فعّل صفحته<b>${active}</b></span><span>لم يدخل بعد<b>${notYet.length}</b></span><span>موقوفة<b>${stopped}</b></span></div>
    ${main}
    <div class="tlx-btns sp-gap"><button type="button" id="spPublishBtn" class="tlx-btn is-ghost" ${dis} onclick="spPublish()">${st.publishing ? 'جارٍ النشر...' : 'نشر آخر الدرجات للطلاب'}</button></div>
    <p class="sp-txt">${lastPub ? 'آخر نشر: ' + escapeHtml(spDate(lastPub)) + ' · ' : ''}تُنشر تلقائيًا أيضًا بعد قفل أي فترة.</p>
    ${typeof portalInboxTopHtml === 'function' ? portalInboxTopHtml(st) : ''}
    ${perms ? spFold('perm', 'ما يُسمح للطالب من صفحته', escapeHtml(flagsSub), perms) : ''}
    ${spFold('info', 'ماذا يرى الطالب؟', '', `<p class="sp-txt">يدخل الطالب من <bdi dir="ltr">${escapeHtml(portalUrl())}</bdi> أو بمسح رمز بطاقته، ويرى آخر ما نشرته: درجاته بالبنود والاختبارات والمهام والواجبات والحضور والتشخيص والمتابعات والمواقف — عدا ملاحظاتك الخاصة.</p>
      <p class="sp-txt">بطاقة من فعّل حسابه تُطبع بلا رمز: يدخل بكلمة مروره مرة، ثم تفتح صفحته مباشرة 30 يومًا.</p>`)}
    <div class="tlx-sec">الطلاب (${students.length}) — اضغط اسم الطالب لخياراته</div>
    <div class="tlx-box">${rows || '<div class="tlx-ans"><small>لا طلاب في هذه الشعبة.</small></div>'}</div>`;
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

async function spPublish(){
  const st = spState;
  if(!st) return;
  const n = await spRun('publishing', () => portalPublishSection(st.sectionId));
  if(n === null) return;
  showToast(n ? `نُشرت صفحات ${n} ${n === 1 ? 'طالب' : 'طلاب'} ✓` : 'لا طلاب في الشعبة', 'ok');
  await spLoad();
}

async function spIssue(ids){
  const st = spState;
  if(!st || !ids.length) return;
  const out = await spRun('busy', async () => {
    const { data, error } = await sb.rpc('portal_issue_codes', { p_student_ids: ids });
    if(error) throw error;
    return data || [];
  });
  if(!out) return;
  out.forEach(r => st.issued.set(r.student_id, { login: r.login_id, code: r.code, exp: r.expires_at }));
  /* صفحة لم تُنشر بعد: تُنشر مع أول رمز ليجد الطالب صفحته عند أول دخول */
  const unpublished = ids.some(id => !st.snaps.has(id));
  await spLoad();
  showToast(`صدر ${out.length} ${out.length === 1 ? 'رمز' : 'رموز'} — اطبعها أو أرسلها الآن`, 'ok');
  if(unpublished && spState === st) await spPublish();
}

function spIssueMissing(){
  const st = spState;
  if(!st) return;
  const nowMs = Date.now();
  const ids = crmStudentsOfSection(st.sectionId).filter(s => { const k = portalStatusOf(st.accounts.get(s.id), nowMs).key; return k === 'none' || k === 'expired'; }).map(s => s.id);
  return spIssue(ids);
}

/* الزر الرئيسي: رموز جديدة لكل من لم يدخل بعد (دفعات 100 — حد الدالة 200)، ثم طباعة بطاقات الشعبة كلها.
   نقرة أولى = تأكيد (تُلغى رموزهم القديمة). قبل الإصدار تُقرأ الحسابات من القاعدة مباشرة: من فعّل حسابه
   من جهاز آخر بعد فتح النافذة لا يُمسّ (رمز جديد كان سيلغي كلمة مروره)، ولا الموقوف. */
async function spCardsAll(){
  const st = spState;
  if(!st || st.busy || st.publishing || st.permBusy) return;
  if(!st.confirmAll){ st.confirmAll = true; spRender(); return; }
  st.confirmAll = false;
  const out = await spRun('busy', async uid => {
    const ids = crmStudentsOfSection(st.sectionId).map(s => s.id);
    const fresh = new Map();
    for(const part of chunkArray(ids, 100)){
      const a = await sb.from('student_portal_accounts').select('student_id, activated_at, disabled').eq('teacher_id', uid).in('student_id', part);
      if(a.error) throw a.error;
      (a.data || []).forEach(r => fresh.set(r.student_id, r));
    }
    const need = ids.filter(id => spNotYet(fresh.get(id)));
    let rows = [];
    for(const part of chunkArray(need, 100)){
      const { data, error } = await sb.rpc('portal_issue_codes', { p_student_ids: part });
      if(error) throw error;
      rows = rows.concat(data || []);
    }
    return { rows, need };
  });
  if(!out) return;
  out.rows.forEach(r => st.issued.set(r.student_id, { login: r.login_id, code: r.code, exp: r.expires_at }));
  const unpublished = out.need.some(id => !st.snaps.has(id));
  await spLoad();
  if(spState !== st) return;
  showToast(`صدر ${out.rows.length} ${out.rows.length === 1 ? 'رمز' : 'رموز'} — تُفتح الطباعة الآن`, 'ok');
  if(unpublished) await spPublish();
  if(spState === st && spOpen()) await spPrintCards(true);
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

/* من تُطبع بطاقته: من صدر رمزه الآن (بالرمز)؛ ومع all أيضًا من فعّل حسابه وليس موقوفًا (بلا رمز: يدخل بكلمة مروره).
   حساب لم يُفعَّل ولا رمز له الآن لا بطاقة له: رمزه القديم لا يُستعاد، فيحتاج «رمز جديد». */
function spCardable(st, studentId, all){
  if(st.issued.has(studentId)) return true;
  const acc = all && st.accounts.get(studentId);
  return !!(acc && acc.activated_at && !acc.disabled);
}

async function spPrintCards(all){
  const st = spState;
  const area = document.getElementById('printArea');
  if(!st || !area || st.printing) return;
  const students = crmStudentsOfSection(st.sectionId).filter(s => spCardable(st, s.id, all));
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
  printCleanupNow();
  area.innerHTML = html;
  /* الرموز لا تبقى في الصفحة بعد الطباعة */
  printNow(() => { area.innerHTML = ''; });
}
