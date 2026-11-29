/* ============================================================
   رابط الاطلاع على الشواهد: /p/<رمز>  (app-52 ينشئه، وهذه الصفحة تعرضه)
   ------------------------------------------------------------
   صفحة قراءة فقط يرسلها المعلم لمديره أو مشرفه: شواهد دورة أداء واحدة مرتبة بعناصر الأداء.
   - الرمز وحده هو الصلاحية (كروابط التقرير والاستبانة والمؤشرات): عشوائي ≈70 بت، مدة حتى 120 يومًا، ويُلغى بحذفه.
   - الرمز الخاطئ والمنتهي والملغى وحساب المعلم المعطَّل: الرد نفسه تمامًا (لا يُكشف السبب)، ومحدِّد محاولات فاشلة.
   - مفتاح service_role يتجاوز RLS، فالقراءة مقيَّدة صراحةً: سجل الرابط بالرمز، ثم شواهد صاحبه (user_id) لدورته فقط.
   - كل نص مهرَّب؛ الصور تُقبل من حاوية shawahid-photos لمشروعنا فقط (وغيرها يُهمل)، والمستندات روابط لنفس الحاوية.
   - بلا سكربتات ولا تخزين مؤقت ولا فهرسة ولا Referer (فلا يتسرّب الرمز لطلبات الصور)، وCSP بـnonce للتنسيق وحده.
   - تطوير التصفّح (2026-11-29): رسالة المعلم أعلى الصفحة، «أبرز الأثر»، فهرس مضغوط، صور كبيرة تكبر بلمسة (بـ:target)،
     ووضع «كل الشواهد بصفحة واحدة» (#all)، وبطاقة معاينة واتساب (og)، وعدّاد فتح يراه المعلم (portfolio_share_viewed).
   - العدّاد: فتح GET ناجح فقط — لا HEAD ولا معاينة روابط (واتساب وأمثاله تجلب الصفحة لترسم البطاقة) — وفشله لا يمنع العرض.
   متغيرات البيئة: SUPABASE_URL وSUPABASE_SERVICE_ROLE_KEY (نفس api/s.js).
   ============================================================ */

const nodeCrypto = require('crypto');
const survey = require('./s.js');
const { createFailureLimiter, clientIp, escapeHtml, BUSY_TITLE, BUSY_MSG } = survey;

const CODE_RE = /^[a-z2-9]{14,32}$/;
const MAX_ROWS = 500;
const GONE_TITLE = 'الرابط غير متاح';
const GONE_MSG = 'هذا الرابط غير صالح أو انتهت مدته أو ألغاه صاحبه.';
const COLS = 'id, user_id, element_key, element_label, lesson_title, lesson_date, class_name, description, goal, steps, quant_impact, qual_impact, '
  + 'reflection, photo_urls, ref_number, source_type, source_note, teacher_name, school, subject, cycle_year, created_at';
/* مطابقة لـSHAHID_SOURCE_LABELS بـapp-51 (اختبار يتحقق) */
const SOURCE_LABELS = Object.freeze({
  lesson_plan: 'خطة درس في التطبيق',
  program_session: 'برنامج نشاط في التطبيق',
  task: 'مهمة أدائية مرصودة في التطبيق',
  followup: 'متابعة طالب في التطبيق',
  survey: 'استبانة رضا في التطبيق',
  lessons_month: 'رصد الحصص في التطبيق',
  test_analysis: 'تحليل نتائج اختبار في التطبيق',
  rubric_test: 'اختبار بسلّم تقدير في التطبيق'
});

const defaultLimiter = createFailureLimiter();

/* مطابقة لـSTANDALONE_ROLES وcomputeEffectiveElements بـapp-01 (اختبار يتحقق): عناصر حساب بحسب دوره/تكليفه */
const STANDALONE_ROLES = ['vice_principal', 'school_principal', 'student_counselor', 'lab_technician'];
function computeEffectiveElements(rawElements, forDutyType){
  const duty = forDutyType || 'none';
  if(STANDALONE_ROLES.includes(duty)){
    return (rawElements || []).filter(el => el.required_duty_type === duty);
  }
  const hasDuty = duty !== 'none';
  return (rawElements || [])
    .filter(el => !STANDALONE_ROLES.includes(el.required_duty_type) && (!el.required_duty_type || el.required_duty_type === duty))
    .map(el => {
      const w = (hasDuty && el.weight_with_duty != null) ? el.weight_with_duty : el.weight;
      return Object.assign({}, el, { weight: w });
    });
}

/* نفس getCycleYear بالتطبيق (app-04): الدورة تبدأ أغسطس */
function cycleYearOf(iso){
  const d = new Date(iso);
  if(isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  return m >= 8 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
}

/* بادئة الصور المسموحة: حاوية shawahid-photos العامة لمشروعنا وحده */
function photoPrefix(supabaseUrl){
  return String(supabaseUrl || '').replace(/\/+$/, '') + '/storage/v1/object/public/shawahid-photos/';
}
function safeFileUrl(u, prefix){
  if(typeof u !== 'string' || !prefix || !u.startsWith(prefix)) return null;
  const rest = u.slice(prefix.length);
  /* بلا % (مسارات رفع التطبيق لا تحويها): «%2e%2e» يفكّه المتصفح إلى «..» فيخرج من الحاوية */
  if(!/^[A-Za-z0-9._\/-]+$/.test(rest) || rest.includes('..') || rest.includes('//')) return null;
  /* تحقق ثانٍ بعد تطبيع المتصفح نفسه: المسار يبقى داخل الحاوية */
  try{
    const a = new URL(u), b = new URL(prefix);
    if(a.origin !== b.origin || !a.pathname.startsWith(b.pathname) || a.search || a.hash) return null;
  } catch(e){ return null; }
  return u;
}
function isImagePath(u){ return /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(u.split('?')[0]); }

function isMissingColumn(e){
  const m = String((e && e.message) || '');
  return String(e && e.code) === '42703' || /column .* does not exist|could not find the .* column/i.test(m);
}

/* معاينات الروابط (تجلب الصفحة لترسم البطاقة، لا يراها إنسان): لا تُحسب فتحًا */
const PREVIEW_BOT_RE = /whatsapp|facebookexternalhit|facebot|telegrambot|twitterbot|slackbot|linkedinbot|discordbot|skypeuripreview|googlebot|bingbot|applebot|embedly|preview/i;
function isPreviewBot(ua){ return PREVIEW_BOT_RE.test(String(ua || '')); }

/* يرجع { ok: true, share, rows, elements } أو { ok: false }؛ لا يميّز بين الخاطئ والمنتهي والملغى والمعطَّل. يرمي عند فشل القاعدة. */
async function resolvePortfolio(code, supabase, now){
  if(typeof code !== 'string' || !CODE_RE.test(code)) return { ok: false };
  const q = cols => supabase.from('portfolio_shares').select(cols).eq('code', code).maybeSingle();
  let s = await q('teacher_id, cycle_year, expires_at, label, note');
  /* قاعدة لم يُشغَّل فيها تحديث «الرسالة» بعد: الرابط يعمل بلا رسالة بدل أن يتعطّل */
  if(s.error && isMissingColumn(s.error)) s = await q('teacher_id, cycle_year, expires_at, label');
  if(s.error) throw s.error;
  const share = s.data;
  if(!share || !share.teacher_id || !share.cycle_year) return { ok: false };
  if(!(new Date(share.expires_at).getTime() > (now || Date.now()))) return { ok: false };
  const p = await supabase.from('profiles').select('disabled, duty_type').eq('id', share.teacher_id).maybeSingle();
  if(p.error) throw p.error;
  if(p.data && p.data.disabled) return { ok: false };
  const [inYear, noYear, els] = await Promise.all([
    /* الأحدث أولًا، وصف زائد (MAX_ROWS + 1) لنعرف إن قُصّت القائمة فنقول ذلك بالصفحة */
    supabase.from('shawahid').select(COLS).eq('user_id', share.teacher_id).eq('cycle_year', share.cycle_year)
      .order('lesson_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(MAX_ROWS + 1),
    /* شواهد قديمة بلا دورة مخزّنة: تُحسب دورتها من تاريخها كما يفعل التطبيق */
    supabase.from('shawahid').select(COLS).eq('user_id', share.teacher_id).is('cycle_year', null)
      .order('created_at', { ascending: false }).limit(MAX_ROWS + 1),
    supabase.from('performance_elements').select('key, label, sort_order, weight, weight_with_duty, required_duty_type').order('sort_order', { ascending: true })
  ]);
  if(inYear.error) throw inYear.error;
  if(noYear.error) throw noYear.error;
  const dateKey = r => String(r.lesson_date || r.created_at || '');
  const rows = (inYear.data || []).concat((noYear.data || []).filter(r => cycleYearOf(r.lesson_date || r.created_at) === share.cycle_year))
    .filter(r => r && r.user_id === share.teacher_id) /* دفاع إضافي: لا صف لغير صاحب الرابط مهما حدث بالاستعلام */
    .sort((a, b) => dateKey(b).localeCompare(dateKey(a)));
  /* عناصر المعلم وحده بأوزانها (نفس computeEffectiveElements بالتطبيق — الجدول يجمع عناصر كل الأدوار) */
  const elements = els.error ? [] : computeEffectiveElements(els.data || [], (p.data && p.data.duty_type) || 'none');
  return { ok: true, share, rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS, elements };
}

const CSS = ':root{--navy:#1B3245;--navy2:#24465F;--gold:#A9852E;--gold-text:#876A25;--paper:#F4F1EA;--card:#fff;--line:#E4DDCF;--ink:#232323;--muted:#6B6659;'
  + '--ok:#2F6B4F;--ok-bg:#E7F0EA;--divider:#F0EBE1;--icon-bg:#F1ECDF;--body:#4A4539;--warn:#A3402F;--warn-bg:#FBE9E5}'
  + '*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;line-height:1.8}'
  + 'main{max-width:760px;margin:0 auto;padding:0 0 40px}.wrap{padding:0 14px}'
  /* الغلاف */
  + '.top{background:linear-gradient(160deg,var(--navy) 0%,var(--navy2) 100%);color:#fff;padding:20px 18px 54px;border-radius:0 0 26px 26px}'
  + '.brand{display:flex;align-items:center;gap:10px;margin-bottom:14px}.brand img{height:42px;width:auto;background:#fff;border-radius:10px;padding:4px 6px}'
  + '.brand span{font-size:.78rem;color:#B9C8D5;line-height:1.5}'
  + '.top h1{margin:0;font-size:1.35rem;line-height:1.45;overflow-wrap:anywhere}.top .who{margin:4px 0 0;color:#D6E0E8;font-size:.9rem}'
  + '.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.tags span{font-size:.74rem;font-weight:700;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18);border-radius:99px;padding:3px 10px}'
  + '.tags span.ok{background:#DDEFE4;color:#1F5A3E;border-color:#DDEFE4}'
  + '.stat{margin:-38px 0 14px;background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:0 8px 22px rgba(27,50,69,.10);padding:14px 6px;display:grid;grid-template-columns:repeat(3,1fr);text-align:center}'
  + '.stat div+div{border-inline-start:1px solid var(--divider)}.stat b{display:block;font-size:1.3rem;color:var(--navy);line-height:1.3}.stat small{font-size:.74rem;color:var(--muted);font-weight:600}.stat .g b{color:var(--ok)}.stat b.d{font-size:1.05rem;line-height:1.65}'
  + '.note{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 14px;font-size:.85rem;color:var(--muted);margin-bottom:12px}'
  /* الفهرس */
  + '.idx-h{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin:6px 4px 8px}.idx-h b{color:var(--navy);font-size:1rem}.idx-h small{color:var(--muted);font-size:.78rem}'
  + '.idx{background:var(--card);border:1px solid var(--line);border-radius:18px;overflow:hidden}'
  /* فهرس مضغوط (2026-11-29): سطر لكل عنصر بعدد شواهده، فتظهر العناصر كلها بشاشة تقريبًا */
  + '.it{display:grid;grid-template-columns:28px 1fr auto;gap:10px;align-items:center;padding:9px 12px;text-decoration:none;border-bottom:1px solid var(--divider)}.it:last-child{border-bottom:0}'
  + '.n{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:.76rem;background:#EEF2F5;color:var(--navy)}'
  + '.t{min-width:0;color:var(--navy);font-weight:700;font-size:.86rem;line-height:1.45;overflow-wrap:anywhere}'
  + '.pill{display:inline-block;font-size:.74rem;font-weight:800;border-radius:99px;padding:2px 10px;background:var(--ok-bg);color:var(--ok);white-space:nowrap}'
  + '.it.z .n,.it.z .pill{background:var(--warn-bg);color:var(--warn)}.it.z .t{color:var(--warn)}'
  + '.acts{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.acts a{text-align:center;text-decoration:none;font-weight:800;font-size:.86rem;border-radius:14px;padding:11px 6px;line-height:1.4}'
  + '.acts .a1{background:var(--navy);color:#fff}.acts .a2{background:var(--card);color:var(--navy);border:1px solid var(--line)}'
  /* رسالة المعلم وأبرز الأثر */
  + '.msg{background:#FFFBF1;border:1px solid #EADFC3;border-radius:16px;padding:12px 14px;margin-bottom:12px}.msg b{display:block;font-size:.76rem;color:var(--gold-text)}'
  + '.msg p{margin:2px 0 0;font-size:.92rem;color:#4A3F22;white-space:pre-line;overflow-wrap:anywhere}'
  + '.hlt{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:12px 12px 4px;margin-bottom:14px}.hlt>b{display:block;color:var(--navy);font-size:.95rem;margin:0 2px 4px}'
  + '.hi{display:block;text-decoration:none;border-top:1px solid var(--divider);padding:8px 2px}.hlt>b+.hi{border-top:0}'
  + '.hi strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--ok);font-size:.9rem;line-height:1.5;overflow-wrap:anywhere}'
  + '.hi small{display:block;color:var(--muted);font-size:.74rem;line-height:1.5;overflow-wrap:anywhere}'
  /* أقسام العناصر: رأس وشريط ثابتان داخل القسم (بلا سكربت) */
  + '.sec{display:none;position:relative;margin-top:6px;scroll-margin-top:0}.sec:target{display:block}main:has(.sec:target) .home{display:none}.sb{position:relative}'
  + '.sh{position:sticky;top:0;z-index:3;background:var(--paper);padding:8px 0 6px}'
  + '.sh-in{display:flex;align-items:center;gap:10px;background:var(--navy);color:#fff;border-radius:14px;padding:10px 12px;box-shadow:0 6px 14px rgba(27,50,69,.18)}'
  + '.sh-in .n{background:#fff;color:var(--navy);width:40px;height:40px;font-size:.76rem;flex:none}'
  + '.sh-in h2{margin:0;font-size:.95rem;line-height:1.45;color:#fff;overflow-wrap:anywhere}.sh-in small{font-size:.74rem;color:#C9D4DE}.sh-t{min-width:0;flex:1}'
  + '.hl{flex:none;font-size:.72rem;font-weight:800;color:#fff;background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.25);border-radius:99px;padding:4px 11px;text-decoration:none;white-space:nowrap}'
  + '.hint{margin:2px 4px 8px;font-size:.76rem;color:var(--muted)}'
  + '.sec.z .sh-in{background:var(--warn)}.sec.z .sh-in small{color:#F6D9D2}'
  + '.empty-sec{background:var(--card);border:1.5px dashed #E2B9AF;border-radius:16px;padding:16px;text-align:center;color:var(--warn);font-weight:700;font-size:.9rem}'
  + '.empty-sec small{display:block;color:#8A8270;font-weight:500;font-size:.78rem}'
  + '.fn{position:sticky;bottom:10px;z-index:3;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:6px;background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 8px 20px rgba(27,50,69,.14);padding:6px;margin-top:10px}'
  + '.fn a{text-decoration:none;font-size:.8rem;font-weight:800;color:var(--navy);padding:8px 10px;border-radius:12px;line-height:1.35;display:block;min-width:0}'
  + '.fn a.nx{background:var(--navy);color:#fff;text-align:left}.fn a.pv{text-align:right}'
  + '.fn a small{display:block;font-size:.66rem;font-weight:600;opacity:.78;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
  + '.fn .mid{white-space:nowrap;font-size:.74rem;color:var(--muted);font-weight:800;text-align:center;padding:0 4px}'
  /* بطاقة الشاهد */
  + '.card{background:var(--card);border:1px solid var(--line);border-radius:16px;margin-bottom:10px;overflow:hidden;scroll-margin-top:96px}'
  + '.cs{list-style:none;cursor:pointer;display:grid;grid-template-columns:58px 1fr auto;gap:10px;align-items:center;padding:10px 12px}.cs::-webkit-details-marker{display:none}'
  + '.th{width:58px;height:50px;border-radius:10px;object-fit:cover;border:1px solid var(--line);background:var(--icon-bg)}'
  + '.th.none{display:grid;place-items:center}.th.none svg{width:24px;height:24px;fill:none;stroke:var(--gold);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}'
  + '.cm{min-width:0;display:flex;flex-direction:column}.cs h3{font-size:.93rem;line-height:1.5}.cs .meta{font-size:.74rem;line-height:1.5}'
  + '.imp{font-size:.78rem;color:var(--ok);font-weight:700;line-height:1.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
  + '.cn{display:flex;flex-direction:column;align-items:center;gap:4px}.cn b{font-size:.68rem;color:var(--gold-text);background:var(--icon-bg);border-radius:6px;padding:0 6px;white-space:nowrap}'
  + '.cn i{font-style:normal;color:var(--muted);font-size:1.1rem;line-height:1;transition:transform .2s}details[open] .cn i{transform:rotate(-90deg)}'
  + 'details[open]>.cs{background:#FBF9F4;border-bottom:1px solid var(--divider)}.cb{padding:4px 14px 12px}'
  + '.ibox{border-radius:12px;padding:9px 12px;margin:8px 0 4px}.ibox small{display:block;font-size:.74rem;font-weight:800}'
  + '.ibox div{font-size:.92rem;white-space:pre-line;line-height:1.75;overflow-wrap:anywhere}'
  + '.ibox.iq{background:var(--ok-bg);border:1px solid #CFE2D6}.ibox.iq small{color:var(--ok)}.ibox.iq div{color:#1F4A36}'
  + '.ibox.in{background:#FBF6EA;border:1px solid #EADFC3}.ibox.in small{color:var(--gold-text)}.ibox.in div{color:#5A4A22}'
  + '.card h3{margin:0;font-size:1rem;color:var(--navy);overflow-wrap:anywhere}.meta{font-size:.8rem;color:var(--muted)}'
  + '.src{display:inline-block;font-size:.78rem;color:var(--ok);background:var(--ok-bg);border-radius:999px;padding:1px 10px;margin:4px 0}'
  + '.f{margin-top:8px}.f small{display:block;font-size:.75rem;font-weight:700;color:var(--gold-text)}.f div,.f ol{font-size:.92rem;color:var(--body);white-space:pre-line;overflow-wrap:anywhere}'
  + '.f ol{margin:0;padding-inline-start:20px;white-space:normal}'
  /* الصور: شريط كبير بعد الأثر يُسحب، وكل صورة تكبر بلمسة (نافذة :target بلا سكربت) وتعود لشاهدها */
  + '.thw{position:relative;display:block}.pc{position:absolute;bottom:3px;right:3px;background:rgba(0,0,0,.6);color:#fff;font-size:.62rem;font-weight:800;border-radius:6px;padding:0 5px;line-height:1.6}'
  + '.gal{display:flex;gap:8px;overflow-x:auto;margin:10px -14px 4px;padding:0 14px 4px;scroll-snap-type:x mandatory}.gal a{flex:none;scroll-snap-align:start;position:relative;display:block}'
  + '.gal img{width:230px;height:170px;object-fit:cover;border-radius:12px;border:1px solid var(--line);display:block;background:var(--paper)}.gal a:only-child img{width:100%;max-width:100%}.gal a:only-child{flex:1}'
  + '.gal a::after{content:"تكبير";position:absolute;bottom:6px;left:6px;background:rgba(0,0,0,.55);color:#fff;border-radius:8px;font-size:.7rem;font-weight:700;padding:0 8px}'
  + '.lb{display:none;position:fixed;inset:0;z-index:50;background:rgba(10,18,26,.94);align-items:center;justify-content:center;flex-direction:column;padding:56px 12px 16px}.lb:target{display:flex}'
  + '.lb img{max-width:100%;max-height:74vh;border-radius:10px;object-fit:contain}'
  + '.lb .bar{position:absolute;top:12px;inset-inline:12px;display:flex;justify-content:space-between;align-items:center;color:#fff;font-weight:800;font-size:.85rem}'
  + '.lb a{color:#fff;text-decoration:none;font-weight:700;font-size:.85rem;border-radius:99px}.lb .bar a{background:rgba(255,255,255,.15);padding:6px 14px}'
  + '.lb .nv{display:flex;gap:10px;margin-top:14px}.lb .nv a{border:1px solid rgba(255,255,255,.3);padding:7px 16px}'
  + '.sec:has(:target){display:block}main:has(.sec :target) .home{display:none}'
  /* كل الشواهد بصفحة واحدة (#all): الأقسام كلها والبطاقات مفتوحة، بلا شريط التنقّل */
  + '.allbar{display:none}main:has(#all:target) .sec{display:block}main:has(#all:target) .home,main:has(#all:target) .fn,main:has(#all:target) .hint{display:none}'
  + 'main:has(#all:target) .allbar{display:flex;position:sticky;top:0;z-index:5;justify-content:space-between;align-items:center;gap:8px;background:var(--navy);color:#fff;padding:10px 14px;font-weight:800;font-size:.86rem}'
  + '.allbar a{color:#fff;text-decoration:none;background:rgba(255,255,255,.15);border-radius:99px;padding:4px 12px;font-size:.78rem;white-space:nowrap}'
  + 'main:has(#all:target) .sh{position:static}main:has(#all:target) .hl{display:none}'
  + 'main:has(#all:target) details>.cb{display:block}main:has(#all:target) details::details-content{content-visibility:visible;display:block;height:auto}'
  + '.doc{display:inline-block;margin-top:6px;font-size:.85rem;color:var(--navy)}'
  + '.foot{margin-top:24px;text-align:center;font-size:.78rem;color:var(--muted)}'
  + '.center{text-align:center;padding:15vh 16px 0}.center h1{color:var(--navy)}'
  /* الطباعة/PDF: بلا عناصر ثابتة ولا أزرار تنقّل، وكل عنصر من صفحة جديدة */
  + '@media print{body{background:#fff}html{scroll-behavior:auto}.top{border-radius:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
  + '.home,.sec{display:block!important}.sh,.fn{position:static}.fn,.acts,.allbar,.lb,.hl,.hint,.cn i,.gal a::after{display:none!important}'
  + '.gal{flex-wrap:wrap;overflow:visible;margin:8px 0 0;padding:0}.gal img,.gal a:only-child img{width:150px;height:112px}.gal a:only-child{flex:none}.sh{padding-top:0}.sec{break-before:page}.card,.stat,.idx,.sh{break-inside:avoid}'
  + 'details>.cb{display:block}details::details-content{content-visibility:visible;display:block;height:auto}'
  + '.sh-in,.it .n,.mini i,.ibox{-webkit-print-color-adjust:exact;print-color-adjust:exact}}';

/* og: بطاقة معاينة واتساب وأمثاله (عنوان ووصف وشعار) — الصورة برابط كامل من الموقع نفسه */
function head(title, nonce, og){
  const ogTags = og ? `<meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(og.title)}">`
    + `<meta property="og:description" content="${escapeHtml(og.description)}">`
    + (og.image ? `<meta property="og:image" content="${escapeHtml(og.image)}">` : '') : '';
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">' + ogTags
    + `<title>${escapeHtml(title)}</title><style nonce="${escapeHtml(nonce)}">${CSS}</style></head>`;
}

/* أصل الموقع من ترويسة Host (للرابط الكامل لصورة المعاينة)؛ قيمة غير مألوفة = بلا صورة */
function siteOrigin(req){
  const h = String((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim().toLowerCase();
  if(!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(h)) return '';
  return (/^(localhost|127\.0\.0\.1)(:|$)/.test(h) ? 'http://' : 'https://') + h;
}

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
/* «13 نوفمبر» — بلا «13/11» الذي يُقرأ كسرًا بجانب «9/11 عنصرًا» */
function dayMonth(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m && AR_MONTHS[Number(m[2]) - 1] ? Number(m[3]) + ' ' + AR_MONTHS[Number(m[2]) - 1] : '';
}

function buildMessagePage(title, message, nonce){
  return head(title, nonce) + `<body><main class="center"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`;
}

function dateText(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

/* «24/11/2026م (14/6/1448هـ)» — مثل shahidDateText بالتطبيق؛ بيئة بلا تقويم أم القرى = الميلادي وحده */
function dualDate(iso, gregOnly){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if(!m) return '';
  const g = Number(m[3]) + '/' + Number(m[2]) + '/' + m[1];
  if(gregOnly) return g;
  try{
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' })
      .formatToParts(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)));
    const get = t => Number((parts.find(x => x.type === t) || {}).value);
    const d = get('day'), mo = get('month'), y = get('year');
    return d && mo && y > 1300 ? `${g}م (${d}/${mo}/${y}هـ)` : g;
  } catch(e){ return g; }
}

/* «شاهد واحد/شاهدان/3 شواهد/11 شاهدًا» */
function countShawahid(n){
  return n === 1 ? 'شاهد واحد' : n === 2 ? 'شاهدان' : (n >= 3 && n <= 10 ? n + ' شواهد' : n + ' شاهدًا');
}

function field(label, text){
  return typeof text === 'string' && text.trim() ? `<div class="f"><small>${escapeHtml(label)}</small><div>${escapeHtml(text.trim())}</div></div>` : '';
}

function impactBox(cls, label, text){
  return typeof text === 'string' && text.trim() ? `<div class="ibox ${cls}"><small>${escapeHtml(label)}</small><div>${escapeHtml(text.trim())}</div></div>` : '';
}

/* بطاقة شاهد مطويّة (details بلا سكربت): بلاطة قصيرة — صورة مصغّرة، العنوان، التاريخ، سطر الأثر — وتفتح بلمسة للتفاصيل */
/* sid: معرّف البطاقة (s<عنصر>-<ترتيب>) — منه معرّفات الصور، فلا قيمة من القاعدة في id ولا href */
function cardHtml(r, prefix, pos, total, sid){
  const steps = Array.isArray(r.steps) ? r.steps.filter(x => typeof x === 'string' && x.trim()) : [];
  const files = (Array.isArray(r.photo_urls) ? r.photo_urls : []).map(u => safeFileUrl(u, prefix)).filter(Boolean);
  const imgs = files.filter(isImagePath).slice(0, 6);
  const docs = files.filter(u => !isImagePath(u));
  const src = SOURCE_LABELS[r.source_type] ? SOURCE_LABELS[r.source_type] + (r.source_note ? ' — ' + r.source_note : '') : '';
  const meta = [dualDate(r.lesson_date) ? escapeHtml(dualDate(r.lesson_date)) : '',
    r.class_name ? escapeHtml(String(r.class_name)) : '', r.ref_number ? 'الرقم المرجعي ' + escapeHtml(String(r.ref_number)) : ''].filter(Boolean).join(' · ');
  const short = [dualDate(r.lesson_date, true), r.class_name ? String(r.class_name) : ''].filter(Boolean).map(x => escapeHtml(x)).join(' · ');
  const impact = String(r.quant_impact || r.qual_impact || '').trim().split('\n')[0];
  const thumb = imgs.length ? `<span class="thw"><img class="th" src="${escapeHtml(imgs[0])}" alt="" loading="lazy">${imgs.length > 1 ? `<span class="pc">${imgs.length} صور</span>` : ''}</span>` : '<span class="th none" role="img" aria-label="بلا صورة"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h4"/></svg></span>';
  return `<details class="card" id="${sid}"${total === 1 ? ' open' : ''}><summary class="cs">${thumb}<span class="cm"><h3>${escapeHtml(r.lesson_title || r.class_name || 'شاهد')}</h3>`
    + (short ? `<span class="meta">${short}</span>` : '')
    + (impact ? `<span class="imp">${escapeHtml(impact)}</span>` : '')
    + `</span><span class="cn"><b>${pos} من ${total}</b><i>‹</i></span></summary><div class="cb">`
    + (meta ? `<div class="meta">${meta}</div>` : '')
    /* الأثر أولًا (قرار المستخدم 2026-11-29): أول ما يبحث عنه المقيّم — مربعان بارزان قبل الوصف والخطوات */
    + impactBox('iq', 'الأثر الكمي', r.quant_impact) + impactBox('in', 'الأثر الذي لاحظه المعلم', r.qual_impact)
    /* الصور بعد الأثر مباشرة (أقوى دليل عند المقيّم)، كبيرة وتكبر بلمسة */
    + (imgs.length ? `<div class="gal">${imgs.map((u, j) => `<a href="#${sid}-${j}" aria-label="تكبير الصورة ${j + 1}"><img src="${escapeHtml(u)}" alt="صورة الشاهد" loading="lazy"></a>`).join('')}</div>` : '')
    + (src ? `<div class="src">مصدره: ${escapeHtml(src)}</div>` : '')
    + field('الوصف', r.description) + field('الهدف', r.goal)
    + (steps.length ? `<div class="f"><small>خطوات التنفيذ</small><ol>${steps.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ol></div>` : '')
    + field('تأمل المعلم', r.reflection)
    + docs.map((u, i) => `<a class="doc" href="${escapeHtml(u)}" rel="noopener noreferrer" target="_blank">مستند مرفق ${docs.length > 1 ? i + 1 : ''}</a>`).join(' ')
    + '</div></details>'
    /* نوافذ التكبير خارج البطاقة؛ «إغلاق» يعود للبطاقة نفسها (تبقى مفتوحة) */
    + imgs.map((u, j) => `<div class="lb" id="${sid}-${j}"><div class="bar"><span>صورة ${j + 1} من ${imgs.length}</span><a href="#${sid}">إغلاق ✕</a></div>`
      + `<img src="${escapeHtml(u)}" alt="صورة الشاهد ${j + 1}" loading="lazy"><div class="nv">`
      + (j > 0 ? `<a href="#${sid}-${j - 1}">→ السابقة</a>` : '') + (j < imgs.length - 1 ? `<a href="#${sid}-${j + 1}">التالية ←</a>` : '')
      + '</div></div>').join('');
}

/* أبرز الأثر: أثر كمي فيه رقم، واحد من كل عنصر بترتيب العناصر ثم الباقي، حتى 3 */
function pickHighlights(list){
  const cands = list.map((g, i) => g.rows.filter(r => typeof r.quant_impact === 'string' && /[0-9٠-٩]/.test(r.quant_impact)).map(r => ({ r, i, g })));
  const first = cands.map(c => c[0]).filter(Boolean);
  const rest = cands.flatMap(c => c.slice(1));
  return first.concat(rest).slice(0, 3);
}

/* اسم العنصر بلا «(10%)» إن خُزّن الوزن داخله */
function elementName(label){
  return String(label || '').replace(/\s*\(\s*\d+(?:\.\d+)?\s*%\s*\)\s*$/, '').trim();
}

function buildPortfolioPage(found, nonce, supabaseUrl, origin){
  const prefix = photoPrefix(supabaseUrl);
  const rows = found.rows || [];
  const first = rows.find(r => r.teacher_name) || {};
  /* كل عناصر المعلم بترتيبها — حتى التي بلا شاهد (قرار المستخدم 2026-11-28) — ثم أي عنصر في شواهده ليس منها */
  const groups = new Map();
  (found.elements || []).forEach(e => groups.set(e.key, { label: elementName(e.label) || e.key, weight: e.weight, rows: [] }));
  rows.forEach(r => {
    const k = r.element_key || '';
    if(!groups.has(k)) groups.set(k, { label: elementName(r.element_label) || 'بلا عنصر', weight: null, rows: [] });
    groups.get(k).rows.push(r);
  });
  groups.forEach(g => g.rows.sort((a, b) => String(a.lesson_date || a.created_at || '').localeCompare(String(b.lesson_date || b.created_at || ''))));
  const list = [...groups.values()];
  const N = list.length;
  const covered = list.filter(g => g.rows.length).length;
  const lastIso = rows.map(r => String(r.lesson_date || r.created_at || '').slice(0, 10)).filter(Boolean).sort().pop() || '';
  const until = found.share.expires_at ? dualDate(String(found.share.expires_at).slice(0, 10)) : '';
  const weightTxt = w => (w === null || w === undefined || w === '' || !isFinite(Number(w))) ? '' : `الوزن ${Number(w)}%`;

  const top = `<header class="top" id="top"><div class="brand"><img src="/moe-logo.png" alt="وزارة التعليم"><span>ملف شواهد الأداء الوظيفي<br>للاطلاع فقط</span></div>`
    + `<h1>${escapeHtml(first.teacher_name || 'شواهد الأداء الوظيفي')}</h1>`
    + ([first.school, first.subject].filter(Boolean).length ? `<p class="who">${[first.school, first.subject].filter(Boolean).map(x => escapeHtml(x)).join(' — ')}</p>` : '')
    + `<div class="tags"><span>دورة الأداء ${escapeHtml(found.share.cycle_year)}</span>${until ? `<span class="ok">متاح حتى ${escapeHtml(until)}</span>` : ''}</div></header>`;
  const stat = `<div class="stat"><div><b>${rows.length}</b><small>${rows.length === 1 ? 'شاهد' : (rows.length === 2 ? 'شاهدان' : 'شاهدًا')}</small></div>`
    + `<div class="g"><b>${covered}/${N}</b><small>عنصرًا مغطّى</small></div>`
    + `<div><b class="d">${lastIso ? escapeHtml(dayMonth(lastIso)) : '—'}</b><small>آخر شاهد</small></div></div>`;
  const note = typeof found.share.note === 'string' ? found.share.note.trim() : '';
  const msg = note ? `<div class="msg"><b>رسالة من المعلم</b><p>${escapeHtml(note)}</p></div>` : '';
  const hl = pickHighlights(list);
  const hlt = hl.length ? `<div class="hlt"><b>أبرز الأثر</b>` + hl.map(h => `<a class="hi" href="#e${h.i}"><strong>${escapeHtml(h.r.quant_impact.trim().split('\n')[0])}</strong>`
    + `<small>${[h.r.lesson_title, h.g.label].filter(Boolean).map(x => escapeHtml(String(x))).join(' · ')}</small></a>`).join('') + '</div>' : '';
  const cut = found.truncated ? `<p class="note">تعرض الصفحة أحدث ${MAX_ROWS} شاهد في هذه الدورة؛ وما قبلها محفوظ عند المعلم.</p>` : '';
  const idx = `<div class="idx-h" id="idx"><b>عناصر الأداء</b><small>المس العنصر للانتقال إليه</small></div><nav class="idx">`
    + list.map((g, i) => {
      const c = g.rows.length;
      return `<a class="it${c ? '' : ' z'}" href="#e${i}"><span class="n">${i + 1}</span><span class="t">${escapeHtml(g.label)}</span>`
        + `<span class="pill">${c ? countShawahid(c) : 'لا شاهد'}</span></a>`;
    }).join('') + `</nav>` + (N ? `<div class="acts"><a class="a1" href="#e0">تصفّح عنصرًا عنصرًا ←</a>`
      + (rows.length ? `<a class="a2" href="#all">كل الشواهد بصفحة واحدة</a>` : '') + '</div>' : '');

  const body = list.map((g, i) => {
    const c = g.rows.length;
    const prev = list[i - 1], next = list[i + 1];
    const sub = [weightTxt(g.weight), c ? countShawahid(c) : 'لا شاهد بعد'].filter(Boolean).join(' · ');
    /* الرأس الثابت داخل .sb (الرأس + الشواهد) لا القسم كله: يُفلت قبل شريط التنقّل فلا يغطّيه */
    return `<section class="sec${c ? '' : ' z'}" id="e${i}"><div class="sb"><div class="sh"><div class="sh-in"><span class="n">${i + 1}/${N}</span><div class="sh-t"><h2>${escapeHtml(g.label)}</h2><small>${sub}</small></div><a class="hl" href="#idx">الفهرس</a></div></div>`
      + (c ? (c > 1 ? '<p class="hint">المس الشاهد لعرض تفاصيله</p>' : '') + g.rows.map((r, k) => cardHtml(r, prefix, k + 1, c, `s${i}-${k}`)).join('') : '<div class="empty-sec">لم يُضف المعلم شاهدًا لهذا العنصر بعد<small>يُعرض لتكتمل صورة الملف</small></div>')
      + `</div><nav class="fn"><a class="pv" href="${prev ? '#e' + (i - 1) : '#idx'}">${prev ? `→ السابق<small>${escapeHtml(prev.label)}</small>` : '↑ الفهرس<small>عناصر الأداء</small>'}</a>`
      + `<span class="mid">${i + 1} من ${N}</span>`
      + `<a class="nx" href="${next ? '#e' + (i + 1) : '#idx'}">${next ? `التالي ←<small>${escapeHtml(next.label)}</small>` : '↑ الفهرس<small>انتهت العناصر</small>'}</a></nav></section>`;
  }).join('');

  const og = { title: 'ملف شواهد الأداء الوظيفي',
    description: [first.teacher_name, 'دورة ' + found.share.cycle_year].filter(Boolean).join(' — ') + ` · للاطلاع فقط · ${rows.length} ${rows.length === 1 ? 'شاهد' : (rows.length === 2 ? 'شاهدان' : 'شاهدًا')} في ${covered} ${covered >= 3 && covered <= 10 ? 'عناصر' : 'عنصرًا'}`,
    image: origin ? origin + '/moe-logo.png' : '' };
  return head('شواهد الأداء الوظيفي', nonce, og)
    /* صفحة لكل عنصر (:target بلا سكربت): بلا رابط عنصر = الغلاف والفهرس؛ «#eN» = ذلك العنصر وحده؛ «#all» = الكل */
    + `<body><main><div class="home">${top}<div class="wrap">${stat}${msg}${hlt}${cut}${rows.length ? '' : '<p class="note">لا شواهد في هذه الدورة بعد.</p>'}${idx}</div></div>`
    + `<div id="all"></div><div class="allbar"><span>كل الشواهد (${rows.length})</span><a href="#idx">↑ الفهرس</a></div>`
    + `<div class="wrap">${body}<p class="foot">أرسل المعلم هذا الرابط بنفسه، ويستطيع إلغاءه متى شاء.</p></div></main></body></html>`;
}

function securityHeaders(res, nonce, supabaseUrl){
  let imgOrigin = '';
  try { imgOrigin = new URL(supabaseUrl).origin; } catch(e){ imgOrigin = ''; }
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; "
    + `style-src 'nonce-${nonce}'; ` + `img-src 'self'${imgOrigin ? ' ' + imgOrigin : ''}; `
    + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}

function sendPage(res, status, body, nonce, supabaseUrl){
  res.status(status);
  securityHeaders(res, nonce, supabaseUrl);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(body);
}

/* opts: { createClient, url, key, limiter } للاختبار؛ الافتراضي: متغيرات البيئة والحزمة تُحمَّل عند الطلب فقط. */
function createHandler(opts){
  opts = opts || {};
  const limiter = opts.limiter || defaultLimiter;
  return async function handler(req, res){
    const url = opts.url !== undefined ? opts.url : process.env.SUPABASE_URL;
    const key = opts.key !== undefined ? opts.key : process.env.SUPABASE_SERVICE_ROLE_KEY;
    const nonce = nodeCrypto.randomBytes(16).toString('base64');
    if(req.method !== 'GET' && req.method !== 'HEAD'){
      res.setHeader('Allow', 'GET, HEAD');
      return sendPage(res, 405, buildMessagePage('غير مسموح', 'هذه الصفحة للاطلاع فقط.', nonce), nonce, url);
    }
    const ip = clientIp(req);
    const wait = limiter.blockedFor(ip);
    if(wait){
      res.setHeader('Retry-After', String(wait));
      return sendPage(res, 429, buildMessagePage(BUSY_TITLE, BUSY_MSG, nonce), nonce, url);
    }
    if(!url || !key) return sendPage(res, 503, buildMessagePage('الخدمة غير متاحة', 'حاول لاحقًا.', nonce), nonce, url);
    const raw = req.query && req.query.c;
    const code = Array.isArray(raw) ? raw[0] : raw;
    const gone = () => { limiter.fail(ip); return sendPage(res, 404, buildMessagePage(GONE_TITLE, GONE_MSG, nonce), nonce, url); };
    if(typeof code !== 'string' || !CODE_RE.test(code)) return gone();
    const createClient = opts.createClient || require('@supabase/supabase-js').createClient;
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    let found;
    try { found = await resolvePortfolio(code, supabase); } catch(e){ found = null; }
    if(!found) return sendPage(res, 503, buildMessagePage('الخدمة غير متاحة', 'حاول لاحقًا.', nonce), nonce, url);
    if(!found.ok) return gone();
    /* عدّاد الفتح للمعلم: فتح حقيقي فقط، وفشله (قاعدة بلا التحديث مثلًا) لا يمنع العرض */
    if(req.method === 'GET' && !isPreviewBot(req.headers && req.headers['user-agent'])){
      try { await supabase.rpc('portfolio_share_viewed', { p_code: code }); } catch(e){}
    }
    return sendPage(res, 200, buildPortfolioPage(found, nonce, url, siteOrigin(req)), nonce, url);
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.resolvePortfolio = resolvePortfolio;
module.exports.buildPortfolioPage = buildPortfolioPage;
module.exports.safeFileUrl = safeFileUrl;
module.exports.photoPrefix = photoPrefix;
module.exports.cycleYearOf = cycleYearOf;
module.exports.SOURCE_LABELS = SOURCE_LABELS;
module.exports.CODE_RE = CODE_RE;
module.exports.computeEffectiveElements = computeEffectiveElements;
module.exports.STANDALONE_ROLES = STANDALONE_ROLES;
module.exports.dualDate = dualDate;
module.exports.isPreviewBot = isPreviewBot;
module.exports.siteOrigin = siteOrigin;
module.exports.pickHighlights = pickHighlights;
