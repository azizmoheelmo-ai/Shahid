/* ============================================
   مؤشر تقدّم التوثيق (شاشة الشواهد) — الإصدار 4.04
   سطر واحد داخل ملخص الشواهد: «وثّقت X من Y من مستهدف خطتك» بدورة الأداء الحالية،
   ويتلوّن بلون التنبيه حين يقلّ ما وُثّق عن المتوقع لهذا الوقت من الدورة.
   - المستهدف من performance_goals (مجموع target_count لكل عنصر)، والموثّق من myRecords
     (المحمّلة أصلًا لنفس المالك) بسنة الدورة الحالية فقط.
   - الموثّق يُحسب لكل عنصر بسقف مستهدفه: زيادة عنصر لا تُخفي نقص عنصر آخر.
   - الوتيرة خطية من 1 أغسطس (بداية الدورة، كما getCycleYear) إلى 30 يونيو (نهايتها).
   ============================================ */

/* دالة صرفة: لا DOM ولا شبكة — مختبرة بـtests/doc-progress.test.js */
function computeDocProgress(targets, records, cycleYear, now){
  const t = targets || {};
  const keys = Object.keys(t).filter(k => (Number(t[k]) || 0) > 0);
  const target = keys.reduce((s, k) => s + (Number(t[k]) || 0), 0);
  if(!target) return { target: 0, done: 0, expected: 0, behind: 0 };

  const counts = {};
  (records || []).forEach(r => {
    if(!r || r.cycle_year !== cycleYear) return;
    counts[r.element_key] = (counts[r.element_key] || 0) + 1;
  });
  const done = keys.reduce((s, k) => s + Math.min(counts[k] || 0, Number(t[k]) || 0), 0);

  const startYear = parseInt(String(cycleYear || '').split('/')[0], 10);
  let frac = 0;
  if(startYear){
    const start = new Date(startYear, 7, 1).getTime();      /* 1 أغسطس */
    const end = new Date(startYear + 1, 5, 30).getTime();   /* 30 يونيو */
    const n = (now ? new Date(now) : new Date()).getTime();
    frac = Math.min(1, Math.max(0, (n - start) / (end - start)));
  }
  const expected = Math.floor(target * frac);
  /* هامش شاهد واحد: لا نُنبّه على فرق شاهد واحد فقط */
  const gap = expected - done;
  const behind = gap >= 2 ? gap : 0;
  return { target, done, expected, behind };
}

/* نص السطر (HTML) — أرقام فقط، فلا نص من المستخدم داخله */
function docProgressLineHtml(p){
  if(!p) return '';
  if(!p.target){
    return `<button type="button" class="sh-prog" onclick="showPlan()">لم تحدّد مستهدفًا في خطتك بعد — حدّده ‹</button>`;
  }
  const pct = Math.round(100 * p.done / p.target);
  const base = `وثّقت <b>${p.done}</b> من <b>${p.target}</b> من مستهدف خطتك (${pct}%)`;
  if(p.done >= p.target){
    return `<button type="button" class="sh-prog is-ok" onclick="showPlan()">${base} — اكتمل ✓</button>`;
  }
  if(p.behind){
    const n = p.behind;
    const word = n <= 10 ? 'شواهد' : 'شاهدًا';
    return `<button type="button" class="sh-prog is-behind" onclick="showPlan()">${base} — متأخر بـ${n} ${word} عن وتيرتك ‹</button>`;
  }
  return `<button type="button" class="sh-prog" onclick="showPlan()">${base} — على الوتيرة ‹</button>`;
}

/* المستهدفات بعد آخر تحميل، موسومة بمالكها وسنتها (لا تُعرض لحساب آخر) */
let docProgressTargets = null; /* { owner, year, targets: { element_key: n } } */
let docProgressSeq = 0;

function currentDocProgressHtml(){
  const c = docProgressTargets;
  if(!c || !currentUser || c.owner !== currentUser.id || c.year !== getCycleYear()) return '';
  if(myRecordsOwner !== currentUser.id) return ''; /* القائمة المعروضة ليست لهذا الحساب بعد */
  return docProgressLineHtml(computeDocProgress(c.targets, myRecords, c.year));
}

/* يعيد رسم السطر في مكانه فقط (لا يعيد رسم القائمة، فلا تنطوي المجموعات المفتوحة) */
function paintDocProgress(){
  const slot = document.getElementById('docProgressSlot');
  if(slot) slot.innerHTML = currentDocProgressHtml();
}

/* يُستدعى من showList بالخلفية: يقرأ مستهدفات المعلم الحالي للدورة الحالية فقط */
async function refreshDocProgress(){
  if(!currentUser) return;
  const uid = currentUser.id;
  const y = getCycleYear();
  const seq = ++docProgressSeq;
  /* فلترة صريحة بالمالك: performance_goals لها سياسة «المسؤول يشوف الكل» (CLAUDE.md بند 1) */
  const { data, error } = await sb.from('performance_goals')
    .select('element_key, target_count')
    .eq('user_id', uid)
    .eq('cycle_year', y);
  if(seq !== docProgressSeq || !currentUser || currentUser.id !== uid) return; /* ردّ قديم أو تغيّر الحساب */
  if(error) return; /* يبقى آخر سطر معروض (أو لا سطر) بدل رقم صفري خاطئ */
  const targets = {};
  (data || []).forEach(g => {
    if(!g || !g.element_key) return;
    targets[g.element_key] = (targets[g.element_key] || 0) + (Number(g.target_count) || 0);
  });
  docProgressTargets = { owner: uid, year: y, targets };
  paintDocProgress();
}
