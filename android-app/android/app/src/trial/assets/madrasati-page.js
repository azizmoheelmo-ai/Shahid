/* نقل حضور حصة من شاهد إلى صفحة «الحضور والتحفيز» بمدرستي (نسخة «شاهد تجريبي» وحدها، 2026-12-22).
   يشغّله MadrasatiActivity داخل https://schools.madrasati.sa وحده، وبعد ظهور /Dashboards/Schools (أي بعد الدخول).
   قواعد ثابتة (tests/e2e/madrasati-transfer.spec.js يحرسها):
   - لا يضغط «حفظ» أبدًا، ولا يستدعي GetAttendStudents/SaveAttendStudents، ولا يقرأ كلمة مرور أو كوكيز أو رمز التحقق.
   - لا يعبّئ إلا بعد مطابقة التاريخ والحصة والفصل، وموافقة المعلم على ما سيتغير.
   - الطالب غير المؤكد يُترك كما هو. أي فشل أثناء التعبئة يُرجع ما تغيّر ويتوقف.
   - لا innerHTML (الأسماء نص)، ولا console (لا أسماء في السجلات). */
(function(){
  'use strict';
  if(window.__shMdr) return;
  var FORM = '#UpdateAttendStudents', ROW = FORM + ' tr.attend-row';
  var MAIN = {0: 0, 1: 12, 2: 12, 3: 34, 4: 34};
  var OPT = {0: '#option1-', 12: '#option2-', 34: '#option3-'};
  var DAYS = ['الاحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس', 'الجمعه', 'السبت'];
  var PORD = ['الاولي', 'الثانيه', 'الثالثه', 'الرابعه', 'الخامسه', 'السادسه', 'السابعه', 'الثامنه', 'التاسعه', 'العاشره'];
  var GORD = ['اول', 'ثاني', 'ثالث', 'رابع', 'خامس', 'سادس'];
  var GM = ['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر'];
  var HM = ['محرم', 'صفر', 'ربيع الاول', 'ربيع الاخر', 'جمادي الاولي', 'جمادي الاخره', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعده', 'ذو الحجه'];

  var job = null, st = {phase: 'idle', msg: ''}, timer = null, snap = null, targets = null, busy = false;
  var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
  var arr = function(x){ return Array.prototype.slice.call(x); };

  // ---- نصوص ----------------------------------------------------------------------------------------
  function norm(s){
    return String(s == null ? '' : s)
      .replace(/[٠-٩]/g, function(d){ return d.charCodeAt(0) - 0x660; })
      .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/\s+/g, ' ').trim();
  }
  function visible(el){
    if(!el || !el.isConnected || !el.getClientRects().length) return false;
    var c = getComputedStyle(el); return c.visibility !== 'hidden' && c.display !== 'none';
  }

  // ---- التحقق من الحصة -----------------------------------------------------------------------------
  function hijri(iso){
    try{
      var p = {}; new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC'})
        .formatToParts(new Date(iso + 'T12:00:00Z')).forEach(function(x){ p[x.type] = parseInt(x.value, 10); });
      return p.year > 1300 ? [p.year, p.month, p.day] : null;
    }catch(e){ return null; }
  }
  /* كل التواريخ المكتوبة في النص، وهل كل واحد منها هو تاريخ الحصة */
  function datesIn(t, iso){
    var g = iso.split('-').map(Number), h = hijri(iso), good = 0, bad = 0;
    var same = function(y, m, d){ return (y === g[0] && m === g[1] && d === g[2]) || (!!h && y === h[0] && m === h[1] && d === h[2]); };
    var rest = t.replace(/(\d{1,4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,4})/g, function(_, a, b, c){
      a = +a; b = +b; c = +c;
      var ok = a > 31 ? same(a, b, c) : (same(c, b, a) || (b > 12 && same(c, a, b)));
      if(ok) good++; else bad++;
      return ' | ';
    });
    [GM, HM].forEach(function(names){
      names.forEach(function(n, i){
        rest = rest.replace(new RegExp('(\\d{1,2})\\s*' + n + '\\s*،?\\s*(\\d{4})', 'g'), function(_, d, y){
          if(same(+y, i + 1, +d)) good++; else bad++;
          return ' | ';
        });
      });
    });
    return {good: good, bad: bad, rest: rest};
  }
  function periodsIn(t){
    var out = {}, re = new RegExp('حصه\\s*(?:رقم)?\\s*[:\\-(]?\\s*(\\d{1,2}(?!\\d|\\s*:)|' + PORD.join('|') + ')', 'g'), m;
    while((m = re.exec(t))){ var n = /\d/.test(m[1]) ? +m[1] : PORD.indexOf(m[1]) + 1; if(n >= 1 && n <= 12) out[n] = 1; }
    return Object.keys(out).map(Number);
  }
  function gradeOf(t){
    var set = {};
    t.replace(/الفصل الدراسي\s+\S+/g, ' ').replace(/(ربيع|جمادي)\s+\S+/g, ' ').split(/[^\u0621-\u064A]+/).forEach(function(w){
      var i = GORD.indexOf(w.replace(/^ال/, '')); if(i >= 0) set[i] = 1;
    });
    return Object.keys(set).map(Number);
  }
  function classOk(t){
    var want = gradeOf(norm(job.grade)), got = gradeOf(t);
    if(want.length !== 1 || got.length !== 1 || want[0] !== got[0]) return false;
    var sec = norm(job.section).replace(/^(ال)?(شعبه|فصل)\s*/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if(!sec) return false;
    return new RegExp('(?:فصل|شعبه|ثانوي|متوسط|ابتدائي|' + GORD.join('|') + ')\\s*(?:رقم)?[\\s:\\/\\-–()|]*' + sec + '(?![\\d\\u0621-\\u064A])').test(t.replace(/الفصل الدراسي\s+\S+/g, ' '));
  }
  /* بطاقة الحصة: أصغر جزء ظاهر يذكر رقم الحصة والفصل معًا. والتاريخ إما داخلها، أو أقرب تاريخ مكتوب قبلها
     (في مدرستي: التاريخ فوق، ثم زر الجدول، ثم «الحصة الخامسة / project ثاني 1»؛ صورة المالك 2026-12-22).
     وجود بطاقة حصة أخرى في الصفحة = توقف. why: ما الذي لم يتأكد، ليظهر للمعلم */
  var why = '';
  function lessonProof(){
    var card = null, dates = [], other = false, period = false;
    var anyClass = new RegExp('(?:' + GORD.join('|') + ')\\s*(?:ثانوي|متوسط|ابتدائي|الثانوي|المتوسط|الابتدائي)?[\\s:\\/\\-–()|]*\\d{1,2}(?!\\d)');
    arr(document.body.querySelectorAll('*')).forEach(function(el){
      if(/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|SELECT)$/.test(el.tagName) || el.closest(FORM)) return;
      var raw = el.textContent || ''; if(raw.length < 2 || raw.length > 4000 || !visible(el)) return;
      var vis = (el.innerText || '').replace(/\s+/g, ' ').trim(), t = norm(vis);
      if(!t || t.length > 300) return;
      var d = datesIn(t, job.dateIso);
      if((d.good || d.bad) && t.length <= 60) dates.push({el: el, ok: d.good > 0 && !d.bad, text: vis});
      var p = periodsIn(d.rest);
      if(p.length !== 1) return;
      if(p[0] !== job.period){ if(anyClass.test(d.rest)) other = true; return; }
      period = true;
      if(classOk(d.rest) && (!card || t.length < card.n)) card = {el: el, n: t.length, text: vis, d: d};
    });
    why = '';
    if(!card) why = period ? 'الفصل' : 'رقم الحصة';
    else if(other) why = 'أي حصة هي المفتوحة، فالصفحة تعرض أكثر من حصة';
    if(why) return null;
    if(card.d.good || card.d.bad){ if(card.d.good && !card.d.bad) return card.text.slice(0, 220); why = 'التاريخ'; return null; }
    var before = dates.filter(function(x){ return !x.el.contains(card.el) && (x.el.compareDocumentPosition(card.el) & Node.DOCUMENT_POSITION_FOLLOWING); });
    var near = before[before.length - 1];
    if(!near || !near.ok){ why = 'التاريخ'; return null; }
    return (near.text + ' · ' + card.text).slice(0, 220);
  }

  // ---- قراءة صف الطالب وكتابته ---------------------------------------------------------------------
  function rowInfo(tr){
    var any = tr.querySelector('input[name^="Attend["]'), m = any && /^Attend\[(\d+)\]$/.exec(any.name);
    var name = tr.getAttribute('data-student-name'), id = tr.getAttribute('data-student-id');
    if(!m || !name || !id) return null;
    var i = m[1], main = {};
    for(var v in OPT){
      var x = document.querySelector(OPT[v] + i);
      if(!x && v === '34') continue;   // «متأخر» لا نستعمله، وقد لا يظهر في بعض الصفحات
      if(!x || x.name !== 'Attend[' + i + ']' || String(x.value) !== v || !tr.contains(x)) return null;
      main[v] = x;
    }
    return {tr: tr, i: i, id: id, name: name, key: norm(name), main: main};
  }
  function details(r){ return arr(document.getElementsByName('List[' + r.i + '].AttendStatusId')); }
  function readDetail(r){
    var d = details(r), i;
    for(i = 0; i < d.length; i++) if(/^(radio|checkbox)$/.test(d[i].type)){ if(d[i].checked) return +d[i].value; }
    for(i = 0; i < d.length; i++) if(!/^(radio|checkbox)$/.test(d[i].type) && /^\d+$/.test(d[i].value)) return +d[i].value;
    return null;
  }
  /* رمز الحالة 0-4، أو null لغير المكتملة (كغائب بلا عذر محدد) */
  function read(r){
    var main = null; for(var v in r.main) if(r.main[v].checked) main = +v;
    var d = readDetail(r);
    if(main === 0) return d === null || d === 0 ? 0 : null;
    if(main === null || d === null) return null;
    return MAIN[d] === main && d !== 0 ? d : null;
  }
  function raw(r){ var main = null; for(var v in r.main) if(r.main[v].checked) main = +v; return main + ':' + readDetail(r); }
  async function until(fn, ms){ var t0 = Date.now(); for(;;){ if(fn()) return true; if(Date.now() - t0 > ms) return false; await sleep(60); } }
  async function write(r, code){
    if(read(r) === code) return true;
    var m = r.main[MAIN[code]];
    if(!m.isConnected || m.disabled) return false;
    if(!m.checked) m.click();           // الاختيار الرئيسي أولًا، ثم العذر
    if(!m.checked) return false;
    if(code !== 0){
      var pick = function(){
        return details(r).filter(function(x){
          if(x.disabled) return false;
          if(/^(radio|checkbox)$/.test(x.type)) return +x.value === code;
          return x.tagName === 'SELECT' && arr(x.options).some(function(o){ return o.value !== '' && +o.value === code; });
        })[0];
      };
      await until(function(){ return readDetail(r) === code || pick(); }, 1500);
      if(readDetail(r) !== code){
        var c = pick(); if(!c) return false;
        if(c.tagName === 'SELECT'){ c.value = String(code); c.dispatchEvent(new Event('input', {bubbles: true})); c.dispatchEvent(new Event('change', {bubbles: true})); }
        else c.click();
      }
    }
    return until(function(){ return read(r) === code; }, 1500);
  }
  /* قرار المالك (2026-12-22): ما يُنقل حالتان فقط. المتأخر في شاهد يُنقل حاضرًا، والمستأذن غائبًا، وبلا عذر:
     إن طلبت الصفحة عذرًا فالمعلم يختاره فيها بنفسه */
  var SEND = {present: 0, late: 0, absent: 12, permitted_exit: 12};
  function mainOf(r){ for(var v in r.main) if(r.main[v].checked) return +v; return null; }
  async function mark(r, v){
    var x = r.main[v];
    if(mainOf(r) === v) return true;
    if(!x.isConnected || x.disabled) return false;
    x.click();
    return until(function(){ return mainOf(r) === v; }, 1500);
  }
  function table(){
    var trs = arr(document.querySelectorAll(ROW));
    if(!trs.length) return null;
    var rows = trs.map(rowInfo), seen = {};
    if(rows.some(function(r){ return !r || seen[r.id] || !(seen[r.id] = 1); })) return {broken: true};
    return {rows: rows};
  }

  // ---- المطابقة ------------------------------------------------------------------------------------
  /* شاهد فيه الاسم مختصر غالبًا («محمد سالم الوهمي») ومدرستي فيه الاسم الكامل. لذلك: يُقترح الربط، والمعلم يؤكده مرة واحدة،
     ثم يُحفظ على الجوال: معرّف طالب شاهد ← «معرّف مدرستي|بصمة الاسمين» (بلا أسماء). تغيّر أحد الاسمين يُلغي الربط ويُسأل من جديد. */
  function words(name){
    return norm(name).replace(/[^\u0621-\u064A ]+/g, ' ').replace(/(^| )(?:عبد|ابو|ابا|ام) (?=\S)/g, function(m){ return m.slice(0, -1); })
      .split(' ').filter(function(w){ return w && w !== 'بن' && w !== 'ابن'; });
  }
  function near(a, b){   // كلمة بإملاء قريب: حرف واحد مختلف، أو جزء من اسم مركّب («علي» في «محمدعلي»)
    if(a === b) return true;
    if(Math.min(a.length, b.length) >= 3 && a.length !== b.length){
      var l = a.length > b.length ? a : b, s = l === a ? b : a;
      if(l.length - s.length >= 3 && l.slice(-s.length) === s) return true;
    }
    if(Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
    var i = 0; while(i < a.length && a[i] === b[i]) i++;
    var x = a.slice(i), y = b.slice(i);
    return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
  }
  /* 3 مطابق تمامًا، 2 كل كلمات المختصر في الكامل بالترتيب، 1 مثلها مع كلمة واحدة بإملاء قريب، 0 لا */
  function level(shahid, full){
    if(norm(shahid) === norm(full)) return 3;
    var a = words(shahid), b = words(full);
    if(a.length < 2 || !b.length || a[0] !== b[0]) return 0;
    var fits = function(i, j, slack){
      if(i === a.length) return slack ? 1 : 2;
      for(var k = j; k < b.length; k++){
        if(a[i] === b[k]){ var r = fits(i + 1, k + 1, slack); if(r) return r; }
      }
      if(!slack) for(var q = j; q < b.length; q++) if(near(a[i], b[q])){ var t = fits(i + 1, q + 1, true); if(t) return t; }
      return 0;
    };
    return fits(1, 1, false);
  }
  function stamp(s, r){ var t = norm(s.name) + '|' + r.key, h = 5381; for(var i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return r.id + '|' + h.toString(36); }
  // بعد أن يعتمد شاهد اسم مدرستي يتطابق الاسمان: الربط السابق يبقى صالحًا بلا سؤال جديد
  function linkedTo(link, s, r){ return link === stamp(s, r) || (link.split('|')[0] === r.id && norm(s.name) === r.key); }
  function match(rows){
    var links = job.links || {}, out = {pairs: [], fresh: [], flags: [], open: [], rows: []}, usedR = {}, usedS = {};
    var pair = function(s, r){ usedS[s.id] = usedR[r.id] = 1; return {s: s, r: r, cur: mainOf(r), code: SEND[s.status]}; };
    job.students.forEach(function(s){
      if(!links[s.id]) return;
      var r = rows.filter(function(x){ return linkedTo(String(links[s.id]), s, x); })[0];
      if(r && !usedR[r.id]) out.pairs.push(pair(s, r));
    });
    // من الأقوى للأضعف، ولا يُقترح إلا ما كان وحيدًا من الجهتين في مستواه
    [3, 2, 1].forEach(function(lv){
      var ss = job.students.filter(function(s){ return !usedS[s.id]; }), rr = rows.filter(function(r){ return !usedR[r.id]; }), hit = [];
      ss.forEach(function(s){
        var c = rr.filter(function(r){ return level(s.name, r.name) >= lv; });
        if(c.length === 1 && ss.filter(function(o){ return level(o.name, c[0].name) >= lv; }).length === 1) hit.push([s, c[0]]);
      });
      hit.forEach(function(h){ var p = pair(h[0], h[1]); p.level = lv; out.fresh.push(p); });
    });
    out.open = job.students.filter(function(s){ return !usedS[s.id]; });
    out.rows = rows.filter(function(r){ return !usedR[r.id]; });
    out.pairs = out.pairs.filter(function(p){ if(p.code !== undefined) return true; out.flags.push({name: p.s.name, why: 'حالته في شاهد غير معروفة'}); return false; });
    return out;
  }

  // ---- الواجهة (Shadow DOM، بلا innerHTML) ----------------------------------------------------------
  var host = null, box = null;
  function el(tag, text, css, kids){
    var e = document.createElement(tag); if(text != null) e.textContent = text; if(css) e.style.cssText = css;
    (kids || []).forEach(function(k){ e.appendChild(k); }); return e;
  }
  function btn(text, id, fn, main){
    var b = el('button', text, 'flex:1;min-height:46px;padding:8px 12px;border-radius:10px;font:600 15px sans-serif;border:1px solid #0b6b4f;' + (main ? 'background:#0b6b4f;color:#fff;' : 'background:#fff;color:#0b6b4f;'));
    b.type = 'button'; b.id = id; b.addEventListener('click', fn); return b;
  }
  function panel(top){
    if(!host || !host.isConnected){
      host = document.createElement('div'); host.id = 'shahidPanel';
      box = document.createElement('div'); box.dir = 'rtl';
      host.attachShadow({mode: 'open'}).appendChild(box);
      document.documentElement.appendChild(host);
    }
    host.style.cssText = 'all:initial;position:fixed;left:0;right:0;z-index:2147483647;' + (top ? 'top:0;' : 'bottom:0;');
    box.style.cssText = 'box-sizing:border-box;max-height:78vh;overflow:auto;background:#fff;color:#111;font:15px/1.6 sans-serif;padding:12px 14px;box-shadow:0 0 18px rgba(0,0,0,.35);' + (top ? 'border-radius:0 0 14px 14px;' : 'border-radius:14px 14px 0 0;');
    box.textContent = '';
    return box;
  }
  var lastMsg = '';
  function banner(msg, buttons, top){
    if(msg === lastMsg && host && host.isConnected && !buttons) return;
    lastMsg = msg; var b = panel(top); var t = el('div', msg, 'font-weight:600;white-space:pre-line;'); t.id = 'msg'; b.appendChild(t);
    if(buttons) b.appendChild(el('div', null, 'display:flex;gap:8px;margin-top:10px;', buttons));
  }
  function set(phase, msg){ st.phase = phase; st.msg = msg; }
  function stop(msg){
    clearInterval(timer); timer = null; set('stopped', msg);
    banner('⛔ توقفت: ' + msg + '\nلم يُحفظ شيء.', [btn('حاول من جديد', 'retry', restart), btn('إخفاء', 'hide', function(){ host.remove(); })]);
  }
  function restart(){ snap = null; targets = null; steps({}); set('nav', ''); lastMsg = ''; proofSince = 0; loop(); }

  // ---- الوصول إلى صفحة الحضور ------------------------------------------------------------------------
  /* عدّاد خطوات بلا أسماء: كل خطوة تُضغط آليًا مرة واحدة، ثم يُطلب من المعلم ضغطها */
  function steps(v){
    try{
      if(v){ sessionStorage.setItem('shMdrSteps', JSON.stringify({job: job.run, s: v})); return v; }
      var o = JSON.parse(sessionStorage.getItem('shMdrSteps') || 'null'); return o && o.job === job.run ? o.s : {};
    }catch(e){ return v || {timetable: 1, school: 1, cell: 1, attend: 1}; }
  }
  function press(e){
    if(!e || /حفظ|save|submit/i.test(norm(e.textContent) + ' ' + (e.id || '') + ' ' + (e.type === 'submit' && e.form ? 'submit' : ''))) return false;
    e.click(); return true;
  }
  function byText(text, skip){
    var t = norm(text), l = arr(document.querySelectorAll('a, button, [role="button"], [role="tab"], [onclick]')).filter(function(e){
      var x = norm(e.textContent); return x.indexOf(t) >= 0 && x.length <= t.length + 6 && visible(e) && !(skip && e.closest(skip));
    });
    return l.filter(function(e){ return !l.some(function(o){ return o !== e && e.contains(o); }); });
  }
  function timetableCell(){
    var day = DAYS[new Date(job.dateIso + 'T12:00:00Z').getUTCDay()], res = null;
    arr(document.querySelectorAll('table')).some(function(tb){
      if(!visible(tb) || tb.closest(FORM) || !tb.rows.length) return false;
      var rows = arr(tb.rows), head = rows[0], col = -1, n = 0;
      if(arr(tb.querySelectorAll('[colspan],[rowspan]')).some(function(c){ return c.colSpan > 1 || c.rowSpan > 1; })) return false;
      arr(head.cells).forEach(function(c, i){
        var x = norm(c.innerText), p = periodsIn(x), k = /^\d{1,2}$/.test(x) ? +x : p.length === 1 ? p[0] : PORD.indexOf(x) + 1;
        if(k === job.period){ col = i; n++; }
      });
      var hit = rows.slice(1).filter(function(r){ return r.cells[0] && norm(r.cells[0].innerText).split(/[^\u0621-\u064A]+/).indexOf(day) >= 0; });
      if(n !== 1 || col < 1 || hit.length !== 1) return false;
      res = {el: null}; var cell = hit[0].cells[col];
      if(cell){
        var c = arr(cell.querySelectorAll('a, button, [role="button"], [onclick]')).filter(visible);
        c = c.filter(function(e){ return !c.some(function(o){ return o !== e && o.contains(e); }); });
        if(!c.length && cell.hasAttribute('onclick')) c = [cell];
        if(c.length === 1) res.el = c[0];
      }
      return true;
    });
    return res;
  }
  var proofSince = 0, clickedAt = 0;
  function auto(key, e, waiting, ask){
    var s = steps();
    if(e && !s[key]){ s[key] = 1; steps(s); if(press(e)){ clickedAt = Date.now(); banner(waiting); return; } }
    if(Date.now() - clickedAt > 6000) banner(ask);
  }
  function tick(){
    if(busy) return;
    var form = document.querySelector(FORM), t = form ? table() : null;
    if(t && visible(t.broken ? form : t.rows[0].tr)){
      if(t.broken) return stop('تغيّرت صفحة الحضور في مدرستي ولا أستطيع التعبئة بأمان. انسخ التقرير وأرسله للمطوّر.');
      var proof = lessonProof();
      if(!proof){ proofSince = proofSince || Date.now(); if(Date.now() - proofSince > 6000) stop('هل هذه ' + lessonName() + '؟ لم أتأكد من: ' + why + '.'); return; }
      clearInterval(timer); timer = null;
      if(job.targets && oldMatches(t.rows, job.targets)) return saved();
      return review(t.rows, proof);
    }
    if(job.targets){ banner('عُبّئ ولم يتأكد الحفظ. إن كنت حفظت، افتح الحضور للحصة نفسها لأتأكد.', null, true); return; }
    var cell = timetableCell(), at = byText('الحضور والتحفيز'), manage = !cell && norm(document.body.innerText).indexOf('اداره الحصص') >= 0;
    if(manage && at.length){
      if(!lessonProof()){ proofSince = proofSince || Date.now(); if(Date.now() - proofSince > 8000) stop('هل هذه ' + lessonName() + '؟ لم أتأكد من: ' + why + '.'); return; }
      proofSince = 0;
      return auto('attend', at.length === 1 ? at[0] : null, 'الحصة مطابقة ✓ أفتح الحضور…', 'الحصة مطابقة ✓ اضغط «الحضور والتحفيز»');
    }
    if(cell) return auto('cell', cell.el, 'أفتح الحصة…', 'اضغط في الجدول: ' + lessonName());
    var tt = byText('الجدول الدراسي');
    if(tt.length) return auto('timetable', tt.length === 1 ? tt[0] : null, 'أفتح الجدول الدراسي…', 'اضغط «الجدول الدراسي»، ثم ' + lessonName());
    if(/^\/dashboards\/schools\/?$/i.test(location.pathname)){
      var sc = byText('الصفحة الرئيسية', 'nav, header, footer, aside, .breadcrumb');
      return auto('school', sc.length === 1 ? sc[0] : null, 'أفتح صفحة المدرسة…', 'اضغط «الصفحة الرئيسية» في بطاقة مدرستك');
    }
    if(Date.now() - clickedAt > 6000) banner('افتح «الجدول الدراسي»، ثم ' + lessonName() + '، وأكمل أنا.');
  }
  function lessonName(){ var g = job.dateIso.split('-'); return job.label + '، ' + job.dayName + ' ' + (+g[2]) + '/' + (+g[1]) + '، الحصة ' + job.period; }
  function loop(){ clearInterval(timer); timer = setInterval(tick, 500); tick(); }

  // ---- المراجعة والتعبئة ----------------------------------------------------------------------------
  var CB = 'width:22px;height:22px;flex:none;';
  function cancelBtn(){
    return btn('إلغاء', 'cancel', function(){ set('stopped', 'ألغيت النقل'); banner('ألغيت النقل. لم يتغير شيء.', [btn('حاول من جديد', 'retry', restart), btn('إخفاء', 'hide', function(){ host.remove(); })]); });
  }
  /* شاشة الربط: تظهر لمن لم يُربط بعد فقط. الإملاء القريب بلا علامة مسبقة: يؤكده المعلم واحدًا واحدًا */
  function linkStep(rows, proof, m){
    set('link', '');
    var b = panel(false), picks = [], sels = [];
    b.appendChild(el('div', 'ربط الأسماء (مرة واحدة)', 'font-weight:700;font-size:17px;'));
    b.appendChild(el('div', 'الاسم في شاهد، وتحته اسمه في مدرستي. أزل العلامة عن أي ربط خاطئ.', 'font-size:13px;color:#555;'));
    var line = function(p){
      var c = document.createElement('input'); c.type = 'checkbox'; c.checked = p.level > 1; c.style.cssText = CB; c.setAttribute('aria-label', 'ربط ' + p.s.name); picks.push([c, p]);
      return el('label', null, 'display:flex;gap:10px;align-items:center;border-top:1px solid #ddd;padding:7px 0;', [c, el('div', null, '', [el('div', p.s.name, 'font-weight:600;'), el('div', p.r.name, 'font-size:13px;color:#0b6b4f;')])]);
    };
    var group = function(title, id, css, kids){ if(!kids.length) return; var g = el('div', null, 'margin-top:10px;' + css, [el('div', title, 'font-weight:700;')].concat(kids)); g.id = id; b.appendChild(g); };
    group('⚠ إملاء مختلف: ضع علامة إن كان الطالب نفسه', 'near', 'background:#fff4d6;border-radius:10px;padding:8px 10px;', m.fresh.filter(function(p){ return p.level === 1; }).map(line));
    group('⚠ لم أعرفهم: اختر الاسم، أو اتركه', 'open', 'background:#fff4d6;border-radius:10px;padding:8px 10px;', !m.rows.length ? [] : m.open.map(function(s){
      var x = document.createElement('select'); x.style.cssText = 'width:100%;min-height:42px;font:14px sans-serif;'; x.setAttribute('aria-label', 'اسم ' + s.name + ' في مدرستي');
      x.appendChild(new Option('— اتركه —', '')); m.rows.forEach(function(r){ x.appendChild(new Option(r.name, r.id)); }); sels.push([x, s]);
      return el('div', null, 'padding:6px 0;', [el('div', s.name, 'font-weight:600;'), x]);
    }));
    group('مقترحة (' + m.fresh.filter(function(p){ return p.level > 1; }).length + ')', 'sure', '', m.fresh.filter(function(p){ return p.level > 1; }).map(line));
    var err = el('div', '', 'font-size:13px;color:#8a2c2c;'); err.id = 'need';
    b.appendChild(el('div', null, 'position:sticky;bottom:-12px;background:#fff;padding:10px 0 12px;', [err, el('div', null, 'display:flex;gap:8px;', [btn('الأسماء صحيحة، تابع', 'link', function(){
      var now = table(), chosen = {}, add = {}, dup = false;
      if(!now || now.broken || rows.some(function(r, i){ return !now.rows[i] || now.rows[i].tr !== r.tr || now.rows[i].id !== r.id || now.rows[i].key !== r.key; })) return stop('تغيّرت الصفحة أثناء المراجعة.');
      picks.forEach(function(x){ if(x[0].checked) add[x[1].s.id] = stamp(x[1].s, x[1].r); });
      sels.forEach(function(x){ var r = m.rows.filter(function(q){ return q.id === x[0].value; })[0]; if(!r) return; if(chosen[r.id]) dup = true; chosen[r.id] = 1; add[x[1].id] = stamp(x[1], r); });
      if(dup){ err.textContent = 'اخترت الاسم نفسه لطالبين. عدّل الاختيار.'; return; }
      job.links = Object.assign({}, job.links, add); st.links = Object.assign({}, st.links, add);
      review(rows, proof, true);
    }, true), cancelBtn()])]));
  }
  function review(rows, proof, linked){
    var m = match(rows), b, fill, picks = [];
    if(!linked && (m.fresh.length || (m.open.length && m.rows.length))) return linkStep(rows, proof, m);
    // اسم مدرستي هو المعتمد (قرار المالك): أسماء المربوطين المختلفة تعود إلى شاهد ليعتمدها
    st.names = {};
    m.pairs.forEach(function(p){ var n = p.r.name.replace(/\s+/g, ' ').trim(); if(n && n !== p.s.name) st.names[p.s.id] = n; });
    // ما لم يؤكده المعلم لا يُنقل
    m.fresh.forEach(function(p){ m.flags.push({name: p.s.name, why: 'لم يُربط باسمه في مدرستي'}); });
    m.open.forEach(function(s){ m.flags.push({name: s.name, why: 'لم يُربط باسمه في مدرستي'}); });
    if(m.rows.length > m.open.length) m.rows.slice(0).forEach(function(r){ m.flags.push({name: r.name, why: 'في مدرستي وغير مربوط بأحد في شاهد'}); });
    set('review', '');
    b = panel(false);
    b.appendChild(el('div', 'مراجعة قبل التعبئة', 'font-weight:700;font-size:17px;'));
    b.appendChild(el('div', '✓ التاريخ  ✓ الحصة  ✓ الفصل', 'color:#0b6b4f;font-weight:600;'));
    b.appendChild(el('div', 'كما في مدرستي: ' + proof, 'font-size:12.5px;color:#555;'));
    var list = el('div'); list.id = 'changes';
    m.pairs.forEach(function(p){
      if(p.cur === p.code) return;
      var c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.style.cssText = CB;
      c.setAttribute('aria-label', 'تعبئة ' + p.s.name);
      p.on = c; picks.push(p);
      var kids = [el('label', null, 'display:flex;gap:8px;align-items:center;font-weight:600;', [c, el('span', p.s.name)]),
        el('div', 'في مدرستي: ' + (p.cur === null ? 'غير محدد' : {0: 'حاضر', 12: 'غائب', 34: 'متأخر'}[p.cur]) + ' ← سيصبح: ' + (p.code ? 'غائب' : 'حاضر')
          + ({late: ' (متأخر في شاهد)', permitted_exit: ' (مستأذن في شاهد)'}[p.s.status] || ''), 'font-size:13px;color:#333;')];
      list.appendChild(el('div', null, 'border-top:1px solid #ddd;padding:8px 0;', kids));
    });
    if(!picks.length) list.appendChild(el('div', 'لا شيء يتغير: كل الحالات المطابقة متساوية.', 'padding:8px 0;'));
    b.appendChild(el('div', 'ما سيتغير', 'font-weight:700;margin-top:8px;'));
    b.appendChild(list);
    if(m.flags.length){
      var f = el('div', null, 'background:#fff4d6;border-radius:10px;padding:8px 10px;margin-top:8px;'); f.id = 'flags';
      f.appendChild(el('div', '⚠ يحتاج انتباهك (' + m.flags.length + ')، لن ألمسهم:', 'font-weight:700;'));
      m.flags.forEach(function(x){ f.appendChild(el('div', x.name + ': ' + x.why, 'font-size:13.5px;')); });
      b.appendChild(f);
    }
    fill = btn('عبّئ الآن', 'fill', function(){ go(); }, true);
    b.appendChild(el('div', null, 'display:flex;gap:8px;margin-top:12px;', [fill, cancelBtn()]));
    var need = el('div', '', 'font-size:13px;color:#8a2c2c;margin-top:6px;'); need.id = 'need'; b.appendChild(need);
    picks.forEach(function(p){ p.on.addEventListener('change', refresh); });
    function refresh(){
      var on = picks.filter(function(p){ return p.on.checked; });
      var why = !on.length ? 'لا يوجد ما يُعبّأ' : '';
      need.textContent = why; fill.disabled = !!why; fill.style.opacity = why ? .45 : 1;
    }
    refresh();

    async function go(){
      if(busy || fill.disabled) return;
      busy = true; fill.disabled = true;
      try{
        var on = picks.filter(function(p){ return p.on.checked; }), now = table();
        // الصفحة قد تكون تغيّرت والنافذة مفتوحة: كل شيء يُفحص من جديد قبل أول نقرة
        if(!now || now.broken || now.rows.length !== rows.length || !lessonProof() ||
           rows.some(function(r, i){ return now.rows[i].tr !== r.tr || now.rows[i].id !== r.id; })) return stop('تغيّرت الصفحة أثناء المراجعة.');
        snap = rows.map(function(r){ return {r: r, code: read(r), raw: raw(r)}; });
        var want = {}; on.forEach(function(p){ want[p.r.id] = p.code; });
        banner('جارٍ التعبئة…', null, true);
        for(var i = 0; i < on.length; i++) if(!(await mark(on[i].r, on[i].code))) return await undo('لم أستطع اختيار حالة أحد الطلاب.');
        await sleep(250);
        // إعادة القراءة: المطلوب كما طُلب، ومن لم يُطلب لم يتغيّر
        var bad = snap.some(function(x){ return !x.r.tr.isConnected || (want[x.r.id] !== undefined ? mainOf(x.r) !== want[x.r.id] : raw(x.r) !== x.raw); });
        if(bad) return await undo('الحالات بعد التعبئة لا تطابق المطلوب.');
        targets = want;
        st.targets = want; st.left = m.flags.length + picks.length - on.length;
        set('filled', '');
        filled(on.length);
      }catch(e){ await undo('حدث خطأ أثناء التعبئة.'); }
      finally{ busy = false; }
    }
  }
  function filled(n){
    banner('عُبّئ ' + n + ' ولم يُحفظ. راجع ثم اضغط «حفظ» في الصفحة بنفسك.', [btn('تراجع', 'undo', async function(){
      if(busy) return; busy = true; try{ await undo(null); } finally{ busy = false; }
    })], true);
    watchSave();
  }
  async function undo(why){
    var ok = true, s = snap || [];
    for(var i = 0; i < s.length; i++){
      if(raw(s[i].r) === s[i].raw) continue;
      if(s[i].code === null || !(await write(s[i].r, s[i].code))) ok = false;
    }
    await sleep(150);
    ok = ok && s.every(function(x){ return x.r.tr.isConnected && raw(x.r) === x.raw; });
    targets = null; delete st.targets; unwatch();
    set('stopped', why || 'تراجعت عن التعبئة');
    var tail = ok ? 'رجعت الحالات كما كانت.' : 'لم ترجع كل الحالات. لا تضغط «حفظ»، واضغط «تحديث» أعلى الشاشة لإلغاء التعبئة.';
    banner((why ? '⛔ توقفت: ' + why + '\n' : 'تم التراجع. ') + tail + '\nلم يُحفظ شيء.', [btn('حاول من جديد', 'retry', restart), btn('إخفاء', 'hide', function(){ host.remove(); })]);
  }

  // ---- هل نجح الحفظ؟ -------------------------------------------------------------------------------
  function oldMatches(rows, want){
    var ids = Object.keys(want), by = {}; rows.forEach(function(r){ by[r.id] = r.tr.getAttribute('data-old-status'); });
    return ids.length > 0 && ids.every(function(id){ return /^[0-4]$/.test(by[id] || '') && MAIN[by[id]] === want[id]; });
  }
  var mo = null, onClick = null, oldTimer = null;
  function unwatch(){ if(mo) mo.disconnect(); if(onClick) document.removeEventListener('click', onClick, true); clearInterval(oldTimer); mo = onClick = null; }
  function watchSave(){
    unwatch();
    var clicked = false, before = {}, t0 = table();
    if(t0 && t0.rows) t0.rows.forEach(function(r){ before[r.id] = r.tr.getAttribute('data-old-status'); });
    onClick = function(e){
      var b = e.isTrusted && e.target.closest && e.target.closest('button, a, input, [role="button"], [onclick]');
      if(b && /حفظ/.test(norm(b.textContent || b.value))) clicked = true;   // ضغطة المعلم نفسه
    };
    document.addEventListener('click', onClick, true);
    mo = new MutationObserver(function(list){
      if(!clicked) return;
      list.forEach(function(x){
        var c = x.type === 'childList' ? arr(x.addedNodes) : [x.target];
        c.forEach(function(n){
          var e = n.nodeType === 1 ? n : n.parentElement; if(!e || !visible(e) || e.closest(FORM)) return;
          var t = norm(e.innerText); if(!t || t.length > 200) return;
          if(/(لم يتم|تعذر|فشل|خطا|error|هل انت|هل تريد)/i.test(t)) return;
          if(/(تم|تمت).{0,30}(الحفظ|حفظ|بنجاح)|حفظ.{0,30}بنجاح/.test(t)) confirmSaved();
        });
      });
    });
    mo.observe(document.body, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden']});
    // أو: الصفحة أعادت تحميل الكشف وصارت «المحفوظة سابقًا» هي المطلوبة
    oldTimer = setInterval(function(){
      if(!clicked) return; var t = table();
      if(t && t.rows && oldMatches(t.rows, targets) && t.rows.some(function(r){ return targets[r.id] !== undefined && before[r.id] !== r.tr.getAttribute('data-old-status'); })) confirmSaved();
    }, 500);
  }
  function confirmSaved(){
    if(st.phase !== 'filled') return;
    var t = table();
    if(t && t.rows && t.rows.some(function(r){ return targets[r.id] !== undefined && mainOf(r) !== targets[r.id]; })){
      unwatch(); banner('حُفظت الصفحة، لكن بعض الحالات تختلف عن التعبئة لأنك غيّرتها. راجعها.', null, true); return;
    }
    saved();
  }
  function saved(){
    unwatch(); set('saved', '');
    banner('✓ تم الحفظ في مدرستي.' + (st.left || job.left ? ' وبقي ' + (st.left || job.left) + ' يحتاج انتباهك.' : ''), [btn('إخفاء', 'hide', function(){ host.remove(); })], true);
  }

  // ---- تقرير بنية الصفحة (بلا أسماء ولا أرقام) --------------------------------------------------------
  function probe(){
    var K = /^(حاضر|غائب|متاخر|بعذر|بدون عذر|غائب بعذر|غائب بدون عذر|متاخر بعذر|متاخر بدون عذر|حفظ|الحضور والتحفيز|الجدول الدراسي|الصفحه الرئيسيه|اداره الحصص|التاريخ|الحصه|الفصل|الصف|الشعبه|الماده|اسم الطالب)\s*:?$/;
    var m = function(s){ return String(s).replace(/\S*@\S*/g, '<mail>').replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, '<id>').replace(/[0-9٠-٩]+/g, '#').replace(/[\u0600-\u06FF]+/g, 'ع').slice(0, 70); };
    // شكل النص لا محتواه: التاريخ والحصة والفصل هي ما يلزم لإصلاح التحقق
    var shape = function(t){
      var w = {}; DAYS.concat(PORD, GORD, GM, ['الحصه', 'حصه', 'رقم', 'الفصل', 'فصل', 'الصف', 'الشعبه', 'شعبه', 'التاريخ', 'ثانوي', 'الثانوي', 'متوسط', 'المتوسط', 'ابتدائي', 'الابتدائي', 'الدراسي', 'هـ', 'م', 'ص', 'من', 'الي']).forEach(function(x){ w[x] = 1; });
      return norm(t).slice(0, 160).replace(/\d/g, '#').replace(/[\u0621-\u064A]+/g, function(x){ return w[x] || w[x.replace(/^ال/, '')] ? x : 'ع'; }).replace(/[A-Za-z]+/g, 'a');
    };
    var out = ['path ' + m(decodeURIComponent(location.pathname)) + ' w' + innerWidth], n = 0;
    (function walk(e, d){
      if(/^(SCRIPT|STYLE|LINK|META|NOSCRIPT|SVG|PATH|BR|TEMPLATE)$/i.test(e.tagName) || n > 700 || e === host || e.type === 'hidden' || e.type === 'password') return;
      n++; var s = e.tagName.toLowerCase();
      ['id', 'class', 'name', 'type', 'role'].forEach(function(a){ var v = e.getAttribute(a); if(v) s += ' ' + a + '=' + m(v); });
      if(/^(radio|checkbox)$/.test(e.type)) s += ' value=' + String(e.value).slice(0, 3).replace(/[^\d]/g, '?') + (e.checked ? ' [on]' : '');
      if(!visible(e)) s += ' [مخفي]';
      var t = arr(e.childNodes).filter(function(x){ return x.nodeType === 3; }).map(function(x){ return x.data; }).join(' ').replace(/\s+/g, ' ').trim();
      if(t) s += ' "' + (K.test(norm(t)) ? t : e.closest(FORM) ? '…' : shape(t)) + '"';
      out.push(new Array(Math.min(d, 25) + 1).join(' ') + s);
      var seen = {}; arr(e.children).forEach(function(c){ var k = c.tagName + c.className; seen[k] = (seen[k] || 0) + 1; if(seen[k] <= (/^T[DH]$/.test(c.tagName) ? 12 : 2)) walk(c, d + 1); });
    })(document.body, 0);
    return out.join('\n');
  }

  window.__shMdr = {
    start: function(json){
      var j = JSON.parse(json);
      if(job && job.run === j.run && timer) return;
      job = j; job.dayName = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][new Date(job.dateIso + 'T12:00:00Z').getUTCDay()];
      if(job.targets) targets = job.targets;
      set(job.targets ? 'filled' : 'nav', ''); loop();
    },
    state: function(){ return JSON.stringify(st); },
    probe: probe
  };
})();
