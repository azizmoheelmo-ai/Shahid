/* ============================================================
   صفحة الطالب: /m  (STUDENT-PORTAL.md — تطبيق المعلم ينشرها من app-58)
   ------------------------------------------------------------
   رابط واحد لكل الطلاب. الطالب يدخل برقم دخوله (8 أحرف على بطاقته) وكلمة مروره؛ أول مرة برمز من معلمه
   (6 أرقام) ثم يختار كلمة مرور. بعدها يرى صفحته: آخر صورة نشرها معلمه من تقريره التحليلي، للاطلاع فقط.
   - حساب الطالب ليس حساب Supabase Auth: جدول مستقل (student_portal_accounts) ودوال لا ينفّذها إلا مفتاح الخادم
     (portal_login / portal_activate / portal_change_password): تشفير bcrypt، وعدّاد أخطاء وقفل متصاعد لكل حساب،
     ورد واحد للرقم الخاطئ والسر الخاطئ. وفوقها محدِّد أخطاء لكل عنوان IP (أوسع من /s/: شبكة المدرسة مشتركة).
   - الجلسة: ملف تعريف موقَّع HMAC (HttpOnly · SameSite=Lax · Secure · المسار /m) بمدة 30 يومًا، ويحمل رقم الجلسة
     (session_version): رمز جديد من المعلم أو تغيير كلمة المرور يُبطل كل الجلسات. كل طلب يعيد فحص الحساب من القاعدة
     (موقوف؟ معلم معطَّل؟ رقم الجلسة؟) فالإيقاف فوري.
   - مفتاح الخادم يتجاوز RLS: القراءة مقيَّدة صراحةً بحساب الجلسة وحده ← معلمه وطالبه ← صورته المنشورة.
   - الصفحة تعرض حقولًا مسمّاة فقط من الصورة (normalizePayload): ما ليس فيها لا يظهر مهما أُضيف للصورة،
     وكل نص مهرَّب. لا ملاحظات المعلم الخاصة أبدًا (لا تدخل الصورة أصلًا).
   - بلا سكربتات ولا تخزين مؤقت ولا فهرسة ولا Referer، وCSP بـnonce للتنسيق، والنماذج لنفس المسار فقط.
   متغيرات البيئة: SUPABASE_URL وSUPABASE_SERVICE_ROLE_KEY؛ وPORTAL_SESSION_SECRET اختياري (وإلا يُشتق من مفتاح الخادم).
   ============================================================ */

const nodeCrypto = require('crypto');
const survey = require('./s.js');
const { createFailureLimiter, clientIp, escapeHtml } = survey;
const RV = require('./_review.js'); /* المراجعة قبل الاختبار (STUDENT-PORTAL.md §6) */

const COOKIE = 'sp';
const SESSION_DAYS = 30;
const HW_MAX_FILE = 4194304;          /* حد ملف الواجب (مثل حد الحاوية portal-homework) */
const HW_MAX_BODY = 4400000;          /* أقل من حد Vercel للطلب (4.5MB) */
const BODY_MAX_BYTES = 16384; /* رسالة الطالب حتى 2000 حرف عربي مرمَّزة في النموذج (≈ 6 بايت للحرف) */
const FORM_MAX_FIELDS = 20; /* قسم المراجعة: 12 سؤالًا + رقم الجولة والقسم والأمر */
const LOGIN_RE = /^[A-HJKMNP-Z2-9]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEM_NAMES = { 1: 'الفصل الأول', 2: 'الفصل الثاني', 3: 'الفصل الثالث' };
const LEVELS = { m: 'متفوق', j: 'جيد', w: 'يحتاج تحسين' };
const ATT_LABELS = { absent: 'غائب', late: 'متأخر', permitted_exit: 'مستأذن' };
const HW_LABELS = { submitted: 'سلّم', partial: 'ناقص', late: 'متأخر', missing: 'لم يسلّم' };
const STAGE_LABELS = { warning_1: 'إنذار أول', warning_2: 'إنذار ثانٍ', referred: 'تحويل' };
const CASE_LABELS = { plan_active: 'خطة علاجية جارية', referred: 'محال للموجه' };
const OUTCOME_LABELS = { improved: 'تحسّن', partial: 'تحسّن جزئي', not_improved: 'لم يتحسّن' };

/* شبكة المدرسة قد تجمع فصلًا كاملًا خلف عنوان واحد: السقف أوسع من /s/، والحماية الأساسية قفل كل حساب بالقاعدة */
const defaultLimiter = createFailureLimiter({ max: 60 });

/* ---------- تطبيع الإدخال ---------- */
const AR_DIGITS = /[٠-٩۰-۹]/g;
function latinDigits(s){
  return String(s).replace(AR_DIGITS, d => String((d.charCodeAt(0) & 0xF) % 10));
}
/* «k7q2-x9m4» أو «K7Q2 X9M4» أو بأرقام عربية ← «K7Q2X9M4» */
function normLogin(s){
  return latinDigits(typeof s === 'string' ? s : '').toUpperCase().replace(/[\s\-_.]/g, '').slice(0, 16);
}
/* السر: الأرقام العربية تُوحَّد (الرمز الأول أرقام، والطالب قد يكتبها بلوحة عربية) — بالتطبيع نفسه عند الاختيار والتحقق */
function normSecret(s){
  return typeof s === 'string' ? latinDigits(s).slice(0, 100) : '';
}

/* ---------- الجلسة ---------- */
function sessionKey(serviceKey){
  const own = process.env.PORTAL_SESSION_SECRET;
  if(typeof own === 'string' && own.length >= 32) return Buffer.from(own, 'utf8');
  return nodeCrypto.createHmac('sha256', String(serviceKey || '')).update('student-portal-session-v1').digest();
}
const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function signSession(key, account, sv, now){
  const exp = Math.floor((now || Date.now()) / 1000) + SESSION_DAYS * 86400;
  const body = `v1.${account}.${Number(sv)}.${exp}`;
  return body + '.' + b64u(nodeCrypto.createHmac('sha256', key).update(body).digest());
}
/* { account, sv } أو null — توقيع بمقارنة ثابتة الزمن، وانتهاء، وشكل صارم */
function verifySession(key, value, now){
  if(typeof value !== 'string' || value.length > 200) return null;
  const parts = value.split('.');
  if(parts.length !== 5 || parts[0] !== 'v1' || !UUID_RE.test(parts[1]) || !/^\d{1,9}$/.test(parts[2]) || !/^\d{1,12}$/.test(parts[3])) return null;
  const body = parts.slice(0, 4).join('.');
  const want = Buffer.from(b64u(nodeCrypto.createHmac('sha256', key).update(body).digest()));
  const got = Buffer.from(parts[4]);
  if(want.length !== got.length || !nodeCrypto.timingSafeEqual(want, got)) return null;
  if(Number(parts[3]) * 1000 <= (now || Date.now())) return null;
  return { account: parts[1], sv: Number(parts[2]) };
}
function readCookie(req, name){
  const raw = String((req.headers && req.headers.cookie) || '');
  for(const part of raw.split(';')){
    const i = part.indexOf('=');
    if(i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
function isLocalHost(req){
  const h = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').toLowerCase();
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h);
}
function cookieHeader(req, value, maxAge){
  return `${COOKIE}=${value}; Path=/m; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isLocalHost(req) ? '' : '; Secure'}`;
}

/* ---------- رفع ملف واجب (multipart بلا مكتبة) ---------- */
/* نوع الملف من أوله لا مما يدّعيه المتصفح */
function sniffMime(buf){
  if(!buf || buf.length < 12) return '';
  if(buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if(buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png';
  if(buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if(buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return '';
}

/* إزالة البيانات الوصفية من صور الطلاب (موقع GPS، طراز الجهاز...) قبل حفظها — بلا مكتبة. أي شكل غير متوقع = الملف كما هو
   مرفوض (null) فلا يُحفظ ملف لم نفهم بنيته. */
function stripImageMeta(buf, mime){
  try {
    if(mime === 'image/jpeg'){
      const out = [buf.slice(0, 2)];
      let i = 2;
      while(i + 4 <= buf.length){
        if(buf[i] !== 0xFF) return null;
        const mk = buf[i + 1];
        if(mk === 0xFF){ i++; continue; }
        if(mk === 0xDA){ out.push(buf.slice(i)); return Buffer.concat(out); } /* بداية بيانات الصورة: الباقي كما هو */
        if(mk === 0xD8 || mk === 0x01 || (mk >= 0xD0 && mk <= 0xD7)){ out.push(buf.slice(i, i + 2)); i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if(len < 2 || i + 2 + len > buf.length) return null;
        /* APP1 (EXIF/XMP) وAPP13 (IPTC) وCOM: تُسقط */
        if(!(mk === 0xE1 || mk === 0xED || mk === 0xFE)) out.push(buf.slice(i, i + 2 + len));
        i += 2 + len;
      }
      return null;
    }
    if(mime === 'image/png'){
      const out = [buf.slice(0, 8)];
      let i = 8;
      while(i + 12 <= buf.length){
        const len = buf.readUInt32BE(i);
        const type = buf.slice(i + 4, i + 8).toString('latin1');
        if(i + 12 + len > buf.length) return null;
        if(!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) out.push(buf.slice(i, i + 12 + len));
        i += 12 + len;
        if(type === 'IEND') return Buffer.concat(out);
      }
      return null;
    }
    if(mime === 'image/webp'){
      const out = [];
      let i = 12;
      let vp8x = -1, size = 0;
      while(i + 8 <= buf.length){
        const type = buf.slice(i, i + 4).toString('latin1');
        const len = buf.readUInt32LE(i + 4);
        const total = 8 + len + (len % 2);
        if(i + 8 + len > buf.length) return null;
        if(type !== 'EXIF' && type !== 'XMP '){
          const chunk = Buffer.from(buf.slice(i, Math.min(i + total, buf.length)));
          if(type === 'VP8X' && chunk.length > 8){ chunk[8] &= ~0x0C; vp8x = out.length; }
          out.push(chunk); size += chunk.length;
        }
        i += total;
      }
      void vp8x;
      const head = Buffer.from(buf.slice(0, 12));
      head.writeUInt32LE(4 + size, 4);
      return Buffer.concat([head, ...out]);
    }
    return buf; /* PDF كما هو */
  } catch(e){ return null; }
}

/* يقرأ الطلب كاملًا (حتى HW_MAX_BODY) ويحلّله: { fields, file: { data, name } | null }. حقول نصية قصيرة وملف واحد اسمه f. */
async function readMultipart(req){
  const ct = String((req.headers && req.headers['content-type']) || '');
  const m = /^multipart\/form-data;.*boundary=(?:"([^"]{1,70})"|([^;\s]{1,70}))/i.exec(ct);
  if(!m) throw new BodyError(415);
  const len = Number(req.headers && req.headers['content-length']);
  if(len > HW_MAX_BODY) throw new BodyError(413);
  let body;
  let pre;
  try { pre = req.body; } catch(e){ throw new BodyError(400); }
  if(Buffer.isBuffer(pre)) body = pre;
  else if(typeof pre === 'string') body = Buffer.from(pre, 'latin1');
  else {
    if(typeof req.on !== 'function') throw new BodyError(400);
    body = await new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', ch => { size += ch.length; if(size > HW_MAX_BODY){ reject(new BodyError(413)); if(req.destroy) req.destroy(); return; } chunks.push(ch); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', () => reject(new BodyError(400)));
    });
  }
  if(body.length > HW_MAX_BODY) throw new BodyError(413);
  const delim = Buffer.from('--' + (m[1] || m[2]));
  const out = { fields: {}, file: null };
  let pos = body.indexOf(delim);
  let parts = 0;
  while(pos !== -1 && parts < 8){
    const start = pos + delim.length;
    if(body.slice(start, start + 2).toString('latin1') === '--') break;
    const next = body.indexOf(delim, start);
    if(next === -1) break;
    const part = body.slice(start + 2, next - 2); /* بعد \r\n وقبل \r\n */
    const hEnd = part.indexOf('\r\n\r\n');
    if(hEnd !== -1){
      const headers = part.slice(0, hEnd).toString('utf8');
      const data = part.slice(hEnd + 4);
      const nm = /name="([^"]{1,20})"/i.exec(headers);
      const fn = /filename="([^"]{0,200})"/i.exec(headers);
      if(nm){
        if(fn){ if(nm[1] === 'f' && !out.file && data.length) out.file = { data, name: fn[1] }; }
        else if(!(nm[1] in out.fields) && data.length <= 4096) out.fields[nm[1]] = data.toString('utf8');
      }
    }
    parts++;
    pos = next;
  }
  return out;
}

/* ---------- قراءة النموذج ---------- */
class BodyError extends Error { constructor(status){ super('body'); this.status = status; } }
async function readForm(req){
  const len = Number(req.headers && req.headers['content-length']);
  if(len > BODY_MAX_BYTES) throw new BodyError(413);
  const ct = String((req.headers && req.headers['content-type']) || '').toLowerCase();
  if(!ct.startsWith('application/x-www-form-urlencoded')) throw new BodyError(415);
  let pre;
  try { pre = req.body; } catch(e){ throw new BodyError(400); }
  let text;
  if(pre !== undefined && pre !== null){
    if(typeof pre === 'object' && !Buffer.isBuffer(pre)){
      const out = {};
      for(const k of Object.keys(pre).slice(0, FORM_MAX_FIELDS)) out[k] = Array.isArray(pre[k]) ? String(pre[k][0]) : String(pre[k]);
      if(JSON.stringify(out).length > BODY_MAX_BYTES) throw new BodyError(413);
      return out;
    }
    text = Buffer.isBuffer(pre) ? pre.toString('utf8') : String(pre);
  } else {
    if(typeof req.on !== 'function') throw new BodyError(400);
    text = await new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', ch => { size += ch.length; if(size > BODY_MAX_BYTES){ reject(new BodyError(413)); if(req.destroy) req.destroy(); return; } chunks.push(ch); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', () => reject(new BodyError(400)));
    });
  }
  if(Buffer.byteLength(text, 'utf8') > BODY_MAX_BYTES) throw new BodyError(413);
  const out = {};
  for(const [k, v] of new URLSearchParams(text)) if(!(k in out) && Object.keys(out).length < FORM_MAX_FIELDS) out[k] = v;
  return out;
}

/* ---------- الصورة المنشورة: الحقول المسمّاة وحدها ---------- */
const str = (x, max) => typeof x === 'string' ? x.trim().slice(0, max || 300) : (typeof x === 'number' && isFinite(x) ? String(x) : '');
const num = x => (x === null || x === undefined || x === '' || typeof x === 'boolean') ? null : (isFinite(Number(x)) ? Number(x) : null);
const arr = (x, max) => Array.isArray(x) ? x.slice(0, max || 200) : [];
const obj = x => (x && typeof x === 'object' && !Array.isArray(x)) ? x : null;
const pick = (x, allowed) => Object.prototype.hasOwnProperty.call(allowed, x) ? x : '';
const scoreOf = x => { const o = obj(x) || {}; return { score: num(o.score), max: num(o.max), pct: num(o.pct) }; };

function normalizePayload(p){
  p = obj(p);
  if(!p || p.v !== 1) return null;
  const st = obj(p.student) || {};
  const term = obj(p.term) || {};
  const rules = obj(p.rules) || {};
  const ov = obj(p.overall) || {};
  const pass = num(rules.pass), top = num(rules.top);
  const out = {
    student: { name: str(st.name, 120), label: str(st.label, 120) },
    teacher: str(p.teacher, 120), subject: str(p.subject, 120), school: str(p.school, 160),
    term: { year: str(term.year, 20), semester: num(term.semester) },
    rules: { pass: pass !== null && pass > 0 && pass < 100 ? pass : 50, top: top !== null && top > 0 && top <= 100 ? top : 90 },
    overall: { pts: num(ov.pts), max: num(ov.max), pct: num(ov.pct), incomplete: ov.incomplete === true, judged: ov.judged === true },
    items: arr(p.items, 80).map(obj).filter(Boolean).map(it => Object.assign({
      name: str(it.name, 120), category: pick(it.category, { performance: 1, tests: 1 }) || 'performance', measures: str(it.measures, 120),
      periods: arr(it.periods, 3).map(obj).filter(Boolean).map(q => Object.assign({ label: str(q.label, 40) }, scoreOf(q))).filter(q => q.score !== null)
    }, scoreOf(it))).filter(it => it.name && it.score !== null),
    testsNote: str(p.testsNote, 160),
    rubric: arr(p.rubric, 30).map(obj).filter(Boolean).map(t => Object.assign({
      name: str(t.name, 120), note: str(t.note, 300),
      criteria: arr(t.criteria, 20).map(obj).filter(Boolean).map(c => ({ name: str(c.name, 80), got: num(c.got), points: num(c.points), level: str(c.level, 30) })).filter(c => c.name)
    }, scoreOf(t))).filter(t => t.name),
    tasks: arr(p.tasks, 100).map(obj).filter(Boolean).map(t => ({ title: str(t.title, 160), due: str(t.due, 10), result: str(t.result, 60) })).filter(t => t.title),
    homework: null, improve: null, partExtra: null,
    dx: arr(p.dx, 40).map(obj).filter(Boolean).map(r => ({ domain: str(r.domain, 20), item: str(r.item, 120), kind: pick(r.kind, { m: 1, j: 1, w: 1, n: 1 }) || 'n',
      label: str(r.label, 30), evidence: str(r.evidence, 400), action: str(r.action, 300) })).filter(r => r.evidence),
    attendance: null,
    incidents: arr(p.incidents, 100).map(obj).filter(Boolean).map(i => ({ date: str(i.date, 10), type: str(i.type, 120), occurrence: num(i.occurrence),
      notes: str(i.notes, 300), stage: pick(i.stage, STAGE_LABELS), letter: i.letter === true })).filter(i => i.date || i.type),
    cases: arr(p.cases, 30).map(obj).filter(Boolean).map(c => ({ subject: str(c.subject, 80), weakness: str(c.weakness, 400), plan: str(c.plan, 400),
      started: str(c.started, 10), status: pick(c.status, CASE_LABELS), letter: c.letter === true })).filter(c => c.subject || c.weakness),
    positives: arr(p.positives, 100).map(obj).filter(Boolean).map(x => ({ date: str(x.date, 10), text: str(x.text, 400) })).filter(x => x.text),
    followups: arr(p.followups, 40).map(obj).filter(Boolean).map(f => {
      const ag = obj(f.agreement);
      return { date: str(f.date, 10), reason: str(f.reason, 300), open: f.open === true, review: str(f.review, 10), outcome: pick(f.outcome, OUTCOME_LABELS),
        next: str(f.next, 300), before: str(f.before, 120), after: str(f.after, 120),
        agreement: ag ? { status: pick(ag.status, { agreed: 1, wants_talk: 1 }), commitment: str(ag.commitment, 200), support: str(ag.support, 200) } : null };
    }).filter(f => f.reason)
  };
  const hw = obj(p.homework);
  if(hw){
    const c = obj(hw.counts) || {};
    out.homework = { counts: { total: num(c.total) || 0, submitted: num(c.submitted) || 0, partial: num(c.partial) || 0, late: num(c.late) || 0, missing: num(c.missing) || 0 },
      list: arr(hw.list, 150).map(obj).filter(Boolean).map(h => ({ title: str(h.title, 160), due: str(h.due, 10), status: pick(h.status, HW_LABELS) || 'missing' })).filter(h => h.title) };
    if(!out.homework.counts.total && !out.homework.list.length) out.homework = null;
  }
  const im = obj(p.improve);
  if(im){
    out.improve = { items: arr(im.items, 30).map(obj).filter(Boolean).map(x => ({ name: str(x.name, 120), type: str(x.type, 60), score: num(x.score), max: num(x.max) })).filter(x => x.name),
      note: str(im.note, 600) };
    if(!out.improve.items.length) out.improve = null;
  }
  const px = obj(p.partExtra);
  if(px){
    out.partExtra = { extra: num(px.extra) || 0, used: num(px.used) || 0, avail: num(px.avail) || 0,
      moves: arr(px.moves, 40).map(obj).filter(Boolean).map(m => ({ target: str(m.target, 120), used: num(m.used), given: num(m.given) })).filter(m => m.target) };
    if(!out.partExtra.extra && !out.partExtra.moves.length) out.partExtra = null;
  }
  const at = obj(p.attendance);
  if(at){
    const c = obj(at.counts) || {};
    out.attendance = { recorded: num(at.recorded) || 0,
      counts: { present: num(c.present), absent: num(c.absent) || 0, late: num(c.late) || 0, permitted_exit: num(c.permitted_exit) || 0 },
      list: arr(at.list, 300).map(obj).filter(Boolean).map(a => ({ date: str(a.date, 10), period: num(a.period), status: pick(a.status, ATT_LABELS), prev: a.prev === true })).filter(a => a.status) };
    if(!out.attendance.recorded && !out.attendance.list.length) out.attendance = null;
  }
  return out;
}

/* ---------- العرض ---------- */
function levelOf(pct, rules){
  if(pct === null || pct === undefined || !isFinite(pct)) return null;
  return pct < rules.pass ? 'w' : pct >= rules.top ? 'm' : 'j';
}
const fmt = n => n === null || n === undefined ? '—' : String(Math.round(Number(n) * 100) / 100);
const ltr = s => `<bdi dir="ltr">${s}</bdi>`;
const scoreTxt = (s, m) => ltr(`${fmt(s)} / ${fmt(m)}`);
const pctTxt = p => p === null || p === undefined ? '—' : ltr(Math.round(p) + '%');
const chip = k => k ? `<span class="chip ${k}">${LEVELS[k]}</span>` : '';
/* عرض الشريط بصنف (p0…p100 بخطوة 5) لا بسمة style: سياسة CSP تمنع التنسيق المضمَّن */
const bar = (pct, k) => k ? `<div class="bar"><i class="${k} p${Math.round(Math.max(0, Math.min(100, pct)) / 5) * 5}"></i></div>` : '';
const BAR_CSS = Array.from({ length: 21 }, (_, i) => `.bar i.p${i * 5}{width:${i * 5}%}`).join('');

const CSS = ":root{--ink:#15445a;--muted:#51636d;--line:#dfe6ea;--soft:#f3f6f8;--card:#fff;--bg:#eef3f5;--m:#07a869;--j:#3d7eb9;--w:#7258a4;--warn:#a3402f;--warn-bg:#fbe9e5;--ok-bg:#e6f6ee}"
  + "@font-face{font-family:'MOE';font-weight:400;font-display:swap;src:url('/fonts/HelveticaNeueW23forSKY-Regular.ttf') format('truetype')}"
  + "@font-face{font-family:'MOE';font-weight:700;font-display:swap;src:url('/fonts/HelveticaNeueW23forSKY-Bold.ttf') format('truetype')}"
  + "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:'MOE',system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;line-height:1.75;font-size:15px}"
  + "main{max-width:720px;margin:0 auto;padding:0 0 40px}.wrap{padding:0 14px}"
  + ".top{background:var(--ink);color:#fff;padding:18px 16px 50px;position:relative}"
  + ".top:after{content:'';position:absolute;inset-inline:0;bottom:0;height:5px;background:linear-gradient(90deg,#3B83B7,#4CB176)}"
  + ".brand{display:flex;align-items:center;gap:10px;margin-bottom:10px}.brand img{height:40px;width:auto;background:#fff;border-radius:10px;padding:4px 6px}"
  + ".brand span{font-size:.8rem;color:#cfe3f1;line-height:1.5}.top h1{margin:0;font-size:1.3rem;line-height:1.5;overflow-wrap:anywhere}"
  + ".top .who{margin:2px 0 0;color:#dbe8f1;font-size:.88rem;overflow-wrap:anywhere}"
  + ".tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.tags span{font-size:.75rem;font-weight:700;background:rgba(255,255,255,.14);border-radius:99px;padding:2px 10px}"
  + ".kp{margin:-34px 0 12px;background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 8px 20px rgba(21,68,90,.1);display:grid;grid-template-columns:repeat(3,1fr);text-align:center;padding:12px 4px;position:relative}"
  + ".kp div+div{border-inline-start:1px solid var(--line)}.kp b{display:block;font-size:1.25rem;line-height:1.4}.kp small{font-size:.74rem;color:var(--muted)}"
  + ".nav{display:flex;gap:6px;overflow-x:auto;padding:2px 0 10px;margin-bottom:2px}.nav a{flex:none;text-decoration:none;font-size:.8rem;font-weight:700;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:99px;padding:4px 12px}"
  + ".sec{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px 14px;margin-bottom:12px;scroll-margin-top:10px}"
  + ".sec h2{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:1.02rem}.sec h2:before{content:'';width:4px;height:17px;border-radius:2px;background:linear-gradient(180deg,#3B83B7,#4CB176)}"
  + ".it{border-top:1px solid var(--soft);padding:8px 0}.sec h2+.it,.sec h2+.sub+.it{border-top:0}.it-h{display:flex;justify-content:space-between;align-items:center;gap:8px}"
  + ".it-h b{font-size:.95rem;overflow-wrap:anywhere}.it-h span{white-space:nowrap;font-size:.92rem;font-weight:700}.ev{font-size:.8rem;color:var(--muted);overflow-wrap:anywhere}"
  + ".per{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}.per span{font-size:.76rem;background:var(--soft);border-radius:8px;padding:1px 8px}"
  + ".chip{display:inline-block;border-radius:9px;padding:0 9px;font-size:.74rem;color:#fff;font-weight:700;line-height:1.75;white-space:nowrap}.chip.m{background:var(--m)}.chip.j{background:var(--j)}.chip.w{background:var(--w)}.chip.n{background:#8a98a0}"
  + ".bar{height:7px;background:#e8eef1;border-radius:4px;margin-top:4px}.bar i{display:block;height:100%;border-radius:4px}.bar i.m{background:var(--m)}.bar i.j{background:var(--j)}.bar i.w{background:var(--w)}"
  + ".sub{font-size:.82rem;font-weight:700;color:var(--muted);margin:6px 0 0}"
  + "table{width:100%;border-collapse:collapse;font-size:.86rem}th{background:var(--ink);color:#fff;font-weight:700;padding:4px 8px;text-align:right}td{padding:5px 8px;border-bottom:1px solid #e3e9ec;vertical-align:top;overflow-wrap:anywhere}"
  + "tr:nth-child(even) td{background:var(--soft)}.n{text-align:center;white-space:nowrap}.tw{overflow-x:auto}"
  + ".cnt{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;text-align:center;margin-bottom:8px}.cnt div{background:var(--soft);border-radius:10px;padding:6px 2px}.cnt b{display:block;font-size:1.1rem}.cnt small{font-size:.72rem;color:var(--muted)}"
  + ".dx{border:1px solid var(--line);border-radius:12px;padding:8px 10px;margin-bottom:8px}.dx .ev{margin-top:2px}.dx .act{font-size:.84rem;margin-top:4px;background:var(--ok-bg);border-radius:8px;padding:4px 8px}"
  + ".card{border:1px solid var(--line);border-radius:12px;padding:8px 10px;margin-bottom:8px}.card .ag{font-size:.84rem;margin-top:4px;background:#f6f2fb;border-radius:8px;padding:4px 8px}"
  + ".fn{font-size:.76rem;color:var(--muted);margin-top:6px}"
  + ".msg{border-radius:12px;padding:10px 12px;margin:0 0 12px;font-size:.9rem}.msg.e{background:var(--warn-bg);color:var(--warn)}.msg.o{background:var(--ok-bg);color:#1f5a3e}"
  + "form{margin:0}label{display:block;font-size:.85rem;font-weight:700;margin:10px 0 4px}"
  + "input[type=text],input[type=password]{width:100%;font:inherit;font-size:16px;border:1.5px solid #c2c1c1;border-radius:12px;padding:10px 12px;background:#fff;color:var(--ink)}"
  + "input:focus{outline:2px solid var(--j);outline-offset:1px}"
  + "button{font:inherit;font-weight:700;border:0;border-radius:12px;padding:11px 14px;cursor:pointer;width:100%;margin-top:14px;background:var(--ink);color:#fff;font-size:1rem}"
  + "button.lite{background:var(--card);color:var(--ink);border:1px solid var(--line);margin-top:8px}"
  + ".login{max-width:420px;margin:0 auto}.login .sec{padding:16px}.hint{font-size:.8rem;color:var(--muted);margin-top:6px}"
  + "details summary{cursor:pointer;font-weight:700;font-size:.9rem}.foot{text-align:center;font-size:.78rem;color:var(--muted);margin-top:18px}"
  + ".center{text-align:center;padding:12vh 16px 0}"
  + ".chat{display:flex;flex-direction:column-reverse;gap:6px;max-height:60vh;overflow-y:auto;padding:2px}.bub{max-width:85%;border-radius:14px;padding:7px 11px;font-size:.9rem;white-space:pre-wrap;overflow-wrap:anywhere}"
  + ".bub.s{align-self:flex-start;background:var(--ink);color:#fff;border-end-start-radius:4px}.bub.t{align-self:flex-end;background:var(--soft);border:1px solid var(--line);border-end-end-radius:4px}"
  + ".bub small{display:block;font-size:.7rem;opacity:.75;margin-top:2px}"
  + ".opt{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--line);border-radius:12px;padding:9px 10px;margin-top:6px;font-size:.9rem;cursor:pointer}.opt input{margin-top:5px;flex:none}.opt:has(input:checked){border-color:var(--ink);background:var(--soft)}"
  + "fieldset.sa{border:0;padding:0;margin:10px 0 0}fieldset.sa legend{font-size:.9rem;padding:0;margin-bottom:4px}.sa-o{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}.sa-o label{display:block;margin:0;cursor:pointer}.sa-o input{position:absolute;opacity:0;width:1px;height:1px}.sa-o span{display:block;text-align:center;border:1px solid var(--line);border-radius:10px;padding:11px 2px;font-size:.8rem;font-weight:400}.sa-o input:checked+span{border-color:var(--ink);background:var(--ink);color:#fff;font-weight:700}fieldset.sa.miss legend{color:var(--warn);font-weight:700}details.sa-ed summary{cursor:pointer;font-weight:700;padding:8px 0}.hwf{border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin-top:6px;font-size:.85rem}.hwf.accepted{background:var(--ok-bg)}.hwp{font-size:.74rem;font-weight:700;border-radius:99px;padding:0 9px;background:var(--soft);white-space:nowrap}.hwp.w{background:var(--warn-bg);color:var(--warn)}.hwp.o{background:var(--ok-bg);color:#1f5a3e}details.hwmore summary{padding:8px 0;font-size:.85rem}.hwf.returned{background:var(--warn-bg)}input[type=file]{display:block;width:100%;margin:6px 0;font-size:.85rem}.sa-o input:focus-visible+span{outline:2px solid var(--ink)}"
  + "textarea{width:100%;font:inherit;font-size:16px;border:1.5px solid #c2c1c1;border-radius:12px;padding:10px 12px;background:#fff;color:var(--ink);min-height:84px;resize:vertical}"
  + BAR_CSS + ".lift{margin-top:-30px;position:relative}"
  + "@media print{body{background:#fff}.nav,.acc,button{display:none!important}.sec{break-inside:avoid}.top,.chip,.bar i,th{-webkit-print-color-adjust:exact;print-color-adjust:exact}}";

function head(title, nonce){
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="same-origin">'
    + `<title>${escapeHtml(title)}</title><style nonce="${escapeHtml(nonce)}">${CSS}</style></head>`;
}
const brandTop = (title, sub) => `<header class="top"><div class="brand"><img src="/moe-logo.png" alt="وزارة التعليم"><span>صفحة الطالب</span></div><h1>${escapeHtml(title)}</h1>${sub ? `<p class="who">${escapeHtml(sub)}</p>` : ''}</header>`;
const msgBox = m => m ? `<div class="msg ${m.ok ? 'o' : 'e'}">${escapeHtml(m.text)}</div>` : '';

function buildMessagePage(title, message, nonce){
  return head(title, nonce) + `<body><main class="center"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/m">العودة لصفحة الدخول</a></p></main></body></html>`;
}

function buildLoginPage(nonce, msg, login){
  return head('صفحتي — الدخول', nonce) + `<body><main>${brandTop('صفحتي', 'درجاتي وكل ما يخصني في المادة')}<div class="wrap login"><div class="sec lift">`
    + msgBox(msg)
    + `<form method="post" action="/m" autocomplete="on"><input type="hidden" name="a" value="login">`
    + `<label for="u">رقم الدخول</label><input type="text" id="u" name="u" dir="ltr" autocomplete="username" autocapitalize="characters" spellcheck="false" maxlength="16" required value="${escapeHtml(login || '')}" placeholder="K7Q2-X9M4">`
    + `<label for="p">كلمة المرور (أو الرمز من معلمك أول مرة)</label><input type="password" id="p" name="p" dir="ltr" autocomplete="current-password" maxlength="100" required>`
    + `<button type="submit">دخول</button></form>`
    + `<p class="hint">رقم الدخول والرمز الأول على البطاقة التي أعطاك إياها معلمك. نسيت كلمة المرور؟ اطلب من معلمك رمزًا جديدًا.</p></div>`
    + `<p class="foot">لا تعطِ كلمة مرورك لأحد.</p></div></main></body></html>`;
}

function buildSetupPage(nonce, msg, login, code){
  return head('صفحتي — اختر كلمة المرور', nonce) + `<body><main>${brandTop('أهلًا بك', 'اختر كلمة مرور خاصة بك لتدخل بها في المرات القادمة')}<div class="wrap login"><div class="sec lift">`
    + msgBox(msg)
    + `<form method="post" action="/m"><input type="hidden" name="a" value="activate"><input type="hidden" name="u" value="${escapeHtml(login)}"><input type="hidden" name="c" value="${escapeHtml(code)}">`
    + `<label for="n1">كلمة المرور الجديدة</label><input type="password" id="n1" name="n1" dir="ltr" autocomplete="new-password" minlength="6" maxlength="64" required>`
    + `<label for="n2">أعد كتابتها</label><input type="password" id="n2" name="n2" dir="ltr" autocomplete="new-password" minlength="6" maxlength="64" required>`
    + `<p class="hint">6 أحرف أو أرقام على الأقل. لا تستعمل الرمز نفسه، ولا تخبر بها أحدًا. بعد الحفظ يتوقف الرمز الذي على البطاقة.</p>`
    + `<button type="submit">حفظ والدخول</button></form></div></div></main></body></html>`;
}

function sec(id, title, body){ return `<section class="sec" id="${id}"><h2>${escapeHtml(title)}</h2>${body}</section>`; }

function itemsHtml(list, rules){
  return list.map(it => {
    const k = levelOf(it.pct, rules);
    const per = it.periods.length >= 2 ? `<div class="per">${it.periods.map(q => `<span>${escapeHtml(q.label)}: ${scoreTxt(q.score, q.max)}</span>`).join('')}</div>` : '';
    const lbl = it.periods.length === 1 && it.periods[0].label ? ` <span class="ev">(${escapeHtml(it.periods[0].label)})</span>` : '';
    return `<div class="it"><div class="it-h"><b>${escapeHtml(it.name)}${lbl}</b><span>${scoreTxt(it.score, it.max)} ${chip(k)}</span></div>`
      + (it.measures ? `<div class="ev">يقيس: ${escapeHtml(it.measures)}</div>` : '') + per + bar(it.pct, k) + '</div>';
  }).join('');
}

/* وقت الرسالة بتوقيت المدرسة: «2026-12-08 20:15» */
function msgTime(iso){
  const t = Date.parse(String(iso || ''));
  if(!isFinite(t)) return '';
  const d = new Date(t + 3 * 3600000); /* السعودية UTC+3 طوال العام (لا توقيت صيفي) */
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/* صندوق الرسائل من portal_student_inbox ← { allowed, list } (حقول مسمّاة فقط، كل نص مهرَّب عند العرض) */
function normalizeInbox(r){
  const o = obj(r);
  if(!o || o.status !== 'ok') return null;
  const f = obj(o.features) || {};
  const list = (Array.isArray(o.messages) ? o.messages : []).map(m => obj(m)).filter(m => m && (m.sender === 'student' || m.sender === 'teacher') && typeof m.body === 'string')
    .slice(-50).map(m => ({ mine: m.sender === 'student', body: m.body.slice(0, 2000), at: msgTime(m.at) }));
  const followups = f.followup === true ? (Array.isArray(o.followups) ? o.followups : []).map(x => obj(x)).filter(x => x && UUID_RE.test(String(x.id))).slice(0, 10).map(x => {
    const ag = obj(x.agreement);
    return { id: String(x.id), reasonType: typeof x.reason_type === 'string' ? x.reason_type : 'other', focus: typeof x.focus === 'string' ? x.focus : null,
      review: dateOnly(x.review_date),
      agreement: ag && (ag.status === 'agreed' || ag.status === 'wants_talk') ? { status: ag.status, commitment: typeof ag.commitment === 'string' ? ag.commitment : '', support: typeof ag.support === 'string' ? ag.support : '' } : null };
  }) : [];
  const sv = obj(o.self), sa = sv && obj(sv.answers);
  const self = f.self_assess === true && sa ? { answers: Object.fromEntries(SA_ITEMS.map(it => [it.key, [1, 2, 3, 4].includes(sa[it.key]) ? sa[it.key] : 0])),
    note: typeof sv.note === 'string' ? sv.note.slice(0, 300) : '', at: msgTime(sv.at) } : null;
  return { allowed: f.messages === true, list, followups, selfAllowed: f.self_assess === true, self };
}

/* قسم «اتفاق المتابعة»: لكل متابعة مفتوحة نموذج بخيارين واختيار «أوافق» أو «أريد أن أتحدث أولًا» (بلا سكربت) */
/* عنوان عام من نوع المتابعة — نص سببها ملاحظة المعلم الخاصة ولا يصل للصفحة أصلًا */
const FA_TITLES = { grades: 'متابعة مستواك في المادة', absence: 'متابعة الحضور', lateness: 'متابعة الوصول في الموعد',
  exits: 'متابعة الخروج من الحصة', behavior: 'متابعة السلوك في الحصة', other: 'متابعة مع معلمك' };

/* «الثلاثاء 15/12» كشاشة الاتفاق وجهًا لوجه (shortDateAr) */
const AR_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function arShortDate(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if(!m) return '';
  const wd = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
  return AR_DAYS[wd] + ' ' + ltr(Number(m[3]) + '/' + Number(m[2]));
}

/* مفتاح المكتبة التي عُرضت خياراتها (يُعاد مع النموذج؛ إن تغيّر نوع المتابعة قبل الإرسال يُرفض فلا يُحفظ نص لم يره) */
function faLibraryKey(reasonType, focus){
  if(reasonType === 'grades' && focus && FA_LIBRARY['grades_' + focus]) return 'grades_' + focus;
  return FA_LIBRARY[reasonType] ? reasonType : 'other';
}

/* قسم «اتفاق المتابعة». which: 'pending' (ينتظر اختياره — أول الصفحة) أو 'done' (متفق عليه — آخرها).
   النتيجة/الخطأ تظهر داخل بطاقة المتابعة التي أرسلها (noteFor). بلا سكربت: required يمنع «أوافق» بلا اختيار. */
function agreeHtml(inbox, note, noteFor, which){
  if(!inbox || !inbox.followups || !inbox.followups.length) return '';
  const isDone = fu => !!(fu.agreement && fu.agreement.status === 'agreed');
  const list = inbox.followups.filter(fu => which === 'done' ? isDone(fu) : (which === 'pending' ? !isDone(fu) : true));
  if(!list.length) return '';
  const placed = noteFor && list.some(fu => fu.id === noteFor);
  return (note && !placed && which !== 'done' ? msgBox(note) : '') + list.map(fu => {
    const head = `<div class="it-h"><b>${escapeHtml(FA_TITLES[fu.reasonType] || FA_TITLES.other)}</b></div>`;
    const when = fu.review ? `<div class="ev">نراجع معًا يوم ${arShortDate(fu.review)}</div>` : '';
    const mine = placed && fu.id === noteFor ? msgBox(note) : '';
    if(isDone(fu)){
      return `<div class="card">${head}${mine}<div class="ag"><b>أنا:</b> ${escapeHtml(fu.agreement.commitment)}`
        + `${fu.agreement.support && fu.agreement.support !== FA_NO_SUPPORT ? '<br><b>معلمي:</b> ' + escapeHtml(fu.agreement.support) : ''}</div>${when}</div>`;
    }
    const key = faLibraryKey(fu.reasonType, fu.focus);
    const lib = FA_LIBRARY[key];
    const lean = fu.agreement && fu.agreement.status === 'wants_talk' ? fu.agreement.commitment : '';
    const opts = (name, items) => items.map((t, i) => `<label class="opt"><input type="radio" name="${name}" value="${i}"${i === 0 ? ' required' : ''}${lean && name === 'c' && t === lean ? ' checked' : ''}><span>${escapeHtml(t)}</span></label>`).join('');
    return `<div class="card">${head}${when}${mine}`
      + (fu.agreement && fu.agreement.status === 'wants_talk' ? '<div class="ag">طلبتَ الحديث مع معلمك أولًا. إن تحدثتما، اختر هنا متى شئت.</div>' : '')
      + `<form method="post" action="/m"><input type="hidden" name="a" value="agree"><input type="hidden" name="f" value="${escapeHtml(fu.id)}"><input type="hidden" name="k" value="${escapeHtml(key)}">`
      + `<p class="sub">ما الخطوة التي ستلتزم بها؟</p>${opts('c', lib.commitments)}`
      + `<p class="sub">وما الذي تحتاجه من معلمك ليساعدك؟</p>${opts('s', lib.supports)}`
      + '<button type="submit" name="st" value="agreed">أوافق</button><button type="submit" name="st" value="wants_talk" class="lite" formnovalidate>أريد أن أتحدث مع معلمي أولًا</button></form>'
      + '<div class="fn">اختيارك يصل لمعلمك، وليس عليه درجة.</div></div>';
  }).join('');
}

/* التقييم الذاتي (المرحلة 2-ب): مرآة حرفية لـSA_ITEMS في app-60 ومفاتيح portal_self_assess (اختبار يقارن). */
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

/* قيم النموذج ← { answers, note } أو null إن نقص بند (لا يُقبل إلا 1..4 لكل بند معروف) */
function readSelfForm(f){
  const answers = {};
  for(const it of SA_ITEMS){
    const v = f[it.key];
    if(typeof v !== 'string' || !/^[1-4]$/.test(v)) return null;
    answers[it.key] = Number(v);
  }
  const note = typeof f.n === 'string' ? f.n.replace(/\r\n?/g, '\n').replace(BIDI_RE, '').trim().slice(0, 300) : '';
  return { answers, note };
}

/* قسم «قيّم نفسك هذا الأسبوع»: بنود بأربع درجات (بلا سكربت؛ required في كل بند)، ممتلئ بتقييمه السابق ليعدّله */
function selfHtml(inbox, note, draft){
  if(!inbox || !inbox.selfAllowed) return '';
  const cur = draft || inbox.self || null;
  const group = part => SA_ITEMS.filter(it => it.part === part).map(it => {
    const v = cur && cur.answers ? cur.answers[it.key] : 0;
    const miss = draft && !v; /* رُفض الإرسال لنقص بند: يُعلَّم البند نفسه */
    return `<fieldset class="sa${miss ? ' miss' : ''}"><legend>${escapeHtml(it.text)}${miss ? ' — لم تختر' : ''}</legend><div class="sa-o">${saOpts(it).map((l, i) =>
      `<label><input type="radio" name="${it.key}" value="${i + 1}"${i === 0 ? ' required' : ''}${v === i + 1 ? ' checked' : ''}><span>${escapeHtml(l)}</span></label>`).join('')}</div></fieldset>`;
  }).join('');
  const form = `<form method="post" action="/m"><input type="hidden" name="a" value="self">`
    + `<p class="sub">التزامي</p>${group('c')}<p class="sub">فهمي للمادة</p>${group('u')}`
    + `<label for="sn">ما الذي تريد أن يعيد معلمك شرحه؟ (اختياري)</label><textarea id="sn" name="n" maxlength="300">${escapeHtml(cur && cur.note ? cur.note : '')}</textarea>`
    + `<button type="submit">${inbox.self ? 'حفظ التعديل' : 'إرسال تقييمي'}</button></form>`;
  const foot = '<div class="fn">تقييمك يصل لمعلمك ليساعدك، وليس عليه درجة. كن صريحًا.</div>';
  /* قيّم نفسه ولا مسودة مرفوضة: ملخص قصير، والنموذج مطويّ تحت «عدّل تقييمي» (بلا سكربت) */
  if(inbox.self && !draft){
    const a = inbox.self.answers;
    const avg = part => { const v = SA_ITEMS.filter(it => it.part === part).map(it => a[it.key]).filter(Boolean); return v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length * 10) / 10 : '—'; };
    return msgBox(note) + `<div class="ev">قيّمت نفسك هذا الأسبوع${inbox.self.at ? ' (' + ltr(escapeHtml(inbox.self.at)) + ')' : ''}: التزامي ${ltr(avg('c') + ' من 4')} · فهمي ${ltr(avg('u') + ' من 4')}</div>`
      + `<details class="sa-ed"><summary>عدّل تقييمي (حتى نهاية الأسبوع)</summary>${form}</details>` + foot;
  }
  return msgBox(note) + form + foot;
}

/* قسم «واجباتي»: واجبات المعلم لشعبته، ورفع صورة أو PDF لكل واجب (حتى 3)، وحالة مراجعة كل ملف وملاحظة المعلم.
   النموذج يعمل بلا سكربت؛ وسكربت صغير (بالـnonce) يصغّر الصور الكبيرة في الجوال قبل الرفع. */
const HW_REVIEW = { pending: 'بانتظار مراجعة معلمك', accepted: 'قبله معلمك', returned: 'أعاده معلمك — صحّح وارفع من جديد' };
function hwHtml(hw, note, noteFor, today){
  if(!hw || !hw.allowed) return '';
  if(!hw.list.length) return msgBox(note) + '<p class="ev">لا واجبات حالية من معلمك.</p>';
  return hw.list.map(h => {
    const files = h.files.map(f => `<div class="hwf ${f.review}">${f.feedback ? '<b>ملاحظة معلمك: <bdi>' + escapeHtml(f.feedback) + '</bdi></b><br>' : ''}`
      + `${f.mime === 'application/pdf' ? 'ملف PDF' : 'صورة'} · ${f.day ? arShortDate(f.day) : ''} · ${escapeHtml(HW_REVIEW[f.review] || HW_REVIEW.pending)}`
      + `${f.note ? '<br><span class="ev">كتبتَ: <bdi>' + escapeHtml(f.note) + '</bdi></span>' : ''}</div>`).join('');
    const active = h.files.filter(f => f.review !== 'returned').length;
    const returned = h.files.some(f => f.review === 'returned');
    const late = today && h.due && h.due < today;
    const pill = !h.files.length ? (late ? '<span class="hwp w">لم تسلّم — متأخر</span>' : '')
      : (returned ? '<span class="hwp w">أُعيد للتصحيح</span>' : (h.files.every(f => f.review === 'accepted') ? '<span class="hwp o">مقبول</span>' : '<span class="hwp">سلّمت</span>'));
    const btn = returned ? 'ارفع التصحيح' : (h.files.length ? 'أضف صفحة' : 'ارفع حلّك');
    const fields = `<form method="post" action="/m" enctype="multipart/form-data" class="hwform"><input type="hidden" name="a" value="hw"><input type="hidden" name="h" value="${escapeHtml(h.id)}">`
        + `<label for="hf-${escapeHtml(h.id)}">اختر صورة الحل أو ملف PDF</label>`
        + `<input type="file" id="hf-${escapeHtml(h.id)}" name="f" accept="image/jpeg,image/png,image/webp,application/pdf" required>`
        + `<input type="text" name="n" maxlength="300" placeholder="ملاحظة لمعلمك (اختياري)" aria-label="ملاحظة لمعلمك">`
        + `<button type="submit">${btn}</button></form>`;
    const form = active >= 3 ? '<div class="fn">رفعت 3 ملفات لهذا الواجب (الحد الأعلى).</div>'
      : (h.files.length && !returned ? `<details class="hwmore"><summary>+ أضف صفحة أخرى</summary>${fields}</details>` : fields);
    return `<div class="card" id="hw-${escapeHtml(h.id)}"><div class="it-h"><b>${escapeHtml(h.title)}</b>${pill}</div>`
      + (h.due ? `<div class="ev">${late ? 'انتهى موعده ' : 'التسليم '}${arShortDate(h.due)}</div>` : '')
      + (noteFor === h.id ? msgBox(note) : '') + files + form + '</div>';
  }).join('') + (note && !hw.list.some(h => h.id === noteFor) ? msgBox(note) : '')
    + '<div class="fn">صوّر حلّك بوضوح. الحد 4 ميجابايت للملف. يصل لمعلمك فقط.</div>';
}

/* رفع ملف واجب: إذن ومسار من القاعدة ← رفع للحاوية الخاصة ← تسجيله (بنفس الفحوص). أي فشل بعد الرفع يمسح الملف.
   ثم مسح ما انتهت مدته من ملفات الصفوف المحذوفة (أفضل جهد). يعيد حالة: ok|gone|off|closed|limit|bad|down */
async function hwUpload(supabase, sess, hid, mime, data, note){
  let r;
  try { r = await supabase.rpc('portal_homework_begin', { p_account: sess.account, p_sv: sess.sv, p_homework: hid, p_mime: mime, p_size: data.length }); } catch(e){ return 'down'; }
  if(r.error || !r.data) return 'down';
  if(r.data.status !== 'ok') return r.data.status;
  const path = String(r.data.path || '');
  if(!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(path)) return 'down';
  const bucket = supabase.storage.from(HW_BUCKET);
  try {
    const up = await bucket.upload(path, data, { contentType: mime, upsert: false, cacheControl: '0' });
    if(up.error) return 'down';
  } catch(e){ return 'down'; }
  let a;
  try { a = await supabase.rpc('portal_homework_attach', { p_account: sess.account, p_sv: sess.sv, p_homework: hid, p_path: path, p_mime: mime, p_size: data.length, p_note: note }); } catch(e){ a = { error: e }; }
  const st = a && !a.error && a.data ? a.data.status : 'down';
  if(st !== 'ok'){ try { await bucket.remove([path]); } catch(e){ /* يبقى ملفًا يتيمًا لا يشير إليه صف */ } return st; }
  try {
    const due = await supabase.rpc('portal_homework_orphans_due', { p_limit: 20 });
    const paths = due && !due.error && Array.isArray(due.data) ? due.data.filter(x => typeof x === 'string') : [];
    if(paths.length){
      const rm = await bucket.remove(paths);
      if(!rm.error) await supabase.rpc('portal_homework_orphans_done', { p_paths: paths });
    }
  } catch(e){ /* المسح يُعاد مع الرفع التالي */ }
  return 'ok';
}
const HW_BUCKET = 'portal-homework';

/* تاريخ اليوم بتوقيت الرياض (YYYY-MM-DD) */
function riyadhToday(now){
  return new Date((now || Date.now()) + 3 * 3600000).toISOString().slice(0, 10);
}

/* تحويل رد portal_student_homework إلى شكل الصفحة (كل شيء من القاعدة يُفحص ويُقصّ) */
function normalizeHomework(r){
  const o = obj(r);
  if(!o || o.status !== 'ok') return null;
  if(o.allowed !== true) return { allowed: false, list: [] };
  const list = (Array.isArray(o.homework) ? o.homework : []).map(x => obj(x)).filter(x => x && UUID_RE.test(String(x.id))).slice(0, 30).map(x => ({
    id: String(x.id), title: typeof x.title === 'string' ? x.title.slice(0, 200) : 'واجب', due: dateOnly(x.due),
    files: (Array.isArray(x.files) ? x.files : []).map(f => obj(f)).filter(Boolean).slice(0, 3).map(f => ({
      mime: f.mime === 'application/pdf' ? 'application/pdf' : 'image', at: msgTime(f.at), day: msgTime(f.at).slice(0, 10),
      review: HW_REVIEW[f.review] ? f.review : 'pending',
      note: typeof f.note === 'string' ? f.note.slice(0, 300) : '', feedback: typeof f.feedback === 'string' ? f.feedback.slice(0, 1000) : '' }))
  }));
  return { allowed: true, list };
}

/* تصغير صور الجوال قبل الرفع (أكبر من 1.5MB ← JPEG بعرض 1800 على الأكثر). فشل أي خطوة = يُرفع الملف كما هو. */
const HW_SCRIPT = "document.querySelectorAll('form.hwform').forEach(function(f){f.addEventListener('submit',function(e){if(f.dataset.busy&&!f.dataset.done){e.preventDefault();return;}f.dataset.busy='1';var b0=f.querySelector('button');if(b0){setTimeout(function(){b0.disabled=true;b0.textContent='جارٍ الرفع...';},0);}var i=f.querySelector('input[type=file]');var x=i&&i.files&&i.files[0];"
  + "if(!x||!/^image\\//.test(x.type)||x.size<1500000||!window.createImageBitmap||!window.DataTransfer||f.dataset.done)return;e.preventDefault();var k=f.querySelector('button');if(k){k.disabled=true;k.textContent='جارٍ التجهيز...';}"
  + "createImageBitmap(x).then(function(b){var s=Math.min(1,1800/Math.max(b.width,b.height));var c=document.createElement('canvas');c.width=Math.round(b.width*s);c.height=Math.round(b.height*s);"
  + "c.getContext('2d').drawImage(b,0,0,c.width,c.height);c.toBlob(function(bl){if(bl){var d=new DataTransfer();d.items.add(new File([bl],'hw.jpg',{type:'image/jpeg'}));i.files=d.files;}f.dataset.done='1';f.submit();},'image/jpeg',0.82);})"
  + "['catch'](function(){f.dataset.done='1';f.submit();});});});";

/* قسم «رسائلي مع المعلم»: يظهر إن سمح المعلم بالرسائل أو بينهما رسائل سابقة.
   الأحدث أسفل والقائمة تبدأ من أسفلها (column-reverse، بلا سكربت). */
function chatHtml(inbox, draft, note){
  if(!inbox || (!inbox.allowed && !inbox.list.length)) return '';
  const list = inbox.list.length
    ? `<div class="chat">${inbox.list.slice().reverse().map(m => `<div class="bub ${m.mine ? 's' : 't'}"><bdi>${escapeHtml(m.body)}</bdi><small>${m.mine ? 'أنت' : 'المعلم'}${m.at ? ' · ' + ltr(escapeHtml(m.at)) : ''}</small></div>`).join('')}</div>`
    : '<p class="ev">لا رسائل بعد. اكتب لمعلمك سؤالك عن المادة أو أي أمر بينك وبينه.</p>';
  const form = inbox.allowed
    ? msgBox(note) + `<form method="post" action="/m"><input type="hidden" name="a" value="msg"><label for="t">رسالة لمعلمك</label>`
      + `<textarea id="t" name="t" maxlength="2000" required>${escapeHtml(draft || '')}</textarea><button type="submit">إرسال</button></form>`
      + '<div class="fn">تصل لمعلمك، ويظهر رده هنا عند فتح الصفحة من جديد. اكتب باحترام، ولا ترسل رقم جوال أو كلمة مرور.</div>'
    : msgBox(note) + '<div class="fn">الإرسال مغلق حاليًا من معلمك.</div>';
  return list + form;
}

function buildStudentPage(data, nonce, meta){
  meta = meta || {};
  const d = data;
  const rules = d.rules;
  const nav = [];
  let body = '';
  const add = (id, title, html) => { nav.push([id, title]); body += sec(id, title, html); };

  /* الرسائل: أولًا إن كان آخرها رد المعلم (ينتظر أن يُقرأ)، وإلا بعد الدرجات */
  const chat = chatHtml(meta.inbox, meta.draft, meta.chatMsg);
  const last = meta.inbox && meta.inbox.list[meta.inbox.list.length - 1];
  const chatFirst = !!(chat && last && !last.mine);
  /* اتفاق ينتظر اختياره: أول الصفحة */
  const agree = agreeHtml(meta.inbox, meta.agreeMsg, meta.agreeFor, 'pending');
  if(agree) add('agree', 'اتفاق المتابعة', agree);
  const agreed = agreeHtml(meta.inbox, agree ? null : meta.agreeMsg, meta.agreeFor, 'done');
  if(chatFirst) add('chat', 'رسائلي مع المعلم', chat);
  /* التقييم الذاتي: أعلى الصفحة ما لم يقيّم نفسه هذا الأسبوع، وبعد تقييمه آخرها (ليعدّله) */
  const selfSec = selfHtml(meta.inbox, meta.selfMsg, meta.selfDraft);
  const selfFirst = !!(selfSec && !meta.inbox.self);
  if(selfFirst) add('self', 'قيّم نفسك هذا الأسبوع', selfSec);
  /* المراجعة قبل الاختبار: مفتوحة لوقت محدود، فتسبق الواجبات والدرجات */
  if(meta.review) add('review', meta.review.title, RV.entryHtml(meta.review));
  /* الواجبات: بعد ما ينتظر ردّه وقبل الدرجات */
  const hwSec = hwHtml(meta.hw, meta.hwMsg, meta.hwFor, meta.today);
  if(hwSec) add('hw', 'واجباتي', hwSec);

  const perf = d.items.filter(i => i.category === 'performance'), tests = d.items.filter(i => i.category === 'tests');
  if(d.items.length){
    let h = '';
    if(perf.length) h += `<p class="sub">الأعمال والمشاركة</p>${itemsHtml(perf, rules)}`;
    if(tests.length) h += `<p class="sub">الاختبارات</p>${itemsHtml(tests, rules)}`;
    h += `<div class="fn">${tests.length && d.testsNote ? escapeHtml(d.testsNote) + ' ' : ''}ما لم يُرصد لا يُحسب عليك. المستوى: متفوق ${ltr(rules.top + '%')} فأكثر · يحتاج تحسين أقل من ${ltr(rules.pass + '%')}.</div>`;
    add('grades', 'درجاتي بالبنود', h);
  }
  if(d.rubric.length){
    add('rubric', 'معايير الاختبارات', d.rubric.map(t => `<div class="card"><div class="it-h"><b>${escapeHtml(t.name)}</b><span>${scoreTxt(t.score, t.max)}</span></div>`
      + (t.criteria.length ? `<div class="tw"><table><thead><tr><th>المعيار</th><th class="n">الدرجة</th><th class="n">المستوى</th></tr></thead><tbody>${t.criteria.map(c =>
        `<tr><td>${escapeHtml(c.name)}</td><td class="n">${scoreTxt(c.got, c.points)}</td><td class="n">${escapeHtml(c.level)}</td></tr>`).join('')}</tbody></table></div>` : '')
      + (t.note ? `<div class="ag">ملاحظة المعلم: ${escapeHtml(t.note)}</div>` : '') + '</div>').join(''));
  }
  if(d.tasks.length){
    add('tasks', 'المهام الأدائية', `<div class="tw"><table><thead><tr><th>المهمة</th><th class="n">الموعد</th><th class="n">النتيجة</th></tr></thead><tbody>${d.tasks.map(t =>
      `<tr><td>${escapeHtml(t.title)}</td><td class="n">${escapeHtml(t.due || '—')}</td><td class="n">${escapeHtml(t.result || '—')}</td></tr>`).join('')}</tbody></table></div>`);
  }
  if(d.homework){
    const c = d.homework.counts;
    add('homework', 'الواجبات', `<div class="cnt"><div><b>${fmt(c.submitted)}</b><small>سلّمت</small></div><div><b>${fmt(c.partial)}</b><small>ناقص</small></div><div><b>${fmt(c.late)}</b><small>متأخر</small></div><div><b>${fmt(c.missing)}</b><small>لم تسلّم</small></div></div>`
      + (d.homework.list.length ? `<div class="tw"><table><thead><tr><th>الواجب</th><th class="n">الموعد</th><th class="n">الحالة</th></tr></thead><tbody>${d.homework.list.map(h =>
        `<tr><td>${escapeHtml(h.title)}</td><td class="n">${escapeHtml(h.due || '—')}</td><td class="n">${escapeHtml(HW_LABELS[h.status])}</td></tr>`).join('')}</tbody></table></div>` : '')
      + `<div class="fn">من ${fmt(c.total)} ${c.total === 1 ? 'واجب محسوب' : 'واجبات محسوبة'} (انتهى موعدها أو بدأ رصدها).</div>`);
  }
  if(d.improve){
    add('improve', 'أنشطة تحسين الدرجات', `<div class="tw"><table><thead><tr><th>النشاط</th><th>نوعه</th><th class="n">درجته</th></tr></thead><tbody>${d.improve.items.map(x =>
      `<tr><td>${escapeHtml(x.name)}</td><td>${escapeHtml(x.type)}</td><td class="n">${scoreTxt(x.score, x.max)}</td></tr>`).join('')}</tbody></table></div>`
      + (d.improve.note ? `<div class="fn">${escapeHtml(d.improve.note)}</div>` : ''));
  }
  if(d.partExtra){
    const px = d.partExtra;
    add('extra', 'رصيد المشاركة الزائد', (px.moves.length ? `<div class="tw"><table><thead><tr><th>نُقل إلى</th><th class="n">من الرصيد</th><th class="n">أُضيف</th></tr></thead><tbody>${px.moves.map(m =>
      `<tr><td>${escapeHtml(m.target)}</td><td class="n">${ltr(fmt(m.used))}</td><td class="n">${ltr('+' + fmt(m.given))}</td></tr>`).join('')}</tbody></table></div>` : '')
      + `<div class="fn">شاركت بعد اكتمال درجة المشاركة ${ltr(fmt(px.extra))} ${px.extra === 1 ? 'مرة' : 'مرات'} فحُفظت رصيدًا لك.${px.avail > 0 ? ' المتبقي في رصيدك: ' + ltr(fmt(px.avail)) + '.' : ''}</div>`);
  }
  if(d.dx.length){
    add('dx', 'التشخيص والتوصيات', d.dx.map(r => `<div class="dx"><div class="it-h"><b>${escapeHtml(r.item || r.domain)}</b>${r.label ? `<span class="chip ${r.kind}">${escapeHtml(r.label)}</span>` : ''}</div>`
      + `<div class="ev">${r.domain ? escapeHtml(r.domain) + ' · ' : ''}${escapeHtml(r.evidence)}</div>`
      + (r.action ? `<div class="act">المقترح: ${escapeHtml(r.action)}</div>` : '') + '</div>').join('')
      + '<div class="fn">التشخيص من رصد معلمك داخل الحصة، ولا يُبنى حكم على مؤشر واحد.</div>');
  }
  if(d.attendance){
    const a = d.attendance, c = a.counts;
    add('attendance', 'الحضور', `<div class="cnt"><div><b>${c.present === null ? '—' : fmt(c.present)}</b><small>حاضر</small></div><div><b>${fmt(c.late)}</b><small>متأخر</small></div><div><b>${fmt(c.absent)}</b><small>غائب</small></div><div><b>${fmt(c.permitted_exit)}</b><small>مستأذن</small></div></div>`
      + (a.list.length ? `<div class="tw"><table><thead><tr><th>التاريخ</th><th class="n">الحصة</th><th class="n">الحالة</th></tr></thead><tbody>${a.list.map(x =>
        `<tr><td>${escapeHtml(x.date || '—')}</td><td class="n">${x.period === null ? '—' : ltr(fmt(x.period))}</td><td class="n">${escapeHtml(ATT_LABELS[x.status])}${x.prev ? ' <span class="ev">(شعبة سابقة)</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '')
      + (a.recorded ? `<div class="fn">من ${ltr(fmt(a.recorded))} حصة رصدها معلمك لشعبتك.</div>` : ''));
  }
  if(d.positives.length){
    add('positives', 'الملاحظات الإيجابية', d.positives.map(x => `<div class="card"><div class="ev">${escapeHtml(x.date)}</div>${escapeHtml(x.text)}</div>`).join(''));
  }
  if(d.followups.length){
    add('followups', 'المتابعات', d.followups.map(f => {
      const st = f.open ? 'مفتوحة' + (f.review ? ' · المراجعة ' + f.review : '') : (OUTCOME_LABELS[f.outcome] || 'مغلقة');
      const ag = f.agreement && (f.agreement.commitment || f.agreement.status === 'wants_talk')
        ? `<div class="ag">${f.agreement.status === 'wants_talk' ? 'طلبت أن تتحدث مع معلمك أولًا.' : 'اتفاقك: ' + escapeHtml(f.agreement.commitment)}${f.agreement.support ? '<br>ما طلبته من معلمك: ' + escapeHtml(f.agreement.support) : ''}</div>` : '';
      return `<div class="card"><div class="it-h"><b>${escapeHtml(f.reason)}</b><span class="ev">${escapeHtml(st)}</span></div><div class="ev">${escapeHtml(f.date)}</div>`
        + (f.before || f.after ? `<div class="ev">قبل: ${escapeHtml(f.before || '—')} · بعد: ${escapeHtml(f.after || 'لا بيانات كافية بعد')}</div>` : '')
        + (f.next ? `<div class="ev">الخطوة التالية: ${escapeHtml(f.next)}</div>` : '') + ag + '</div>';
    }).join(''));
  }
  if(d.incidents.length){
    add('incidents', 'المواقف السلوكية', `<div class="tw"><table><thead><tr><th>التاريخ</th><th>الموقف</th><th class="n">المرحلة</th></tr></thead><tbody>${d.incidents.map(i =>
      `<tr><td class="n">${escapeHtml(i.date)}</td><td>${escapeHtml(i.type || 'مخالفة')}${i.occurrence ? ` <span class="ev">(المرة ${ltr(fmt(i.occurrence))})</span>` : ''}${i.notes ? ' — ' + escapeHtml(i.notes) : ''}${i.letter ? ' <span class="ev">· صدر خطاب إحالة</span>' : ''}</td><td class="n">${escapeHtml(STAGE_LABELS[i.stage] || '')}</td></tr>`).join('')}</tbody></table></div>`
      + '<div class="fn">قسم مستقل، ولا يدخل في درجاتك ولا مستواك.</div>');
  }
  if(d.cases.length){
    add('cases', 'المتابعة الأكاديمية', d.cases.map(c => `<div class="card"><div class="it-h"><b>${escapeHtml(c.subject)}</b><span class="ev">${escapeHtml(CASE_LABELS[c.status] || '')}</span></div>`
      + `<div>${escapeHtml(c.weakness)}</div>${c.plan ? `<div class="ev">الخطة: ${escapeHtml(c.plan)}</div>` : ''}${c.started ? `<div class="ev">بدأت: ${escapeHtml(c.started)}</div>` : ''}${c.letter ? '<div class="ev">صدر خطاب إحالة</div>' : ''}</div>`).join(''));
  }

  if(chat && !chatFirst) add('chat', 'رسائلي مع المعلم', chat);
  if(selfSec && !selfFirst) add('self', 'تقييمي لنفسي هذا الأسبوع', selfSec);
  /* المتفق عليه: آخر الصفحة (يبقى للتذكير). بلا اتفاق معلّق يأخذ رابط #agree فتصل إليه إعادة التوجيه بعد «أوافق» */
  if(agreed) add(agree ? 'agreed' : 'agree', 'اتفاقي مع معلمي', agreed);
  if(meta.unpublished) body = '<div class="msg e">لم ينشر معلمك درجاتك بعد. ستظهر هنا حين ينشرها.</div>' + body;

  const o = d.overall;
  const ok = o.judged ? levelOf(o.pct, rules) : null;
  const kp = d.items.length ? `<div class="kp"><div><b>${o.pts === null ? '—' : scoreTxt(o.pts, o.max)}</b><small>${o.incomplete ? 'المرصود حتى الآن' : 'المجموع'}</small></div>`
    + `<div><b>${pctTxt(o.pct)}</b><small>النسبة</small></div><div><b>${ok ? chip(ok) : '—'}</b><small>المستوى العام</small></div></div>` : '';
  const sem = SEM_NAMES[d.term.semester] || '';
  const sub = [d.student.label, d.subject ? 'مادة ' + d.subject : '', d.teacher ? 'المعلم ' + d.teacher : ''].filter(Boolean).join(' · ');
  const tags = [sem && d.term.year ? escapeHtml(sem) + ' ' + ltr(escapeHtml(d.term.year)) : '',
    meta.publishedAt ? 'آخر تحديث من المعلم: ' + ltr(escapeHtml(meta.publishedAt)) : ''].filter(Boolean);
  const top = `<header class="top"><div class="brand"><img src="/moe-logo.png" alt="وزارة التعليم"><span>${escapeHtml(d.school || 'صفحة الطالب')}</span></div>`
    + `<h1>${escapeHtml(d.student.name || 'صفحتي')}</h1>${sub ? `<p class="who">${escapeHtml(sub)}</p>` : ''}`
    + (tags.length ? `<div class="tags">${tags.map(t => `<span>${t}</span>`).join('')}</div>` : '') + '</header>';
  const navHtml = nav.length > 1 ? `<nav class="nav">${nav.map(([id, t]) => `<a href="#${id}">${escapeHtml(t)}</a>`).join('')}</nav>` : '';
  const empty = body ? '' : '<div class="sec">لا شيء مرصود لك بعد في هذه المادة.</div>';
  const acc = `<section class="sec acc" id="acc"><details><summary>تغيير كلمة المرور</summary><form method="post" action="/m"><input type="hidden" name="a" value="password">`
    + `<label for="o">كلمة المرور الحالية</label><input type="password" id="o" name="o" dir="ltr" autocomplete="current-password" maxlength="100" required>`
    + `<label for="n1">الجديدة</label><input type="password" id="n1" name="n1" dir="ltr" autocomplete="new-password" minlength="6" maxlength="64" required>`
    + `<label for="n2">أعد كتابتها</label><input type="password" id="n2" name="n2" dir="ltr" autocomplete="new-password" minlength="6" maxlength="64" required>`
    + `<button type="submit">حفظ</button></form></details>`
    + `<form method="post" action="/m"><input type="hidden" name="a" value="logout"><button type="submit" class="lite">خروج من هذا الجهاز</button></form></section>`;
  return head('صفحتي' + (d.subject ? ' — ' + d.subject : ''), nonce).replace('</style>', (meta.review ? RV.BTN_CSS : '') + '</style>')
    + `<body><main>${top}<div class="wrap">${kp}${msgBox(meta.msg || (hwSec ? null : meta.hwMsg))}${navHtml}${body}${empty}${acc}`
    + `<p class="foot">ينشر معلمك هذه الصفحة ويحدّثها بنفسه.${meta.inbox && meta.inbox.allowed ? ' لأي سؤال، راسله من «رسائلي مع المعلم».' : ' لأي سؤال عن درجة، كلّم معلمك.'}</p></div></main>${hwSec ? `<script nonce="${escapeHtml(nonce)}">${HW_SCRIPT}</script>` : ''}</body></html>`;
}

/* صفحة المراجعة: /m?p=review */
function buildReviewPage(rv, nonce, o){
  const r = RV.reviewBody(rv, Object.assign({}, o, { note: msgBox(o && o.msg) }));
  return head(rv.title, nonce).replace('</style>', RV.CSS + '</style>')
    + `<body><main><header class="top rv-top"><h1>${escapeHtml(rv.title)}</h1><p class="who">مراجعة وليست اختبارًا · <a href="/m">صفحتي</a></p></header><div class="wrap" id="rvw">${r.html}</div></main>`
    + (r.script ? `<script nonce="${escapeHtml(nonce)}">${RV.SCRIPT}</script>` : '') + '</body></html>';
}

/* «2026-11-30» من طابع زمني — بلا مكتبة تواريخ */
function dateOnly(iso){
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(iso || ''));
  return m ? m[1] : '';
}

/* حساب الجلسة من القاعدة. { ok, data, publishedAt } أو { ok:false, why: 'gone'|'stopped' } ؛ يرمي عند فشل القاعدة */
async function loadSession(supabase, sess){
  const a = await supabase.from('student_portal_accounts').select('id, login_id, teacher_id, student_id, session_version, disabled').eq('id', sess.account).maybeSingle();
  if(a.error) throw a.error;
  const acc = a.data;
  if(!acc || acc.id !== sess.account || Number(acc.session_version) !== sess.sv) return { ok: false, why: 'gone' };
  if(acc.disabled) return { ok: false, why: 'stopped' };
  const p = await supabase.from('profiles').select('disabled').eq('id', acc.teacher_id).maybeSingle();
  if(p.error) throw p.error;
  if(p.data && p.data.disabled) return { ok: false, why: 'stopped' };
  const s = await supabase.from('student_portal_snapshots').select('teacher_id, student_id, payload, published_at')
    .eq('teacher_id', acc.teacher_id).eq('student_id', acc.student_id).maybeSingle();
  if(s.error) throw s.error;
  /* دفاع إضافي: الصورة لطالب الحساب ومعلمه وحده مهما حدث بالاستعلام */
  const snap = s.data && s.data.teacher_id === acc.teacher_id && s.data.student_id === acc.student_id ? s.data : null;
  return { ok: true, account: acc, data: snap ? normalizePayload(snap.payload) : null, publishedAt: snap ? dateOnly(snap.published_at) : '' };
}

function securityHeaders(res, nonce, connect){
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  /* same-origin لا no-referrer: الأخيرة تجعل المتصفح يرسل Origin: null مع نماذج الصفحة نفسها فتُرفض (crossSite).
     ولا يخرج شيء لأي موقع آخر في الحالتين */
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; " + `style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'; font-src 'self'; `
    + (connect ? "connect-src 'self'; " : '') /* صفحة المراجعة وحدها: الحفظ التلقائي */
    + "base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
}
function sendPage(res, status, html, nonce, cookie, connect){
  res.status(status);
  securityHeaders(res, nonce, connect);
  if(cookie) res.setHeader('Set-Cookie', cookie);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
}
const RV_REDIRECT = /^\/m\?p=review(&v=[0-3]|&d=[0-9a-f-]{36}|&ok=saved)?$/;
const REDIRECTS = ['/m?ok=sent#chat', '/m?ok=agreed#agree', '/m?ok=talk#agree', '/m?ok=self#self', '/m?ok=hw#hw'];
function redirect(res, cookie, location){
  res.status(303);
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if(cookie) res.setHeader('Set-Cookie', cookie);
  res.setHeader('Location', REDIRECTS.includes(location) || /^\/m\?ok=hw&h=[0-9a-f-]{36}#hw-[0-9a-f-]{36}$/.test(location) || RV_REDIRECT.test(location) ? location : '/m');
  res.send('');
}

const MSG = {
  bad: { text: 'رقم الدخول أو كلمة المرور غير صحيحة.' },
  locked: { text: 'محاولات خاطئة كثيرة على هذا الحساب. انتظر قليلًا ثم حاول، أو اطلب من معلمك رمزًا جديدًا.' },
  busy: { text: 'محاولات خاطئة كثيرة من هذه الشبكة. انتظر بضع دقائق ثم حاول.' },
  stopped: { text: 'صفحتك موقوفة حاليًا. راجع معلمك.' },
  mismatch: { text: 'كلمتا المرور غير متطابقتين.' },
  weak: { text: 'كلمة المرور قصيرة أو تشبه رقم الدخول أو الرمز: اختر 6 أحرف أو أرقام على الأقل.' },
  out: { ok: true, text: 'خرجت من هذا الجهاز.' },
  changed: { ok: true, text: 'تغيّرت كلمة المرور، وخرجت أجهزتك الأخرى.' },
  oldBad: { text: 'كلمة المرور الحالية غير صحيحة.' },
  down: { text: 'الخدمة غير متاحة الآن. حاول لاحقًا.' },
  sent: { ok: true, text: 'وصلت رسالتك لمعلمك.' },
  agreed: { ok: true, text: 'تم اتفاقكما، ووصل اختيارك لمعلمك. بالتوفيق!' },
  talk: { ok: true, text: 'وصل لمعلمك أنك تريد أن تتحدث معه أولًا.' },
  self: { ok: true, text: 'وصل تقييمك لمعلمك. شكرًا على صراحتك!' },
  selfBad: { text: 'اختر إجابة لكل بند، ثم أرسل.' },
  selfOff: { text: 'التقييم الذاتي مغلق حاليًا من معلمك.' },
  hw: { ok: true, text: 'وصل ملفك لمعلمك، وستظهر مراجعته هنا.' },
  hwType: { text: 'ارفع صورة (JPG أو PNG أو WEBP) أو ملف PDF.' },
  hwBig: { text: 'الملف أكبر من 4 ميجابايت. صوّره بدقة أقل أو قسّمه.' },
  hwOff: { text: 'رفع الواجبات مغلق حاليًا من معلمك.' },
  hwClosed: { text: 'هذا الواجب لم يعد مفتوحًا للرفع.' },
  hwLimit: { text: 'وصلت للحد: 3 ملفات لكل واجب (لا يُحسب ما أعاده معلمك) و15 ملفًا في اليوم.' },
  agreeBad: { text: 'اختر خطوة تلتزم بها وما تحتاجه من معلمك، ثم «أوافق».' },
  agreeDone: { text: 'هذه المتابعة متفق عليها مسبقًا. لتغييرها كلّم معلمك.' },
  agreeGone: { text: 'هذه المتابعة لم تعد مفتوحة للاتفاق.' },
  agreeChanged: { text: 'عدّل معلمك هذه المتابعة. راجع الخيارات واختر من جديد.' },
  msgBad: { text: 'اكتب رسالتك (حتى 2000 حرف).' },
  msgOff: { text: 'الإرسال مغلق حاليًا من معلمك.' },
  msgLimit: { text: 'أرسلت رسائل كثيرة. انتظر قليلًا ثم أرسل.' },
  rvSaved: { ok: true, text: 'حُفظت إجاباتك. أكمل متى شئت من حيث وقفت.' },
  rvMiss: { text: 'بقيت أسئلة بلا إجابة (بالأحمر). أجب عنها ثم تحقق.' },
  rvStale: { text: 'تابعت هذه الجولة من مكان آخر. هذا هو الموضع الذي وصلت إليه.' },
  rvLimit: { text: 'أنهيت جولات كثيرة اليوم. ارتح وعُد غدًا.' },
  card: { ok: true, text: 'رقم دخولك جاهز. اكتب الرمز الذي على بطاقتك أول مرة، أو كلمة مرورك.' },
  other: { text: 'هذا الجوال داخل بحساب طالب آخر. ادخل بحساب البطاقة، أو افتح الصفحة من جوالك.' }
};

/* ---------- اتفاق المتابعة من صفحة الطالب (المرحلة 2-ب) ----------
   مرآة حرفية لمكتبة app-48 (FA_LIBRARY) — اختبار يقارنهما. الطالب يرسل رقم الخيار، والنص يُؤخذ من هنا لا من الطلب. */
const FA_NO_SUPPORT = 'لا أحتاج شيئًا الآن';
const FA_LIBRARY = {
  grades: {
    commitments: ['أسلّم الواجبات في موعدها', 'أراجع الدرس عشر دقائق كل يوم', 'أسأل عمّا لا أفهمه أثناء الحصة'],
    supports: ['أن تعيد لي الشرح', 'أن تذكّرني قبل موعد التسليم', FA_NO_SUPPORT]
  },
  absence: {
    commitments: ['أحضر كل الحصص', 'أخبرك مسبقًا إن تعذّر حضوري', 'أحضر قبل بدء الحصة'],
    supports: ['أن نتحدث عن سبب الغياب', 'أن تذكّرني بلطف', FA_NO_SUPPORT]
  },
  lateness: {
    commitments: ['أصل قبل بدء الحصة', 'أنظّم وقتي لأصل في موعدي', 'أخبرك إن تأخرت لسبب'],
    supports: ['أن نتحدث عن سبب التأخر', 'أن تذكّرني بلطف', FA_NO_SUPPORT]
  },
  exits: {
    commitments: ['أجهّز أغراضي قبل الحصة', 'أستأذن مرة واحدة فقط في الحصة', 'أبقى في مكاني أثناء الشرح'],
    supports: ['أن نتحدث عن سبب خروجي', 'أن تذكّرني بلطف', FA_NO_SUPPORT]
  },
  behavior: {
    commitments: ['أنتبه لطريقة كلامي في الحصة', 'أستأذن قبل الكلام', 'أبقى في مكاني أثناء الشرح'],
    supports: ['أن تغيّر مكان جلوسي', 'أن تنبّهني بإشارة هادئة', FA_NO_SUPPORT]
  },
  /* متابعات التحصيل المقترحة من الدرجات (app-49): مكتبة بحسب نوع الضعف (baseline.focus) */
  grades_homework: {
    commitments: ['أسلّم كل واجب في موعده', 'أكتب مواعيد الواجبات في دفتري', 'أسألك قبل الموعد إن لم أفهم الواجب'],
    supports: ['أن تذكّرني قبل موعد التسليم', 'أن تشرح لي الواجب إن صعب عليّ', FA_NO_SUPPORT]
  },
  grades_tahsili: {
    commitments: ['أراجع الدرس عشر دقائق كل يوم', 'أحلّ التدريبات التي تعطيني إياها', 'أسأل عمّا لا أفهمه أثناء الحصة'],
    supports: ['أن تعيد لي شرح ما فاتني', 'أن تعطيني تدريبات قبل الاختبار', FA_NO_SUPPORT]
  },
  grades_participation: {
    commitments: ['أشارك في الحصة مرة على الأقل', 'أرفع يدي حين أعرف الإجابة', 'أجهّز سؤالًا عن الدرس كل حصة'],
    supports: ['أن تسألني سؤالًا سهلًا لأبدأ', 'أن تشجّعني حين أشارك', FA_NO_SUPPORT]
  },
  other: {
    commitments: ['أحافظ على هدوئي وانتباهي في الحصة', 'أشارك في الحصة مرة على الأقل', 'أتواصل معك إن واجهتني صعوبة'],
    supports: ['أن نتحدث على انفراد', 'أن تتابعني بلطف', FA_NO_SUPPORT]
  }
};
function faLibraryFor(reasonType, focus){
  if(reasonType === 'grades' && focus && FA_LIBRARY['grades_' + focus]) return FA_LIBRARY['grades_' + focus];
  return FA_LIBRARY[reasonType] || FA_LIBRARY.other;
}

/* محارف الاتجاه الخفية (تقلب ترتيب النص المعروض) — تُزال من رسالة الطالب هنا وفي القاعدة */
const BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

/* طلب من موقع آخر؟ Sec-Fetch-Site يحسم إن وُجد (يكتبه المتصفح ولا تزوّره صفحة)، وإلا Origin بمضيف غير مضيف الطلب.
   كان Origin: null يُرفض حتى مع same-origin، فرُفضت كل رسائل الطلاب وواجباتهم (2026-12-23) */
function crossSite(req){
  const h = req.headers || {};
  const sfs = h['sec-fetch-site'];
  if(sfs) return sfs !== 'same-origin' && sfs !== 'none';
  const origin = h.origin;
  if(!origin || origin === 'null') return origin === 'null';
  try { return new URL(origin).host !== String(h.host || ''); } catch(e){ return true; }
}

/* ?ok=sent|agreed|talk بعد إرسال رسالة أو اتفاق (إعادة توجيه بعد POST، فلا يُعاد الإرسال بتحديث الصفحة) */
function queryOk(req){
  let v = req.query && req.query.ok;
  if(v === undefined){
    try { v = new URL(String(req.url || ''), 'http://x').searchParams.get('ok'); } catch(e){ v = null; }
  }
  return v === 'sent' || v === 'agreed' || v === 'talk' || v === 'self' || v === 'hw' ? v : '';
}

/* الواجب الذي رُفع له للتو (?h=) — لعرض النتيجة على بطاقته */
function queryHw(req){
  let v = req.query && req.query.h;
  if(v === undefined){ try { v = new URL(String(req.url || ''), 'http://x').searchParams.get('h'); } catch(e){ v = null; } }
  return typeof v === 'string' && UUID_RE.test(v) ? v : '';
}

/* قيمة نصية من الرابط (?p= ?v= ?d=) */
function queryStr(req, k){
  let v = req.query && req.query[k];
  if(v === undefined){ try { v = new URL(String(req.url || ''), 'http://x').searchParams.get(k); } catch(e){ v = null; } }
  return typeof v === 'string' ? v : '';
}

/* رقم الدخول من رابط البطاقة (?u=) — يُقبل بشكله الصارم فقط، وإلا يُهمل بصمت */
function queryLogin(req){
  let v = req.query && req.query.u;
  if(v === undefined){
    try { v = new URL(String(req.url || ''), 'http://x').searchParams.get('u'); } catch(e){ v = null; }
  }
  if(Array.isArray(v)) v = v[0];
  const login = normLogin(typeof v === 'string' ? v : '');
  return LOGIN_RE.test(login) ? login : '';
}

/* opts: { createClient, url, key, limiter, now } للاختبار؛ الافتراضي: متغيرات البيئة والحزمة تُحمَّل عند الطلب فقط. */
function createHandler(opts){
  opts = opts || {};
  const limiter = opts.limiter || defaultLimiter;
  return async function handler(req, res){
    const url = opts.url !== undefined ? opts.url : process.env.SUPABASE_URL;
    const key = opts.key !== undefined ? opts.key : process.env.SUPABASE_SERVICE_ROLE_KEY;
    const now = opts.now ? opts.now() : Date.now();
    const nonce = nodeCrypto.randomBytes(16).toString('base64');
    const method = req.method;
    if(method !== 'GET' && method !== 'HEAD' && method !== 'POST'){
      res.setHeader('Allow', 'GET, HEAD, POST');
      return sendPage(res, 405, buildMessagePage('غير مسموح', 'طلب غير معروف.', nonce), nonce);
    }
    if(!url || !key) return sendPage(res, 503, buildMessagePage('الخدمة غير متاحة', 'حاول لاحقًا.', nonce), nonce);
    const skey = sessionKey(key);
    const clear = cookieHeader(req, '', 0);
    const createClient = opts.createClient || require('@supabase/supabase-js').createClient;
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const sess = verifySession(skey, readCookie(req, COOKIE), now);
    const ip = clientIp(req);

    /* cardLogin: رقم دخول من رابط بطاقة QR (GET /m?u=…) — يملأ نموذج الدخول فقط، ولا يدخل به أحدًا */
    /* chatMsg: نتيجة إرسال رسالة — تُعرض داخل قسم الرسائل لا أعلى الصفحة */
    const showStudent = async (msg, cookie, cardLogin, draft, chatMsg, agreeMsg, agreeFor, selfMsg, selfDraft, hwMsg, hwFor) => {
      let r;
      try { r = await loadSession(supabase, sess); } catch(e){ return sendPage(res, 503, buildLoginPage(nonce, MSG.down, cardLogin), nonce); }
      if(!r.ok) return sendPage(res, 200, buildLoginPage(nonce, r.why === 'stopped' ? MSG.stopped : null, cardLogin), nonce, clear);
      /* بطاقة طالب آخر على جوال داخل بحساب (أخوان بجوال واحد): نموذج دخول برقم البطاقة بدل صفحة صاحب الجلسة */
      if(cardLogin && r.account.login_id !== cardLogin) return sendPage(res, 200, buildLoginPage(nonce, MSG.other, cardLogin), nonce);
      /* الرسائل (المرحلة 2): فشلها أو غياب الدالة قبل تحديث القاعدة لا يمنع عرض الدرجات */
      let inbox = null;
      if(method !== 'HEAD') try { /* HEAD لا يعلّم رسائل المعلم مقروءة */
        const ib = await supabase.rpc('portal_student_inbox', { p_account: sess.account, p_sv: sess.sv });
        inbox = ib && !ib.error ? normalizeInbox(ib.data) : null;
      } catch(e){ inbox = null; }
      let hw = null;
      if(method !== 'HEAD') try {
        const hr = await supabase.rpc('portal_student_homework', { p_account: sess.account, p_sv: sess.sv });
        hw = hr && !hr.error ? normalizeHomework(hr.data) : null;
      } catch(e){ hw = null; }
      let review = null;
      if(method !== 'HEAD') try {
        const vr = await supabase.rpc('portal_review_state', { p_account: sess.account, p_sv: sess.sv, p_bank: false });
        review = vr && !vr.error ? RV.normalizeReview(vr.data) : null;
      } catch(e){ review = null; }
      const shown = review || (inbox && (inbox.allowed || inbox.list.length || inbox.followups.length || inbox.selfAllowed)) || (hw && hw.allowed);
      if(!r.data && !shown){
        const m = chatMsg || agreeMsg || selfMsg || hwMsg || msg;
        return sendPage(res, 200, buildMessagePage('صفحتك جاهزة', (m && !m.ok ? m.text + ' ' : '') + 'لم ينشر معلمك درجاتك بعد. عُد لاحقًا.', nonce), nonce, cookie);
      }
      const data = r.data || normalizePayload({ v: 1 });
      return sendPage(res, 200, buildStudentPage(data, nonce, { publishedAt: r.publishedAt, msg, inbox, draft, chatMsg, agreeMsg, agreeFor, selfMsg, selfDraft, hw, hwMsg, hwFor, review, today: riyadhToday(now), unpublished: !r.data }), nonce, cookie);
    };

    /* صفحة المراجعة. حالها من القاعدة في كل طلب؛ وإن أغلقها المعلم يعود الطالب لصفحته برسالة */
    const rvCall = async (fn, args) => {
      try { const r = await supabase.rpc(fn, Object.assign({ p_account: sess.account, p_sv: sess.sv }, args)); return r.error || !r.data ? { status: 'down' } : r.data; } catch(e){ return { status: 'down' }; }
    };
    const rvFail = st => st === 'gone' ? sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear)
      : (st === 'off' ? sendPage(res, 200, buildMessagePage('المراجعة مغلقة', 'أغلق معلمك المراجعة الآن. ما أنجزته محفوظ.', nonce), nonce)
        : sendPage(res, 503, buildMessagePage('تعذّر الاتصال', 'لم نستطع الوصول للمراجعة الآن. ارجع وحاول بعد قليل.', nonce), nonce));
    const showReview = async (o) => {
      const d = await rvCall('portal_review_state', { p_bank: false });
      const rv = RV.normalizeReview(d);
      return rv ? sendPage(res, 200, buildReviewPage(rv, nonce, o || {}), nonce, null, true) : rvFail(d.status === 'ok' ? 'down' : d.status);
    };

    if(method !== 'POST'){
      const cardLogin = queryLogin(req);
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, cardLogin ? MSG.card : null, cardLogin), nonce, readCookie(req, COOKIE) ? clear : null);
      if(queryStr(req, 'p') === 'review'){
        const v = queryStr(req, 'v'), d = queryStr(req, 'd');
        return showReview({ view: /^[0-3]$/.test(v) ? Number(v) : null, done: UUID_RE.test(d) ? d : '', msg: queryStr(req, 'ok') === 'saved' ? MSG.rvSaved : null });
      }
      const ok = queryOk(req);
      return showStudent(null, null, cardLogin, '', ok === 'sent' ? MSG.sent : null, ok === 'agreed' ? MSG.agreed : (ok === 'talk' ? MSG.talk : null), null, ok === 'self' ? MSG.self : null, null, ok === 'hw' ? MSG.hw : null, ok === 'hw' ? queryHw(req) : '');
    }

    let f, upload = null;
    const isMultipart = /^multipart\/form-data/i.test(String((req.headers && req.headers['content-type']) || ''));
    try {
      if(isMultipart){ const mp = await readMultipart(req); f = mp.fields; upload = mp.file; if(f.a !== 'hw') throw new BodyError(400); }
      else f = await readForm(req);
    }
    catch(e){ return sendPage(res, e instanceof BodyError ? e.status : 400, buildLoginPage(nonce, MSG.bad), nonce); }
    const act = f.a;
    /* دفاع إضافي فوق SameSite=Lax: أوامر الجلسة لا تُقبل من موقع آخر */
    if((act === 'msg' || act === 'agree' || act === 'self' || act === 'hw' || act === 'password' || act === 'logout' || /^rv-/.test(String(act))) && crossSite(req)){
      return sendPage(res, 403, buildMessagePage('غير مسموح', 'أرسل من صفحتك نفسها.', nonce), nonce);
    }

    if(act === 'logout') return sendPage(res, 200, buildLoginPage(nonce, MSG.out), nonce, clear);

    if(act === 'msg'){
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      const text = typeof f.t === 'string' ? f.t.replace(/\r\n?/g, '\n').replace(BIDI_RE, '').slice(0, 2100) : '';
      if(!text.trim()) return showStudent(null, null, '', text, MSG.msgBad);
      let r;
      try { r = await supabase.rpc('portal_send_message', { p_account: sess.account, p_sv: sess.sv, p_body: text }); } catch(e){ r = { error: e }; }
      if(r.error || !r.data) return showStudent(null, null, '', text, MSG.down);
      const st = r.data.status;
      if(st === 'ok') return redirect(res, null, '/m?ok=sent#chat');
      if(st === 'gone') return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      if(st === 'off') return showStudent(null, null, '', text, MSG.msgOff);
      if(st === 'limit') return showStudent(null, null, '', text, MSG.msgLimit);
      return showStudent(null, null, '', text, MSG.msgBad);
    }

    if(act === 'agree'){
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      const fid = String(f.f || ''), status = f.st === 'wants_talk' ? 'wants_talk' : (f.st === 'agreed' ? 'agreed' : '');
      if(!UUID_RE.test(fid) || !status) return showStudent(null, null, '', '', null, MSG.agreeBad, fid);
      /* الخيارات من مكتبة نوع هذه المتابعة نفسها (تُقرأ من القاعدة بجلسته) — النص لا يأتي من الطلب */
      let ib;
      try { ib = await supabase.rpc('portal_student_inbox', { p_account: sess.account, p_sv: sess.sv }); } catch(e){ ib = { error: e }; }
      const box = ib && !ib.error ? normalizeInbox(ib.data) : null;
      if(!box) return showStudent(null, null, '', '', null, MSG.down, fid);
      const fu = box.followups.find(x => x.id === fid);
      if(!fu) return showStudent(null, null, '', '', null, MSG.agreeGone, fid);
      const key = faLibraryKey(fu.reasonType, fu.focus);
      if(f.k !== key) return showStudent(null, null, '', '', null, MSG.agreeChanged, fid);
      const lib = FA_LIBRARY[key];
      const pick = (list, v) => (typeof v === 'string' && /^\d$/.test(v) && Number(v) < list.length) ? list[Number(v)] : '';
      const commitment = pick(lib.commitments, f.c), support = pick(lib.supports, f.s);
      if(status === 'agreed' && (!commitment || !support)) return showStudent(null, null, '', '', null, MSG.agreeBad, fid);
      let r;
      try { r = await supabase.rpc('portal_followup_agree', { p_account: sess.account, p_sv: sess.sv, p_followup: fid, p_status: status, p_commitment: commitment, p_support: support }); } catch(e){ r = { error: e }; }
      if(r.error || !r.data) return showStudent(null, null, '', '', null, MSG.down, fid);
      const st = r.data.status;
      if(st === 'ok') return redirect(res, null, status === 'agreed' ? '/m?ok=agreed#agree' : '/m?ok=talk#agree');
      if(st === 'gone') return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      if(st === 'done') return showStudent(null, null, '', '', null, MSG.agreeDone, fid);
      if(st === 'closed' || st === 'off') return showStudent(null, null, '', '', null, MSG.agreeGone, fid);
      return showStudent(null, null, '', '', null, MSG.agreeBad, fid);
    }

    if(act === 'self'){
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      const sf = readSelfForm(f);
      /* نقص بند: يُعاد النموذج بما اختاره (لا يضيع) */
      if(!sf){
        const part = { answers: Object.fromEntries(SA_ITEMS.map(it => [it.key, /^[1-4]$/.test(String(f[it.key] || '')) ? Number(f[it.key]) : 0])), note: typeof f.n === 'string' ? f.n.slice(0, 300) : '' };
        return showStudent(null, null, '', '', null, null, null, MSG.selfBad, part);
      }
      let r;
      try { r = await supabase.rpc('portal_self_assess', { p_account: sess.account, p_sv: sess.sv, p_answers: sf.answers, p_note: sf.note }); } catch(e){ r = { error: e }; }
      if(r.error || !r.data) return showStudent(null, null, '', '', null, null, null, MSG.down, sf);
      const st = r.data.status;
      if(st === 'ok') return redirect(res, null, '/m?ok=self#self');
      if(st === 'gone') return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      if(st === 'off') return showStudent(null, null, '', '', null, null, null, MSG.selfOff);
      return showStudent(null, null, '', '', null, null, null, MSG.selfBad, sf);
    }

    if(act === 'hw'){
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      const hid = String(f.h || '');
      const show = m => showStudent(null, null, '', '', null, null, null, null, null, m, hid);
      if(!isMultipart || !UUID_RE.test(hid)) return show(MSG.hwType);
      if(!upload || !upload.data.length) return show(MSG.hwType);
      if(upload.data.length > HW_MAX_FILE) return show(MSG.hwBig);
      const mime = sniffMime(upload.data);
      if(!mime) return show(MSG.hwType);
      const clean = stripImageMeta(upload.data, mime);
      if(!clean || !clean.length) return show(MSG.hwType);
      const note = typeof f.n === 'string' ? f.n.replace(/\r\n?/g, '\n').replace(BIDI_RE, '').trim().slice(0, 300) : '';
      const st = await hwUpload(supabase, sess, hid, mime, clean, note);
      if(st === 'ok') return redirect(res, null, '/m?ok=hw&h=' + hid + '#hw-' + hid);
      if(st === 'gone') return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      return show({ off: MSG.hwOff, closed: MSG.hwClosed, limit: MSG.hwLimit, bad: MSG.hwType }[st] || MSG.down);
    }

    /* المراجعة: بدء جولة، حفظ (تلقائي أو بالزر)، تحقق من قسم، إنهاء */
    if(act === 'rv-auto'){
      const plain = (status, text) => { res.status(status); res.setHeader('Cache-Control', 'no-store, max-age=0'); res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.send(text); };
      if(!sess) return plain(401, 'gone');
      const d = await rvCall('portal_review_state', { p_bank: false });
      const rv = RV.normalizeReview(d);
      if(!rv) return plain(d.status === 'gone' ? 401 : 503, 'down');
      if(!rv.round || rv.round.id !== f.r || String(rv.round.step) !== f.st || rv.round.step > 3) return plain(200, 'stale');
      const r = await rvCall('portal_review_save', { p_round: rv.round.id, p_step: rv.round.step, p_answers: RV.readAnswers(rv.round.questions[rv.round.step], f), p_check: false });
      return plain(r.status === 'ok' || r.status === 'stale' ? 200 : 503, r.status === 'ok' || r.status === 'stale' ? r.status : 'down');
    }
    if(act === 'rv-start' || act === 'rv-save' || act === 'rv-check' || act === 'rv-finish'){
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      const d = await rvCall('portal_review_state', { p_bank: act === 'rv-start' });
      const rv = RV.normalizeReview(d);
      if(!rv) return rvFail(d.status === 'ok' ? 'down' : d.status);
      const again = (msg, more) => sendPage(res, 200, buildReviewPage(rv, nonce, Object.assign({ msg }, more)), nonce, null, true);
      if(act === 'rv-start'){
        if(rv.round) return redirect(res, null, '/m?p=review');
        const made = RV.buildRound(d.bank, Array.isArray(d.seen) ? d.seen : []);
        if(!made) return rvFail('down');
        const r = await rvCall('portal_review_start', { p_review: rv.id, p_questions: made.questions, p_ids: made.ids });
        if(r.status === 'ok') return redirect(res, null, '/m?p=review');
        return r.status === 'limit' ? again(MSG.rvLimit) : rvFail(r.status === 'bad' ? 'down' : r.status);
      }
      if(act === 'rv-finish'){
        const old = rv.history.find(h => h.id === f.r);
        if(old) return redirect(res, null, '/m?p=review&d=' + old.id); /* نقرة مزدوجة أو رجوع */
        if(!rv.round || rv.round.id !== f.r || rv.round.step < 4 || (f.v !== '1' && f.v !== '0')) return again(MSG.rvStale);
        const sc = RV.scoreRound(rv.round.questions, rv.round.answers);
        const r = await rvCall('portal_review_finish', { p_round: rv.round.id, p_self: f.v === '1', p_score: sc.score, p_total: sc.total, p_result: sc.result });
        return r.status === 'ok' ? redirect(res, null, '/m?p=review&d=' + rv.round.id) : (r.status === 'stale' ? again(MSG.rvStale) : rvFail(r.status === 'bad' ? 'down' : r.status));
      }
      if(!rv.round || rv.round.id !== f.r || String(rv.round.step) !== f.st || rv.round.step > 3){
        /* إعادة إرسال «تحقق» لقسم أُقفل للتو (نقرتان أو انقطاع): تصحيحه لا رسالة خطأ */
        if(act === 'rv-check' && rv.round && rv.round.id === f.r && /^[0-3]$/.test(f.st) && Number(f.st) === rv.round.step - 1) return redirect(res, null, '/m?p=review&v=' + f.st);
        return again(MSG.rvStale);
      }
      const step = rv.round.step, answers = RV.readAnswers(rv.round.questions[step], f), check = act === 'rv-check';
      const missing = check && answers.includes(null);
      const r = await rvCall('portal_review_save', { p_round: rv.round.id, p_step: step, p_answers: answers, p_check: check && !missing });
      if(r.status === 'stale') return check ? redirect(res, null, '/m?p=review&v=' + step) : showReview({ msg: MSG.rvStale });
      if(r.status !== 'ok') return r.status === 'gone' || r.status === 'off' ? rvFail(r.status) : again(MSG.down, { draft: answers });
      if(missing) return showReview({ msg: MSG.rvMiss, marks: true }); /* من القاعدة: قد حُفظ بعضها من جهاز آخر */
      return redirect(res, null, check ? '/m?p=review&v=' + step : '/m?p=review&ok=saved');
    }

    if(act === 'password'){
      if(!sess) return sendPage(res, 200, buildLoginPage(nonce, null), nonce, clear);
      const n1 = normSecret(f.n1), n2 = normSecret(f.n2);
      if(n1 !== n2) return showStudent(MSG.mismatch, null);
      const wait = limiter.blockedFor(ip);
      if(wait){ res.setHeader('Retry-After', String(wait)); return showStudent(MSG.busy, null); }
      let r;
      try { r = await supabase.rpc('portal_change_password', { p_account: sess.account, p_sv: sess.sv, p_old: normSecret(f.o), p_new: n1 }); } catch(e){ r = { error: e }; }
      if(r.error || !r.data) return showStudent(MSG.down, null);
      const st = r.data.status;
      if(st === 'ok' && r.data.account === sess.account){
        sess.sv = Number(r.data.sv);
        return showStudent(MSG.changed, cookieHeader(req, signSession(skey, sess.account, sess.sv, now), SESSION_DAYS * 86400));
      }
      if(st === 'weak') return showStudent(MSG.weak, null);
      if(st === 'locked') return showStudent(MSG.locked, null);
      if(st === 'stopped') return sendPage(res, 200, buildLoginPage(nonce, MSG.stopped), nonce, clear);
      limiter.fail(ip);
      return showStudent(MSG.oldBad, null);
    }

    if(act !== 'login' && act !== 'activate') return sendPage(res, 400, buildLoginPage(nonce, null), nonce);
    const login = normLogin(f.u);
    const wait = limiter.blockedFor(ip);
    if(wait){
      res.setHeader('Retry-After', String(wait));
      return sendPage(res, 429, buildLoginPage(nonce, MSG.busy, login), nonce);
    }
    const bad = () => { limiter.fail(ip); return sendPage(res, 200, buildLoginPage(nonce, MSG.bad, login), nonce); };
    if(!LOGIN_RE.test(login)) return bad();

    if(act === 'login'){
      const secret = normSecret(f.p);
      if(!secret) return bad();
      let r;
      try { r = await supabase.rpc('portal_login', { p_login: login, p_secret: secret }); } catch(e){ r = { error: e }; }
      if(r.error || !r.data) return sendPage(res, 503, buildLoginPage(nonce, MSG.down, login), nonce);
      const st = r.data.status;
      if(st === 'ok' && UUID_RE.test(String(r.data.account))) return redirect(res, cookieHeader(req, signSession(skey, r.data.account, r.data.sv, now), SESSION_DAYS * 86400));
      if(st === 'setup') return sendPage(res, 200, buildSetupPage(nonce, null, login, secret), nonce);
      if(st === 'locked') return sendPage(res, 200, buildLoginPage(nonce, MSG.locked, login), nonce);
      if(st === 'stopped') return sendPage(res, 200, buildLoginPage(nonce, MSG.stopped, login), nonce);
      return bad();
    }

    /* activate: الرمز يعود مع النموذج ويُتحقق منه من جديد في الدالة نفسها (لا ثقة بالحقل المخفي) */
    const code = normSecret(f.c);
    const n1 = normSecret(f.n1), n2 = normSecret(f.n2);
    if(!code) return bad();
    if(n1 !== n2) return sendPage(res, 200, buildSetupPage(nonce, MSG.mismatch, login, code), nonce);
    let r;
    try { r = await supabase.rpc('portal_activate', { p_login: login, p_code: code, p_password: n1 }); } catch(e){ r = { error: e }; }
    if(r.error || !r.data) return sendPage(res, 503, buildSetupPage(nonce, MSG.down, login, code), nonce);
    const st = r.data.status;
    if(st === 'ok' && UUID_RE.test(String(r.data.account))) return redirect(res, cookieHeader(req, signSession(skey, r.data.account, r.data.sv, now), SESSION_DAYS * 86400));
    if(st === 'weak') return sendPage(res, 200, buildSetupPage(nonce, MSG.weak, login, code), nonce);
    if(st === 'locked') return sendPage(res, 200, buildLoginPage(nonce, MSG.locked, login), nonce);
    if(st === 'stopped') return sendPage(res, 200, buildLoginPage(nonce, MSG.stopped, login), nonce);
    /* نقرة «حفظ» مزدوجة: الأولى فعّلت الحساب واستهلكت الرمز، فالثانية تفشل؛ ومعها كلمة المرور التي اختارها للتو، فندخله بها */
    let again;
    try { again = await supabase.rpc('portal_login', { p_login: login, p_secret: n1 }); } catch(e){ again = { error: e }; }
    if(!again.error && again.data && again.data.status === 'ok' && UUID_RE.test(String(again.data.account))){
      return redirect(res, cookieHeader(req, signSession(skey, again.data.account, again.data.sv, now), SESSION_DAYS * 86400));
    }
    return bad();
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.normalizePayload = normalizePayload;
module.exports.buildStudentPage = buildStudentPage;
module.exports.buildLoginPage = buildLoginPage;
module.exports.signSession = signSession;
module.exports.verifySession = verifySession;
module.exports.sessionKey = sessionKey;
module.exports.normLogin = normLogin;
module.exports.normSecret = normSecret;
module.exports.loadSession = loadSession;
module.exports.LOGIN_RE = LOGIN_RE;
module.exports.queryLogin = queryLogin;
module.exports.normalizeInbox = normalizeInbox;
module.exports.chatHtml = chatHtml;
module.exports.crossSite = crossSite;
module.exports.FA_LIBRARY = FA_LIBRARY;
module.exports.FA_NO_SUPPORT = FA_NO_SUPPORT;
module.exports.SA_ITEMS = SA_ITEMS;
module.exports.hwHtml = hwHtml;
module.exports.normalizeHomework = normalizeHomework;
module.exports.sniffMime = sniffMime;
module.exports.stripImageMeta = stripImageMeta;
module.exports.readMultipart = readMultipart;
module.exports.SA_SCALES = SA_SCALES;
module.exports.selfHtml = selfHtml;
module.exports.readSelfForm = readSelfForm;
module.exports.agreeHtml = agreeHtml;
