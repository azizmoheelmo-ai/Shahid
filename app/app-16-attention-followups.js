'use strict';
/* ============================================================
   (16) إدارة الصف — محرك الانتباه + المتابعات
   ------------------------------------------------------------
   الدفعة 4 من إعادة تصميم إدارة الصف.

   محرك الانتباه: لا جدول "تنبيهات" مخزّن — البطاقات تُحسب لحظيًا من البيانات
   الحالية (فلا تبقى تنبيهات قديمة عالقة)، ويُخزَّن "التجاهل" فقط. قواعده:
     عاجل:  مخالفة بلغت الإحالة بلا خطاب · إحالة أكاديمية بلا خطاب ·
            متابعة تجاوزت موعد مراجعتها بأكثر من 7 أيام
     مهم:   خطاب بلا توثيق تسليم منذ 3 أيام · متابعة حان موعد مراجعتها ·
            غياب 3 من آخر 8 حصص مرصودة (خلال 30 يومًا)
     للمراجعة: تأخر أو استئذان 3 من آخر 8 حصص
   آليات منع الضجيج (لو تجاهل المعلم أغلب البطاقات فالنظام فاشل):
   - بطاقة واحدة لكل طالب تجمع أسبابه بأعلى أولوية بينها.
   - متابعة مفتوحة لنفس السبب تُسكت قاعدته (التنبيه الوحيد: موعد مراجعتها).
   - "تجاهل" يُخفي البطاقة 14 يومًا ثم تُقيَّم من جديد. الالتزامات الرسمية
     (الخطابات) لا تُتجاهل — تختفي بتنفيذها فقط.
   - غياب جماعي (20% فأكثر من الشعبة بنفس الحصة) لا يُحتسب على أي طالب
     فيها: سببه غالبًا عام (رحلة، ظرف) لا فردي.
   - السبب يُكتب وقائع فقط ("غاب 3 من آخر 8 حصص: ...") — لا تفسير ولا حكم.
   - الشارة تعدّ العاجل والمهم فقط.

   المتابعة: سبب ← خط أساس يُجمَّد وقت الفتح ← إجراءات مؤرخة ← موعد مراجعة
   (14 يومًا افتراضيًا) ← نتيجة إلزامية عند الإغلاق، والبيانات قبل/بعد
   تُعرض بجانب حكم المعلم ("تغيّر بعد التدخل" لا "نجح التدخل" — لا مجموعة
   مقارنة). "لم يتحسّن" يتطلب قرارًا تاليًا عند الإغلاق نفسه.

   كل استعلام هنا مُقيَّد صراحة بـ.eq('teacher_id', currentUser.id).
   ============================================================ */

/* كل العتبات في مكان واحد — مراجعتها بعد شهر من الاستخدام الفعلي سطر واحد */
const ATTENTION_RULES = {
  window: 8,              /* آخر 8 حصص مرصودة لشعبة الطالب */
  windowDays: 30,         /* ...خلال 30 يومًا (مادة بحصتين أسبوعيًا لا تُبقي غيابًا قديمًا) */
  threshold: 3,           /* 3 من الثماني */
  groupAbsenceShare: 0.2, /* غياب جماعي: 20% فأكثر من الشعبة بنفس الحصة... */
  groupAbsenceMin: 3,     /* ...وبحد أدنى 3 غائبين (في شعبة صغيرة، غائب واحد قد يساوي 20%) */
  receiptDays: 3,         /* خطاب بلا توثيق تسليم بعد 3 أيام */
  overdueUrgentDays: 7,   /* متابعة متأخرة أكثر من 7 أيام = عاجل */
  dismissDays: 14,        /* التجاهل يُخفي 14 يومًا */
  reviewDays: 14,         /* موعد المراجعة الافتراضي */
  minLessonsForResult: 4, /* أقل من 4 حصص بعد الفتح = "لا بيانات كافية بعد" */
  gradeLowPct: 50,        /* تحت النصف مما رُصد في فئة درجات */
  gradeGroupShare: 0.3,   /* بطاقة الشعبة "جماعية" (مهم) إذا كانوا 30% فأكثر ممن رُصدت درجاتهم... */
  gradeGroupMin: 3,       /* ...وبحد أدنى 3 طلاب، وإلا "للمراجعة" */
  declinePoints: 20,      /* تراجع: آخر عمودين أقل من معدله السابق بـ20 نقطة مئوية */
  declineMinColumns: 4    /* ...بشرط 4 أعمدة مرصودة له على الأقل */
};

const PRIORITY_RANK = { urgent: 0, important: 1, review: 2, info: 3 };
const FOLLOWUP_REASONS = {
  absence: 'غياب', lateness: 'تأخر', exits: 'استئذان متكرر', behavior: 'سلوك', grades: 'تحصيل', other: 'أخرى'
};
const FOLLOWUP_ACTIONS = {
  verbal_warning: 'تنبيه شفهي', individual_session: 'جلسة فردية', remedial_task: 'تكليف علاجي',
  reteach: 'إعادة شرح أو دعم', seat_change: 'تغيير مكان الجلوس', counselor: 'إشراك الموجه الطلابي',
  referral: 'إحالة رسمية', other: 'أخرى'
};
const FOLLOWUP_OUTCOMES = { improved: 'تحسّن', partial: 'تحسّن جزئي', not_improved: 'لم يتحسّن' };
const FOLLOWUP_NEXT_STEPS = { new_followup: 'متابعة جديدة', escalate: 'تصعيد (إحالة)', no_action: 'لا إجراء آخر' };
const ATTENDANCE_RULE_REASON = { absent: 'absence', late: 'lateness', permitted_exit: 'exits' };

/* ============================================================
   دوال صرفة
   ============================================================ */

function shortDateAr(iso){
  return CRM_WEEKDAY_NAMES[weekdayOfIso(iso)] + ' ' + Number(iso.slice(8, 10)) + '/' + Number(iso.slice(5, 7));
}

/* موعد المراجعة: بعد N يومًا، ولو وقع جمعة/سبت يُقدَّم للخميس — لا تصير
   متابعة "مستحقة" في يوم لا دوام فيه */
function defaultReviewDate(todayIso, days){
  let d = addDaysIso(todayIso, days == null ? ATTENTION_RULES.reviewDays : days);
  while(weekdayOfIso(d) === 5 || weekdayOfIso(d) === 6) d = addDaysIso(d, -1);
  return d;
}

/* إشارات حضور طالب: من آخر 8 حصص مرصودة لشعبته خلال 30 يومًا */
function attendanceSignals(sectionLessons, attendanceByLesson, studentId, sectionStudentCount, todayIso){
  const since = addDaysIso(todayIso, -ATTENTION_RULES.windowDays);
  const recent = (sectionLessons || [])
    .filter(l => l.lesson_date >= since && l.lesson_date <= todayIso)
    .sort((a, b) => b.lesson_date.localeCompare(a.lesson_date) || (b.period || 0) - (a.period || 0))
    .slice(0, ATTENTION_RULES.window);
  const out = { of: recent.length, absent: [], late: [], permitted_exit: [] };
  recent.forEach(l => {
    const rows = attendanceByLesson.get(l.id) || [];
    const mine = rows.find(r => r.student_id === studentId);
    if(!mine || !out[mine.status]) return;
    if(mine.status === 'absent'){
      const absentCount = rows.filter(r => r.status === 'absent').length;
      if(sectionStudentCount && absentCount >= ATTENTION_RULES.groupAbsenceMin &&
        absentCount / sectionStudentCount >= ATTENTION_RULES.groupAbsenceShare) return;
    }
    out[mine.status].push(l.lesson_date);
  });
  return out;
}

function isDismissed(dismissals, ruleKey, subjectKey, nowMs){
  return (dismissals || []).some(d => d.rule_key === ruleKey && d.subject_key === subjectKey &&
    nowMs - new Date(d.dismissed_at).getTime() < ATTENTION_RULES.dismissDays * 86400000);
}

/* البطاقات: واحدة لكل طالب، بأعلى أولوية بين أسبابه، مرتبة بالأولوية */
function computeAttentionItems(input){
  const { todayIso, students, sections, lessons, attendance, incidents, academicCases, followups, dismissals } = input;
  const nowMs = input.nowMs || Date.now();
  const byStudent = new Map();
  const studentMap = new Map((students || []).map(s => [s.id, s]));
  const add = (studentId, reason) => {
    /* المنقول خارج المدرسة: سجله محفوظ لكن لا تنبيهات عنه */
    if(!studentMap.has(studentId) || studentMap.get(studentId).is_active === false) return;
    if(!byStudent.has(studentId)) byStudent.set(studentId, []);
    byStudent.get(studentId).push(reason);
  };
  const ageDays = (ts) => Math.floor((nowMs - new Date(ts).getTime()) / 86400000);

  (incidents || []).forEach(i => {
    if(i.current_stage !== 'referred') return;
    if(!i.referral_letter_generated){
      add(i.student_id, { rule: 'referral_no_letter', priority: 'urgent', text: `بلغت الإحالة: ${i.typeName || 'مخالفة'} — لم يُصدَر خطاب التحويل`, action: { kind: 'crm_pending' } });
    } else if(RECEIPT_DOCS_ON && !i.referral_receipt_photo_url && ageDays(i.created_at) >= ATTENTION_RULES.receiptDays){
      add(i.student_id, { rule: 'letter_no_receipt', priority: 'important', text: `خطاب تحويل (${i.typeName || 'مخالفة'}) بلا توثيق تسليم`, action: { kind: 'crm_undocumented' } });
    }
  });
  (ACADEMIC_ON ? academicCases || [] : []).forEach(c => {
    if(c.status !== 'referred') return;
    if(!c.referral_letter_generated){
      add(c.student_id, { rule: 'academic_no_letter', priority: 'urgent', text: `إحالة أكاديمية (${c.subject || ''}) بلا خطاب`, action: { kind: 'ac_pending' } });
    } else if(RECEIPT_DOCS_ON && !c.referral_receipt_photo_url && ageDays(c.created_at) >= ATTENTION_RULES.receiptDays){
      add(c.student_id, { rule: 'academic_no_receipt', priority: 'important', text: `خطاب إحالة أكاديمية بلا توثيق تسليم`, action: { kind: 'ac_undocumented' } });
    }
  });

  const openReasons = new Map(); /* studentId → Set(reason_type) */
  const dueGroups = new Map(); /* group_id → { followups } — متابعة جماعية = بطاقة واحدة */
  (followups || []).forEach(f => {
    if(f.status !== 'open') return;
    if(!openReasons.has(f.student_id)) openReasons.set(f.student_id, new Set());
    openReasons.get(f.student_id).add(f.reason_type);
    if(f.group_id){
      const st = studentMap.get(f.student_id);
      if(f.review_date <= todayIso && st && st.is_active !== false){
        if(!dueGroups.has(f.group_id)) dueGroups.set(f.group_id, []);
        dueGroups.get(f.group_id).push(f);
      }
      return;
    }
    if(f.review_date <= todayIso){
      const late = daysBetweenIso(f.review_date, todayIso);
      add(f.student_id, {
        rule: 'followup_due', priority: late > ATTENTION_RULES.overdueUrgentDays ? 'urgent' : 'important',
        text: `متابعة "${f.reason_text}": ${late === 0 ? 'موعد مراجعتها اليوم' : 'موعد مراجعتها كان ' + shortDateAr(f.review_date)}`,
        action: { kind: 'review', followupId: f.id }
      });
    }
  });

  /* قواعد الحضور */
  const lessonsBySection = new Map();
  (lessons || []).forEach(l => {
    if(!lessonsBySection.has(l.section_id)) lessonsBySection.set(l.section_id, []);
    lessonsBySection.get(l.section_id).push(l);
  });
  const attendanceByLesson = new Map();
  (attendance || []).forEach(a => {
    if(!attendanceByLesson.has(a.lesson_id)) attendanceByLesson.set(a.lesson_id, []);
    attendanceByLesson.get(a.lesson_id).push(a);
  });
  const sectionCounts = new Map();
  (students || []).forEach(s => { if(s.section_id && s.is_active !== false) sectionCounts.set(s.section_id, (sectionCounts.get(s.section_id) || 0) + 1); });
  const sectionIds = new Set((sections || []).map(s => s.id));
  const ruleMeta = {
    absent: { rule: 'absence', priority: 'important', verb: 'غاب' },
    late: { rule: 'lateness', priority: 'review', verb: 'تأخر' },
    permitted_exit: { rule: 'exits', priority: 'review', verb: 'استأذن للخروج' }
  };
  (students || []).forEach(s => {
    if(!s.section_id || s.is_active === false || !sectionIds.has(s.section_id)) return;
    const sig = attendanceSignals(lessonsBySection.get(s.section_id), attendanceByLesson, s.id, sectionCounts.get(s.section_id), todayIso);
    Object.keys(ruleMeta).forEach(status => {
      const dates = sig[status];
      if(dates.length < ATTENTION_RULES.threshold) return;
      const meta = ruleMeta[status];
      const reasonType = ATTENDANCE_RULE_REASON[status];
      if(openReasons.has(s.id) && openReasons.get(s.id).has(reasonType)) return;
      if(isDismissed(dismissals, meta.rule, s.id, nowMs)) return;
      add(s.id, {
        rule: meta.rule, priority: meta.priority, dismissable: true,
        text: `${meta.verb} ${dates.length} من آخر ${sig.of} حصص: ${dates.slice().sort().map(shortDateAr).join('، ')}`,
        action: { kind: 'open_followup', reasonType },
        baseline: { count: dates.length, of: sig.of, dates: dates.slice().sort() }
      });
    });
  });

  /* القاعدة 9: تراجع فردي (للمراجعة) */
  const gradeColumns = input.gradeColumns || [];
  const gradeScores = input.gradeScores || [];
  const colById = new Map(gradeColumns.map(c => [c.id, c]));
  if(gradeColumns.length){
    const byStu = new Map();
    gradeScores.forEach(g => {
      if(!colById.has(g.column_id)) return;
      if(!byStu.has(g.student_id)) byStu.set(g.student_id, []);
      byStu.get(g.student_id).push(g);
    });
    byStu.forEach((rows, sid) => {
      const st = studentMap.get(sid);
      if(!st || st.is_active === false) return;
      if(openReasons.has(sid) && openReasons.get(sid).has('grades')) return;
      if(isDismissed(dismissals, 'grades_decline', sid, nowMs)) return;
      const d = gradeDeclineSignal(rows, colById);
      if(!d) return;
      add(sid, {
        rule: 'grades_decline', priority: 'review', dismissable: true,
        text: `كان ${d.before}% ← آخر عمودين ${d.after}% (${d.names.join('، ')})`,
        action: { kind: 'open_followup', reasonType: 'grades' }
      });
    });
  }

  const cards = [];
  byStudent.forEach((reasons, studentId) => {
    reasons.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    cards.push({ key: studentId, studentId, priority: reasons[0].priority, reasons });
  });

  dueGroups.forEach((members, gid) => {
    const reviewDate = members.map(f => f.review_date).sort()[0];
    const late = daysBetweenIso(reviewDate, todayIso);
    const priority = late > ATTENTION_RULES.overdueUrgentDays ? 'urgent' : 'important';
    const text = `متابعة جماعية "${members[0].reason_text}" (${arabicCountPhrase(members.length, CRM_STUDENT_COUNT_FORMS)}): ${late === 0 ? 'موعد مراجعتها اليوم' : 'موعد مراجعتها كان ' + shortDateAr(reviewDate)}`;
    cards.push({
      key: 'group:' + gid, kind: 'group', groupId: gid, sectionId: (studentMap.get(members[0].student_id) || {}).section_id,
      priority, memberIds: members.map(f => f.student_id),
      reasons: [{ rule: 'followup_due', priority, text, action: { kind: 'review_group', groupId: gid } }]
    });
  });

  /* القاعدة 8: تحت النصف — بطاقة لكل شعبة وفئة، لا لكل طالب (أول رصد
     للدرجات كان سيُنتج عشرات البطاقات الفردية فيتجاهلها المعلم كلها) */
  gradeLowGroups(gradeColumns, gradeScores, students, openReasons).forEach(gr => {
    const subject = 'section:' + gr.sectionId + ':' + gr.category;
    if(isDismissed(dismissals, 'grades_low', subject, nowMs)) return;
    const group = gr.low.length >= ATTENTION_RULES.gradeGroupMin && gr.low.length / gr.recorded >= ATTENTION_RULES.gradeGroupShare;
    const priority = group ? 'important' : 'review';
    cards.push({
      key: subject, kind: 'section', sectionId: gr.sectionId, category: gr.category, priority, lowStudents: gr.low,
      reasons: [{
        rule: 'grades_low', priority, dismissable: true, subjectKey: subject,
        text: `${gr.low.length} من ${gr.recorded} تحت النصف في ${GRADE_CATEGORY_LABELS[gr.category]}` +
          (group ? ' (جماعي)' : '') + (gr.weakest ? ` · أضعف عمود: ${gr.weakest.name} (متوسط ${gr.weakest.pct}%)` : ''),
        action: { kind: 'show_low', sectionId: gr.sectionId, category: gr.category }
      }]
    });
  });
  /* معلومة (لا تدخل الشارة): متابعة أُغلقت بـ"تحسّن" ولم تُضف كشاهد بعد —
     نجاح المتابعة دليل أداء للمعلم. تختفي بالإضافة أو بعد 14 يومًا. */
  const improvedGroups = new Map();
  (input.improvedFollowups || []).forEach(f => {
    if(f.status !== 'closed' || f.outcome !== 'improved' || f.shahid_id || !f.closed_at) return;
    if(nowMs - new Date(f.closed_at).getTime() > ATTENTION_RULES.dismissDays * 86400000) return;
    const k = f.group_id || f.id;
    if(!improvedGroups.has(k)) improvedGroups.set(k, []);
    improvedGroups.get(k).push(f);
  });
  improvedGroups.forEach((list, k) => {
    const key = 'improved:' + k;
    if(isDismissed(dismissals, 'followup_shahid', key, nowMs)) return;
    const f0 = list[0];
    const group = !!f0.group_id;
    if(!group && (!studentMap.has(f0.student_id) || studentMap.get(f0.student_id).is_active === false)) return;
    cards.push({
      key, kind: 'improved', priority: 'info', studentId: group ? undefined : f0.student_id, sectionId: f0.section_id,
      reasons: [{
        rule: 'followup_improved', priority: 'info', dismissable: true,
        text: group ? `${arabicCountPhrase(list.length, CRM_STUDENT_COUNT_FORMS)} تحسّنوا بعد المتابعة الجماعية "${f0.reason_text}"` : `تحسّن بعد المتابعة: "${f0.reason_text}"`,
        action: { kind: 'make_shahid', followupIds: list.map(x => x.id), groupId: f0.group_id || null }
      }]
    });
  });

  const nameOf = id => (studentMap.get(id) || {}).full_name || '';  /* بطاقة الشعبة: studentId غير معرّف = اسم فارغ */
  return cards.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || nameOf(a.studentId).localeCompare(nameOf(b.studentId), 'ar'));
}

/* القاعدة 9: نسبة آخر عمودين مقابل ما قبلهما (بترتيب وقت الرصد). null = لا تراجع أو بيانات قليلة */
function gradeDeclineSignal(rows, colById){
  if(!rows || rows.length < ATTENTION_RULES.declineMinColumns) return null;
  const sorted = rows.slice().sort((a, b) => String(a.updated_at || '').localeCompare(String(b.updated_at || '')));
  const pct = list => {
    const max = list.reduce((s, r) => s + Number(colById.get(r.column_id).max_score), 0);
    return max ? Math.round(100 * list.reduce((s, r) => s + Number(r.score), 0) / max) : null;
  };
  const last = sorted.slice(-2), prev = sorted.slice(0, -2);
  const before = pct(prev), after = pct(last);
  if(before === null || after === null || before - after < ATTENTION_RULES.declinePoints) return null;
  return { before, after, names: last.map(r => colById.get(r.column_id).name) };
}

/* القاعدة 8: لكل شعبة وفئة — من تحت النصف مما رُصد (بلا متابعة تحصيل مفتوحة) */
function gradeLowGroups(columns, scores, students, openReasons){
  const out = [];
  if(!(columns || []).length) return out;
  const colById = new Map(columns.map(c => [c.id, c]));
  const active = new Map((students || []).filter(s => s.is_active !== false && s.section_id).map(s => [s.id, s]));
  const keyOf = (sec, cat) => sec + '|' + cat;
  const acc = new Map(); /* key → Map(studentId → {sum,max}) */
  const colAcc = new Map(); /* columnId → {sum,max} لأضعف عمود */
  (scores || []).forEach(g => {
    const c = colById.get(g.column_id);
    const st = active.get(g.student_id);
    if(!c || !st || st.section_id !== c.section_id) return;
    const k = keyOf(c.section_id, c.category);
    if(!acc.has(k)) acc.set(k, new Map());
    const m = acc.get(k);
    const cur = m.get(st.id) || { sum: 0, max: 0 };
    cur.sum += Number(g.score); cur.max += Number(c.max_score);
    m.set(st.id, cur);
    const ca = colAcc.get(c.id) || { sum: 0, max: 0 };
    ca.sum += Number(g.score); ca.max += Number(c.max_score);
    colAcc.set(c.id, ca);
  });
  acc.forEach((m, k) => {
    const [sectionId, category] = k.split('|');
    const low = [];
    m.forEach((v, sid) => {
      const p = Math.round(100 * v.sum / v.max);
      if(p >= ATTENTION_RULES.gradeLowPct) return;
      if(openReasons && openReasons.has(sid) && openReasons.get(sid).has('grades')) return;
      low.push({ id: sid, pct: p });
    });
    if(!low.length) return;
    let weakest = null;
    columns.filter(c => c.section_id === sectionId && c.category === category && colAcc.has(c.id)).forEach(c => {
      const a = colAcc.get(c.id);
      const p = Math.round(100 * a.sum / a.max);
      if(!weakest || p < weakest.pct) weakest = { name: c.name, pct: p };
    });
    out.push({ sectionId, category, recorded: m.size, low: low.sort((a, b) => a.pct - b.pct), weakest });
  });
  return out;
}

/* علامات ورقة الرصد: ما يحتاجه الطالب منك "داخل الفصل" فقط — الغياب/التأخر/
   الاستئذان المتكرر والمتابعات. الخطابات والتوثيق أعمال مكتبية فلا علامة لها
   هنا (تبقى في "يحتاج انتباهي" العامة). متابعة مفتوحة لم يحن موعدها = علامة
   رمادية للتذكير فقط. يُرجع Map(studentId → { priority, reasons }). */
const SHEET_MARK_RULES = new Set(['absence', 'lateness', 'exits', 'followup_due', 'grades_decline']);
const SHEET_MARK_RANK = { urgent: 0, important: 1, review: 2, info: 3 };

function sheetMarkersFor(cache, studentIds, todayIso){
  const out = new Map();
  if(!cache) return out;
  const wanted = new Set(studentIds || []);
  const add = (id, reason) => {
    if(!wanted.has(id)) return;
    if(!out.has(id)) out.set(id, { priority: reason.priority, reasons: [] });
    const m = out.get(id);
    m.reasons.push(reason);
    if(SHEET_MARK_RANK[reason.priority] < SHEET_MARK_RANK[m.priority]) m.priority = reason.priority;
  };
  (cache.cards || []).forEach(card => {
    if(card.kind === 'group'){
      (card.memberIds || []).forEach(id => add(id, card.reasons[0]));
      return;
    }
    if(card.kind === 'section'){
      /* بطاقة الشعبة "تحت النصف" تصير علامة زرقاء لكل طالب فيها */
      (card.lowStudents || []).forEach(x => add(x.id, {
        rule: 'grades_low', priority: 'review',
        text: `${GRADE_CATEGORY_SHORT[card.category]} ${x.pct}% مما رُصد (تحت النصف)`,
        action: { kind: 'open_followup', reasonType: 'grades' }
      }));
      return;
    }
    card.reasons.forEach(r => { if(SHEET_MARK_RULES.has(r.rule)) add(card.studentId, r); });
  });
  ((cache.data && cache.data.followups) || []).forEach(f => {
    if(f.status !== 'open' || f.review_date <= todayIso) return; /* المستحقة جاءت أعلاه من البطاقات */
    add(f.student_id, {
      rule: 'followup_open', priority: 'info',
      text: `متابعة مفتوحة: ${f.reason_text} — المراجعة ${shortDateAr(f.review_date)}`,
      action: { kind: 'review', followupId: f.id }
    });
  });
  out.forEach(m => m.reasons.sort((a, b) => SHEET_MARK_RANK[a.priority] - SHEET_MARK_RANK[b.priority]));
  return out;
}

function attentionBadgeCount(cards){
  return (cards || []).filter(c => c.priority === 'urgent' || c.priority === 'important').length;
}

function attentionUrgentCount(cards){
  return (cards || []).filter(c => c.priority === 'urgent').length;
}

/* نتيجة المتابعة من البيانات: نفس مؤشر خط الأساس لكن من حصص ما بعد الفتح.
   أقل من 4 حصص = لا بيانات كافية (لا نخترع نتيجة). */
function computeFollowupResult(followup, sectionLessons, attendanceRows, incidentsAfter){
  const openedIso = followup.created_at ? localIsoDate(new Date(followup.created_at)) : '';
  const status = { absence: 'absent', lateness: 'late', exits: 'permitted_exit' }[followup.reason_type];
  if(status){
    const after = (sectionLessons || []).filter(l => l.lesson_date > openedIso);
    if(after.length < ATTENTION_RULES.minLessonsForResult) return { sufficient: false, of: after.length };
    const ids = new Set(after.map(l => l.id));
    const count = (attendanceRows || []).filter(a => ids.has(a.lesson_id) && a.student_id === followup.student_id && a.status === status).length;
    return { sufficient: true, count, of: after.length };
  }
  if(followup.reason_type === 'behavior'){
    const typeId = followup.baseline && followup.baseline.incident_type_id;
    const recurred = (incidentsAfter || []).filter(i => i.incident_date > openedIso && (!typeId || i.incident_type_id === typeId));
    return { sufficient: true, recurred: recurred.length };
  }
  return { sufficient: false };
}

/* التحصيل: خط الأساس = نسبته مما رُصد في الفئة المحددة (أو الأضعف) وقت الفتح */
function gradeFollowupBaseline(columns, scores, studentId, category){
  const sum = studentGradeSummary(columns, scores, studentId);
  const cats = category ? [category] : ['performance', 'tests'].filter(c => sum[c].pct !== null).sort((a, b) => sum[a].pct - sum[b].pct);
  const c = cats.find(k => sum[k] && sum[k].pct !== null);
  if(!c) return null;
  return { category: c, pct: sum[c].pct, sum: sum[c].sum, max: sum[c].recordedMax };
}

/* التحصيل: "بعد" = درجات الفئة نفسها المرصودة بعد الفتح فقط. لا درجة جديدة = لا بيانات كافية */
function computeGradeFollowupResult(followup, columns, scores){
  const cat = followup.baseline && followup.baseline.category;
  if(!cat) return { sufficient: false };
  /* متابعة مقترحة من الدرجات (app-49): القياس على البند الضعيف نفسه (columnIds) لا الفئة كلها */
  const tahsili = followup.baseline.measure === 'tahsili'; /* الاختبار القديم لا تُعاد درجته: يُقاس كل تحصيلي رُصد بعد الفتح */
  const focusIds = !tahsili && Array.isArray(followup.baseline.columnIds) && followup.baseline.columnIds.length ? new Set(followup.baseline.columnIds) : null;
  const colById = new Map((columns || []).filter(c => tahsili ? (c.category === 'tests' || c.kind === 'task')
    : focusIds ? focusIds.has(c.id) : c.category === cat).map(c => [c.id, c]));
  const opened = new Date(followup.created_at).getTime();
  const after = (scores || []).filter(g => g.student_id === followup.student_id && colById.has(g.column_id) &&
    new Date(g.updated_at).getTime() > opened);
  if(!after.length) return { sufficient: false, of: 0 };
  const max = after.reduce((s, g) => s + Number(colById.get(g.column_id).max_score), 0);
  return { sufficient: true, pct: Math.round(100 * after.reduce((s, g) => s + Number(g.score), 0) / max), of: after.length, ...(focusIds ? { current: true } : {}) };
}

/* الواجبات: ما انقضى موعده (أو بدأ رصده) بعد فتح المتابعة فقط — لا نسبة الفصل التراكمية */
function computeHomeworkFollowupResult(followup, hw, todayIso){
  const opened = localIsoDate(new Date(followup.created_at));
  const counted = countedHomework(hw.homeworks, hw.statusRows, todayIso).filter(h => h.due_date > opened);
  if(!counted.length) return { sufficient: false, kind: 'homework', of: 0 };
  const idx = homeworkStatusIndex(hw.statusRows);
  const submitted = counted.filter(h => (idx.get(h.id) && idx.get(h.id).get(followup.student_id)) === 'submitted').length;
  return { sufficient: true, kind: 'homework', pct: Math.round(homeworkScoreFor(counted, idx, followup.student_id, 100)), of: counted.length, submitted };
}

/* خط أساس متابعة جديدة (بعد «لم يتحسّن») بنفس البند ونوع القياس، وبأرقام اليوم */
function refreshGradeBaseline(base, columns, scores, studentId){
  if(!base || !base.category) return null;
  const ids = Array.isArray(base.columnIds) ? base.columnIds : [];
  const cols = (columns || []).filter(c => base.measure === 'tahsili' ? (c.category === 'tests' || c.kind === 'task')
    : ids.length ? ids.includes(c.id) : c.category === base.category);
  const colById = new Map(cols.map(c => [c.id, c]));
  let sum = 0, max = 0;
  (scores || []).forEach(s => {
    if(s.student_id !== studentId || !colById.has(s.column_id)) return;
    sum += Number(s.score); max += Number(colById.get(s.column_id).max_score);
  });
  if(!(max > 0)) return null;
  const out = Object.assign({}, base, { pct: Math.round(100 * sum / max), sum, max });
  delete out.hw;
  if(base.measure === 'tahsili' && cols.length > 1) out.label = 'الاختبارات والمهام';
  return out;
}

function groupOutcomeSummary(members){
  const n = (members || []).length;
  const count = k => members.filter(m => m.outcome === k).length;
  let t = `${count('improved')} من ${n} تحسّنوا`;
  if(count('partial')) t += ` · ${count('partial')} جزئي`;
  if(count('not_improved')) t += ` · ${count('not_improved')} لم يتحسّن`;
  return t;
}

/* حدّ «تحسّن» للتحصيل: نقاط ارتفاع عن خط الأساس يختارها المعلم (لا بلوغ 50%) — أي ارتفاع دونه «تحسّن جزئي» */
const FU_IMPROVE_DEFAULT = 10;
const FU_IMPROVE_OPTIONS = [5, 10, 15, 20];
function fuImproveNow(){
  const v = typeof appFeatures !== 'undefined' && appFeatures ? appFeatures.fuImprove : null;
  return FU_IMPROVE_OPTIONS.includes(v) ? v : FU_IMPROVE_DEFAULT;
}

/* الفرق بالنقاط بين «قبل» و«بعد» (null إن تعذّر) — يُعرض دائمًا ولو كان قليلًا */
function gradeDelta(followup, result){
  const before = followup && followup.baseline ? followup.baseline.pct : null;
  if(!result || !result.sufficient || before === null || before === undefined || !Number.isFinite(Number(before))) return null;
  return Math.round(Number(result.pct) - Number(before));
}

function gradeDeltaText(d){
  if(d === null) return '';
  if(d === 0) return 'لم يتغيّر';
  const n = Math.abs(d);
  const amount = n === 1 ? 'نقطة واحدة' : n === 2 ? 'نقطتين' : n <= 10 ? n + ' نقاط' : n + ' نقطة';
  return d > 0 ? `ارتفع ${amount} ↑` : `انخفض ${amount} ↓`;
}

/* اقتراح نتيجة (المعلم يقرر دائمًا) */
function suggestFollowupOutcome(followup, result){
  if(!result || !result.sufficient) return null;
  if(followup.reason_type === 'grades'){
    const d = gradeDelta(followup, result);
    if(d === null) return result.pct >= ATTENTION_RULES.gradeLowPct ? 'improved' : 'not_improved'; /* بلا خط أساس رقمي */
    if(d >= fuImproveNow()) return 'improved';
    if(d > 0) return 'partial'; /* ارتفاع ولو قليل يُذكر ولا يُعدّ «لم يتحسّن» */
    return 'not_improved';
  }
  if(followup.reason_type === 'behavior') return result.recurred ? 'not_improved' : 'improved';
  const base = followup.baseline || {};
  const beforeRate = base.of ? base.count / base.of : null;
  const afterRate = result.of ? result.count / result.of : 0;
  if(result.count <= 1) return 'improved';
  if(beforeRate !== null && afterRate < beforeRate) return 'partial';
  return 'not_improved';
}

/* ============================================================
   تحميل البيانات وحساب البطاقات
   ============================================================ */
let crmAttentionCache = null; /* { cards, data, at } */
let crmAttentionLoading = null;
let crmAttentionLoadingGen = -1;
let crmAttentionGen = 0; /* يزيد مع كل تعديل يمسّ البطاقات */

async function loadAttentionData(){
  const uid = currentUser.id;
  const todayIso = localIsoDate();
  const since = addDaysIso(todayIso, -ATTENTION_RULES.windowDays);
  const term = crmAttentionTerm();
  /* كل ما لا يعتمد على غيره في دفعة واحدة (منها أعمدة الكشف — كانت رحلة مستقلة بعدها) */
  const { ok, results } = await runQueriesWithRetry([
    () => sb.from('classroom_students').select('id, full_name, section_id, is_active').eq('teacher_id', uid),
    () => sb.from('classroom_sections').select('id').eq('teacher_id', uid),
    () => sb.from('classroom_lessons').select('id, section_id, lesson_date, period').eq('teacher_id', uid).gte('lesson_date', since),
    () => sb.from('classroom_incidents').select('id, student_id, incident_type_id, current_stage, referral_letter_generated, referral_receipt_photo_url, created_at').eq('teacher_id', uid).eq('current_stage', 'referred'),
    () => ACADEMIC_ON ? sb.from('academic_cases').select('id, student_id, subject, status, referral_letter_generated, referral_receipt_photo_url, created_at').eq('teacher_id', uid).eq('status', 'referred') : Promise.resolve({ data: [], error: null }),
    () => sb.from('classroom_followups').select('id, student_id, section_id, reason_type, reason_text, review_date, status, baseline, created_at').eq('teacher_id', uid).eq('status', 'open'),
    () => sb.from('classroom_attention_dismissals').select('rule_key, subject_key, dismissed_at').eq('teacher_id', uid),
    () => sb.from('classroom_followups').select('id, student_id, group_id, section_id, reason_type, reason_text, status, outcome, closed_at, shahid_id')
      .eq('teacher_id', uid).eq('status', 'closed').eq('outcome', 'improved').gte('closed_at', new Date(Date.now() - ATTENTION_RULES.dismissDays * 86400000).toISOString()),
    /* كشف الدرجات للفصل الحالي (كل الشعب) — للقاعدتين 8 و9 */
    () => sb.from('classroom_grade_columns').select('id, section_id, category, name, max_score, kind')
      .eq('teacher_id', uid).eq('academic_year', term.year).eq('semester', term.semester)
  ]);
  if(!ok) return null;
  const [students, sections, lessons, incidents, academicCases, followups, dismissals, improvedFollowups, allGradeColumns] = results.map(r => r.data || []);
  /* أداة مخفية: أعمدتها لا تُحسب، ولا تنبيهات حضورها أو سلوكها أو متابعاتها */
  const gradeColumns = (allGradeColumns || []).filter(gradeColumnVisible);
  const lessonIds = appToolOn('attendance') ? lessons.map(l => l.id) : [];
  /* درجات الكشف والحضور وأنواع المخالفات معًا (كانت دفعة بعد دفعة) — فشل أيٍّ منها: لا بطاقات (كما كان) */
  const parts = await Promise.all([
    ...chunkArray(gradeColumns.map(c => c.id), 100).map(ids => sb.from('classroom_grade_scores').select('column_id, student_id, score, updated_at')
      .eq('teacher_id', uid).in('column_id', ids)).map(q => Promise.resolve(q).then(r => ({ k: 'g', r }))),
    ...chunkArray(lessonIds, 100).map(ids => sb.from('classroom_attendance').select('lesson_id, student_id, status')
      .eq('teacher_id', uid).in('lesson_id', ids)).map(q => Promise.resolve(q).then(r => ({ k: 'a', r }))),
    (!crmIncidentTypes.length && typeof loadCrmIncidentTypes === 'function' ? loadCrmIncidentTypes() : Promise.resolve()).then(() => ({ k: 't' }))
  ]);
  if(parts.some(x => x.r && x.r.error)) return null;
  let gradeScores = [], attendance = [];
  parts.forEach(x => { if(x.k === 'g') gradeScores = gradeScores.concat(x.r.data || []); if(x.k === 'a') attendance = attendance.concat(x.r.data || []); });
  incidents.forEach(i => {
    const t = crmIncidentTypes.find(x => x.id === i.incident_type_id);
    i.typeName = t ? t.problem_name : 'مخالفة';
  });
  return {
    todayIso, students, sections, lessons: appToolOn('attendance') ? lessons : [], attendance,
    incidents: appToolOn('behavior') ? incidents : [], academicCases,
    followups: followups.filter(followupVisible), dismissals,
    improvedFollowups: appSectionOn('shahid') ? improvedFollowups.filter(followupVisible) : [], /* "أضفها كشاهد" بلا قسم الشواهد لا معنى لها */
    gradeColumns, gradeScores
  };
}

/* الفصل الحالي من التخزين المحلي (مصدر الحقيقة نفسه الذي تضبطه شاشة
   إدارة الصف) — فالمحرك يعمل صحيحًا من الرئيسية قبل فتح الشاشة */
function crmAttentionTerm(){
  let year = null, part = null;
  try{ year = localStorage.getItem('crm_year_part'); part = localStorage.getItem('crm_semester_part'); } catch(e){}
  const yEl = document.getElementById('crmYearInput');
  const pEl = document.getElementById('crmSemesterSelect');
  return {
    year: year || (yEl && yEl.value) || '1448-1449',
    semester: crmSemesterNumber(part || (pEl && pEl.value) || 'الفصل الأول')
  };
}

/* التنبيهات ("يحتاج انتباهي"، شارة إدارة الصف، علامات ورقة الحصة، عاجل الرئيسية)
   موقوفة مؤقتًا بطلب صاحب التطبيق للتركيز على الدرجات — المحرك والبيانات باقيان،
   وإعادتها = true هنا. المتابعات المفتوحة تبقى كما هي. */
const ATTENTION_ALERTS_ON = false;

/* المتابعات (التبويب، وقسمها وزرّها في ملف الطالب وتقريره، وأثرها في ملخص الشعبة)
   مخفية حتى إشعار آخر بطلب صاحب التطبيق — البيانات باقية، وإعادتها = true هنا */
const FOLLOWUPS_ON = true;
function followupsOn(){ return FOLLOWUPS_ON; }

/* يحسب البطاقات ويحدّث الشارة. null عند الفشل — المستدعي لا يعرض "لا شيء ✓"
   كاذبة بناءً على فحص فاشل */
async function refreshAttention(){
  if(!currentUser) return null;
  if(!ATTENTION_ALERTS_ON){
    /* التنبيهات موقوفة: الشارة تذكّر بمواعيد المتابعات وحدها (app-48) */
    if(typeof fuRefreshBadge === 'function') fuRefreshBadge(); else renderAttentionBadge([]);
    return null;
  }
  if(typeof STANDALONE_ROLES !== 'undefined' && STANDALONE_ROLES.includes(dutyType)) return null;
  if(!appSectionOn('classroom')) return null; /* إدارة الصف مخفية */
  /* تحميل جارٍ بدأ قبل آخر تعديل قد يقرأ بيانات ما قبل التعديل — لا نعيد
     استخدامه، بل نبدأ تحميلًا جديدًا، ولا يكتب القديم فوق الأحدث */
  if(crmAttentionLoading && crmAttentionLoadingGen === crmAttentionGen) return crmAttentionLoading;
  const userAtStart = currentUser.id;
  const gen = crmAttentionGen;
  const promise = (async () => {
    try{
      const data = await loadAttentionData();
      if(!currentUser || currentUser.id !== userAtStart) return null;
      if(gen !== crmAttentionGen) return refreshAttention(); /* عُدّلت البيانات أثناء التحميل — نتيجة أحدث */
      if(!data) return null;
      const cards = computeAttentionItems(data);
      crmAttentionCache = { cards, data, at: Date.now() };
      renderAttentionBadge(cards);
      return crmAttentionCache;
    } catch(e){ return null; }
    finally { if(crmAttentionLoading === promise) crmAttentionLoading = null; }
  })();
  crmAttentionLoading = promise;
  crmAttentionLoadingGen = gen;
  return promise;
}

/* نسخة حديثة (≤30 ثانية) تكفي للعرض؛ أي تعديل يمسّ البطاقات يُبطلها أولًا
   (invalidateAttention) فلا تُعرض بطاقة قديمة بعد رصد حصة أو تسجيل موقف */
async function getAttentionFresh(){
  if(crmAttentionCache && Date.now() - crmAttentionCache.at < 30000) return crmAttentionCache;
  return refreshAttention();
}

function invalidateAttention(){
  crmAttentionCache = null;
  crmAttentionGen++;
}

function renderAttentionBadge(cards){
  const badge = document.getElementById('classroomNavBadge');
  if(!badge) return;
  const n = attentionBadgeCount(cards);
  badge.style.display = n ? 'block' : 'none';
  badge.textContent = n > 9 ? '9+' : String(n);
}

/* ============================================================
   عرض البطاقات
   ============================================================ */
function attentionStudentName(id){
  const data = crmAttentionCache && crmAttentionCache.data;
  const s = (data && data.students.find(x => x.id === id)) || crmStudents.find(x => x.id === id);
  return s ? s.full_name : 'طالب';
}

function attentionCardHtml(card){
  const dot = { urgent: '🔴', important: '🟠', review: '🔵', info: '🟢' }[card.priority];
  if(card.kind === 'improved'){
    const r = card.reasons[0];
    const head = card.studentId
      ? `<a href="#" onclick="event.preventDefault();openCrmStudentProfile('${card.studentId}', { type: 'tab', tab: crmActiveTab() })">${escapeHtml(attentionStudentName(card.studentId))}</a>`
      : '👥 ' + (card.sectionId ? escapeHtml(crmSectionLabel(card.sectionId)) : 'متابعة جماعية');
    return `<div class="crm-attention-card prio-info">
      <div class="crm-attention-head">${dot} ${head}</div>
      <div class="crm-att-reason"><div>${escapeHtml(r.text)}</div>
        <div class="crm-att-reason-actions">
          <button class="btn btn-outline crm-mini-btn" onclick="runAttentionAction('${card.key}', 0)">إضافتها كشاهد</button>
          <a href="#" class="crm-dismiss-link" onclick="event.preventDefault();dismissAttention('followup_shahid','${card.key}')">لاحقًا</a>
        </div>
      </div>
    </div>`;
  }
  if(card.kind === 'group'){
    const r = card.reasons[0];
    return `<div class="crm-attention-card prio-${card.priority}">
      <div class="crm-attention-head">${dot} 👥 ${card.sectionId ? escapeHtml(crmSectionLabel(card.sectionId)) : 'متابعة جماعية'}</div>
      <div class="crm-att-reason"><div>${escapeHtml(r.text)}</div>
        <div class="crm-att-reason-actions"><button class="btn btn-outline crm-mini-btn" onclick="runAttentionAction('${card.key}', 0)">سجّل النتيجة</button></div>
      </div>
    </div>`;
  }
  if(card.kind === 'section'){
    const r = card.reasons[0];
    return `<div class="crm-attention-card prio-${card.priority}">
      <div class="crm-attention-head">${dot} ${escapeHtml(crmSectionLabel(card.sectionId))}<span style="color:var(--muted);font-weight:400;"> · الدرجات</span></div>
      <div class="crm-att-reason">
        <div>${escapeHtml(r.text)}</div>
        <div class="crm-att-reason-actions">
          <button class="btn btn-outline crm-mini-btn" onclick="runAttentionAction('${card.key}', 0)">عرضهم</button>
          <a href="#" class="crm-dismiss-link" onclick="event.preventDefault();dismissAttention('grades_low','${card.key}')">تجاهل 14 يومًا</a>
        </div>
      </div>
    </div>`;
  }
  const s = (crmAttentionCache && crmAttentionCache.data.students.find(x => x.id === card.studentId)) || {};
  const secLabel = s.section_id && crmSectionById(s.section_id) ? ' · ' + escapeHtml(crmSectionLabel(s.section_id)) : '';
  const reasons = card.reasons.map((r, i) => `
    <div class="crm-att-reason">
      <div>${escapeHtml(r.text)}</div>
      <div class="crm-att-reason-actions">
        <button class="btn btn-outline crm-mini-btn" onclick="runAttentionAction('${card.studentId}', ${i})">${attentionActionLabel(r.action)}</button>
        ${r.dismissable ? `<a href="#" class="crm-dismiss-link" onclick="event.preventDefault();dismissAttention('${r.rule}','${card.studentId}')">تجاهل 14 يومًا</a>` : ''}
      </div>
    </div>`).join('');
  return `<div class="crm-attention-card prio-${card.priority}">
    <div class="crm-attention-head">${dot} <a href="#" onclick="event.preventDefault();openCrmStudentProfile('${card.studentId}', { type: 'tab', tab: crmActiveTab() })">${escapeHtml(attentionStudentName(card.studentId))}</a><span style="color:var(--muted);font-weight:400;">${secLabel}</span></div>
    ${reasons}
  </div>`;
}

function attentionActionLabel(action){
  return { crm_pending: 'إعداد خطاب التحويل', crm_undocumented: 'توثيق التسليم', ac_pending: 'إعداد الخطاب', ac_undocumented: 'توثيق التسليم',
    review: 'سجّل النتيجة', review_group: 'سجّل النتيجة', open_followup: 'فتح متابعة' }[action.kind] || 'فتح';
}

function crmActiveTab(){
  for(const [tab, [, pane]] of Object.entries(CRM_TAB_PANES)){
    const el = document.getElementById(pane);
    if(el && el.style.display !== 'none') return tab;
  }
  return 'today';
}

function findAttentionReason(key, index){
  const card = crmAttentionCache && crmAttentionCache.cards.find(c => c.key === key);
  return card ? card.reasons[index] : null;
}

function runAttentionAction(key, index){
  const r = findAttentionReason(key, index);
  if(!r) return;
  const a = r.action;
  const studentId = key;
  if(a.kind === 'crm_pending' || a.kind === 'crm_undocumented'){
    switchCrmTab('record');
    jumpToCrmFilter(a.kind === 'crm_pending' ? 'pending' : 'undocumented');
  } else if(a.kind === 'ac_pending' || a.kind === 'ac_undocumented'){
    showAcademicTracking();
    setTimeout(() => jumpToAcFilter(a.kind === 'ac_pending' ? 'pending' : 'undocumented'), 250);
  } else if(a.kind === 'review'){
    openCrmReviewModal(a.followupId);
  } else if(a.kind === 'open_followup'){
    openCrmFollowupModal(studentId, { reasonType: a.reasonType, reasonText: r.text, baseline: r.baseline });
  } else if(a.kind === 'show_low'){
    openCrmGradeLowModal(key);
  } else if(a.kind === 'review_group'){
    openCrmGroupReviewModal(a.groupId);
  } else if(a.kind === 'make_shahid'){
    offerShahidFromFollowups(a.followupIds, a.groupId);
  }
}

/* "عرضهم": طلاب بطاقة الشعبة تحت النصف — لكلٍّ ملفه وفتح متابعة تحصيل */
function openCrmGradeLowModal(key){
  const card = crmAttentionCache && crmAttentionCache.cards.find(c => c.key === key);
  if(!card) return;
  const label = GRADE_CATEGORY_LABELS[card.category];
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">تحت النصف في ${escapeHtml(label)}</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(crmSectionLabel(card.sectionId))} · النسبة مما رُصد لكل طالب</div>
      ${card.lowStudents.length > 1 ? `<button class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:8px;" onclick="closeCrmModal();openCrmGroupFollowupModal('${card.key}')">👥 متابعة جماعية لهم (${card.lowStudents.length})</button>
        <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">إجراء واحد ومراجعة واحدة، والنتيجة تُقاس لكل طالب. أو افتح متابعة فردية:</div>` : ''}
      ${card.lowStudents.map(x => `<div class="crm-lesson-row">
        <span><a href="#" onclick="event.preventDefault();closeCrmModal();openCrmStudentProfile('${x.id}', { type: 'tab', tab: crmActiveTab() })">${escapeHtml(attentionStudentName(x.id))}</a> · ${x.pct}%</span>
        <button class="btn btn-outline crm-mini-btn" onclick="closeCrmModal();openCrmFollowupModal('${x.id}', { reasonType: 'grades', reasonText: '${GRADE_CATEGORY_SHORT[card.category]} ${x.pct}% مما رُصد (تحت النصف)' })">فتح متابعة</button>
      </div>`).join('')}
    </div>`, '440px');
}

let crmDismissing = false;
async function dismissAttention(ruleKey, studentId){
  if(crmDismissing) return;
  crmDismissing = true;
  const { error } = await sb.from('classroom_attention_dismissals').upsert(
    { teacher_id: currentUser.id, rule_key: ruleKey, subject_key: studentId, dismissed_at: new Date().toISOString() },
    { onConflict: 'teacher_id,rule_key,subject_key' });
  crmDismissing = false;
  if(error){ showToast('تعذّر التجاهل: ' + error.message, 'error'); return; }
  showToast('أُخفيت 14 يومًا', 'ok');
  await refreshAttentionViews();
}

/* يحدّث كل ما يعرض الانتباه (شارة + تبويب اليوم + تبويب المتابعات) */
async function refreshAttentionViews(){
  const cache = await refreshAttention();
  if(document.getElementById('classroomView').style.display === 'none') return;
  /* ورقة رصد مفتوحة: تتحدّث علاماتها فورًا (فتح متابعة من داخلها يحوّل علامة
     الغياب البرتقالية إلى رمادية) دون فقد ما رُصد ولم يُحفظ */
  if(typeof crmSheet !== 'undefined' && crmSheet && document.getElementById('crmLessonSheet').style.display !== 'none'){
    const students = crmStudentsOfSection(crmSheet.sectionId);
    crmSheet.markers = sheetMarkersFor(cache, students.map(st => st.id), localIsoDate());
    crmSheet.markersLoaded = !!cache;
    renderCrmLessonSheet(students, false);
    return;
  }
  const tab = crmActiveTab();
  if(tab === 'today') renderCrmToday();
  if(tab === 'followups') renderCrmFollowups();
}

/* جزء "يحتاج انتباهي" داخل تبويب اليوم (أعلى 5) — يُستدعى من renderCrmToday */
function attentionTodaySectionHtml(cache){
  if(!ATTENTION_ALERTS_ON) return '';
  if(!cache) return '<div class="crm-today-card"><div class="crm-today-title">يحتاج انتباهي</div><div class="crm-today-empty">تعذّر الفحص الآن. <a href="#" onclick="event.preventDefault();refreshAttentionViews()">إعادة المحاولة</a></div></div>';
  const cards = cache.cards;
  if(!cards.length) return '<div class="crm-today-card"><div class="crm-today-title">يحتاج انتباهي</div><div class="crm-today-empty">لا شيء يستدعي انتباهك الآن ✓</div></div>';
  const more = cards.length > 5 ? `<a href="#" style="font-size:12px;" onclick="event.preventDefault();switchCrmTab('followups')">عرض الكل (${cards.length})</a>` : '';
  return `<div class="crm-today-card"><div class="crm-today-title">يحتاج انتباهي (${cards.length})</div>
    ${cards.slice(0, 5).map(attentionCardHtml).join('')}${more}</div>`;
}

/* ============================================================
   تبويب "المتابعات"
   ============================================================ */
let crmFollowupsToken = 0;

async function renderCrmFollowups(){
  const box = document.getElementById('crmFollowupsBody');
  if(!box) return;
  const token = ++crmFollowupsToken;
  box.innerHTML = '<div class="loading-state">جارٍ التحميل...</div>';
  const [cache, openRes, closedRes] = await Promise.all([
    getAttentionFresh(),
    sb.from('classroom_followups').select('id, student_id, group_id, section_id, reason_type, reason_text, review_date, created_at, agreement').eq('teacher_id', currentUser.id).eq('status', 'open').order('review_date', { ascending: true }),
    sb.from('classroom_followups').select('id, student_id, group_id, section_id, reason_type, reason_text, outcome, next_step, closed_at').eq('teacher_id', currentUser.id).eq('status', 'closed').order('closed_at', { ascending: false }).limit(60)
  ]);
  if(token !== crmFollowupsToken) return;
  /* متابعات أداة مخفية (الحضور/السلوك) لا تظهر — بياناتها باقية */
  if(openRes.data) openRes.data = openRes.data.filter(followupVisible);
  if(closedRes.data) closedRes.data = closedRes.data.filter(followupVisible);
  /* العرض (بحث، فصول، تصنيف بالحالة) في app-48: fuTabPaint يعيد الرسم من هذه البيانات بلا جلب جديد */
  /* «بلا اتفاق» بقرار المعلم (app-48: fuSkipAgreement) — فشل قراءتها لا يمنع العرض */
  let skipped = new Set();
  try{
    const { data: sk } = await sb.from('classroom_attention_dismissals').select('subject_key')
      .eq('teacher_id', currentUser.id).eq('rule_key', FU_NO_AGREEMENT_RULE);
    skipped = new Set((sk || []).map(r => r.subject_key));
  } catch(e){ /* غير حرج */ }
  if(token !== crmFollowupsToken) return;
  (openRes.data || []).forEach(f => { if(skipped.has(f.id)) f.noAgreement = true; });
  crmFuTab = {
    cache, openError: !!openRes.error,
    open: collapseFollowupGroups(openRes.data || []),
    closed: collapseFollowupGroups(closedRes.data || []).slice(0, 20)
  };
  fuTabPaint();
}
let crmFuTab = null; /* { cache, openError, open, closed } — آخر ما جُلب لتبويب المتابعة */

/* ============================================================
   نافذة فتح متابعة
   ============================================================ */
let crmFollowupDraft = null;

async function computeOpeningBaseline(studentId, reasonType){
  if(reasonType === 'grades'){
    const gd = (crmAttentionCache && crmAttentionCache.data) || await loadAttentionData();
    return gd ? gradeFollowupBaseline(gd.gradeColumns || [], gd.gradeScores || [], studentId) : null;
  }
  const status = { absence: 'absent', lateness: 'late', exits: 'permitted_exit' }[reasonType];
  if(!status) return null;
  const data = (crmAttentionCache && crmAttentionCache.data) || await loadAttentionData();
  if(!data) return null;
  const s = data.students.find(x => x.id === studentId);
  if(!s || !s.section_id) return null;
  const lessons = data.lessons.filter(l => l.section_id === s.section_id);
  const byLesson = new Map();
  data.attendance.forEach(a => { if(!byLesson.has(a.lesson_id)) byLesson.set(a.lesson_id, []); byLesson.get(a.lesson_id).push(a); });
  const count = data.students.filter(x => x.section_id === s.section_id && x.is_active !== false).length;
  const sig = attendanceSignals(lessons, byLesson, studentId, count, localIsoDate());
  return { count: sig[status].length, of: sig.of, dates: sig[status].slice().sort() };
}

function openCrmFollowupModal(studentId, prefill){
  const p = prefill || {};
  const name = attentionStudentName(studentId);
  const reasonType = p.reasonType || 'other';
  crmFollowupDraft = { studentId, baseline: p.baseline || null, prefillReason: reasonType, saving: false };
  const reasonOptions = Object.keys(FOLLOWUP_REASONS).map(k => `<option value="${k}"${k === reasonType ? ' selected' : ''}>${FOLLOWUP_REASONS[k]}</option>`).join('');
  const actionOptions = Object.keys(FOLLOWUP_ACTIONS).map(k => `<option value="${k}"${k === p.actionType ? ' selected' : ''}>${FOLLOWUP_ACTIONS[k]}</option>`).join('');
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">فتح متابعة</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(name)}</div>
      <label class="crm-field-label">السبب</label>
      <select class="goal-input" id="crmFuReason" style="margin-bottom:6px;">${reasonOptions}</select>
      <input class="goal-input" id="crmFuText" maxlength="500" value="${escapeHtml(p.reasonText || '')}" placeholder="الوقائع باختصار (مثال: غاب 3 من آخر 8 حصص)" style="margin-bottom:8px;">
      <label class="crm-field-label">الإجراء الأول</label>
      <select class="goal-input" id="crmFuAction" style="margin-bottom:6px;">${actionOptions}</select>
      <input class="goal-input" id="crmFuNote" maxlength="500" value="${escapeHtml(p.note || '')}" placeholder="ملاحظة على الإجراء (اختياري)" style="margin-bottom:8px;">
      <label class="crm-field-label">موعد المراجعة</label>
      <input type="date" class="goal-input" id="crmFuReview" value="${defaultReviewDate(localIsoDate())}" min="${localIsoDate()}" style="margin-bottom:10px;">
      <button class="btn btn-primary" id="crmFuSaveBtn" style="width:100%;justify-content:center;" onclick="saveCrmFollowup()">فتح المتابعة</button>
    </div>`, '440px');
}

async function saveCrmFollowup(){
  const d = crmFollowupDraft;
  if(!d || d.saving) return;
  const reasonType = document.getElementById('crmFuReason').value;
  const reasonText = document.getElementById('crmFuText').value.trim() || FOLLOWUP_REASONS[reasonType];
  const actionType = document.getElementById('crmFuAction').value;
  const note = document.getElementById('crmFuNote').value.trim();
  const reviewDate = document.getElementById('crmFuReview').value;
  if(!reviewDate || reviewDate < localIsoDate()){ showToast('موعد المراجعة لا يكون تاريخًا مضى', 'error'); return; }
  const btn = document.getElementById('crmFuSaveBtn');
  d.saving = true;
  btn.disabled = true;
  try{
    /* خط الأساس يُجمَّد الآن: القيمة التي تُقارن بها النتيجة لاحقًا */
    let baseline = (d.baseline && reasonType === d.prefillReason) ? d.baseline : null;
    if(!baseline){
      baseline = reasonType === 'behavior'
        ? await behaviorBaseline(d.studentId)
        : await computeOpeningBaseline(d.studentId, reasonType);
    }
    const student = (crmAttentionCache && crmAttentionCache.data.students.find(x => x.id === d.studentId)) || crmStudents.find(x => x.id === d.studentId) || {};
    const { data: fu, error } = await sb.from('classroom_followups').insert({
      teacher_id: currentUser.id, student_id: d.studentId, section_id: student.section_id || null,
      reason_type: reasonType, reason_text: reasonText, baseline: baseline || null, review_date: reviewDate
    }).select('id').single();
    if(error) throw error;
    const { error: aErr } = await sb.from('classroom_followup_actions').insert({
      followup_id: fu.id, teacher_id: currentUser.id, action_type: actionType, note: note || null, action_date: localIsoDate()
    });
    closeFollowupModal();
    showToast(aErr ? 'فُتحت المتابعة، لكن تعذّر حفظ الإجراء — أضفه من "مراجعة"' : 'فُتحت المتابعة ✓', aErr ? 'error' : 'ok');
    await refreshAttentionViews();
    if(crmProfile && crmProfile.studentId === d.studentId) renderCrmStudentProfile();
    if(typeof gsAfterOpen === 'function') gsAfterOpen(d.studentId, reasonType);
    if(typeof faOfferAfterOpen === 'function') faOfferAfterOpen(fu.id);
  } catch(e){
    showToast('تعذّر فتح المتابعة: ' + (e.message || ''), 'error');
    d.saving = false;
    btn.disabled = false;
  }
}

/* سلوك: خط الأساس = آخر نوع مخالفة للطالب وعدد مواقفه بهذا الفصل */
async function behaviorBaseline(studentId){
  const { data, error } = await sb.from('classroom_incidents').select('incident_type_id, incident_date')
    .eq('teacher_id', currentUser.id).eq('student_id', studentId).order('incident_date', { ascending: false });
  if(error || !data || !data.length) return { incidents: 0 };
  return { incidents: data.length, incident_type_id: data[0].incident_type_id, last_date: data[0].incident_date };
}

function closeFollowupModal(){
  crmFollowupDraft = null;
  crmReview = null;
  crmGroupDraft = null;
  crmGroupReview = null;
  const cancelBtn = document.getElementById('confirmCancelBtn');
  if(cancelBtn) cancelBtn.click();
}

/* ============================================================
   نافذة المراجعة والإغلاق
   ============================================================ */
let crmReview = null;

async function openCrmReviewModal(followupId){
  const uid = currentUser.id;
  const { data: f, error } = await sb.from('classroom_followups').select('*').eq('teacher_id', uid).eq('id', followupId).maybeSingle();
  if(error || !f){ showToast('تعذّر تحميل المتابعة', 'error'); return; }
  const { data: actions } = await sb.from('classroom_followup_actions').select('action_type, note, action_date')
    .eq('teacher_id', uid).eq('followup_id', followupId).order('action_date', { ascending: true });

  let result = { sufficient: false };
  try{
    if(['absence', 'lateness', 'exits'].includes(f.reason_type) && f.section_id){
      const openedIso = localIsoDate(new Date(f.created_at));
      const { data: lessons } = await sb.from('classroom_lessons').select('id, lesson_date').eq('teacher_id', uid).eq('section_id', f.section_id).gt('lesson_date', openedIso);
      let att = [];
      for(const ids of chunkArray((lessons || []).map(l => l.id), 100)){
        const { data } = await sb.from('classroom_attendance').select('lesson_id, student_id, status').eq('teacher_id', uid).eq('student_id', f.student_id).in('lesson_id', ids);
        att = att.concat(data || []);
      }
      result = computeFollowupResult(f, lessons || [], att, []);
    } else if(f.reason_type === 'behavior'){
      const { data: inc } = await sb.from('classroom_incidents').select('incident_type_id, incident_date').eq('teacher_id', uid).eq('student_id', f.student_id);
      result = computeFollowupResult(f, [], [], inc || []);
    } else if(f.reason_type === 'grades' && f.baseline && f.baseline.focus === 'homework' && f.section_id){
      result = computeHomeworkFollowupResult(f, await loadSectionHomework(f.section_id, crmCurrentTerm()), localIsoDate());
    } else if(f.reason_type === 'grades'){
      const g = await loadStudentsGradeData([f.student_id]);
      result = computeGradeFollowupResult(f, g.columns, g.scores);
    }
  } catch(e){ result = { sufficient: false }; }

  const suggested = suggestFollowupOutcome(f, result);
  crmReview = { followup: f, result, saving: false, commit: { student: null, teacher: null } };
  const base = f.baseline || {};
  let beforeAfter = '';
  if(['absence', 'lateness', 'exits'].includes(f.reason_type)){
    const verb = { absence: 'غاب', lateness: 'تأخر', exits: 'استأذن' }[f.reason_type];
    beforeAfter = `<div class="crm-ba-row"><span>قبل (وقت الفتح)</span><b>${base.of ? `${verb} ${base.count} من ${base.of} حصص` : '—'}</b></div>
      <div class="crm-ba-row"><span>بعد الفتح</span><b>${result.sufficient ? `${verb} ${result.count} من ${result.of} حصص` : `لا بيانات كافية بعد (${result.of || 0} من ${ATTENTION_RULES.minLessonsForResult} حصص مرصودة على الأقل)`}</b></div>`;
  } else if(f.reason_type === 'behavior'){
    beforeAfter = `<div class="crm-ba-row"><span>بعد الفتح</span><b>${result.recurred ? `تكررت المخالفة ${result.recurred} مرة` : 'لم تتكرر المخالفة'}</b></div>`;
  } else if(f.reason_type === 'grades' && base.category){
    beforeAfter = `<div class="crm-ba-row"><span>قبل (وقت الفتح)</span><b>${escapeHtml(gradeBeforeText(base))}</b></div>
      <div class="crm-ba-row"><span>بعد الفتح</span><b>${gradeAfterText(result)}</b></div>
      ${gradeDelta(f, result) !== null ? `<div class="crm-ba-row"><span>التغيّر</span><b class="${gradeDelta(f, result) > 0 ? 'rv-up' : gradeDelta(f, result) < 0 ? 'rv-down' : ''}">${gradeDeltaText(gradeDelta(f, result))}</b></div>` : ''}`;
  } else {
    beforeAfter = '<div class="crm-ba-row"><span>القياس</span><b>بحكمك (لا مؤشر رقمي لهذا السبب)</b></div>';
  }
  const actionsHtml = (actions || []).map(a => `<div class="crm-tl-row"><span>${FOLLOWUP_ACTIONS[a.action_type] || ''}${a.note ? ' — ' + escapeHtml(a.note) : ''}</span><span class="crm-tl-meta">${escapeHtml(shortDateAr(a.action_date))}</span></div>`).join('') || '<div class="crm-today-empty">لا إجراءات مسجلة.</div>';
  const outcomeBtns = Object.keys(FOLLOWUP_OUTCOMES).map(k => `<button class="btn ${k === suggested ? 'btn-primary' : 'btn-outline'} rv-out" onclick="closeCrmFollowup('${k}')">${FOLLOWUP_OUTCOMES[k]}</button>`).join('');
  const actionOptions = Object.keys(FOLLOWUP_ACTIONS).map(k => `<option value="${k}">${FOLLOWUP_ACTIONS[k]}</option>`).join('');
  const nextBtns = Object.keys(FOLLOWUP_NEXT_STEPS).map(k => `<button type="button" class="btn btn-outline rv-next" onclick="closeCrmFollowup('not_improved', true, '${k}')">${FOLLOWUP_NEXT_STEPS[k]}</button>`).join('');

  /* نافذة بقرار واحد: ما نتيجة المتابعة؟ — والتمديد وسجل الإجراءات مطويان */
  showInfoModal(`
    <div style="text-align:right;">
      <div class="rv-head"><span class="rv-name">${escapeHtml(attentionStudentName(f.student_id))}</span>
        <span class="rv-sub">${escapeHtml(typeof fuShortFact === 'function' ? fuShortFact(f) : f.reason_text)} · فُتحت ${escapeHtml(shortDateAr(localIsoDate(new Date(f.created_at))))}</span></div>
      <div class="crm-ba-box">${beforeAfter}
        <div style="font-size:10.5px;color:var(--muted);margin-top:4px;">الأرقام تُظهر ما تغيّر بعد التدخل، لا أنه سبب التغيّر.</div></div>
      ${typeof faReviewLineHtml === 'function' && !f.group_id ? faReviewLineHtml(f) : ''}
      ${typeof faCommitQuestionsHtml === 'function' && !f.group_id ? faCommitQuestionsHtml(f) : ''}
      <div class="rv-q">ما نتيجة المتابعة؟</div>
      <div class="rv-outs">${outcomeBtns}</div>
      ${suggested ? `<div class="rv-hint">المقترح بحسب الأرقام: ${FOLLOWUP_OUTCOMES[suggested]} — القرار لك</div>` : ''}
      ${f.reason_type === 'grades' && gradeDelta(f, result) !== null ? `<div class="rv-thr"><span>«تحسّن» عندي من:</span><span class="rv-chips">${
        FU_IMPROVE_OPTIONS.map(n => `<button type="button" class="rv-c${n === fuImproveNow() ? ' on' : ''}" onclick="fuSetImprove(${n}, '${escapeHtml(f.id)}')">${n}+</button>`).join('')}</span><span>نقاط</span></div>` : ''}
      <div id="crmNextStepBox" style="display:none;margin-top:8px;">
        <div class="crm-field-label">لم يتحسّن — ما القرار التالي؟</div>
        <div class="rv-outs">${nextBtns}</div>
      </div>
      <details class="rv-more"><summary>ما زلنا نتابع؟ تمديد الموعد</summary>
        <input type="date" class="goal-input" id="crmRvDate" value="${defaultReviewDate(localIsoDate())}" min="${localIsoDate()}" style="margin:8px 0 6px;">
        <button class="btn btn-outline crm-mini-btn" style="width:100%;justify-content:center;" onclick="extendCrmFollowup()">تمديد الموعد</button>
      </details>
      <details class="rv-more"><summary>الإجراءات (${(actions || []).length})</summary>
        <div style="margin-top:6px;">${actionsHtml}</div>
        <select class="goal-input" id="crmRvAction" style="margin:8px 0 6px;">${actionOptions}</select>
        <input class="goal-input" id="crmRvNote" maxlength="500" placeholder="ملاحظة (اختياري)" style="margin-bottom:6px;">
        <button class="btn btn-outline crm-mini-btn" style="width:100%;justify-content:center;" onclick="addCrmFollowupAction()">إضافة إجراء</button>
      </details>
      <div class="rv-del-row"><button type="button" class="rv-del" onclick="deleteCrmFollowup('${escapeHtml(f.id)}')">حذف هذه المتابعة</button></div>
    </div>`, '460px');
}

/* المعلم يختار حدّ «تحسّن» من نافذة المراجعة نفسها؛ يُحفظ في إعداداته ويُعاد الاقتراح فورًا */
let fuImproveSaving = false;
async function fuSetImprove(n, followupId){
  if(fuImproveSaving || !FU_IMPROVE_OPTIONS.includes(n) || n === fuImproveNow() || !currentUser) return;
  fuImproveSaving = true;
  const uid = currentUser.id;
  try{
    const next = normalizeFeatures(appFeatures);
    if(n === FU_IMPROVE_DEFAULT) delete next.fuImprove; else next.fuImprove = n;
    appFeatures = next;
    await saveAppFeatures();
    if(!currentUser || currentUser.id !== uid) return;
    if((appFeaturesSaved.fuImprove || FU_IMPROVE_DEFAULT) !== n){ showToast('تعذّر حفظ الحدّ', 'error'); return; }
    showToast(`يُعدّ تحسّنًا من ${n} نقاط فأكثر`, 'ok');
    if(crmReview && crmReview.followup && crmReview.followup.id === followupId) openCrmReviewModal(followupId);
  } finally { fuImproveSaving = false; }
}

async function closeCrmFollowup(outcome, confirmedNext, nextStepKey){
  const rv = crmReview;
  if(!rv || rv.saving) return;
  if(outcome === 'not_improved' && !confirmedNext){
    document.getElementById('crmNextStepBox').style.display = 'block';
    return;
  }
  const nextStep = outcome === 'not_improved' ? (FOLLOWUP_NEXT_STEPS[nextStepKey] ? nextStepKey : null) : null;
  if(outcome === 'not_improved' && !nextStep) return;
  rv.saving = true;
  const f = rv.followup;
  const { error } = await sb.from('classroom_followups').update({
    status: 'closed', outcome, next_step: nextStep, closed_at: new Date().toISOString(),
    result: (typeof faCommitResult === 'function' ? faCommitResult(rv.result, rv.commit) : rv.result) || null
  }).eq('teacher_id', currentUser.id).eq('id', f.id).eq('status', 'open');
  if(error){ showToast('تعذّر الإغلاق: ' + error.message, 'error'); rv.saving = false; return; }
  closeFollowupModal();
  if(f.reason_type === 'grades' && typeof gsInvalidate === 'function') gsInvalidate(); /* قد يعود مقترحًا */
  showToast('أُغلقت المتابعة: ' + FOLLOWUP_OUTCOMES[outcome], 'ok');
  await refreshAttentionViews();
  if(crmProfile && crmProfile.studentId === f.student_id) renderCrmStudentProfile();
  if(outcome === 'improved'){
    offerShahidFromFollowups([f.id], null);
  } else if(nextStep === 'new_followup'){
    /* التحصيل: المتابعة التالية على البند نفسه ونوع القياس نفسه (ومكتبة الاتفاق نفسها)، بأرقام اليوم */
    let baseline = null;
    if(f.reason_type === 'grades' && f.baseline && (f.baseline.measure || f.baseline.columnIds || f.baseline.focus)){
      try{ const g = await loadStudentsGradeData([f.student_id]); baseline = refreshGradeBaseline(f.baseline, g.columns, g.scores, f.student_id); } catch(e){ baseline = null; }
    }
    openCrmFollowupModal(f.student_id, { reasonType: f.reason_type, reasonText: f.reason_text, baseline });
  } else if(nextStep === 'escalate'){
    showToast('للتصعيد: سجّل موقفًا رسميًا أو إحالة من ملف الطالب', 'ok');
  }
}

async function extendCrmFollowup(){
  const rv = crmReview;
  if(!rv || rv.saving) return;
  const reviewDate = document.getElementById('crmRvDate').value;
  if(!reviewDate || reviewDate < localIsoDate()){ showToast('الموعد الجديد لا يكون تاريخًا مضى', 'error'); return; }
  rv.saving = true;
  const f = rv.followup;
  const { data, error } = await sb.from('classroom_followups').update({ review_date: reviewDate })
    .eq('teacher_id', currentUser.id).eq('id', f.id).eq('status', 'open').select('id');
  if(error || !data || !data.length){ showToast(error ? 'تعذّر الحفظ: ' + (error.message || '') : 'المتابعة أُغلقت أو لم تعد موجودة', 'error'); rv.saving = false; return; }
  closeFollowupModal();
  showToast('مُدّد موعد المراجعة', 'ok');
  await refreshAttentionViews();
  if(crmProfile && crmProfile.studentId === f.student_id) renderCrmStudentProfile();
}

async function addCrmFollowupAction(){
  const rv = crmReview;
  if(!rv || rv.saving) return;
  rv.saving = true;
  const f = rv.followup;
  const { error } = await sb.from('classroom_followup_actions').insert({
    followup_id: f.id, teacher_id: currentUser.id, action_type: document.getElementById('crmRvAction').value,
    note: document.getElementById('crmRvNote').value.trim() || null, action_date: localIsoDate()
  });
  if(error){ showToast('تعذّر الحفظ: ' + (error.message || ''), 'error'); rv.saving = false; return; }
  showToast('أُضيف الإجراء', 'ok');
  openCrmReviewModal(f.id);
}

/* حذف متابعة جماعية مفتوحة كلها (فُتحت بالخطأ): لقطة واحدة في السلة لكل أعضائها المفتوحين وإجراءاتهم.
   من أُغلق من أعضائها سابقًا يبقى سجله كما هو. */
async function deleteCrmGroupFollowup(groupId){
  return trashRunOnce('followup-group:' + groupId, async () => {
    if(!currentUser) return;
    const uid = currentUser.id;
    closeFollowupModal();
    const ok = await showConfirm('حذف هذه المتابعة الجماعية لكل طلابها؟ تُحذف معها إجراءاتها. تبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا فتستطيع استرجاعها.');
    if(!ok) return;
    const prot = await trashProtect(() => trashCaptureFollowupGroup(groupId, uid));
    if(!prot) return;
    if(prot.gone){ showToast('لا أعضاء مفتوحون في هذه المتابعة', 'ok'); await refreshAttentionViews(); return; }
    const { error } = await sb.from('classroom_followups').delete().eq('teacher_id', uid).eq('group_id', groupId).eq('status', 'open');
    if(error){ await trashDiscard(prot.id); showToast('تعذّر الحذف: ' + error.message, 'error'); return; }
    crmGroupReview = null;
    if(typeof gsInvalidate === 'function') gsInvalidate();
    const refresh = async () => {
      await refreshAttentionViews();
      if(typeof crmActiveTab === 'function' && crmActiveTab() === 'followups') renderCrmFollowups();
    };
    await refresh();
    trashOfferUndo('حُذفت المتابعة الجماعية', prot.id, refresh);
  });
}

/* حذف متابعة (فُتحت بالخطأ أو لم تعد لازمة): يمرّ بسلة المحذوفات (DELETE-POLICY.md) — معها إجراءاتها واتفاقها،
   والاسترجاع يعيدها كلها. الشاهد المرتبط بها (إن وُجد) لا يُمس. */
async function deleteCrmFollowup(followupId){
  return trashRunOnce('followup:' + followupId, async () => {
    if(!currentUser) return;
    const uid = currentUser.id;
    const f = crmReview && crmReview.followup && crmReview.followup.id === followupId ? crmReview.followup : null;
    closeFollowupModal(); /* السؤال في نافذة مستقلة نظيفة، لا فوق نافذة المراجعة */
    const ok = await showConfirm('حذف هذه المتابعة؟ تُحذف معها إجراءاتها واتفاق الطالب. تبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا فتستطيع استرجاعها.');
    if(!ok) return;
    const prot = await trashProtect(() => trashCaptureFollowup(followupId, uid));
    if(!prot) return;
    const { error } = await sb.from('classroom_followups').delete().eq('id', followupId).eq('teacher_id', uid);
    if(error){ await trashDiscard(prot.id); showToast('تعذّر الحذف: ' + error.message, 'error'); return; }
    crmReview = null;
    if(typeof gsInvalidate === 'function') gsInvalidate(); /* متابعة تحصيل حُذفت: صاحبها قد يعود مقترحًا */
    /* علامة «لا تحتاج اتفاقًا» تخص هذه المتابعة وحدها: لا تبقى يتيمة (غير حرج إن فشل) */
    try{ await sb.from('classroom_attention_dismissals').delete().eq('teacher_id', uid).eq('rule_key', 'fu_no_agreement').eq('subject_key', followupId); } catch(e){}
    const studentId = (f && f.student_id) || (prot.cap && prot.cap.tables[0].rows[0].student_id);
    const refresh = async () => {
      await refreshAttentionViews();
      if(crmProfile && crmProfile.studentId === studentId) renderCrmStudentProfile();
      if(typeof crmActiveTab === 'function' && crmActiveTab() === 'followups') renderCrmFollowups();
    };
    await refresh();
    trashOfferUndo('حُذفت المتابعة', prot.id, refresh);
  });
}

function gradeBeforeText(base){
  if(base.hw && base.hw.total) return `سلّم ${base.hw.submitted} من ${base.hw.total} واجبات (${base.pct}%)`;
  return `${base.label || GRADE_CATEGORY_SHORT[base.category]} ${base.pct}% مما رُصد`;
}

function gradeAfterText(result){
  if(result && result.kind === 'homework'){
    return result.sufficient ? `سلّم ${result.submitted} من ${result.of} واجبات منذ الفتح (${result.pct}%)` : 'لا واجب انقضى موعده منذ الفتح بعد';
  }
  if(result && result.sufficient && result.current) return `${result.pct}% (نسبته الآن في البند)`;
  if(!result || !result.sufficient) return 'لا بيانات كافية بعد (لا درجة جديدة منذ الفتح)';
  return `${result.pct}% (من ${result.of === 1 ? 'عمود واحد' : result.of === 2 ? 'عمودين' : result.of + ' أعمدة'} رُصد بعد الفتح)`;
}

/* درجات طلاب محددين بكل الفصول (لقياس متابعة قد تمتد بين فصلين) */
async function loadStudentsGradeData(studentIds){
  const uid = currentUser.id;
  let scores = [];
  for(const ids of chunkArray(studentIds, 100)){
    const { data, error } = await sb.from('classroom_grade_scores').select('column_id, student_id, score, updated_at')
      .eq('teacher_id', uid).in('student_id', ids);
    if(error) throw error;
    scores = scores.concat(data || []);
  }
  let columns = [];
  for(const ids of chunkArray([...new Set(scores.map(g => g.column_id))], 100)){
    const { data, error } = await sb.from('classroom_grade_columns').select('id, category, name, max_score, kind')
      .eq('teacher_id', uid).in('id', ids);
    if(error) throw error;
    columns = columns.concat((data || []).filter(gradeColumnVisible));
  }
  return { columns, scores };
}

/* أعضاء المتابعة الجماعية يُعرضون صفًّا واحدًا (بموضع أول عضو في الترتيب) */
function collapseFollowupGroups(rows){
  const out = [];
  const groups = new Map();
  (rows || []).forEach(f => {
    if(!f.group_id){ out.push(f); return; }
    if(!groups.has(f.group_id)){
      const g = Object.assign({}, f, { members: [] });
      groups.set(f.group_id, g);
      out.push(g);
    }
    groups.get(f.group_id).members.push(f);
  });
  return out;
}

function newUuid(){
  if(typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = Math.floor(Math.random() * 256); });
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ============================================================
   المتابعة الجماعية: قائمة طلاب، إجراء واحد، مراجعة واحدة — وخط الأساس
   والنتيجة لكل طالب على حدة ("4 من 7 تحسّنوا"). كل عضو متابعة عادية
   مربوطة بـgroup_id، فتعمل معها القواعد وملف الطالب كما هي.
   ============================================================ */
let crmGroupDraft = null;

function openCrmGroupFollowupModal(key){
  const card = crmAttentionCache && crmAttentionCache.cards.find(c => c.key === key);
  if(!card || card.kind !== 'section') return;
  crmGroupDraft = { key, category: card.category, sectionId: card.sectionId, saving: false };
  const actionOptions = Object.keys(FOLLOWUP_ACTIONS).map(k => `<option value="${k}"${k === 'reteach' ? ' selected' : ''}>${FOLLOWUP_ACTIONS[k]}</option>`).join('');
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">👥 متابعة جماعية</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(crmSectionLabel(card.sectionId))} · تحصيل</div>
      <div class="crm-field-label">الطلاب</div>
      ${card.lowStudents.map(x => `<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;padding:3px 0;">
        <input type="checkbox" class="crm-group-member" value="${x.id}" checked> ${escapeHtml(attentionStudentName(x.id))} · ${x.pct}%</label>`).join('')}
      <label class="crm-field-label" style="margin-top:8px;">السبب</label>
      <input class="goal-input" id="crmGrpText" maxlength="500" value="تحت النصف في ${escapeHtml(GRADE_CATEGORY_LABELS[card.category])}" style="margin-bottom:8px;">
      <label class="crm-field-label">الإجراء</label>
      <select class="goal-input" id="crmGrpAction" style="margin-bottom:6px;">${actionOptions}</select>
      <input class="goal-input" id="crmGrpNote" maxlength="500" placeholder="ملاحظة على الإجراء (اختياري)" style="margin-bottom:8px;">
      <label class="crm-field-label">موعد المراجعة</label>
      <input type="date" class="goal-input" id="crmGrpReview" value="${defaultReviewDate(localIsoDate())}" min="${localIsoDate()}" style="margin-bottom:10px;">
      <button class="btn btn-primary" id="crmGrpSaveBtn" style="width:100%;justify-content:center;" onclick="saveCrmGroupFollowup()">فتح المتابعة الجماعية</button>
    </div>`, '440px');
}

async function saveCrmGroupFollowup(){
  const d = crmGroupDraft;
  if(!d || d.saving) return;
  const ids = [...document.querySelectorAll('.crm-group-member')].filter(c => c.checked).map(c => c.value);
  if(ids.length < 2){ showToast('اختر طالبين على الأقل (أو افتح متابعة فردية)', 'error'); return; }
  const reasonText = document.getElementById('crmGrpText').value.trim() || 'تحصيل';
  const actionType = document.getElementById('crmGrpAction').value;
  const note = document.getElementById('crmGrpNote').value.trim() || null;
  const reviewDate = document.getElementById('crmGrpReview').value;
  if(!reviewDate || reviewDate < localIsoDate()){ showToast('موعد المراجعة لا يكون تاريخًا مضى', 'error'); return; }
  d.saving = true;
  const btn = document.getElementById('crmGrpSaveBtn');
  if(btn) btn.disabled = true;
  try{
    const data = (crmAttentionCache && crmAttentionCache.data) || await loadAttentionData();
    const groupId = newUuid();
    /* خط الأساس يُجمَّد لكل طالب على حدة */
    const rows = ids.map(sid => ({
      teacher_id: currentUser.id, student_id: sid, section_id: d.sectionId, group_id: groupId,
      reason_type: 'grades', reason_text: reasonText, review_date: reviewDate,
      baseline: data ? gradeFollowupBaseline(data.gradeColumns || [], data.gradeScores || [], sid, d.category) : null
    }));
    const { data: created, error } = await sb.from('classroom_followups').insert(rows).select('id');
    if(error) throw error;
    const { error: aErr } = await sb.from('classroom_followup_actions').insert((created || []).map(f => ({
      followup_id: f.id, teacher_id: currentUser.id, action_type: actionType, note, action_date: localIsoDate()
    })));
    crmGroupDraft = null;
    closeFollowupModal();
    showToast(aErr ? 'فُتحت المتابعة الجماعية، لكن تعذّر حفظ الإجراء' : `فُتحت متابعة جماعية لـ${arabicCountPhrase(ids.length, CRM_STUDENT_COUNT_FORMS)} ✓`, aErr ? 'error' : 'ok');
    await refreshAttentionViews();
  } catch(e){
    showToast('تعذّر فتح المتابعة الجماعية: ' + (e.message || ''), 'error');
    d.saving = false;
    if(btn) btn.disabled = false;
  }
}

let crmGroupReview = null;

async function openCrmGroupReviewModal(groupId){
  const uid = currentUser.id;
  const { data: members, error } = await sb.from('classroom_followups').select('*')
    .eq('teacher_id', uid).eq('group_id', groupId).eq('status', 'open');
  if(error){ showToast('تعذّر تحميل المتابعة', 'error'); return; }
  if(!(members || []).length){ showToast('لا أعضاء مفتوحون في هذه المتابعة', 'ok'); await refreshAttentionViews(); return; }
  const { data: actions } = await sb.from('classroom_followup_actions').select('action_type, note, action_date')
    .eq('teacher_id', uid).eq('followup_id', members[0].id).order('action_date', { ascending: true });
  let g = { columns: [], scores: [] };
  try{ g = await loadStudentsGradeData(members.map(m => m.student_id)); } catch(e){}
  const hwBySection = new Map();
  for(const sid of [...new Set(members.filter(m => m.baseline && m.baseline.focus === 'homework' && m.section_id).map(m => m.section_id))]){
    try{ hwBySection.set(sid, await loadSectionHomework(sid, crmCurrentTerm())); } catch(e){}
  }
  const rows = members.map(f => {
    const result = f.reason_type !== 'grades' ? { sufficient: false }
      : (f.baseline && f.baseline.focus === 'homework' && hwBySection.has(f.section_id)) ? computeHomeworkFollowupResult(f, hwBySection.get(f.section_id), localIsoDate())
      : computeGradeFollowupResult(f, g.columns, g.scores);
    return { followup: f, result, suggested: suggestFollowupOutcome(f, result) };
  }).sort((a, b) => attentionStudentName(a.followup.student_id).localeCompare(attentionStudentName(b.followup.student_id), 'ar'));
  crmGroupReview = { groupId, rows, saving: false };
  const f0 = members[0];
  const suggestedAll = rows.filter(r => r.suggested);
  const outcomeOpts = sel => '<option value="">اختر</option>' + Object.keys(FOLLOWUP_OUTCOMES).map(k => `<option value="${k}"${k === sel ? ' selected' : ''}>${FOLLOWUP_OUTCOMES[k]}${k === sel ? ' (مقترحة)' : ''}</option>`).join('');
  const nextOptions = '<option value="">اختر</option>' + Object.keys(FOLLOWUP_NEXT_STEPS).map(k => `<option value="${k}">${FOLLOWUP_NEXT_STEPS[k]}</option>`).join('');
  const actionOptions = Object.keys(FOLLOWUP_ACTIONS).map(k => `<option value="${k}">${FOLLOWUP_ACTIONS[k]}</option>`).join('');
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">👥 مراجعة متابعة جماعية</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">${escapeHtml(f0.reason_text)} · ${arabicCountPhrase(rows.length, CRM_STUDENT_COUNT_FORMS)} · فُتحت ${escapeHtml(shortDateAr(localIsoDate(new Date(f0.created_at))))}</div>
      ${suggestedAll.length ? `<div class="crm-ba-box" style="margin-bottom:8px;"><b>مقترح من البيانات: ${escapeHtml(groupOutcomeSummary(suggestedAll.map(r => ({ outcome: r.suggested }))))}</b>${suggestedAll.length < rows.length ? `<div style="font-size:11px;color:var(--muted);">${rows.length - suggestedAll.length} بلا بيانات كافية بعد — قرارهم لك</div>` : ''}
        <div style="font-size:10.5px;color:var(--muted);margin-top:4px;">الأرقام تُظهر ما تغيّر بعد التدخل، لا أنه سبب التغيّر.</div></div>` : ''}
      ${rows.map((r, i) => {
        const base = r.followup.baseline || {};
        return `<div class="crm-group-row">
          <div><b>${escapeHtml(attentionStudentName(r.followup.student_id))}</b>
            <div class="crm-tl-meta">قبل ${base.pct !== undefined ? base.pct + '%' : '—'} ← بعد ${r.result.sufficient ? r.result.pct + '%' : 'لا بيانات كافية'}${gradeDelta(r.followup, r.result) !== null ? ` · <span class="${gradeDelta(r.followup, r.result) > 0 ? 'rv-up' : gradeDelta(r.followup, r.result) < 0 ? 'rv-down' : ''}">${gradeDeltaText(gradeDelta(r.followup, r.result))}</span>` : ''}</div></div>
          <select class="goal-input crm-group-outcome" data-index="${i}" onchange="onCrmGroupOutcomeChange()">${outcomeOpts(r.suggested)}</select>
        </div>`;
      }).join('')}
      <div class="crm-field-label" style="margin-top:8px;">الإجراء</div>
      ${(actions || []).map(a => `<div class="crm-tl-row"><span>${FOLLOWUP_ACTIONS[a.action_type] || ''}${a.note ? ' — ' + escapeHtml(a.note) : ''}</span><span class="crm-tl-meta">${a.action_date}</span></div>`).join('') || '<div class="crm-today-empty">لا إجراءات مسجلة.</div>'}
      <div id="crmGroupNextBox" style="display:none;margin-top:8px;">
        <label class="crm-field-label">لمن لم يتحسّن — ما القرار التالي؟</label>
        <select class="goal-input" id="crmGroupNext">${nextOptions}</select>
      </div>
      <button class="btn btn-primary" id="crmGroupCloseBtn" style="width:100%;justify-content:center;margin-top:10px;" onclick="closeCrmGroupFollowup()">إغلاق المتابعة الجماعية</button>
      <details style="margin-top:8px;"><summary style="font-size:12px;cursor:pointer;">إضافة إجراء أو تمديد الموعد للجميع</summary>
        <select class="goal-input" id="crmGrpRvAction" style="margin:8px 0 6px;">${actionOptions}</select>
        <input class="goal-input" id="crmGrpRvNote" maxlength="500" placeholder="ملاحظة (اختياري)" style="margin-bottom:6px;">
        <label class="crm-field-label">موعد المراجعة الجديد</label>
        <input type="date" class="goal-input" id="crmGrpRvDate" value="${defaultReviewDate(localIsoDate())}" min="${localIsoDate()}" style="margin-bottom:6px;">
        <button class="btn btn-outline crm-mini-btn" style="width:100%;justify-content:center;" onclick="extendCrmGroupFollowup()">حفظ الإجراء والتمديد</button>
      </details>
      <div class="rv-del-row"><button type="button" class="rv-del" onclick="deleteCrmGroupFollowup('${escapeHtml(groupId)}')">حذف المتابعة الجماعية</button></div>
    </div>`, '480px');
  onCrmGroupOutcomeChange();
}

function onCrmGroupOutcomeChange(){
  const any = [...document.querySelectorAll('.crm-group-outcome')].some(s => s.value === 'not_improved');
  const box = document.getElementById('crmGroupNextBox');
  if(box) box.style.display = any ? 'block' : 'none';
}

async function closeCrmGroupFollowup(){
  const rv = crmGroupReview;
  if(!rv || rv.saving) return;
  const outcomes = [...document.querySelectorAll('.crm-group-outcome')].map(s => s.value);
  if(outcomes.some(o => !o)){ showToast('اختر نتيجة كل طالب', 'error'); return; }
  const next = document.getElementById('crmGroupNext').value;
  if(outcomes.includes('not_improved') && !next){ showToast('اختر القرار التالي لمن لم يتحسّن', 'error'); return; }
  rv.saving = true;
  const btn = document.getElementById('crmGroupCloseBtn');
  if(btn) btn.disabled = true;
  const closedAt = new Date().toISOString();
  let failed = 0;
  for(let i = 0; i < rv.rows.length; i++){
    const r = rv.rows[i];
    const { error } = await sb.from('classroom_followups').update({
      status: 'closed', outcome: outcomes[i], next_step: outcomes[i] === 'not_improved' ? next : null,
      result: r.result || null, closed_at: closedAt
    }).eq('teacher_id', currentUser.id).eq('id', r.followup.id).eq('status', 'open');
    if(error) failed++;
  }
  crmGroupReview = null;
  closeFollowupModal();
  /* فشل جزئي: المغلق يبقى مغلقًا، وإعادة المراجعة تعرض المتبقين فقط */
  showToast(failed ? `تعذّر إغلاق ${failed} — أعد المراجعة لإكمالهم` : 'أُغلقت المتابعة الجماعية: ' + groupOutcomeSummary(outcomes.map(o => ({ outcome: o }))), failed ? 'error' : 'ok');
  await refreshAttentionViews();
  if(!failed && outcomes.includes('improved')) offerShahidFromFollowups(rv.rows.map(r => r.followup.id), rv.groupId);
  else if(next === 'escalate') showToast('للتصعيد: سجّل موقفًا رسميًا أو إحالة من ملف كل طالب', 'ok');
}

async function extendCrmGroupFollowup(){
  const rv = crmGroupReview;
  if(!rv || rv.saving) return;
  const reviewDate = document.getElementById('crmGrpRvDate').value;
  if(!reviewDate || reviewDate < localIsoDate()){ showToast('الموعد الجديد لا يكون تاريخًا مضى', 'error'); return; }
  rv.saving = true;
  const actionType = document.getElementById('crmGrpRvAction').value;
  const note = document.getElementById('crmGrpRvNote').value.trim() || null;
  const [{ error: aErr }, { error: uErr }] = await Promise.all([
    sb.from('classroom_followup_actions').insert(rv.rows.map(r => ({
      followup_id: r.followup.id, teacher_id: currentUser.id, action_type: actionType, note, action_date: localIsoDate()
    }))),
    sb.from('classroom_followups').update({ review_date: reviewDate })
      .eq('teacher_id', currentUser.id).eq('group_id', rv.groupId).eq('status', 'open')
  ]);
  if(aErr || uErr){ showToast('تعذّر الحفظ: ' + ((aErr || uErr).message || ''), 'error'); rv.saving = false; return; }
  crmGroupReview = null;
  closeFollowupModal();
  showToast('حُفظ الإجراء ومُدّد الموعد للجميع', 'ok');
  await refreshAttentionViews();
}

/* من الرئيسية: "إجراء عاجل" ← تبويب المتابعات مباشرة */
async function showClassroomFollowups(){
  await showClassroomManagement();
  switchCrmTab('followups');
}

/* ============================================================
   مسودة شاهد من متابعة انتهت بـ"تحسّن"
   ------------------------------------------------------------
   معبّأة مسبقًا بالمشكلة والتدخل والأرقام قبل/بعد. اسم الطالب لا يُدرج
   افتراضيًا ("طالب في 2/3") لأن الشاهد يطّلع عليه المقيّم والمسؤول —
   يظهر فقط باختيار المعلم. المعلم يراجع ويحفظ بنفسه (لا حفظ تلقائي).
   ============================================================ */
const FOLLOWUP_SHAHID_GOALS = {
  absence: 'تحسين انتظام الطالب في حضور الحصة', lateness: 'الحد من التأخر عن الحصة',
  exits: 'الحد من الخروج المتكرر من الحصة', behavior: 'تعديل السلوك داخل الحصة',
  grades: 'رفع مستوى التحصيل', other: 'متابعة الطالب وتحسين وضعه'
};

/* «جهد متابعة»: متابعة (أو مجموعة) أُغلقت ولم يتحسّن فيها أحد — تحسّن جزئي أو لم يتحسّن */
function followupIsEffort(followups){
  const list = followups || [];
  return list.length > 0 && !list.some(f => f.outcome === 'improved');
}
const FOLLOWUP_ACTION_COUNT_FORMS = { one: 'إجراءً واحدًا', two: 'إجراءين', few: '{n} إجراءات', many: '{n} إجراءً' };

function followupBeforeAfter(f){
  const base = f.baseline || {}, res = f.result || {};
  if(['absence', 'lateness', 'exits'].includes(f.reason_type)){
    const verb = { absence: 'غاب', lateness: 'تأخر', exits: 'استأذن' }[f.reason_type];
    return {
      before: base.of ? `${verb} ${base.count} من ${base.of} حصص` : null,
      after: res.sufficient ? `${verb} ${res.count} من ${res.of} حصص` : null
    };
  }
  if(f.reason_type === 'grades'){
    return {
      before: base.category ? gradeBeforeText(base).replace(' مما رُصد', '') : null,
      after: res.sufficient ? `${res.pct}%` : null
    };
  }
  if(f.reason_type === 'behavior'){
    return { before: base.incidents ? `${base.incidents} مواقف رسمية` : null, after: res.sufficient ? (res.recurred ? `تكررت ${res.recurred} مرة` : 'لم تتكرر المخالفة') : null };
  }
  return { before: null, after: null };
}

/* members: [{ followup, studentName }] — عضو واحد = فردية */
function buildFollowupShahidDraft(opts){
  const members = opts.members || [];
  const f0 = members[0].followup;
  const group = members.length > 1 || !!f0.group_id;
  const section = opts.sectionLabel || 'الشعبة';
  const opened = String(f0.created_at || '').slice(0, 10);
  const closed = String(f0.closed_at || '').slice(0, 10) || opts.todayIso || '';
  const who = group
    ? `${arabicCountPhrase(members.length, CRM_STUDENT_COUNT_FORMS)} في ${section}${opts.showNames ? ' (' + members.map(m => m.studentName).join('، ') + ')' : ''}`
    : (opts.showNames ? `${members[0].studentName} (${section})` : `طالب في ${section}`);

  const seen = new Set();
  const steps = (opts.actions || []).filter(a => {
    const k = a.action_type + '|' + (a.note || '') + '|' + a.action_date;
    if(seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map(a => `${FOLLOWUP_ACTIONS[a.action_type] || 'إجراء'}${a.note ? ' — ' + a.note : ''} (${shahidDateText(a.action_date, 'paren')})`);

  let quant;
  if(group){
    const lines = members.map((m, i) => {
      const ba = followupBeforeAfter(m.followup);
      const label = opts.showNames ? m.studentName : 'طالب ' + (i + 1);
      return `${label}: ${ba.before ? ba.before.replace(/^(أدائي|اختبارات) /, '') : '—'} ← ${ba.after || 'لا بيانات كافية'}`;
    });
    quant = groupOutcomeSummary(members.map(m => m.followup)) + '\n' + lines.join('\n');
  } else {
    const ba = followupBeforeAfter(f0);
    quant = ba.before || ba.after ? `قبل: ${ba.before || '—'} · بعد: ${ba.after || 'لا بيانات كافية'}` : 'القياس بحكم المعلم (لا مؤشر رقمي لهذا السبب).';
  }

  const firstAction = steps.length ? FOLLOWUP_ACTIONS[(opts.actions || [])[0].action_type] : null;
  /* متابعة لم يتحسّن فيها أحد = «جهد متابعة» (قرار المستخدم 2026-11-28): شاهد صادق يوثّق ما فُعل بلا ادّعاء نتيجة */
  const effort = followupIsEffort(members.map(m => m.followup));
  const outcomeLabel = FOLLOWUP_OUTCOMES[f0.outcome] || FOLLOWUP_OUTCOMES.not_improved;
  return {
    elementKey: f0.reason_type === 'grades' ? 'تحسين نتائج المتعلمين' : 'الإدارة الصفية',
    title: effort ? (group ? 'جهد متابعة جماعية: ' : 'جهد متابعة: ') + f0.reason_text : (group ? 'متابعة جماعية: ' : 'متابعة طالب: ') + f0.reason_text,
    classLabel: section,
    date: closed,
    description: `رصدتُ لدى ${who}: ${f0.reason_text}. فتحتُ متابعة في ${shahidDateText(opened)} وأغلقتها في ${shahidDateText(closed)}`
      + (effort && steps.length ? `، ونفّذتُ خلالها ${arabicCountPhrase(steps.length, FOLLOWUP_ACTION_COUNT_FORMS)}.` : '.'),
    goal: (group ? 'لمجموعة من الطلاب: ' : '') + (FOLLOWUP_SHAHID_GOALS[f0.reason_type] || FOLLOWUP_SHAHID_GOALS.other),
    steps,
    quant,
    qual: group ? 'النتيجة بحكم المعلم لكل طالب: ' + groupOutcomeSummary(members.map(m => m.followup)) : 'النتيجة بحكم المعلم: ' + (effort ? outcomeLabel : 'تحسّن') + '.',
    reflection: effort
      ? 'لم يتحقق التحسّن المطلوب بعد؛ هذا الشاهد يوثّق جهد المتابعة والتواصل.' + (firstAction ? ` سأستمر في "${firstAction}" وأراجع الخطة مع المعنيين.` : '')
      : 'الأرقام تُظهر تغيّرًا بعد التدخل ولا تثبت أنه سببه وحده.' + (firstAction ? ` سأستمر في "${firstAction}" مع الحالات المشابهة وأتابع أثره.` : '')
  };
}

/* نافذة العرض: إنشاء المسودة الآن أو لاحقًا، واختيار إظهار الاسم */
function offerShahidFromFollowups(followupIds, groupId){
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 6px;font-size:15px;color:var(--navy);">🟢 تحسّن بعد المتابعة — دليل أداء لك</h3>
      <p style="font-size:12px;color:var(--muted);line-height:1.8;margin:0 0 10px;">تُفتح مسودة شاهد معبّأة بالمشكلة والإجراء والأرقام قبل وبعد. تراجعها وتحفظها بنفسك.</p>
      <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin-bottom:12px;">
        <input type="checkbox" id="crmShahidShowNames"> إظهار ${groupId ? 'أسماء الطلاب' : 'اسم الطالب'} في الشاهد (يطّلع عليه المقيّم والمسؤول)</label>
      <button class="btn btn-primary" id="crmShahidDraftBtn" style="width:100%;justify-content:center;" onclick="openShahidDraftFromFollowups(${escapeHtml(JSON.stringify(followupIds))}, ${groupId ? `'${groupId}'` : 'null'})">فتح مسودة الشاهد</button>
    </div>`, '420px');
}

let crmShahidDraftBusy = false;
/* forceShowNames: اختيار «بالأسماء» من ورقة «أعمال تنتظر التوثيق» (app-51) — لا مربع اختيار هناك */
async function openShahidDraftFromFollowups(followupIds, groupId, forceShowNames){
  if(crmShahidDraftBusy) return;
  crmShahidDraftBusy = true;
  const showNames = forceShowNames === true || !!(document.getElementById('crmShahidShowNames') || {}).checked;
  const uid = currentUser.id;
  try{
    /* الجماعية: كل أعضائها المغلقين (لملخص "X من Y تحسّنوا")، لا المتحسّنين فقط */
    const q = sb.from('classroom_followups').select('*').eq('teacher_id', uid).eq('status', 'closed');
    const { data: fus, error } = groupId ? await q.eq('group_id', groupId) : await q.in('id', followupIds);
    if(error || !(fus || []).length){ showToast('تعذّر تحميل المتابعة', 'error'); return; }
    if(fus.some(f => f.shahid_id)){ showToast(SHAHID_DUP_MSG, 'error'); return; }
    const { data: actions } = await sb.from('classroom_followup_actions').select('action_type, note, action_date')
      .eq('teacher_id', uid).in('followup_id', fus.map(f => f.id)).order('action_date', { ascending: true });
    const draft = buildFollowupShahidDraft({
      members: fus.map(f => ({ followup: f, studentName: attentionStudentName(f.student_id) })),
      actions: actions || [],
      sectionLabel: fus[0].section_id ? crmSectionLabel(fus[0].section_id) : '',
      showNames, todayIso: localIsoDate()
    });
    closeCrmModal();
    startNewShahid();
    followupShahidContext = { followupIds: fus.map(f => f.id), groupId: fus[0].group_id || null };
    document.getElementById('mLesson').value = draft.title;
    document.getElementById('mClass').value = draft.classLabel;
    document.getElementById('mDate').value = draft.date;
    elementSelect.value = draft.elementKey;
    updateExample();
    fillShahidFields({ description: draft.description, goal: draft.goal, steps: draft.steps, quant: draft.quant, qual: draft.qual, reflection: draft.reflection });
    formDirty = true;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast('مسودة الشاهد جاهزة — راجعها ثم احفظ', 'ok');
  } catch(e){
    showToast('تعذّر إنشاء المسودة: ' + (e.message || ''), 'error');
  } finally {
    crmShahidDraftBusy = false;
  }
}

/* بعد حفظ الشاهد (من saveShahid): تُربط المتابعات به فتختفي بطاقة "إضافتها كشاهد" */
async function linkFollowupsToShahid(followupIds, shahidId){
  const { error } = await sb.from('classroom_followups').update({ shahid_id: shahidId })
    .eq('teacher_id', currentUser.id).in('id', followupIds);
  if(error) showToast('حُفظ الشاهد، لكن تعذّر ربطه بالمتابعة', 'error');
  invalidateAttention();
  refreshAttention();
}
