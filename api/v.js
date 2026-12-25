'use strict';
/* ============================================================
   المراجعة برابط مفتوح: /v/<رمز>  (STUDENT-PORTAL.md §6)
   ------------------------------------------------------------
   لطلاب فصول ليست في شاهد: يختار الطالب فصله ثم يحل المراجعة نفسها، بلا حساب ولا كلمة مرور ولا اسم.
   - السحب والتصحيح والرسم والأفعال كلها من _review.js، كصفحة الطالب تمامًا؛ هنا الرمز والجهاز والفصل فقط.
   - الجهاز = رقم عشوائي في كوكي HttpOnly على /v وحدها. من غيّر جهازه أو مسح بيانات متصفحه يبدأ من جديد.
   - لا طريق من هنا لبيانات الطلاب: لا يُنادى إلا review_link_* (بمفتاح الخادم)، ولا تُقرأ جلسة /m (كوكيها على /m).
   - شبكة المدرسة تجمع طلابًا كثيرين في عنوان واحد، فلا يُحجب العنوان عن رابط صحيح بسبب روابط خاطئة (الرمز ≈ 70 بتًا، لا يُخمَّن).
     الحد على بدء الجولات وحده: واسع للعنوان هنا (أفضل جهد، لكل نسخة من الدالة)، والأساس في القاعدة (15 للجهاز و1000 للرابط في اليوم).
   ============================================================ */
const nodeCrypto = require('crypto');
const { createFailureLimiter, clientIp, escapeHtml, GONE_TITLE } = require('./s.js');
const GONE_MSG = 'هذا الرابط غير صحيح أو أُلغي. اطلب الرابط من معلمك مرة أخرى.';
const RV = require('./_review.js');
const M = require('./m.js');

const CODE_RE = /^[a-z2-9]{14}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COOKIE = 'rvd';
const COOKIE_AGE = 90 * 86400;
const MSG = Object.assign({}, M.RV_MSG, {
  rvGroup: { text: 'اختر فصلك من القائمة ثم ابدأ.' },
  rvBusy: { text: 'العدد كبير الآن على هذا الرابط. حاول لاحقًا، وما حللته محفوظ.' },
  rvNew: { ok: true, text: 'صفحة جديدة لطالب آخر. اختر فصلك وابدأ.' }
});

/* بدء الجولات من عنوان واحد: 200 كل 10 دقائق (عدة فصول معًا) */
const defaultLimiter = createFailureLimiter({ max: 200, windowMs: 10 * 60 * 1000 });

function messagePage(title, text, nonce, link){
  return M.head(title, nonce) + `<body><main class="center"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>${link ? `<p><a href="${escapeHtml(link[0])}">${escapeHtml(link[1])}</a></p>` : ''}</main></body></html>`;
}
/* الجوال المشترك (إخوة أو زملاء): جولة جديدة باسم جهاز جديد، بعد تأكيد لأن ما سبق لا يُسترجع */
function newPage(base, nonce){
  return M.head('طالب آخر', nonce).replace('</style>', RV.CSS + '</style>') + `<body><main class="center"><h1>طالب آخر على هذا الجهاز؟</h1><p>تبدأ صفحة جديدة، ولن تستطيع الرجوع إلى الجولة والنتائج السابقة على هذا الجهاز.</p>`
    + `<form method="post" action="${escapeHtml(base)}"><input type="hidden" name="a" value="rv-new"><button type="submit">نعم، ابدأ صفحة جديدة</button></form><a class="btn lite" href="${escapeHtml(base)}">لا، أكمل ما بدأته</a></main></body></html>`;
}

function createHandler(opts){
  opts = opts || {};
  const limiter = opts.limiter || defaultLimiter;
  return async function handler(req, res){
    const url = opts.url !== undefined ? opts.url : process.env.SUPABASE_URL;
    const key = opts.key !== undefined ? opts.key : process.env.SUPABASE_SERVICE_ROLE_KEY;
    const method = req.method;
    const nonce = nodeCrypto.randomBytes(16).toString('base64');
    let cookie = null;
    const send = (status, html, connect) => M.sendPage(res, status, html, nonce, cookie, connect);
    const plain = (status, text) => { res.status(status); res.setHeader('Cache-Control', 'no-store, max-age=0'); res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.send(text); };
    if(method !== 'GET' && method !== 'HEAD' && method !== 'POST'){ res.setHeader('Allow', 'GET, HEAD, POST'); return plain(405, 'method'); }

    const code = M.queryStr(req, 'c');
    const gone = () => send(404, messagePage(GONE_TITLE, GONE_MSG, nonce));
    if(!CODE_RE.test(code)) return gone(); /* لا يصل الشكل الخاطئ للقاعدة */
    const base = '/v/' + code;
    const down = () => send(503, messagePage('تعذّر الاتصال', 'لم نستطع الوصول للمراجعة الآن. حاول بعد قليل.', nonce, [base, 'إعادة المحاولة']));
    if(!url || !key) return down();

    let f = null;
    if(method === 'POST'){
      if(M.crossSite(req)) return send(403, messagePage('غير مسموح', 'أرسل من صفحة المراجعة نفسها.', nonce, [base, 'فتح المراجعة']));
      try { f = await M.readForm(req); }
      catch(e){ return send(e instanceof M.BodyError ? e.status : 400, messagePage('تعذّر الإرسال', 'أعد فتح المراجعة وحاول مرة أخرى.', nonce, [base, 'فتح المراجعة'])); }
    }

    const seen = M.readCookie(req, COOKIE);
    let visitor = seen && UUID_RE.test(seen) ? seen : null;
    const remember = id => { visitor = id; cookie = `${COOKIE}=${visitor}; Path=/v; Max-Age=${COOKIE_AGE}; HttpOnly; SameSite=Lax${M.isLocalHost(req) ? '' : '; Secure'}`; };
    const go = q => { res.status(303); res.setHeader('Cache-Control', 'no-store, max-age=0'); if(cookie) res.setHeader('Set-Cookie', cookie); res.setHeader('Location', base + (q ? '?' + q : '')); res.send(''); };
    if(!visitor){
      if(f){
        /* أرسل بلا كوكي: المتصفح يمنعها أو مسحها. بلا رقم الجهاز لا يُحفظ شيء، فنقولها بدل دورة لا تنتهي */
        if(f.a === 'rv-auto') return plain(401, 'gone');
        return send(200, messagePage('المتصفح لا يحفظ تقدّمك', 'اسمح بملفات تعريف الارتباط (الكوكيز) لهذا الموقع، أو افتح الرابط في متصفح آخر وليس في نافذة خاصة، ثم حاول.', nonce, [base, 'فتح المراجعة']));
      }
      remember(nodeCrypto.randomUUID());
    } else if(!f) remember(visitor); /* كل زيارة تجدّد المدة */
    const isNew = method !== 'POST' && M.queryStr(req, 'new') === '1';

    const createClient = opts.createClient || require('@supabase/supabase-js').createClient;
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const call = async (fn, args) => {
      try { const r = await supabase.rpc('review_link_' + fn, Object.assign({ p_code: code, p_visitor: visitor }, args)); return r.error || !r.data ? { status: 'down' } : r.data; } catch(e){ return { status: 'down' }; }
    };
    const fail = st => st === 'gone' ? gone()
      : (st === 'off' ? send(200, messagePage('المراجعة مغلقة', 'انتهى وقت هذه المراجعة أو أغلقها المعلم.', nonce)) : down());
    const groupsOf = d => (Array.isArray(d.groups) ? d.groups : []).filter(x => typeof x === 'string' && x);
    const page = (d, rv, o) => {
      const groups = groupsOf(d);
      rv.at = { post: base, page: base, sep: '?', home: '', groups: groups.length > 1 ? groups : null, group: d.group || '',
        keep: 'إجاباتك تُحفظ على هذا الجهاز وهذا المتصفح، فتستطيع أن تتوقف وتكمل منه لاحقًا.', eye: 'بلا اسمك: يرى المعلم أعداد كل فصل والمواضيع التي تحتاج شرحًا فقط.',
        foot: d.group ? `<p class="rv-s">${escapeHtml(d.group)} · <a href="${escapeHtml(base)}?new=1">طالب آخر على هذا الجهاز؟</a></p>` : '' };
      return send(200, M.buildReviewPage(rv, nonce, o || {}), true);
    };
    const show = async o => {
      const d = await call('state', { p_bank: false });
      const rv = RV.normalizeReview(d);
      return rv ? page(d, rv, o) : fail(d.status === 'ok' ? 'down' : d.status);
    };

    if(f){
      if(f.a === 'rv-new'){ remember(nodeCrypto.randomUUID()); return go('ok=new'); }
      if(!RV.ACTS.includes(f.a)) return show({});
      if(f.a === 'rv-start'){
        const ip = clientIp(req);
        if(limiter.blockedFor(ip)) return show({ msg: MSG.rvBusy });
        limiter.fail(ip);
      }
      return RV.runAct(f.a, f, {
        msg: MSG, plain, show, page, fail, call, go,
        start: (d) => { const g = groupsOf(d); return { p_group: f.g || (g.includes(d.group) ? d.group : (g.length === 1 ? g[0] : '')) }; }
      });
    }
    if(isNew) return send(200, newPage(base, nonce));
    const w = RV.readView(k => M.queryStr(req, k));
    return show({ view: w.view, done: w.done, msg: w.saved ? MSG.rvSaved : (M.queryStr(req, 'ok') === 'new' ? MSG.rvNew : null) });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.CODE_RE = CODE_RE;
module.exports.COOKIE = COOKIE;
