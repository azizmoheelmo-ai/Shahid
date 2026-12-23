/* ============================================================
   رصيد المشاركة الزائد وترحيله (3.99)
   ------------------------------------------------------------
   باتفاق مع المعلم:
   - إذا اكتملت درجة المشاركة (أو العدّاد) في الفترة ثم شارك الطالب: تُحفظ الزيادة له «رصيدًا» في الفترة نفسها
     بدل أن تضيع (نقرة + في ورقة الحصة). و− على من له رصيد تُنقص الرصيد أولًا.
   - المعلم يرحّل من الرصيد إلى أي بند في كشف الشعبة (أداء أو اختبار، يدوي أو محسوب)، مع بيان ذلك في الكشف
     («↑ +n» بلون التحسين وعنوان «من رصيد المشاركة») وفي تقرير الطالب التحليلي.
   - قيمة النقطة يختارها المعلم عند الترحيل (مثل: كل نقطة = درجة، أو = نصف درجة).
   - من أي فترة إلى أي بند متى شاء المعلم (الترحيل على مجموع البند، بعد معدّل الفترات).
   - لا يتجاوز البند درجته العظمى: ما لا يتسع له يبقى في الرصيد (يُحسب قبل الترحيل).
   - يدويًا (طالب ← بند ← عدد النقاط) أو تلقائيًا (يوزّع على البنود الأقل نسبة أولًا، لطالب أو للشعبة كلها).
   - كل ترحيل يمكن التراجع عنه (✕) فيعود للرصيد.

   قواعد:
   - كل استعلام يحمل .eq('teacher_id', currentUser.id) صراحةً (لا اعتماد على RLS وحدها).
   - كل نص من المستخدم أو القاعدة يمرّ بـescapeHtml.
   - الأزرار تتعطّل أثناء العملية (gradeExtraBusy).
   - بعد أي await: لا رسم إن تغيّرت الشاشة (gradeExtraCtx).
   - قبل تشغيل ملف تحديث القاعدة: لا رصيد (الجدول غير موجود = لا شيء)، والنقرة على المكتملة تبقى كما كانت.
   ============================================================ */

let gradeExtraCtx = null;  /* { sectionId, g, studentId, rate, targets: Set|null, form } — الشاشة الظاهرة */
let gradeExtraBusy = false;

/* ============ دوال صرفة ============ */
const extraR2 = n => Math.round(Number(n) * 100) / 100;

function gradeExtraTableMissing(error){
  const code = error && (error.code || '');
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST200';
}
function gradeExtraRpcMissing(error){
  const code = error && (error.code || '');
  return code === 'PGRST202' || code === '42883';
}

/* فهرس الرصيد: Map(طالب → { avail, extra, used, sources: [{ column_id, period, extra, used, avail }], moves: [...] }).
   المصادر مرتّبة بترتيب الصرف: ترتيب العمود في columnOrder ثم الفترة الأقدم */
function gradeExtraIndex(extras, moves, columnOrder){
  const order = new Map((columnOrder || []).map((id, i) => [id, i]));
  const out = new Map();
  const at = id => { if(!out.has(id)) out.set(id, { avail: 0, extra: 0, used: 0, sources: [], moves: [] }); return out.get(id); };
  const src = new Map();
  const srcAt = (r) => {
    const k = r.column_id + '|' + r.student_id + '|' + Number(r.period);
    if(!src.has(k)){ const s = { column_id: r.column_id, period: Number(r.period), extra: 0, used: 0, avail: 0 }; src.set(k, s); at(r.student_id).sources.push(s); }
    return src.get(k);
  };
  (extras || []).forEach(r => { const s = srcAt(r); s.extra = extraR2(s.extra + Number(r.extra || 0)); });
  (moves || []).forEach(m => { const s = srcAt(m); s.used = extraR2(s.used + Number(m.used || 0)); at(m.student_id).moves.push(m); });
  out.forEach(e => {
    e.sources.forEach(s => { s.avail = Math.max(0, extraR2(s.extra - s.used)); });
    e.sources.sort((a, b) => ((order.has(a.column_id) ? order.get(a.column_id) : 999) - (order.has(b.column_id) ? order.get(b.column_id) : 999)) || a.period - b.period);
    e.extra = extraR2(e.sources.reduce((a, s) => a + s.extra, 0));
    e.used = extraR2(e.sources.reduce((a, s) => a + s.used, 0));
    e.avail = extraR2(e.sources.reduce((a, s) => a + s.avail, 0));
    e.moves.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  });
  return out;
}

/* الدرجات الفعلية بعد الترحيل: rows [{ column_id, student_id, score }] + ما رُحِّل لكل بند بسقف درجته العظمى.
   الصف المتأثر نسخة جديدة فيها xfer: { given, add, orig, empty } للعرض (add = ما أُضيف فعلًا بعد السقف)؛
   ومن لا درجة له في البند (لم يُرصد): تُحسب الزيادة وحدها (كتحسين الدرجات). الخام لا يُعدَّل */
function extraEffectiveScores(columns, scores, moves){
  const cols = new Map((columns || []).map(c => [c.id, c]));
  const add = new Map();
  (moves || []).forEach(m => {
    if(!cols.has(m.target_column_id)) return; /* بند مخفي أو من كشف آخر */
    const k = m.target_column_id + '|' + m.student_id;
    add.set(k, extraR2((add.get(k) || 0) + Number(m.given || 0)));
  });
  if(!add.size) return scores || [];
  const out = (scores || []).filter(s => !add.has(s.column_id + '|' + s.student_id));
  const raw = new Map((scores || []).map(s => [s.column_id + '|' + s.student_id, s]));
  add.forEach((given, k) => {
    const [cid, sid] = k.split('|');
    const r = raw.get(k);
    const base = r && r.score !== null && r.score !== undefined ? Number(r.score) : null;
    const max = Number(cols.get(cid).max_score);
    const score = extraR2(Math.min(max, (base === null ? 0 : base) + given));
    out.push(Object.assign({}, r || { id: null, column_id: cid, student_id: sid },
      { score, xfer: { given, add: Math.max(0, extraR2(score - (base === null ? 0 : base))), orig: base, empty: base === null } }));
  });
  return out;
}

/* ما يتسع له البند لطالب (بعد ما رُحِّل إليه سابقًا). scores = الدرجات الفعلية */
function extraRoomOf(column, scores, studentId){
  const r = (scores || []).find(s => s.column_id === column.id && s.student_id === studentId);
  const cur = r && r.score !== null && r.score !== undefined ? Number(r.score) : 0;
  return Math.max(0, extraR2(Number(column.max_score) - cur));
}

/* خطة الترحيل: sources [{ column_id, period, avail }] بترتيب الصرف، targets [{ id, room }] بترتيب الأولوية،
   rate = قيمة النقطة، maxPoints (اختياري) = أقصى عدد نقاط يُصرف. النقاط صحيحة، وما لا يتسع له البند لا يُصرف.
   ترجع [{ column_id, period, target_column_id, used, given }] (ترحيل لكل مصدر وبند) */
function planExtraMoves(sources, targets, rate, maxPoints){
  const r = Number(rate);
  if(!(r > 0)) return [];
  const pool = (sources || []).map(s => ({ column_id: s.column_id, period: Number(s.period), left: Math.floor(Number(s.avail) + 1e-9) })).filter(s => s.left > 0);
  let budget = maxPoints === undefined || maxPoints === null ? Infinity : Math.floor(Number(maxPoints) + 1e-9);
  const out = [];
  for(const t of targets || []){
    let need = Math.floor(Number(t.room) / r + 1e-9);
    for(const s of pool){
      if(need <= 0 || budget <= 0) break;
      if(s.left <= 0) continue;
      const take = Math.min(need, s.left, budget);
      out.push({ column_id: s.column_id, period: s.period, target_column_id: t.id, used: take, given: extraR2(take * r) });
      s.left -= take; need -= take; budget -= take;
    }
    if(budget <= 0) break;
  }
  return out;
}

/* بنود الترحيل التلقائي لطالب: المختارة، المرصودة له (الفارغ لا يُملأ تلقائيًا)، وفيها متسع — الأقل نسبة أولًا */
function extraAutoTargets(columns, scores, studentId, chosen){
  return (columns || []).filter(c => !chosen || chosen.has(c.id)).map((c, i) => {
    const r = (scores || []).find(s => s.column_id === c.id && s.student_id === studentId);
    if(!r || r.score === null || r.score === undefined) return null;
    const room = Math.max(0, extraR2(Number(c.max_score) - Number(r.score)));
    return room > 0 ? { id: c.id, room, pct: Number(r.score) / Number(c.max_score), i } : null;
  }).filter(Boolean).sort((a, b) => a.pct - b.pct || a.i - b.i);
}

/* ترحيل رصيد طالب إلى أعلى اختبار له (4.21، قرار المعلم): كل رصيده على اختباره الأساسي الأعلى قبل الترحيل.
   ما رُحِّل سابقًا إلى اختبار أساسي آخر، أو إلى بند مكتمل فلم يُضف شيئًا، يُسحب أولًا (undo) ليُصرف على الأعلى — فلا يُحسب مرتين.
   ولا يُسحب شيء إن كفى المتاح لملء الأعلى. entry = عنصر فهرس الرصيد. ترجع { target, undo: [moves], moves, from, to } أو null إن لم ترتفع درجته */
function planBestTestMoves(columns, scores, studentId, entry, rate){
  const r = Number(rate);
  if(!entry || !(r > 0)) return null;
  const rowOf = id => (scores || []).find(s => s.column_id === id && s.student_id === studentId);
  const tests = gradeMainTests((columns || []).filter(c => c.category === 'tests'), c => Number(c.max_score)).map(c => {
    const row = rowOf(c.id);
    if(!row || row.score === null || row.score === undefined) return null;
    const base = row.xfer ? row.xfer.orig : Number(row.score);
    return base === null ? null : { id: c.id, max: Number(c.max_score), base, now: Number(row.score) };
  }).filter(Boolean);
  if(!tests.length) return null;
  const best = tests.reduce((a, t) => {
    const d = t.base / t.max - a.base / a.max;
    return d > 1e-9 || (Math.abs(d) <= 1e-9 && t.now / t.max > a.now / a.max + 1e-9) ? t : a;
  });
  const from = Math.max(...tests.map(t => t.now / t.max));
  const room = extraR2(best.max - best.now);
  const main = new Set(tests.map(t => t.id));
  const useless = m => { const row = rowOf(m.target_column_id); return !!(row && row.xfer && !(Number(row.xfer.add) > 0)); };
  const build = undo => {
    const back = new Map();
    undo.forEach(m => { const k = m.column_id + '|' + Number(m.period); back.set(k, (back.get(k) || 0) + Number(m.used)); });
    const sources = entry.sources.map(s => ({ column_id: s.column_id, period: s.period, avail: extraR2(s.avail + (back.get(s.column_id + '|' + s.period) || 0)) }));
    const moves = planExtraMoves(sources, [{ id: best.id, room }], r);
    return { target: best.id, undo, moves, from, to: (best.now + moves.reduce((a, m) => a + m.given, 0)) / best.max };
  };
  let plan = build([]);
  if(room - r * plan.moves.reduce((a, m) => a + m.used, 0) >= r){
    const undo = entry.moves.filter(m => m.target_column_id !== best.id && (main.has(m.target_column_id) || useless(m)));
    if(undo.length) plan = build(undo);
  }
  return plan.moves.length && plan.to > from + 1e-9 ? plan : null;
}

/* نص قيمة النقطة → { value } أو { error } (أكبر من صفر، حتى 40، بمنزلتين) */
function parseExtraRate(text){
  const raw = String(text == null ? '' : text).trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,]/g, '.');
  if(!/^\d+(\.\d{1,2})?$/.test(raw)) return { error: 'قيمة النقطة رقم (بمنزلتين عشريتين كحد أقصى)' };
  const v = Number(raw);
  if(!(v > 0)) return { error: 'قيمة النقطة أكبر من صفر' };
  if(v > 40) return { error: 'قيمة النقطة 40 كحد أقصى' };
  return { value: v };
}

/* نص عدد النقاط → { value } أو { error } (عدد صحيح موجب) */
function parseExtraPoints(text){
  const raw = String(text == null ? '' : text).trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if(!/^\d+$/.test(raw) || !(Number(raw) > 0)) return { error: 'عدد النقاط رقم صحيح أكبر من صفر' };
  return { value: Number(raw) };
}

function gradeExtraErrorText(error){
  const msg = String((error && error.message) || '');
  if(gradeExtraTableMissing(error) || gradeExtraRpcMissing(error)) return 'رصيد المشاركة يحتاج تحديث قاعدة البيانات أولًا (ملف التحديثات).';
  if(msg.includes('extra_not_enough')) return 'الرصيد لا يكفي (تغيّر من جهاز آخر؟) — أعد فتح الشاشة';
  if(msg.includes('extra_other_sheet')) return 'البند من كشف آخر';
  if(msg.includes('grade_period_locked')) return 'الفترة مقفلة — افتحها للتعديل من نافذة الفترات';
  return typeof gradeSaveErrorText === 'function' ? gradeSaveErrorText(error) : (msg || 'خطأ غير معروف');
}

/* علامة الترحيل داخل خانة البند (xfer من extraEffectiveScores) */
function extraMarkHtml(xfer){
  if(!xfer || !(Number(xfer.add) > 0)) return '';
  if(xfer.empty) return ` <span class="imp-mark is-empty" title="لم تكن له درجة في هذا البند، فحُسب ما رُحِّل من رصيد المشاركة وحده">↑ <bdi dir="ltr">+${formatScore(xfer.add)}</bdi> · من الرصيد</span>`;
  return ` <span class="imp-mark" title="منها ${formatScore(xfer.add)} مرحَّلة من رصيد المشاركة الزائد">↑ <bdi dir="ltr">+${formatScore(xfer.add)}</bdi> رصيد</span>`;
}

/* ============ التحميل ============ */
/* رصيد وترحيلات أعمدة كشف (المصدر من هذه الأعمدة). الجدول غير موجود = لا شيء */
async function loadGradeExtraForColumns(columnIds){
  const empty = { extras: [], moves: [] };
  if(typeof currentUser === 'undefined' || !currentUser || !(columnIds || []).length) return empty;
  const uid = currentUser.id;
  let extras = [], moves = [];
  for(let i = 0; i < columnIds.length; i += 100){
    const chunk = columnIds.slice(i, i + 100);
    const [x, m] = await Promise.all([
      fetchAllRows((a, b) => sb.from('classroom_grade_extra').select('id, column_id, student_id, period, extra')
        .eq('teacher_id', uid).in('column_id', chunk).order('id', { ascending: true }).range(a, b)),
      fetchAllRows((a, b) => sb.from('classroom_grade_extra_moves').select('id, column_id, student_id, period, target_column_id, used, given, created_at')
        .eq('teacher_id', uid).in('column_id', chunk).order('id', { ascending: true }).range(a, b))]);
    const err = x.error || m.error;
    if(err){ if(gradeExtraTableMissing(err)) return empty; throw err; }
    extras = extras.concat(x.data || []);
    moves = moves.concat(m.data || []);
  }
  return { extras, moves };
}

/* رصيد فترة واحدة لعمود في ورقة الحصة: Map(طالب → المتاح)، أو null إن لم يُشغَّل تحديث القاعدة */
async function loadGradeExtraAvail(columnId, period){
  const uid = currentUser.id;
  const [x, m] = await Promise.all([
    sb.from('classroom_grade_extra').select('student_id, extra').eq('teacher_id', uid).eq('column_id', columnId).eq('period', period),
    sb.from('classroom_grade_extra_moves').select('student_id, used').eq('teacher_id', uid).eq('column_id', columnId).eq('period', period)]);
  const err = x.error || m.error;
  if(err){ if(gradeExtraTableMissing(err)) return null; throw err; }
  const out = new Map();
  (x.data || []).forEach(r => out.set(r.student_id, extraR2((out.get(r.student_id) || 0) + Number(r.extra || 0))));
  (m.data || []).forEach(r => out.set(r.student_id, extraR2((out.get(r.student_id) || 0) - Number(r.used || 0))));
  out.forEach((v, k) => { if(!(v > 0)) out.delete(k); });
  return out;
}

/* رصيد طالب في كشف محمّل (g.extra) */
function gradeExtraOf(g, studentId){
  return g && g.extra && g.extra.idx ? g.extra.idx.get(studentId) || null : null;
}

/* ============ الشاشة ============ */
function gradeExtraColumnName(g, id){
  const c = ((g && (g.allColumns || g.columns)) || []).find(x => x.id === id);
  return c ? c.name : 'بند محذوف';
}

function gradeExtraHead(ctx){
  return `<h3 style="margin:0 0 2px;font-size:16px;color:var(--navy);">رصيد المشاركة الزائد</h3>
    <div class="crm-gs-sub" style="margin-bottom:8px;">${escapeHtml(crmSectionLabel(ctx.sectionId))} · ${escapeHtml(getCrmSemesterLabel())}</div>`;
}

function gradeExtraPaint(html){
  showInfoModal(`<div style="text-align:right;" id="gradeExtraBox">${html}</div>`, '460px');
}

/* يفتح الشاشة لشعبة (studentId اختياري: صفحة طالب). يستعمل الكشف المحمّل إن كان للشعبة نفسها */
async function openGradeExtra(sectionIdArg, studentId){
  const sectionId = sectionIdArg || (gradeExtraCtx && gradeExtraCtx.sectionId) || (crmGrades && crmGrades.sectionId);
  if(!sectionId || !currentUser) return;
  const keep = gradeExtraCtx && gradeExtraCtx.sectionId === sectionId ? gradeExtraCtx : null;
  const ctx = { sectionId, g: null, studentId: studentId || null, rate: keep ? keep.rate : '1', targets: keep ? keep.targets : null, form: null };
  gradeExtraCtx = ctx;
  gradeExtraPaint(gradeExtraHead(ctx) + '<div class="loading-state">جارٍ التحميل...</div>');
  let g = typeof crmGrades !== 'undefined' && crmGrades && crmGrades.sectionId === sectionId && crmGrades.extra ? crmGrades : null;
  if(!g){
    g = await loadCrmGradeSheet(sectionId);
    if(gradeExtraCtx !== ctx) return;
    if(g.error){ gradeExtraPaint(gradeExtraHead(ctx) + `<p class="tlx-note">تعذّر التحميل — أعد المحاولة.</p>`); return; }
  }
  ctx.g = g;
  paintGradeExtra();
}

function paintGradeExtra(){
  const ctx = gradeExtraCtx;
  if(!ctx || !ctx.g) return;
  if(!ctx.g.extra){
    gradeExtraPaint(gradeExtraHead(ctx) + `<p class="tlx-note">${escapeHtml(gradeExtraErrorText({ code: '42P01' }))}</p>`);
    return;
  }
  gradeExtraPaint(ctx.studentId ? gradeExtraStudentHtml(ctx) : gradeExtraListHtml(ctx));
}

function gradeExtraRateHtml(ctx){
  return `<label class="tlx-lbl" for="gxRate">قيمة النقطة الواحدة من الرصيد (بالدرجات)</label>
    <input class="tlx-inp" id="gxRate" inputmode="decimal" value="${escapeHtml(ctx.rate)}" oninput="gradeExtraCtx.rate=this.value;gradeExtraRateHint()" style="max-width:120px;">
    <small class="crm-gs-note" id="gxRateHint" style="display:block;margin:4px 0 8px;">${gradeExtraRateHintText(ctx.rate)}</small>`;
}
function gradeExtraRateHintText(rate){
  const r = parseExtraRate(rate);
  return r.error ? escapeHtml(r.error) : `كل نقطة = ${formatScore(r.value)} ${r.value === 1 ? 'درجة' : 'من الدرجة'} في البند المرحَّل إليه`;
}
function gradeExtraRateHint(){
  const el = document.getElementById('gxRateHint');
  if(el && gradeExtraCtx) el.innerHTML = gradeExtraRateHintText(gradeExtraCtx.rate);
}

/* كبسولات البنود (للتوزيع التلقائي): كل بنود الكشف الظاهرة، والمختار منها */
function gradeExtraTargetChipsHtml(ctx){
  const cols = ctx.g.columns || [];
  const on = id => !ctx.targets || ctx.targets.has(id);
  return `<div class="tlx-lbl">البنود التي يُوزَّع عليها</div><div class="tlx-chips" style="margin-bottom:8px;">${cols.map(c =>
    `<button type="button" class="tlx-chip${on(c.id) ? ' is-on' : ''}" aria-pressed="${on(c.id)}" onclick="toggleGradeExtraTarget('${c.id}')">${escapeHtml(c.name)}</button>`).join('')}</div>`;
}

function toggleGradeExtraTarget(id){
  const ctx = gradeExtraCtx;
  if(!ctx || gradeExtraBusy) return;
  const all = (ctx.g.columns || []).map(c => c.id);
  if(!ctx.targets) ctx.targets = new Set(all);
  if(ctx.targets.has(id)) ctx.targets.delete(id); else ctx.targets.add(id);
  paintGradeExtra();
}

function gradeExtraListHtml(ctx){
  const g = ctx.g;
  const students = crmStudentsOfSection(ctx.sectionId);
  const rows = students.map(st => ({ st, e: gradeExtraOf(g, st.id) })).filter(x => x.e && (x.e.avail > 0 || x.e.moves.length));
  const intro = `<p class="tlx-note" style="margin:0 0 10px;">إذا اكتملت درجة المشاركة ثم شارك الطالب، تُحفظ الزيادة رصيدًا له. رحّلها لأي بند ينقص فيه، ولا يتجاوز البند درجته العظمى.</p>`;
  if(!rows.length){
    return gradeExtraHead(ctx) + intro + `<div class="tlx-box tlx-empty" style="padding:14px;text-align:center;"><b>لا رصيد زائد لطلاب هذه الشعبة بعد</b>
      <small style="display:block;color:var(--ui-body);margin-top:4px;">في ورقة الحصة: اضغط + لمن اكتملت درجته، فتُحفظ له الزيادة هنا.</small></div>`;
  }
  const withAvail = rows.filter(x => x.e.avail > 0);
  const list = rows.map(({ st, e }) => `<button type="button" class="tlx-row" onclick="openGradeExtraStudent('${st.id}')">
      <span class="tlx-row-main"><b>${escapeHtml(st.full_name)}</b><small>${e.used > 0 ? `رُحِّل منه ${formatScore(e.used)}` : 'لم يُرحَّل شيء'}</small></span>
      <span class="tlx-pill ${e.avail > 0 ? 'is-gold' : 'is-ok'}">${e.avail > 0 ? 'رصيد ' + formatScore(e.avail) : 'رُحِّل كله'}</span><span class="tlx-chev" aria-hidden="true">‹</span></button>`).join('');
  const best = gradeExtraBestPlans(ctx, null).length;
  const bestHtml = gradeTestsMode() !== 'avg' ? `<div class="tlx-sec">إلى أعلى اختبار</div>
    ${gradeExtraRateHtml(ctx)}
    <p class="crm-gs-note" style="margin:0 0 8px;">${best ? 'ينقل رصيد كل طالب إلى أعلى اختبار له، حتى يبلغ درجته العظمى. وما رُحِّل سابقًا إلى اختبار آخر يُسحب ويُنقل إليه.' : 'لا أحد ترتفع درجته بترحيل جديد: كل رصيد في مكانه، أو أعلى اختبار مكتمل.'}</p>
    ${best ? `<button type="button" class="tlx-btn is-navy" id="gxBestAll" onclick="runGradeExtraBest(null)"${gradeExtraBusy ? ' disabled' : ''}>رحّل إلى أعلى اختبار (${best})</button>` : ''}` : '';
  const auto = bestHtml + (withAvail.length ? `<div class="tlx-sec">توزيع تلقائي</div>
    ${bestHtml ? '' : gradeExtraRateHtml(ctx)}${gradeExtraTargetChipsHtml(ctx)}
    <p class="crm-gs-note" style="margin:0 0 8px;">يملأ البنود الأقل نسبة أولًا لكل طالب، ولا يملأ بندًا لم يُرصد له بعد. ويمكن التراجع عن كل ترحيل.</p>
    <button type="button" class="tlx-btn ${bestHtml ? 'is-ghost' : 'is-navy'}" id="gxAutoAll" onclick="runGradeExtraAuto(null)"${gradeExtraBusy ? ' disabled' : ''}>وزّع رصيد ${withAvail.length === 1 ? 'الطالب' : 'الطلاب (' + withAvail.length + ')'} تلقائيًا</button>` : '');
  return gradeExtraHead(ctx) + intro + `<div class="tlx-sec" style="margin-top:0;">الطلاب (${rows.length})</div><div class="tlx-box" style="margin-bottom:10px;">${list}</div>` + auto;
}

function openGradeExtraStudent(studentId){
  const ctx = gradeExtraCtx;
  if(!ctx || gradeExtraBusy) return;
  ctx.studentId = studentId || null;
  ctx.form = null;
  paintGradeExtra();
}

function gradeExtraStudentHtml(ctx){
  const g = ctx.g;
  const st = crmStudentsOfSection(ctx.sectionId).find(s => s.id === ctx.studentId);
  const e = gradeExtraOf(g, ctx.studentId) || { avail: 0, extra: 0, used: 0, sources: [], moves: [] };
  const crumb = `<button type="button" class="tlx-crumb" style="border:0;background:none;padding:0;cursor:pointer;font-family:inherit;" onclick="openGradeExtraStudent(null)">› رصيد المشاركة الزائد</button>`;
  const name = `<h3 style="margin:4px 0 2px;font-size:16px;color:var(--navy);">${escapeHtml(st ? st.full_name : 'طالب')}</h3>
    <div class="crm-gs-sub" style="margin-bottom:8px;">${escapeHtml(crmSectionLabel(ctx.sectionId))}</div>`;
  const multiSrc = new Set(e.sources.map(s => s.column_id)).size > 1;
  const srcLabel = s => (multiSrc ? gradeExtraColumnName(g, s.column_id) + ' · ' : '') + (PERIOD_NAMES[s.period] || 'الفترة ' + s.period);
  const strip = `<div class="tlx-strip" style="margin-bottom:8px;"><span>الرصيد المتاح<b>${formatScore(e.avail)}</b></span><span>رُحِّل<b>${formatScore(e.used)}</b></span><span>كل الزيادة<b>${formatScore(e.extra)}</b></span></div>`;
  const per = e.sources.filter(s => s.extra > 0).length > 1 || multiSrc
    ? `<div class="crm-gs-note" style="margin:0 0 8px;">${e.sources.filter(s => s.extra > 0).map(s => `${escapeHtml(srcLabel(s))}: ${formatScore(s.avail)} من ${formatScore(s.extra)}`).join(' · ')}</div>` : '';
  let body = crumb + name + strip + per;
  if(e.avail > 0) body += gradeExtraFormHtml(ctx, e);
  if(e.moves.length){
    const rows = e.moves.map(m => {
      const col = (g.columns || []).find(c => c.id === m.target_column_id);
      const applied = gradeExtraAppliedOf(g, m.target_column_id, ctx.studentId);
      const src = e.sources.find(s => s.column_id === m.column_id && s.period === Number(m.period));
      return `<div class="tlx-row" style="cursor:default;"><span class="tlx-row-main"><b>${formatScore(m.used)} ${Number(m.used) === 1 ? 'نقطة' : 'نقاط'} ← «${escapeHtml(gradeExtraColumnName(g, m.target_column_id))}» <bdi dir="ltr">+${formatScore(m.given)}</bdi></b>
        <small>من ${escapeHtml(src ? srcLabel(src) : PERIOD_NAMES[m.period] || '')}${col ? '' : ' · البند مخفي'}${col && applied !== null && applied < gradeExtraGivenTo(g, m.target_column_id, ctx.studentId) ? ' · أُضيف فعلًا ' + formatScore(applied) + ' (البند بلغ درجته العظمى)' : ''}</small></span>
        <button type="button" class="tlx-x" onclick="undoGradeExtraMove('${escapeHtml(m.id)}')"${gradeExtraBusy ? ' disabled' : ''} aria-label="تراجع عن هذا الترحيل (يعود للرصيد)" title="تراجع — يعود للرصيد">✕</button></div>`;
    }).join('');
    body += `<div class="tlx-sec">ما رُحِّل (${e.moves.length}) — ✕ يعيده للرصيد</div><div class="tlx-box" style="margin-bottom:10px;">${rows}</div>`;
  } else if(!(e.avail > 0)){
    body += `<div class="tlx-box tlx-empty" style="padding:14px;text-align:center;"><b>لا رصيد لهذا الطالب</b></div>`;
  }
  return body;
}

/* ما أُضيف فعلًا لبند (كل الترحيلات إليه معًا، بعد السقف) — أو null إن لم يكن في الكشف */
function gradeExtraAppliedOf(g, columnId, studentId){
  const r = (g.scores || []).find(s => s.column_id === columnId && s.student_id === studentId);
  return r && r.xfer ? r.xfer.add : null;
}
function gradeExtraGivenTo(g, columnId, studentId){
  const r = (g.scores || []).find(s => s.column_id === columnId && s.student_id === studentId);
  return r && r.xfer ? r.xfer.given : 0;
}

/* نموذج الترحيل اليدوي: البند (قائمة بدرجته الحالية ومتسعه)، وعدد النقاط، وقيمة النقطة */
function gradeExtraFormHtml(ctx, e){
  const g = ctx.g;
  const f = ctx.form || (ctx.form = { target: '', points: String(Math.floor(e.avail)) });
  const cols = g.columns || [];
  const opt = c => {
    const room = extraRoomOf(c, g.scores, ctx.studentId);
    const r = (g.scores || []).find(s => s.column_id === c.id && s.student_id === ctx.studentId);
    const cur = r && r.score !== null && r.score !== undefined ? formatScore(r.score) : '—';
    return `<option value="${c.id}"${f.target === c.id ? ' selected' : ''}${room > 0 ? '' : ' disabled'}>${escapeHtml(c.name)} — ${cur} من ${formatScore(c.max_score)}${room > 0 ? '' : ' (مكتمل)'}</option>`;
  };
  const tcol = cols.find(c => c.id === f.target);
  const preview = gradeExtraPreviewText(ctx, e);
  return `<div class="tlx-sec">ترحيل</div>
    <label class="tlx-lbl" for="gxTarget">إلى البند</label>
    <select class="tlx-inp" id="gxTarget" onchange="setGradeExtraForm('target', this.value)"><option value="">اختر البند</option>${cols.map(opt).join('')}</select>
    <div class="tlx-two" style="margin-top:8px;">
      <div><label class="tlx-lbl" for="gxPoints">عدد النقاط (من ${formatScore(e.avail)})</label>
        <input class="tlx-inp" id="gxPoints" inputmode="numeric" value="${escapeHtml(f.points)}" oninput="setGradeExtraForm('points', this.value)"></div>
      <div><label class="tlx-lbl" for="gxRate">قيمة النقطة (درجة)</label>
        <input class="tlx-inp" id="gxRate" inputmode="decimal" value="${escapeHtml(ctx.rate)}" oninput="setGradeExtraForm('rate', this.value)"></div>
    </div>
    ${tcol && !(g.scores || []).some(s => s.column_id === tcol.id && s.student_id === ctx.studentId) ? '<p class="tlx-note" style="margin:8px 0 0;">لا درجة له في هذا البند بعد: ستُحسب الزيادة وحدها درجةً له فيه.</p>' : ''}
    <p class="crm-gs-note" id="gxPreview" style="margin:8px 0;">${preview}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
      <button type="button" class="tlx-btn is-navy" id="gxSave" onclick="saveGradeExtraMove()"${gradeExtraBusy ? ' disabled' : ''}>رحّل</button>
      <button type="button" class="tlx-btn is-ghost" id="gxAutoOne" onclick="runGradeExtraAuto('${ctx.studentId}')"${gradeExtraBusy ? ' disabled' : ''}>وزّع رصيده تلقائيًا</button>
    </div>`;
}

/* خطة الترحيل اليدوي من النموذج: { moves } أو { error } */
function gradeExtraManualPlan(ctx, e){
  const f = ctx.form || {};
  if(!f.target) return { error: 'اختر البند' };
  const col = (ctx.g.columns || []).find(c => c.id === f.target);
  if(!col) return { error: 'البند غير موجود' };
  const p = parseExtraPoints(f.points);
  if(p.error) return p;
  const r = parseExtraRate(ctx.rate);
  if(r.error) return r;
  if(p.value > Math.floor(e.avail + 1e-9)) return { error: `الرصيد المتاح ${formatScore(e.avail)} فقط` };
  const room = extraRoomOf(col, ctx.g.scores, ctx.studentId);
  const fit = Math.floor(room / r.value + 1e-9);
  if(fit <= 0) return { error: `«${col.name}» لا يتسع لنقطة أخرى (المتبقي فيه ${formatScore(room)})` };
  if(p.value > fit) return { error: `«${col.name}» لا يتسع إلا لـ${fit} ${fit === 1 ? 'نقطة' : 'نقاط'} (المتبقي فيه ${formatScore(room)}) — والباقي يبقى في الرصيد` };
  return { moves: planExtraMoves(e.sources, [{ id: col.id, room }], r.value, p.value), col, given: extraR2(p.value * r.value) };
}

function gradeExtraPreviewText(ctx, e){
  const f = ctx.form || {};
  if(!f.target) return 'اختر البند وعدد النقاط.';
  const plan = gradeExtraManualPlan(ctx, e);
  if(plan.error) return `<span style="color:var(--ui-danger);">${escapeHtml(plan.error)}</span>`;
  const r = (ctx.g.scores || []).find(s => s.column_id === plan.col.id && s.student_id === ctx.studentId);
  const cur = r && r.score !== null && r.score !== undefined ? Number(r.score) : 0;
  return `يُضاف <b>${formatScore(plan.given)}</b> إلى «${escapeHtml(plan.col.name)}»: ${formatScore(cur)} ← <b>${formatScore(extraR2(cur + plan.given))}</b> من ${formatScore(plan.col.max_score)}، ويبقى في الرصيد ${formatScore(extraR2(e.avail - Number(f.points)))}.`;
}

function setGradeExtraForm(field, value){
  const ctx = gradeExtraCtx;
  if(!ctx || !ctx.form) return;
  if(field === 'rate') ctx.rate = value; else ctx.form[field] = value;
  if(field === 'target'){ paintGradeExtra(); return; } /* ملاحظة «لا درجة له» تتبع البند */
  const e = gradeExtraOf(ctx.g, ctx.studentId);
  const el = document.getElementById('gxPreview');
  if(el && e) el.innerHTML = gradeExtraPreviewText(ctx, e);
}

/* ============ الحفظ ============ */
/* ينفّذ خطة ترحيلات بالتتابع (كل واحدة ذرّية في القاعدة). يرجع { done, error } */
async function gradeExtraApply(moves, studentOf){
  let done = 0;
  for(const m of moves){
    const { error } = await sb.rpc('move_grade_extra', { p_column_id: m.column_id, p_student_id: studentOf(m), p_period: m.period,
      p_target_column_id: m.target_column_id, p_used: m.used, p_given: m.given });
    if(error) return { done, error };
    done++;
  }
  return { done, error: null };
}

/* بعد أي تغيير: يُعاد تحميل الكشف (الدرجات الفعلية تتغيّر)، ويُرسم الكشف الظاهر إن كان للشعبة نفسها */
async function gradeExtraReload(ctx){
  if(typeof portalPagesStale === 'function') portalPagesStale(ctx.sectionId);
  const fresh = await loadCrmGradeSheet(ctx.sectionId);
  if(typeof afterCrmGradesChanged === 'function') afterCrmGradesChanged();
  if(!fresh.error && typeof crmGrades !== 'undefined' && crmGrades && crmGrades.sectionId === ctx.sectionId && crmGrades.year === fresh.year && crmGrades.semester === fresh.semester){
    crmGrades = fresh;
    if(typeof repaintCrmGradesKeepScroll === 'function') try{ repaintCrmGradesKeepScroll(); } catch(e){}
  }
  if(gradeExtraCtx !== ctx) return;
  if(!fresh.error) ctx.g = fresh;
  paintGradeExtra();
}

function gradeExtraSetBusy(on){
  gradeExtraBusy = on;
  ['gxSave', 'gxAutoOne', 'gxAutoAll', 'gxBestAll'].forEach(id => { const b = document.getElementById(id); if(b) b.disabled = on; });
  document.querySelectorAll('#gradeExtraBox .tlx-btn.is-ghost, #gradeExtraBox .tlx-x').forEach(b => { b.disabled = on; });
}

async function saveGradeExtraMove(){
  const ctx = gradeExtraCtx;
  if(!ctx || gradeExtraBusy) return;
  const e = gradeExtraOf(ctx.g, ctx.studentId);
  if(!e) return;
  const plan = gradeExtraManualPlan(ctx, e);
  if(plan.error){ showToast(plan.error, 'error'); return; }
  gradeExtraSetBusy(true);
  try{
    const sid = ctx.studentId;
    const res = await gradeExtraApply(plan.moves, () => sid);
    if(res.error) showToast((res.done ? 'رُحِّل جزء فقط: ' : 'تعذّر الترحيل: ') + gradeExtraErrorText(res.error), 'error');
    else showToast(`رُحِّل ${formatScore(plan.given)} إلى «${plan.col.name}»`, 'ok');
    ctx.form = null;
    await gradeExtraReload(ctx);
  } finally {
    gradeExtraSetBusy(false);
    if(gradeExtraCtx === ctx) paintGradeExtra();
  }
}

/* توزيع تلقائي لطالب (studentId) أو لكل من له رصيد في الشعبة (null) */
async function runGradeExtraAuto(studentId){
  const ctx = gradeExtraCtx;
  if(!ctx || gradeExtraBusy) return;
  const rate = parseExtraRate(ctx.rate);
  if(rate.error){ showToast(rate.error, 'error'); return; }
  const g = ctx.g;
  const ids = studentId ? [studentId] : crmStudentsOfSection(ctx.sectionId).map(s => s.id);
  const plans = ids.map(id => {
    const e = gradeExtraOf(g, id);
    if(!e || !(e.avail > 0)) return null;
    const moves = planExtraMoves(e.sources, extraAutoTargets(g.columns, g.scores, id, ctx.targets), rate.value);
    return moves.length ? { id, moves } : null;
  }).filter(Boolean);
  if(!plans.length){ showToast('لا بند مرصود فيه متسع لهذا الرصيد (أو قيمة النقطة أكبر من المتبقي)', 'error'); return; }
  const points = plans.reduce((a, p) => a + p.moves.reduce((b, m) => b + m.used, 0), 0);
  const ok = await showConfirm(`سيُرحَّل ${formatScore(points)} ${points === 1 ? 'نقطة' : 'نقاط'} من رصيد ${plans.length === 1 ? 'طالب واحد' : plans.length + ' طلاب'} (كل نقطة = ${formatScore(rate.value)}) إلى بنودهم الأقل نسبة. يمكن التراجع عن كل ترحيل من صفحة الطالب هنا.`);
  if(gradeExtraCtx !== ctx || gradeExtraBusy) return; /* نقرتان قبل ظهور السؤال: الأولى فقط تُنفَّذ */
  if(!ok){ paintGradeExtra(); return; }
  paintGradeExtra(); /* السؤال استعمل النافذة نفسها */
  gradeExtraSetBusy(true);
  let failed = null, done = 0;
  try{
    for(const p of plans){
      const res = await gradeExtraApply(p.moves, () => p.id);
      done += res.done;
      if(res.error){ failed = res.error; break; }
    }
    if(failed) showToast(`تعذّر إكمال التوزيع (${done} ترحيل تم): ` + gradeExtraErrorText(failed), 'error');
    else showToast('وُزِّع الرصيد', 'ok');
    await gradeExtraReload(ctx);
  } finally {
    gradeExtraSetBusy(false);
    if(gradeExtraCtx === ctx) paintGradeExtra();
  }
}

/* خطط «إلى أعلى اختبار» لطالب أو لكل الشعبة: [{ id, plan }] لمن ترتفع درجته فقط */
function gradeExtraBestPlans(ctx, studentId){
  const rate = parseExtraRate(ctx.rate);
  if(rate.error) return [];
  const ids = studentId ? [studentId] : crmStudentsOfSection(ctx.sectionId).map(s => s.id);
  return ids.map(id => ({ id, plan: planBestTestMoves(ctx.g.columns, ctx.g.scores, id, gradeExtraOf(ctx.g, id), rate.value) })).filter(x => x.plan);
}

/* ينقل رصيد كل طالب إلى أعلى اختبار له. يعيد قراءة الكشف بعد التأكيد: الخطة من أحدث نسخة لا مما كان معروضًا */
async function runGradeExtraBest(studentId){
  const ctx = gradeExtraCtx;
  if(!ctx || gradeExtraBusy) return;
  const rate = parseExtraRate(ctx.rate);
  if(rate.error){ showToast(rate.error, 'error'); return; }
  const shown = gradeExtraBestPlans(ctx, studentId);
  if(!shown.length){ showToast('لا أحد ترتفع درجته بالترحيل إلى أعلى اختبار', 'error'); return; }
  const points = shown.reduce((a, p) => a + p.plan.moves.reduce((b, m) => b + m.used, 0), 0);
  const back = shown.filter(p => p.plan.undo.length).length;
  const ok = await showConfirm(`سيُرحَّل ${formatScore(points)} ${points === 1 ? 'نقطة' : 'نقاط'} (كل نقطة = ${formatScore(rate.value)}) إلى أعلى اختبار لـ${shown.length === 1 ? 'طالب واحد' : shown.length + ' طلاب'}.${back ? ` ومنهم ${back} يُسحب ما رُحِّل له سابقًا إلى بند آخر ويُنقل.` : ''} يمكن التراجع عن كل ترحيل من صفحة الطالب هنا.`);
  if(gradeExtraCtx !== ctx || gradeExtraBusy) return; /* نقرتان قبل ظهور السؤال: الأولى فقط تُنفَّذ */
  if(!ok){ paintGradeExtra(); return; }
  paintGradeExtra(); /* السؤال استعمل النافذة نفسها */
  gradeExtraSetBusy(true);
  const uid = currentUser.id;
  let failed = null, done = 0;
  try{
    const fresh = await loadCrmGradeSheet(ctx.sectionId);
    if(!currentUser || currentUser.id !== uid) return;
    if(fresh.error) failed = fresh.error;
    else for(const { id, plan } of gradeExtraBestPlans({ sectionId: ctx.sectionId, rate: String(rate.value), g: fresh }, studentId)){
      /* السحب ثم الترحيل: لو انقطع بينهما بقيت النقاط في رصيد الطالب (لا تضيع)، وإعادة الضغط تُكمل */
      if(plan.undo.length){
        const { error } = await sb.from('classroom_grade_extra_moves').delete().eq('teacher_id', uid).in('id', plan.undo.map(m => m.id));
        if(error){ failed = error; break; }
      }
      const res = await gradeExtraApply(plan.moves, () => id);
      if(res.error){ failed = res.error; break; }
      done++;
    }
    if(failed) showToast(`تعذّر إكمال الترحيل (اكتمل لـ${done} من الطلاب) — أعد الضغط لإكماله: ` + gradeExtraErrorText(failed), 'error');
    else showToast(`رُحِّل رصيد ${done === 1 ? 'طالب واحد' : done + ' طلاب'} إلى أعلى اختبار`, 'ok');
    await gradeExtraReload(ctx);
  } finally {
    gradeExtraSetBusy(false);
    if(gradeExtraCtx === ctx) paintGradeExtra();
  }
}

/* التراجع عن ترحيل: يُحذف فيعود للرصيد (سطر واحد بلا توابع — لا سلة، كإزالة رصد) */
async function undoGradeExtraMove(moveId){
  const ctx = gradeExtraCtx;
  if(!ctx || gradeExtraBusy) return;
  gradeExtraSetBusy(true);
  try{
    const { error } = await sb.from('classroom_grade_extra_moves').delete().eq('teacher_id', currentUser.id).eq('id', moveId);
    if(error) showToast('تعذّر التراجع: ' + gradeExtraErrorText(error), 'error');
    else showToast('عاد للرصيد', 'ok');
    await gradeExtraReload(ctx);
  } finally {
    gradeExtraSetBusy(false);
    if(gradeExtraCtx === ctx) paintGradeExtra();
  }
}

/* ============ تقرير الطالب التحليلي ============ */
/* { avail, used, moves: [{ target, used, given, applied }] } أو null إن لا رصيد ولا ترحيل */
function srExtraData(g, studentId){
  const e = gradeExtraOf(g, studentId);
  if(!e || !(e.extra > 0)) return null;
  return {
    extra: e.extra, avail: e.avail, used: e.used,
    moves: e.moves.filter(m => (g.columns || []).some(c => c.id === m.target_column_id)).map(m => ({
      target: gradeExtraColumnName(g, m.target_column_id), used: Number(m.used), given: Number(m.given) }))
  };
}
