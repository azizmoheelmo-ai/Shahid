'use strict';
/* ============================================================
   المراجعة قبل الاختبار من صفحة الطالب (STUDENT-PORTAL.md §6)
   ------------------------------------------------------------
   مراجعة لا اختبار: جولة من أربعة أقسام تُسحب عشوائيًا من بنك المعلم، وبعد كل قسم يظهر الصحيح وسببه.
   - البنك في القاعدة وحدها؛ والجولة تحمل نسخة أسئلتها (تعديل البنك لا يمسّ جولة بدأت).
   - الإجابة الصحيحة لا تصل للمتصفح إلا بعد أن يتحقق الطالب من قسمه.
   - يعمل بلا سكربت (زر «احفظ وأكمل لاحقًا»)؛ وسكربت صغير بالـnonce يحفظ وحده أثناء الحل.
   هذا الملف بلا اتصال بالقاعدة: السحب والتصحيح والرسم فقط (m.js ينادي الدوال).
   ============================================================ */
const { escapeHtml } = require('./s.js');

const KINDS = ['tf', 'grammar', 'cloze', 'match'];
const NAMES = { tf: 'فهم القطعة', grammar: 'القواعد', cloze: 'إكمال القطعة', match: 'التعبيرات (Real Talk)' };
const HEADS = { tf: 'اقرأ القطعة ثم اختر صح (True) أو خطأ (False)', grammar: 'اختر الإجابة الصحيحة',
  cloze: 'اقرأ القطعة واختر الكلمة المناسبة لكل فراغ', match: 'اختر المعنى المناسب لكل تعبير (يوجد معنى زائد)' };
/* عدد التعبيرات في الجولة: من البنك (matchN) إن حدده، وإلا 10؛ والمعاني تزيد واحدًا */
const MATCH_N = 10;
const matchN = b => Number.isInteger(b.matchN) && b.matchN >= 1 && b.matchN <= 20 ? b.matchN : MATCH_N;
/* حدود الجاهزية من 100 — مرآتها RV_READY/RV_NEAR في app-63 (اختبار يقارن) */
const READY = 90, NEAR = 75;

function shuffle(list, rnd){
  const a = list.slice();
  for(let i = a.length - 1; i > 0; i--){ const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ترتيب عشوائي يقدّم ما رآه الطالب أقل (فلا تتكرر عليه الأسئلة ما دام في البنك جديد) */
function fresh(list, seen, rnd){
  const n = x => seen.get(x.id) || 0;
  return shuffle(list, rnd).sort((a, b) => n(a) - n(b));
}

function mixed(q, topic, rnd){
  const o = shuffle(q.o.map((t, i) => ({ t, ok: i === q.c })), rnd);
  return { t: q.t || '', o: o.map(x => x.t), c: o.findIndex(x => x.ok), w: q.w || '', k: topic };
}

/* جولة جديدة من البنك ← { questions, ids } أو null إن كان البنك ناقصًا */
function buildRound(bank, seenIds, rnd){
  rnd = rnd || Math.random;
  const b = bank && typeof bank === 'object' ? bank : {};
  if(!KINDS.every(k => Array.isArray(b[k]) && b[k].length)) return null;
  const seen = new Map();
  (seenIds || []).forEach(i => seen.set(i, (seen.get(i) || 0) + 1));
  const tf = fresh(b.tf, seen, rnd)[0], cl = fresh(b.cloze, seen, rnd)[0];
  /* سؤال واحد من كل موضوع قواعد */
  const topics = [...new Set(b.grammar.map(x => x.topic))];
  const gr = shuffle(topics.map(t => fresh(b.grammar.filter(x => x.topic === t), seen, rnd)[0]), rnd);
  /* التعبيرات: لا يجتمع في جولة اثنان من مجموعة متقاربة (g)، ولا المعنى الزائد — وإلا صحّ لتعبير جوابان */
  const n = matchN(b), picked = [], groups = new Set(), means = new Set();
  for(const x of fresh(b.match, seen, rnd)){
    if(picked.length > n) break;
    if((x.g && groups.has(x.g)) || means.has(x.m)) continue;
    if(x.g) groups.add(x.g);
    means.add(x.m); picked.push(x);
  }
  if(picked.length !== n + 1) return null;
  const left = picked.slice(0, n), right = shuffle(picked.map(x => x.m), rnd);
  return {
    ids: [tf.id, cl.id, ...gr.map(x => x.id), ...left.map(x => x.id)],
    questions: [
      { kind: 'tf', title: tf.title, passage: tf.passage, q: shuffle(tf.items, rnd).map(x => ({ t: x.t, o: ['True', 'False'], c: x.c, w: x.w || '', k: NAMES.tf })) },
      { kind: 'grammar', q: gr.map(x => mixed(x, x.topic, rnd)) },
      { kind: 'cloze', title: cl.title, passage: cl.passage, q: cl.items.map(x => mixed({ t: '( ' + x.n + ' )', o: x.o, c: x.c, w: x.w }, NAMES.cloze, rnd)) },
      { kind: 'match', o: right, q: left.map(x => ({ t: x.t, c: right.indexOf(x.m), w: x.w || '', k: NAMES.match })) }
    ]
  };
}

const optsOf = (s, q) => q.o || s.o || [];

/* إجابات قسم من النموذج: رقم الخيار أو null لما لم يُختر */
function readAnswers(section, f){
  return section.q.map((q, i) => {
    const v = f['q' + i];
    return typeof v === 'string' && /^\d{1,2}$/.test(v) && Number(v) < optsOf(section, q).length ? Number(v) : null;
  });
}

/* نتيجة جولة اكتملت: { score, total, result: { s: [[القسم، صحيح، من]], t: [[الموضوع، أخطاء]] } } */
function scoreRound(questions, answers){
  let score = 0, total = 0;
  const s = [], wrong = new Map();
  questions.forEach((sec, si) => {
    const a = Array.isArray(answers[si]) ? answers[si] : [];
    let ok = 0;
    sec.q.forEach((q, i) => { if(a[i] === q.c) ok++; else wrong.set(q.k, (wrong.get(q.k) || 0) + 1); });
    score += ok; total += sec.q.length;
    s.push([NAMES[sec.kind] || '', ok, sec.q.length]);
  });
  return { score, total, result: { s, t: [...wrong.entries()].sort((x, y) => y[1] - x[1]) } };
}

/* ready | near | not | unknown (استعان بغيره: لا حكم) */
function levelKey(score, total, self){
  if(self !== true) return 'unknown';
  const p = total ? 100 * score / total : 0;
  return p >= READY ? 'ready' : (p >= NEAR ? 'near' : 'not');
}
const LEVEL = {
  ready: ['جاهز', 'حللتها بنفسك بهذا المستوى، فأنت أقرب إلى درجة ممتازة بإذن الله.', 'm'],
  near: ['قريب من الجاهزية', 'بقي القليل. راجع المواضيع أدناه ثم ابدأ جولة جديدة.', 'j'],
  not: ['لست جاهزًا بعد', 'ما زال هناك وقت. ابدأ بالمواضيع أدناه ثم أعد المراجعة.', 'w'],
  unknown: ['لا نحكم على هذه الجولة', 'استعنت بغيرك أو بالكتاب، فالدرجة لا تقيس جاهزيتك. ابدأ جولة وحلّها وحدك لتعرف مستواك الحقيقي.', 'j']
};

/* ---------- تطبيع رد القاعدة ---------- */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : null;
function normalizeReview(r){
  const o = obj(r);
  if(!o || o.status !== 'ok' || !UUID_RE.test(String(o.id))) return null;
  const rd = obj(o.round);
  const okRound = rd && UUID_RE.test(String(rd.id)) && Array.isArray(rd.questions) && rd.questions.length === KINDS.length
    && rd.questions.every(s => obj(s) && Array.isArray(s.q) && s.q.length);
  const pairs = x => (Array.isArray(x) ? x : []).filter(Array.isArray).slice(0, 20);
  return {
    id: String(o.id), title: typeof o.title === 'string' ? o.title.slice(0, 80) : 'المراجعة', count: Number(o.count) || 0,
    round: okRound ? { id: String(rd.id), step: Math.max(0, Math.min(4, Number(rd.step) || 0)), questions: rd.questions, answers: Array.isArray(rd.answers) ? rd.answers : [] } : null,
    history: (Array.isArray(o.history) ? o.history : []).map(obj).filter(h => h && UUID_RE.test(String(h.id))).slice(0, 10).map(h => ({
      id: String(h.id), score: Number(h.score) || 0, total: Number(h.total) || 0, self: h.self === true, at: String(h.at || ''),
      s: pairs(h.result && h.result.s).map(x => [String(x[0]), Number(x[1]) || 0, Number(x[2]) || 0]), t: pairs(h.result && h.result.t).map(x => [String(x[0]), Number(x[1]) || 0]) }))
  };
}

/* ---------- الرسم ---------- */
/* زر رابط: في صفحة المراجعة وفي بطاقتها بالصفحة الرئيسية */
const BTN_CSS = "a.btn{display:block;text-align:center;text-decoration:none;font-weight:700;border-radius:12px;padding:11px 14px;margin-top:14px;background:var(--ink);color:#fff}a.btn.lite{background:var(--card);color:var(--ink);border:1px solid var(--line);margin-top:8px}";
const CSS = "#rvw{padding-top:14px}progress{width:100%;height:9px;accent-color:#07a869}.rv-st{display:flex;gap:5px;margin:0 0 12px}.rv-st i{flex:1;height:7px;border-radius:4px;background:#d3dde2}.rv-st i.on{background:#4CB176}"
  + ".en{direction:ltr;text-align:left;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;overflow-wrap:anywhere}"
  + "fieldset.rq{border:0;border-top:1px solid var(--line);padding:12px 0;margin:0;min-width:0}fieldset.rq legend{float:left;width:100%;padding:0;margin:0 0 8px;font-size:1rem}fieldset.rq legend+*{clear:both}"
  + ".ro{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:7px}.ro label{display:block;margin:0;font-weight:400;font-size:1rem;cursor:pointer;position:relative}.ro input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}"
  + ".ro span,.ra{display:block;border:1.5px solid var(--line);border-radius:12px;padding:9px 10px;min-height:46px;text-align:center}.ro input:checked+span{background:#dcebf6;border-color:var(--j);font-weight:700}.ro input:focus-visible+span{outline:3px solid var(--j);outline-offset:1px}"
  + ".ra.g{background:var(--ok-bg);border-color:var(--m);font-weight:700}.ra.b{background:var(--warn-bg);border-color:var(--warn)}"
  + "select{width:100%;font:inherit;font-size:16px;min-height:46px;border:1.5px solid var(--line);border-radius:12px;padding:8px 10px;background:#fff;color:var(--ink)}"
  + ".why{margin:8px 0 0;font-size:.9rem;color:var(--muted)}.why b{color:var(--warn)}.why b.g{color:#1f6b46}.rv-n{font-size:2.6rem;font-weight:700;line-height:1.2;margin:2px 0}"
  + BTN_CSS
  + ".rv-s{font-size:.82rem;color:var(--muted);text-align:center;margin-top:8px;min-height:1.6em}.rv-top{padding-bottom:22px}.rv-top a{color:#dbe8f1}.miss legend{color:var(--warn);font-weight:700}";

/* حفظ تلقائي بعد كل اختيار، وعند إخفاء الصفحة؛ طلب واحد في الوقت كي لا يصل الأقدم بعد الأحدث، والإرسال المتعثر يعود متاحًا بعد 8 ثوانٍ. الفشل لا يوقف الحل: الزر يحفظ أيضًا */
const SCRIPT = "(function(){var f=document.getElementById('rv');if(!f||!window.fetch||!window.URLSearchParams)return;var s=document.getElementById('rvs'),t=0,d=false,busy=false,out=false;"
  + "function body(){var p=new URLSearchParams();new FormData(f).forEach(function(v,k){p.append(k,v)});p.set('a','rv-auto');return p}"
  + "function send(){if(!d||out||busy)return;d=false;busy=true;var bad=false;fetch(f.getAttribute('action'),{method:'POST',body:body(),credentials:'same-origin',keepalive:true}).then(function(r){return r.ok?r.text():Promise.reject()})"
  + ".then(function(x){if(x==='stale'){s.textContent='تابعت هذا القسم من جهاز آخر. حدّث الصفحة.';return}if(x!=='ok')return Promise.reject();if(!d)s.textContent='حُفظت إجاباتك. تستطيع أن تكمل لاحقًا.'})"
  + "['catch'](function(){bad=true;d=true;s.textContent='لم تُحفظ آخر إجابة. تأكد من الاتصال، أو اضغط «احفظ وأكمل لاحقًا».'}).then(function(){busy=false;if(d&&!bad)send()})}"
  + "f.addEventListener('change',function(){d=true;clearTimeout(t);t=setTimeout(send,900)});"
  + "document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden'){clearTimeout(t);send()}});"
  + "f.addEventListener('submit',function(e){if(out){e.preventDefault();return}out=true;clearTimeout(t);setTimeout(function(){out=false},8000)});window.addEventListener('pageshow',function(e){if(e.persisted)out=false})})();";

/* أين تعيش المراجعة: صفحة الطالب (/m) افتراضًا، أو الرابط المفتوح (/v/<رمز>، يضعه v.js في rv.at) */
const PORTAL = { post: '/m', page: '/m?p=review', sep: '&', home: '/m', keep: 'إجاباتك تُحفظ، فتستطيع أن تتوقف وتكمل لاحقًا.', eye: 'ويرى معلمك جولاتك وما تحتاج مراجعته.', groups: null };
const at = rv => rv.at || PORTAL;
const linkTo = (rv, q) => escapeHtml(at(rv).page + (q ? at(rv).sep + q : ''));

const steps = n => `<div class="rv-st" role="img" aria-label="أنهيت ${n} من 4 أقسام">${KINDS.map((_, i) => `<i${i < n ? ' class="on"' : ''}></i>`).join('')}</div>`;
const card = html => `<section class="sec">${html}</section>`;
const passage = s => s.passage ? card(`<h2 class="en">${escapeHtml(s.title || '')}</h2><div class="en">${escapeHtml(String(s.passage).replace(/\( (\d+) \)/g, '(\u00a0$1\u00a0)'))}</div>`) : '';
/* pick: اختيار الفصل قبل الجولة الأولى (الرابط المفتوح وحده) */
const startForm = (rv, label, pick) => { const g = pick && at(rv).groups;
  return `<form method="post" action="${escapeHtml(at(rv).post)}"><input type="hidden" name="a" value="rv-start">`
    + (g ? `<label for="rvg">فصلك</label><select id="rvg" name="g" required><option value="">اختر فصلك</option>${g.map(x => `<option value="${escapeHtml(x)}"${x === at(rv).group ? ' selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>` : '')
    + `<button type="submit">${escapeHtml(label)}</button></form>`; };
const backLink = rv => at(rv).home ? `<a class="btn lite" href="${at(rv).home}">العودة لصفحتي</a>` : '';

/* روابط لتصحيح الأقسام المنتهية في هذه الجولة */
const pastHtml = (rv, r = rv.round) => r.step > 0 ? card(`<h2>راجع ما أنهيته</h2>${r.questions.slice(0, r.step).map((s, i) => `<a class="btn lite" href="${linkTo(rv, 'v=' + i)}">${escapeHtml(NAMES[s.kind])}</a>`).join('')}`) : '';

/* قسم يُحل: إجاباته المحفوظة مختارة. marks: علّم ما لم يُجب (بعد «تحقق» ناقص) */
function sectionHtml(rv, note, draft, marks){
  const r = rv.round, si = r.step, s = r.questions[si], saved = draft || (Array.isArray(r.answers[si]) ? r.answers[si] : []);
  const has = i => Number.isInteger(saved[i]);
  const rows = s.q.map((q, i) => {
    const o = optsOf(s, q);
    const field = s.kind === 'match'
      ? `<select class="en" name="q${i}" aria-label="${escapeHtml(q.t)}"><option value="">Choose…</option>${o.map((t, j) => `<option value="${j}"${saved[i] === j ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select>`
      : `<div class="ro en">${o.map((t, j) => `<label><input type="radio" name="q${i}" value="${j}"${saved[i] === j ? ' checked' : ''}><span>${escapeHtml(t)}</span></label>`).join('')}</div>`;
    return `<fieldset class="rq${(draft || marks) && !has(i) ? ' miss' : ''}"><legend class="en">${escapeHtml(q.t)}</legend>${field}</fieldset>`;
  }).join('');
  return steps(si) + (note || '') + passage(s) + `<form method="post" action="${escapeHtml(at(rv).post)}" id="rv"><input type="hidden" name="r" value="${escapeHtml(r.id)}"><input type="hidden" name="st" value="${si}">`
    + card(`<h2>${escapeHtml(NAMES[s.kind])}</h2><p class="ev">${escapeHtml(HEADS[s.kind])}</p>${rows}`)
    + '<button type="submit" name="a" value="rv-check">أنهيت القسم: صحّح إجاباتي</button><p class="rv-s">بعد التصحيح لا تتغير إجابات هذا القسم.</p><button type="submit" name="a" value="rv-save" class="lite">احفظ وأكمل لاحقًا</button><div class="rv-s" id="rvs" role="status"></div></form>' + pastHtml(rv);
}

/* قسم تحقّق منه الطالب: إجابته والصحيح وسببه */
function checkedHtml(rv, si){
  const r = rv.round, s = r.questions[si], a = Array.isArray(r.answers[si]) ? r.answers[si] : [];
  const ok = s.q.filter((q, i) => a[i] === q.c).length;
  const rows = s.q.map((q, i) => {
    const o = optsOf(s, q), good = a[i] === q.c;
    return `<div class="it"><p class="en">${escapeHtml(q.t)}</p>`
      + `<div class="ra en ${good ? 'g' : 'b'}">${escapeHtml(o[a[i]] === undefined ? '—' : o[a[i]])}</div>`
      + `<p class="why"><b class="${good ? 'g' : ''}">${good ? 'صحيح.' : `الصحيح: <bdi>${escapeHtml(o[q.c])}</bdi>`}</b> ${escapeHtml(q.w)}</p></div>`;
  }).join('');
  return steps(si + 1) + card(`<h2>${escapeHtml(NAMES[s.kind])}: ${ok} من ${s.q.length}</h2><p class="ev">راجع أسباب الأخطاء قبل أن تكمل.</p>`) + passage(s) + card(rows)
    + `<a class="btn" href="${linkTo(rv)}">${si < r.step - 1 ? 'العودة إلى حيث وصلت' : (si < 3 ? 'القسم التالي' : 'عرض النتيجة')}</a>${backLink(rv)}`;
}

function askHtml(rv){
  return steps(4) + card(`<h2>سؤال أخير: كيف حللت؟</h2><p>جوابك لا يغيّر الدرجة، لكنه يحدد معنى النتيجة. كن صريحًا مع نفسك.</p>`
    + `<form method="post" action="${escapeHtml(at(rv).post)}"><input type="hidden" name="a" value="rv-finish"><input type="hidden" name="r" value="${escapeHtml(rv.round.id)}">`
    + '<button type="submit" name="v" value="1">حللت بنفسي</button><button type="submit" name="v" value="0" class="lite">استعنت بغيري أو بالكتاب</button></form>') + pastHtml(rv);
}

const day = iso => { const t = Date.parse(iso); return isFinite(t) ? new Date(t + 3 * 3600000).toISOString().slice(0, 10) : ''; };
function resultHtml(rv, h){
  const lv = LEVEL[levelKey(h.score, h.total, h.self)];
  return card(`<h2>${lv[0]}</h2><p class="rv-n"><bdi>${h.score} / ${h.total}</bdi></p><p>${lv[1]}</p>`)
    + card(`<h2>نتيجتك في كل قسم</h2>${h.s.map(x => `<div class="it"><div class="it-h"><b>${escapeHtml(x[0])}</b><span>${x[1]} من ${x[2]}</span></div><progress max="${x[2] || 1}" value="${x[1]}"></progress></div>`).join('')}`)
    + (h.t.length ? card(`<h2>راجع هذه المواضيع</h2>${h.t.map(x => `<div class="it"><div class="it-h"><b>${escapeHtml(x[0])}</b><span class="ev">الأخطاء: ${x[1]}</span></div></div>`).join('')}`) : '')
    + startForm(rv, 'ابدأ جولة جديدة بأسئلة مختلفة') + backLink(rv);
}

function introHtml(rv, note){
  const hist = rv.history.map(h => { const lv = LEVEL[levelKey(h.score, h.total, h.self)];
    return `<div class="it"><div class="it-h"><b><bdi>${h.score} / ${h.total}</bdi> <span class="ev">${escapeHtml(day(h.at))}</span></b><span class="chip ${lv[2]}">${h.self ? lv[0] : 'بمساعدة'}</span></div></div>`; }).join('');
  return (note || '') + card('<h2>كيف تعمل المراجعة؟</h2><p>40 سؤالًا في أربعة أقسام. هذه مراجعة وليست اختبارًا: بلا وقت، ولا تدخل في درجاتك.</p>'
    + '<p>بعد كل قسم ترى الصحيح وسببه. ' + at(rv).keep + '</p><p><b>حلّها بنفسك</b> لتعرف هل أنت جاهز فعلًا. ' + at(rv).eye + '</p>'
    + startForm(rv, rv.count ? 'ابدأ جولة جديدة بأسئلة مختلفة' : 'ابدأ المراجعة', true)) + (hist ? card(`<h2>جولاتي السابقة</h2>${hist}`) : '') + backLink(rv);
}

/* محتوى صفحة المراجعة ← { html, script }. o: { view: رقم قسم تحقّق منه، done: رقم جولة منتهية، note, draft } */
function reviewBody(rv, o){
  o = o || {};
  const done = o.done && rv.history.find(h => h.id === o.done);
  if(done) return { html: resultHtml(rv, done), script: false };
  if(!rv.round) return { html: introHtml(rv, o.note), script: false };
  if(Number.isInteger(o.view) && o.view >= 0 && o.view < rv.round.step) return { html: checkedHtml(rv, o.view), script: false };
  if(rv.round.step >= 4) return { html: (o.note || '') + askHtml(rv), script: false };
  return { html: sectionHtml(rv, o.note, o.draft, o.marks), script: true };
}

/* بطاقة الدخول في صفحة الطالب الرئيسية */
function entryHtml(rv){
  const h = rv.history[0];
  const line = rv.round ? (rv.round.step >= 4 ? 'أنهيت الأقسام كلها. بقي أن ترى نتيجتك.' : `بدأت جولة ولم تكملها: وصلت للقسم ${rv.round.step + 1} من 4.`)
    : (h ? `آخر جولة: ${h.score} من ${h.total}${h.self ? ' (' + LEVEL[levelKey(h.score, h.total, true)][0] + ')' : ''}.` : 'راجع واعرف هل أنت جاهز.');
  return `<p>${escapeHtml(line)}</p><a class="btn" href="/m?p=review">${rv.round ? 'أكمل من حيث وقفت' : (h ? 'جولة جديدة' : 'ابدأ المراجعة')}</a><div class="fn">مراجعة وليست اختبارًا، ولا تدخل في درجاتك.</div>`;
}

/* ---------- أفعال المراجعة: منطق واحد لصفحة الطالب (m.js) وللرابط المفتوح (v.js) ----------
   io: { call(الدالة، المعاملات) ← رد القاعدة، at?, start? معاملات بدء إضافية، show(o)، page(rv, o)، fail(الحال)، go(لاحقة العنوان)، plain(حالة، نص)، msg } */
const ACTS = ['rv-auto', 'rv-start', 'rv-save', 'rv-check', 'rv-finish'];
async function runAct(act, f, io){
  const d = await io.call('state', { p_bank: act === 'rv-start' });
  const rv = normalizeReview(d), MSG = io.msg;
  if(act === 'rv-auto'){
    if(!rv) return io.plain(d.status === 'gone' ? 401 : 503, 'down');
    if(!rv.round || rv.round.id !== f.r || String(rv.round.step) !== f.st || rv.round.step > 3) return io.plain(200, 'stale');
    const r = await io.call('save', { p_round: rv.round.id, p_step: rv.round.step, p_answers: readAnswers(rv.round.questions[rv.round.step], f), p_check: false });
    return io.plain(r.status === 'ok' || r.status === 'stale' ? 200 : 503, r.status === 'ok' || r.status === 'stale' ? r.status : 'down');
  }
  const fail = st => io.fail(st === 'ok' || st === 'bad' ? 'down' : st);
  if(!rv) return fail(d.status);
  const again = (msg, more) => io.page(d, rv, Object.assign({ msg }, more));
  if(act === 'rv-start'){
    if(rv.round) return io.go('');
    const made = buildRound(d.bank, Array.isArray(d.seen) ? d.seen : []);
    if(!made) return io.fail('down');
    const r = await io.call('start', Object.assign({ p_questions: made.questions, p_ids: made.ids }, io.start(d, rv, f)));
    if(r.status === 'ok') return io.go('');
    return r.status === 'limit' ? again(MSG.rvLimit) : (r.status === 'group' ? again(MSG.rvGroup) : (r.status === 'busy' ? again(MSG.rvBusy) : fail(r.status)));
  }
  if(act === 'rv-finish'){
    const old = rv.history.find(h => h.id === f.r);
    if(old) return io.go('d=' + old.id); /* نقرة مزدوجة أو رجوع */
    if(!rv.round || rv.round.id !== f.r || rv.round.step < 4 || (f.v !== '1' && f.v !== '0')) return again(MSG.rvStale);
    const sc = scoreRound(rv.round.questions, rv.round.answers);
    const r = await io.call('finish', { p_round: rv.round.id, p_self: f.v === '1', p_score: sc.score, p_total: sc.total, p_result: sc.result });
    return r.status === 'ok' ? io.go('d=' + rv.round.id) : (r.status === 'stale' ? again(MSG.rvStale) : fail(r.status));
  }
  if(!rv.round || rv.round.id !== f.r || String(rv.round.step) !== f.st || rv.round.step > 3){
    /* إعادة إرسال «تحقق» لقسم أُقفل للتو (نقرتان أو انقطاع): تصحيحه لا رسالة خطأ */
    if(act === 'rv-check' && rv.round && rv.round.id === f.r && /^[0-3]$/.test(f.st) && Number(f.st) === rv.round.step - 1) return io.go('v=' + f.st);
    return again(MSG.rvStale);
  }
  const step = rv.round.step, answers = readAnswers(rv.round.questions[step], f), check = act === 'rv-check';
  const missing = check && answers.includes(null);
  const r = await io.call('save', { p_round: rv.round.id, p_step: step, p_answers: answers, p_check: check && !missing });
  if(r.status === 'stale') return check ? io.go('v=' + step) : io.show({ msg: MSG.rvStale });
  if(r.status !== 'ok') return r.status === 'gone' || r.status === 'off' ? io.fail(r.status) : again(MSG.down, { draft: answers });
  if(missing) return io.show({ msg: MSG.rvMiss, marks: true }); /* من القاعدة: قد حُفظ بعضها من جهاز آخر */
  return io.go(check ? 'v=' + step : 'ok=saved');
}

/* عرض مطلوب من العنوان: ?v= قسم مصحَّح، ?d= جولة منتهية، ?ok=saved */
function readView(q){
  const v = q('v'), d = q('d');
  return { view: /^[0-3]$/.test(v) ? Number(v) : null, done: UUID_RE.test(d) ? d : '', saved: q('ok') === 'saved' };
}

module.exports = { ACTS, runAct, readView, BTN_CSS, KINDS, NAMES, READY, NEAR, CSS, SCRIPT, buildRound, readAnswers, scoreRound, levelKey, normalizeReview, reviewBody, entryHtml };
