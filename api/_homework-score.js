/* ============================================================
   درجة عمود «واجبات» المحسوبة — لموصل الذكاء الاصطناعي (api/_mcp-write.js)
   ------------------------------------------------------------
   نسخة من حساب التطبيق نفسه (app-20: countedHomework/homeworkScoreFor، وapp-27: الفترات) لأن ملفات app/
   كود متصفح لا يُستورد هنا. أي تعديل هناك يُنقل هنا؛ واختبار «مطابق لحساب التطبيق» في
   tests/mcp-connector.test.js يقارن النتيجتين ويفشل لو اختلفتا.
   دوال صرفة: لا تقرأ قاعدة ولا تكتب.
   ============================================================ */

const HOMEWORK_CREDIT = { submitted: 1, late: 0.75, partial: 0.5 };
const PERIOD_COUNT_MAX = 3;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ONE_PERIOD = { n: 1, starts: [] };

/* «اليوم» عند المعلم لا على الخادم (UTC): الواجب يدخل الحساب بعد انقضاء موعده */
function riyadhToday(now){
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date());
}

function normalizePeriodCfg(raw){
  if(!raw || typeof raw !== 'object') return null;
  const n = Number(raw.n);
  if(!Number.isInteger(n) || n < 2 || n > PERIOD_COUNT_MAX) return null;
  const starts = (Array.isArray(raw.starts) ? raw.starts : []).filter(d => typeof d === 'string' && ISO_DATE_RE.test(d)).sort().slice(0, n - 1);
  return { n, starts, ended: raw.ended === true && starts.length === n - 1, live: raw.live === true };
}

/* إعداد فترات الواجبات من user_app_settings.features — ومعه الشكل القديم ("later" أو تاريخ = فترتان) */
function homeworkPeriodCfg(features, year, semester){
  const t = features && features.periods && features.periods[year + '|' + semester];
  if(t === 'later') return { n: 2, starts: [] };
  if(typeof t === 'string' && ISO_DATE_RE.test(t)) return { n: 2, starts: [t] };
  return (t && normalizePeriodCfg(t['kind:homework'])) || ONE_PERIOD;
}

/* كم فترة تُحسب: الجارية لا تدخل المعدّل حتى تنتهي (إلا الأولى، أو مع «احسب الفترة الجارية») */
function countedPeriods(cfg){
  const current = Math.min(cfg.n, cfg.starts.length + 1);
  if(cfg.n < 2 || cfg.live) return current;
  if(cfg.ended) return cfg.n;
  return current === 1 ? 1 : current - 1;
}

function homeworkPeriod(h, cfg){
  const current = Math.min(cfg.n, cfg.starts.length + 1);
  const g = Number(h.grade_period);
  const p = Number.isInteger(g) && g >= 1 && g <= PERIOD_COUNT_MAX ? g : 1 + cfg.starts.filter(d => h.due_date && d <= h.due_date).length;
  return Math.max(1, Math.min(p, current));
}

/* homeworks: واجبات الشعبة في الفصل نفسه. statusRows: كل حالات تسليمها (لكل الطلاب: بدء رصد الواجب يُدخله الحساب).
   يرجع الدرجة، أو null إن لم يكن هناك واجب محسوب. */
function homeworkColumnScore({ homeworks, statusRows, studentId, max, cfg, today }){
  const started = new Set(statusRows.map(r => r.homework_id));
  const mine = new Map(statusRows.filter(r => r.student_id === studentId).map(r => [r.homework_id, r.status]));
  const counted = homeworks.filter(h => h.due_date < today || started.has(h.id));
  const perPeriod = [];
  for(let p = 1; p <= countedPeriods(cfg); p++){
    const list = counted.filter(h => homeworkPeriod(h, cfg) === p);
    if(!list.length) continue;
    const sum = list.reduce((s, h) => s + (HOMEWORK_CREDIT[mine.get(h.id)] || 0), 0);
    perPeriod.push(Math.round(100 * (sum / list.length) * Number(max)) / 100);
  }
  if(!perPeriod.length) return null;
  return Math.round(100 * perPeriod.reduce((a, b) => a + b, 0) / perPeriod.length) / 100;
}

module.exports = { homeworkColumnScore, homeworkPeriodCfg, riyadhToday };
