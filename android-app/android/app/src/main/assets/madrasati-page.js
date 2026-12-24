/* نقل حضور حصة من شاهد إلى صفحة «الحضور والتحفيز» بمدرستي (تطبيق الأندرويد وحده، 2026-12-22).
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
  var M = window.__shMatch, norm = M.norm;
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
    var list = looseTb && looseTb.isConnected ? looseTb : null;
    var roster = job.mode === 'roster';   // قراءة قائمة الفصل: يكفي الفصل، بأي يوم وحصة
    var card = null, dates = [], other = false, period = false;
    var anyClass = new RegExp('(?:' + GORD.join('|') + ')\\s*(?:ثانوي|متوسط|ابتدائي|الثانوي|المتوسط|الابتدائي)?[\\s:\\/\\-–()|]*\\d{1,2}(?!\\d)');
    arr(document.body.querySelectorAll('*')).forEach(function(el){
      if(/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|SELECT)$/.test(el.tagName) || el.closest(FORM) || (list && list.contains(el))) return;
      var raw = el.textContent || ''; if(raw.length < 2 || raw.length > 4000 || !visible(el)) return;
      var vis = (el.innerText || '').replace(/\s+/g, ' ').trim(), t = norm(vis);
      if(!t || t.length > 300) return;
      var d = datesIn(t, job.dateIso);
      if((d.good || d.bad) && t.length <= 60) dates.push({el: el, ok: d.good > 0 && !d.bad, text: vis});
      var p = periodsIn(d.rest);
      if(p.length !== 1) return;
      if(roster ? !classOk(d.rest) : p[0] !== job.period){ if(anyClass.test(d.rest)) other = true; return; }
      period = true;
      if(classOk(d.rest) && (!card || t.length < card.n)) card = {el: el, n: t.length, text: vis, d: d};
    });
    why = '';
    if(!card) why = period || roster ? 'الفصل' : 'رقم الحصة';
    else if(other) why = 'أي حصة هي المفتوحة، فالصفحة تعرض أكثر من حصة';
    if(why) return null;
    if(roster) return card.text.slice(0, 220);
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
  /* صفحات حضور بتركيب آخر (2026-12-23): «معلومات الحصة» والحصة جارية، و«إرسال للموافقة» بعد انتهائها. لا نعتمد على معرّفاتها:
     جدول عنوانه «اسم الطالب» و«حالة الحضور»، وفي كل صف اختيار واحد مكتوب عليه «حاضر» وآخر «غائب» من المجموعة نفسها.
     أي صف لا يطابق ذلك تمامًا = لا تعبئة لأحد (bad) */
  var looseTb = null, WORD = {'حاضر': 0, 'غائب': 12, 'متاخر': 34};
  function labelOf(x){
    var l = x.labels && x.labels.length === 1 ? x.labels[0] : null, n = x.nextElementSibling;
    if(!l && n && n.tagName === 'LABEL' && !n.htmlFor) l = n;
    return l;
  }
  /* حاضر/غائب أزرار لا خانات اختيار: لا يُعرف المختار من الكود، فيُعرف من علامة صريحة (aria أو active) أو من مطابقة
     شكل الأزرار لعدّاد الصفحة نفسها («33 حاضر»، «0 غائب»). لا علامة ولا عدّاد يحسم = لا تعبئة */
  var looks = {};
  function counters(){
    var seen = {0: {}, 12: {}};
    arr(document.body.querySelectorAll('*')).forEach(function(e){
      if(e.childElementCount > 4 || e === host || e.closest('tbody') || !visible(e)) return;
      var t = norm(e.innerText), m = /^\(?(\d{1,3})\)?\s*:?\s*(حاضر|غائب)$/.exec(t) || /^(حاضر|غائب)\s*:?\s*\(?(\d{1,3})\)?$/.exec(t);
      if(m) seen[WORD[m[1]] === undefined ? WORD[m[2]] : WORD[m[1]]][/\d/.test(m[1]) ? +m[1] : +m[2]] = 1;
    });
    var p = Object.keys(seen[0]), a = Object.keys(seen[12]);
    return p.length === 1 && a.length === 1 ? {0: +p[0], 12: +a[0]} : null;
  }
  function pills(tr){
    var by = {}, twice = false;
    arr(tr.querySelectorAll('button, a, label, span, div, p, input[type="button"]')).forEach(function(e){
      var v = WORD[norm(e.value && e.type === 'button' && e.tagName === 'INPUT' ? e.value : e.textContent)];
      if(v === undefined || !visible(e)) return;
      if(by[v] && by[v].contains(e)){ if(/^(BUTTON|A|LABEL)$/.test(e.tagName) && !/^(BUTTON|A|LABEL)$/.test(by[v].tagName)) by[v] = e; return; }
      if(by[v]) twice = true;
      by[v] = e;
    });
    if(twice || !by[0] || !by[12]) return null;
    var out = {}, state = function(){ var x = marked(by[0]), y = marked(by[12]); return x !== y ? (x ? 0 : 12) : looks[look(by)]; };
    [0, 12].forEach(function(v){
      out[v] = {pill: by[v], by: by, click: function(){ by[v].click(); }};
      Object.defineProperty(out[v], 'checked', {get: function(){ return state() === v; }});
      Object.defineProperty(out[v], 'isConnected', {get: function(){ return by[v].isConnected; }});
      Object.defineProperty(out[v], 'disabled', {get: function(){ return !!by[v].disabled || by[v].getAttribute('aria-disabled') === 'true'; }});
    });
    return out;
  }
  function marked(e){
    var c = e.control || e.querySelector('input');
    if(c && /^(radio|checkbox)$/.test(c.type)) return c.checked;
    return e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' || /(^|\s)(is-)?(active|selected|checked)(\s|$)/.test(e.getAttribute('class') || '');
  }
  function look(by){
    return [0, 12].map(function(v){ var c = getComputedStyle(by[v]); return [by[v].getAttribute('class'), c.backgroundColor, c.color, c.borderTopColor, c.opacity].join(' '); }).join(' | ');
  }
  function plain(r){ return marked(r.main[0].by[0]) === marked(r.main[0].by[12]); }
  /* كل الأزرار مفهومة، ومجموعها يطابق عدّاد الصفحة؟ */
  function pillsOk(rows){
    var c = counters(), need = rows.filter(plain), kinds = {}, k;
    if(need.length && need.length !== rows.length) return false;
    if(need.length){
      if(!c || c[0] + c[12] !== rows.length) return false;
      rows.forEach(function(r){ var x = look(r.main[0].by); kinds[x] = (kinds[x] || 0) + 1; });
      k = Object.keys(kinds);
      if(k.some(function(x){ return looks[x] === undefined; })){
        looks = {};
        if(k.length === 1 && (c[0] === 0 || c[12] === 0)) looks[k[0]] = c[0] ? 0 : 12;
        else if(k.length === 2 && c[0] !== c[12] && (kinds[k[0]] === c[0] || kinds[k[0]] === c[12])){ looks[k[0]] = kinds[k[0]] === c[0] ? 0 : 12; looks[k[1]] = looks[k[0]] ? 0 : 12; }
        else return false;
      }
    }
    return !c || rows.filter(function(r){ return mainOf(r) === 0; }).length === c[0] && rows.filter(function(r){ return mainOf(r) === 12; }).length === c[12];
  }
  /* ضغطة زر: تُقبل فقط إن تغيّر عدّاد الصفحة بواحد كما يجب، أو ظهرت العلامة الصريحة */
  async function markPill(r, v){
    var by = r.main[0].by, was = mainOf(r), c = counters(), before = look(by);
    if(plain(r) && !c) return false;
    r.main[v].click();
    if(!(await until(function(){
      var n = counters();
      return (!c || (n && n[v] === c[v] + 1 && (was === null || n[was] === c[was] - 1))) && (plain(r) ? look(by) !== before : mainOf(r) === v);
    }, 2000))) return false;
    if(plain(r)){
      await sleep(400);                      // انتهاء تدرّج اللون
      var x = look(by); if(looks[x] !== undefined && looks[x] !== v) return false;
      looks[x] = v;
    }
    return mainOf(r) === v;
  }
  /* سطر العدّاد أو المجموع داخل الجدول ليس طالبًا: كلمات العدّ وأرقام فقط، وبلا أي شيء يُضغط */
  function countRow(tr){
    return !tr.querySelector('input, button, a, label, select') && /^[\d\s:()\/]*((حاضر|غائب|متاخر|المجموع|الاجمالي|العدد|عدد الطلاب)[\d\s:()\/]*)+$/.test(norm(tr.textContent));
  }
  function looseRow(tr, col, i){
    var c = tr.cells[col], sets = {}, names, main;
    var name = (tr.getAttribute('data-student-name') || (c ? c.textContent : '')).replace(/\s+/g, ' ').trim(), key = norm(name);
    if(!/^[\u0600-\u06FF][\u0600-\u06FF .\-–()]+ [\u0600-\u06FF .\-–()]+$/.test(name) || name.length > 120) return null;
    arr(tr.querySelectorAll('input[type="radio"]')).forEach(function(x){
      var l = labelOf(x), v = WORD[norm(l ? l.textContent : '')], g;
      if(v === undefined || !x.name) return;
      g = sets[x.name] = sets[x.name] || {}; if(g[v]) g.twice = true; g[v] = x;
    });
    names = Object.keys(sets).filter(function(n){ return sets[n][0] && sets[n][12]; });
    if(names.length > 1) names = names.filter(function(n){ return visible(labelOf(sets[n][0])) && visible(labelOf(sets[n][12])); });   // مجموعة العذر المخفية
    main = names.length === 1 && !sets[names[0]].twice ? sets[names[0]] : names.length ? null : pills(tr);
    if(!main) return null;
    return {tr: tr, i: 'L' + i, id: tr.getAttribute('data-student-id') || 'n:' + key, name: name, key: key, main: main, loose: true};
  }
  function looseTable(){
    looseTb = null;
    var found = arr(document.querySelectorAll('table')).filter(function(tb){
      if(!visible(tb) || tb.rows.length < 2) return false;
      var head = arr(tb.rows[0].cells).map(function(c){ return norm(c.textContent); });
      return head.indexOf('اسم الطالب') >= 0 && head.some(function(h){ return h.indexOf('حاله الحضور') === 0; });
    });
    if(!found.length) return null;
    if(found.length > 1) return {bad: true};
    var tb = found[0], col = arr(tb.rows[0].cells).map(function(c){ return norm(c.textContent); }).indexOf('اسم الطالب');
    var trs = arr(tb.rows).slice(1).filter(function(tr){ return visible(tr) && !countRow(tr); }), seen = {}, names = {};
    if(!trs.length || trs.length === 1 && trs[0].cells.length === 1) return null;   // «جارٍ التحميل» أو «لا توجد بيانات»
    var rows = trs.map(function(tr, i){ return looseRow(tr, col, i); });
    if(rows.some(function(r){ var g = r && (r.main[0].name || r.i); if(!r || seen[r.id] || names[g]) return true; seen[r.id] = names[g] = 1; return false; })) return {bad: true};
    var p = rows.filter(function(r){ return r.main[0].pill; });
    if(p.length && (p.length !== rows.length || !pillsOk(rows))) return {bad: true};
    looseTb = tb;
    return {rows: rows, loose: true};
  }
  /* بقية ما في الصف (عذر، ملاحظة): يُقارن ليُعرف أن شيئًا لم يتغير */
  function rest(r){
    return arr(r.tr.querySelectorAll('input, select, textarea')).filter(function(x){ return x.type !== 'hidden' && !(r.main[0].name && x.name === r.main[0].name) && !(r.main[0].pill && x.type === 'radio'); })
      .map(function(x){ return /^(radio|checkbox)$/.test(x.type) ? +x.checked : x.value; }).join('~');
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
    if(r.loose) return mainOf(r);
    var main = null; for(var v in r.main) if(r.main[v].checked) main = +v;
    var d = readDetail(r);
    if(main === 0) return d === null || d === 0 ? 0 : null;
    if(main === null || d === null) return null;
    return MAIN[d] === main && d !== 0 ? d : null;
  }
  function raw(r){ if(r.loose) return mainOf(r) + ':' + rest(r); var main = null; for(var v in r.main) if(r.main[v].checked) main = +v; return main + ':' + readDetail(r); }
  async function until(fn, ms){ var t0 = Date.now(); for(;;){ if(fn()) return true; if(Date.now() - t0 > ms) return false; await sleep(60); } }
  async function write(r, code){
    if(read(r) === code) return true;
    if(r.loose) return mark(r, code);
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
    if(x.pill) return markPill(r, v);
    (r.loose && labelOf(x) || x).click();   // كما يضغط المعلم
    return until(function(){ return mainOf(r) === v; }, 1500);
  }
  function table(){
    var t = strictTable();
    if(t && !t.broken && visible(t.rows[0].tr)) return t;
    var l = looseTable();
    return l && (!l.bad || !t) ? l : t;
  }
  function strictTable(){
    var trs = arr(document.querySelectorAll(ROW));
    if(!trs.length) return null;
    var rows = trs.map(rowInfo), seen = {};
    if(rows.some(function(r){ return !r || seen[r.id] || !(seen[r.id] = 1); })) return {broken: true};
    return {rows: rows};
  }

  // ---- المطابقة ------------------------------------------------------------------------------------
  /* لمدرستي صفحتا حضور، وليس في كلتيهما معرّف الطالب نفسه: ربط أُكّد في إحداهما يُعرف في الأخرى ببصمة الاسمين
     (فيديو المالك 2026-12-24: سُئل عن الربط مرتين). والمعرّف الموجود في هذه الصفحة يبقى هو الحَكَم */
  function anyPageLinks(rows){
    var links = Object.assign({}, job.links || {}), ids = {}; rows.forEach(function(r){ ids[r.id] = 1; });
    job.students.forEach(function(s){
      if(!links[s.id]) return;
      var at = String(links[s.id]).split('|'), h = at[1]; if(ids[at[0]]) return;
      var hit = rows.filter(function(r){ return (M.stamp(s, r).split('|').pop() === h || norm(s.name) === r.key); });
      if(hit.length === 1) links[s.id] = M.stamp(s, hit[0]);
    });
    return links;
  }
  // ما يُحفظ على الجوال بلا أسماء: بصمة فقط حين لا يوجد معرّف
  function keepLinks(add){
    var out = {}; Object.keys(add).forEach(function(k){ if(add[k].indexOf('n:') !== 0) out[k] = add[k]; else if(!(job.links || {})[k]) out[k] = '-|' + add[k].split('|').pop(); }); return out;
  }
  function match(rows){
    var p = M.pair(job.students, rows, anyPageLinks(rows)), out = {pairs: [], fresh: [], flags: [], open: p.open, rows: p.rows};
    /* الاسم المتطابق تمامًا والوحيد من الجهتين (level 3 بـM.pair) يُربط بلا سؤال (قرار المالك 2026-12-24)؛ المختلف وحده يُسأل عنه */
    var add = {}; p.fresh = p.fresh.filter(function(x){ if(x.level !== 3) return true; add[x.s.id] = M.stamp(x.s, x.r); p.linked.push(x); return false; });
    if(Object.keys(add).length){ st.links = Object.assign({}, st.links, keepLinks(add)); job.links = Object.assign({}, job.links, add); }
    var mk = function(x){ return {s: x.s, r: x.r, level: x.level, cur: mainOf(x.r), code: SEND[x.s.status]}; };
    out.fresh = p.fresh.map(mk);
    out.pairs = p.linked.map(mk).filter(function(q){ if(q.code !== undefined) return true; out.flags.push({name: q.s.name, why: 'حالته في شاهد غير معروفة'}); return false; });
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
    box.style.cssText = 'zoom:var(--shahid-zoom,1);box-sizing:border-box;max-height:calc(78vh / var(--shahid-zoom,1));overflow:auto;background:#fff;color:#111;font:15px/1.6 sans-serif;padding:12px 14px;box-shadow:0 0 18px rgba(0,0,0,.35);' + (top ? 'border-radius:0 0 14px 14px;' : 'border-radius:14px 14px 0 0;');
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
  /* الشكل غير المعروف لا يُصلح إلا بتركيب الصفحة: زر نسخه هنا، بلا أسماء ولا أرقام */
  function reportBtn(){
    return btn('نسخ التقرير', 'report', function(){
      var x = document.createElement('textarea'), ok = false; x.value = probe(); x.style.cssText = 'position:fixed;top:0;opacity:0;';
      document.body.appendChild(x); x.select(); try{ ok = document.execCommand('copy'); }catch(e){} x.remove();
      this.textContent = ok ? 'نُسخ ✓ الصقه للمطوّر' : 'استعمل «نسخ التقرير» أعلى الشاشة';
    }, true);
  }
  function stop(msg, unknown){
    clearInterval(timer); timer = null; set('stopped', msg);
    var tech = unknown ? mini() : '';
    banner('⛔ توقفت: ' + msg + '\nلم يُحفظ شيء.', (unknown ? [reportBtn()] : []).concat([btn('حاول من جديد', 'retry', restart), btn('إخفاء', 'hide', function(){ host.remove(); })]));
    if(!tech) return;
    box.appendChild(el('div', 'أو صوّر هذه الشاشة كما هي وأرسلها للمطوّر (بلا أسماء):', 'font-size:13px;margin-top:10px;'));
    var p = el('div', tech, 'direction:ltr;text-align:left;font:11px/1.45 monospace;white-space:pre-wrap;word-break:break-all;background:#f3f5f4;border-radius:8px;padding:8px;margin-top:4px;'); p.id = 'tech'; box.appendChild(p);
  }
  function restart(){ if(job.wasPeriod) job.period = job.wasPeriod; snap = null; targets = null; steps({}); set('nav', ''); lastMsg = ''; proofSince = badSince = emptySince = 0; lastCount = looseN = -1; looks = {}; loop(); }

  // ---- الوصول إلى صفحة الحضور ------------------------------------------------------------------------
  /* عدّاد خطوات بلا أسماء: كل خطوة تُضغط آليًا مرة واحدة، ثم يُطلب من المعلم ضغطها */
  function steps(v){
    try{
      if(v){ sessionStorage.setItem('shMdrSteps', JSON.stringify({job: job.run, s: v})); return v; }
      var o = JSON.parse(sessionStorage.getItem('shMdrSteps') || 'null'); return o && o.job === job.run ? o.s : {};
    }catch(e){ return v || {timetable: 1, school: 1, cell: 1, attend: 1}; }
  }
  function press(e){
    if(!e || /حفظ|ارسال|موافق|save|submit/i.test(norm(e.textContent) + ' ' + (e.id || '') + ' ' + (e.type === 'submit' && e.form ? 'submit' : ''))) return false;
    e.click(); return true;
  }
  function byText(text, skip){
    var t = norm(text), l = arr(document.querySelectorAll('a, button, [role="button"], [role="tab"], [onclick]')).filter(function(e){
      var x = norm(e.textContent); return x.indexOf(t) >= 0 && x.length <= t.length + 6 && visible(e) && !(skip && e.closest(skip));
    });
    return l.filter(function(e){ return !l.some(function(o){ return o !== e && e.contains(o); }); });
  }
  /* قراءة القائمة: خانة الحصة من جدول شاهد إن وُجدت ولم تكن لفصل آخر، وإلا أول خانة مكتوب فيها الفصل */
  function rosterCell(){
    var c = job.period ? timetableCell() : null, anyClass = new RegExp('(?:' + GORD.join('|') + ')[^\\d]{0,20}\\d');
    if(c && c.el){ var t = norm((c.el.closest('td, th') || c.el).innerText); if(!anyClass.test(t) || classOk(t)) return c; }
    var tds = arr(document.querySelectorAll('table td')).filter(function(td){ var x = norm(td.innerText); return x && x.length <= 200 && !td.closest(FORM) && visible(td) && classOk(x); });
    // الأقرب إلى اليوم أولًا: الحصص الأقدم تعرضها مدرستي بصفحة «إرسال للموافقة» (فيديو المالك 2026-12-22)
    var today = new Date().getDay(), far = function(td){
      var h = td.parentElement.cells[0], w = h ? norm(h.innerText).split(/[^\u0621-\u064A]+/).map(function(x){ return DAYS.indexOf(x); }).filter(function(x){ return x >= 0; })[0] : undefined;
      return w === undefined ? 20 : M.dayRank(today - w);
    };
    tds = tds.map(function(td, n){ return {td: td, k: far(td), n: n}; }).sort(function(a, b){ return a.k - b.k || a.n - b.n; }).map(function(x){ return x.td; });
    for(var i = 0; i < tds.length; i++){
      var k = arr(tds[i].querySelectorAll('a, button, [role="button"], [onclick]')).filter(visible);
      k = k.filter(function(e){ return !k.some(function(o){ return o !== e && o.contains(e); }); });
      if(!k.length && tds[i].hasAttribute('onclick')) k = [tds[i]];
      if(k.length === 1) return {el: k[0]};
    }
    return c ? {el: null} : null;
  }
  function timetableCell(){
    var day = DAYS[new Date(job.dateIso + 'T12:00:00Z').getUTCDay()], res = null;
    arr(document.querySelectorAll('table')).some(function(tb){
      if(!visible(tb) || tb.closest(FORM) || !tb.rows.length) return false;
      var rows = arr(tb.rows), head = rows[0], col = -1, n = 0;
      if(arr(tb.querySelectorAll('[colspan],[rowspan]')).some(function(c){ return c.colSpan > 1 || c.rowSpan > 1; })) return false;
      var ks = arr(head.cells).map(function(c, i){
        var x = norm(c.innerText), p = periodsIn(x), k = /^\d{1,2}$/.test(x) ? +x : p.length === 1 ? p[0] : PORD.indexOf(x) + 1;
        if(k === job.period){ col = i; n++; }
        return k;
      });
      var hit = rows.slice(1).filter(function(r){ return r.cells[0] && norm(r.cells[0].innerText).split(/[^\u0621-\u064A]+/).indexOf(day) >= 0; });
      if(n !== 1 || col < 1 || hit.length !== 1) return false;
      res = {el: null, td: hit[0].cells[col], row: hit[0], periods: ks}; var cell = hit[0].cells[col];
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
  /* جدول شاهد يخالف جدول مدرستي (فيديو المالك 2026-12-23: الحصة 5 في شاهد ثالث 4، وفي مدرستي ثاني 6):
     نقول ما الذي في مدرستي، ونعرض حصة الفصل نفسه في اليوم نفسه إن كانت واحدة. لا ننتقل إليها إلا بتأكيد المعلم */
  function otherClass(cell){
    var any = new RegExp('(?:' + GORD.join('|') + ')\\s*(?:ثانوي|متوسط|ابتدائي)?\\s*[\\/\\-]?\\s*\\d{1,2}(?!\\d)');
    var x = cell.td ? norm(cell.td.innerText) : '', m = any.exec(x);
    if(x ? !m || classOk(x) : false) return false;
    var same = arr(cell.row.cells).map(function(td, i){ return classOk(norm(td.innerText)) ? cell.periods[i] : 0; }).filter(function(k){ return k > 0; });
    if(!x && !same.length) return false;
    var head = 'جدول شاهد يخالف جدول مدرستي يوم ' + job.dayName + '.\nشاهد: الحصة ' + job.period + ' ' + job.label + '.\nمدرستي: الحصة ' + job.period + ' ' + (m ? m[0] : 'فارغة') + (same.length ? '، و' + job.label + ' في الحصة ' + same.join(' و') : '، ولا يوجد ' + job.label + ' في هذا اليوم') + '.';
    if(same.length !== 1){ stop(head); return true; }
    clearInterval(timer); timer = null; set('stopped', head);
    banner('⚠ ' + head + '\nهل هي الحصة نفسها؟ لم يُحفظ شيء.', [btn('نعم، انقل إلى الحصة ' + same[0], 'swap', function(){
      steps({period: same[0]}); job.period = same[0]; set('nav', ''); lastMsg = ''; loop();
    }, true), btn('لا، إلغاء', 'hide', function(){ host.remove(); })]);
    return true;
  }
  var proofSince = 0, clickedAt = 0;
  /* شريط الخطوات أسفل الشاشة يرسمه MadrasatiActivity (job.strip) فيبقى بين الصفحات: هنا رقم الخطوة ونصها فقط.
     1 المدرسة، 2 الجدول، 3 الحصة، 4 المراجعة */
  var STEP = {school: 1, timetable: 2, weekly: 2, daily: 2, cell: 3, attend: 4};
  function stepNow(){ var s = steps(); return Object.keys(STEP).reduce(function(n, k){ return s[k] ? Math.max(n, STEP[k]) : n; }, 1); }
  function auto(key, e, waiting, ask){
    var s = steps();
    if(e && !s[key]){ s[key] = 1; steps(s); if(press(e)){
      clickedAt = Date.now(); st.step = stepNow(); st.msg = waiting;
      if(!job.strip) banner(waiting); else if(host) host.remove();
      return;
    } }
    if(Date.now() - clickedAt > 6000){ st.msg = 'تحتاج ضغطة منك'; banner(ask); }
  }
  var lastCount = -1;
  /* صفحة حضور بشكل آخر («إرسال للموافقة»): تُقرأ منها القائمة فقط، ولا يُعبّأ فيها شيء. جدول عنوانه «اسم الطالب» و«حالة الحضور».
     بلا معرّف مدرستي: معرّف مؤقت يبدأ بـn: ولا يُحفظ به ربط. أي صف غير مفهوم = لا قراءة */
  function otherTable(){
    var out = null;
    arr(document.querySelectorAll('table')).some(function(tb){
      if(!visible(tb) || tb.rows.length < 2) return false;
      var head = arr(tb.rows[0].cells).map(function(c){ return norm(c.innerText); }), col = head.indexOf('اسم الطالب');
      if(col < 0 || !head.some(function(h){ return h.indexOf('حاله الحضور') === 0; })) return false;
      var seen = {}, rows = arr(tb.rows).slice(1).filter(visible).map(function(tr){
        var c = tr.cells[col], name = (tr.getAttribute('data-student-name') || (c ? c.innerText : '')).replace(/\s+/g, ' ').trim(), id = tr.getAttribute('data-student-id') || 'n:' + norm(name);
        if(!/^[\u0600-\u06FF][\u0600-\u06FF .\-–()]+ [\u0600-\u06FF .\-–()]+$/.test(name) || name.length > 120 || seen[id]) return null;
        seen[id] = 1; return {id: id, name: name};
      });
      if(rows.length && rows.every(Boolean)) out = rows;
      return true;
    });
    return out;
  }
  function gotRoster(rows){
    if(rows.length !== lastCount){ lastCount = rows.length; return; }   // ثبت العدد: اكتمل تحميل القائمة
    clearInterval(timer); timer = null; giveRoster(rows, true); set('roster', '');
    banner('✓ قرأت ' + rows.length + ' طالبًا. أرجع إلى شاهد…');
  }
  /* قائمة الفصل كما في مدرستي (المعرّف والاسم)، تعود إلى شاهد على الجوال نفسه */
  function giveRoster(rows, open){
    if(job.sectionId) st.roster = {sectionId: job.sectionId, open: open, rows: rows.map(function(r){ return {id: r.id, name: r.name.replace(/\s+/g, ' ').trim()}; })};
  }
  var badSince = 0, emptySince = 0, looseN = -1;
  function since(v){ return v || Date.now(); }
  function approval(){ return byText('إرسال للموافقة').length > 0; }
  function today(){ var d = new Date(), p = function(n){ return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) === job.dateIso; }
  /* «الجدول اليومي للمعلم»: زر «الحضور والتحفيز» في صف حصتنا وحدها، والتاريخ المكتوب أعلى الجدول تاريخها.
     صفحة الحضور تتحقق بعده من الثلاثة من جديد */
  function daily(body){
    var at = body.indexOf('الجدول اليومي للمعلم'), all = arr(document.querySelectorAll('h1, h2, h3, h4')).some(function(h){ return norm(h.textContent) === 'الجدول اليومي للمعلم' && visible(h); });
    if(!all || at < 0) return null;
    var roster = job.mode === 'roster', top = body.slice(body.lastIndexOf('الجدول اليومي للمعلم')).slice(0, 400), d = datesIn(top, job.dateIso);
    var hit = byText('الحضور والتحفيز').filter(function(b){
      for(var e = b.parentElement; e && e !== document.body; e = e.parentElement){
        var x = norm(e.innerText).replace(/الحضور والتحفيز/g, ' '), p = periodsIn(x);   // كلمة الزر قد تلتصق برقم الشعبة
        if(p.length) return p.length === 1 && x.length <= 400 && classOk(x) && (roster || p[0] === job.period);
      }
      return false;
    });
    return {date: roster || (d.good > 0 && !d.bad), wrong: !roster && d.bad > 0, el: hit.length === 1 || (roster && hit.length) ? hit[0] : null};
  }
  /* حُفظ ثم انتقلت مدرستي إلى «الجدول اليومي» برسالة «تمت الإضافة بنجاح» (فيديو المالك 2026-12-24):
     true = انتهى أمرها أو ما زلنا ننتظر الرسالة، ولا نغطيها بلوحة */
  function afterSave(){
    if(!pressedSave) return false;
    if(arr(document.body.querySelectorAll('*')).some(function(e){ return e.childElementCount < 6 && visible(e) && okText(norm(e.innerText)); })){
      clearInterval(timer); timer = null; savePressed(false); saved(); return true;
    }
    if(Date.now() - startedAt < 8000) return true;
    savePressed(false); if(st.phase === 'saving') set('nav', '');
    return false;
  }
  function tick(){
    if(busy || afterSave()) return;
    var form = document.querySelector(FORM), t = table();
    if(t && t.bad){
      if(job.mode !== 'roster'){
        badSince = since(badSince);
        if(Date.now() - badSince > 5000) return stop('صفحة الحضور هذه' + (approval() ? ' («إرسال للموافقة»)' : '') + ' بتركيب لا أعرفه، ولن أعبّئ بالتخمين. اضغط «نسخ التقرير» وأرسله للمطوّر.', true);
        return banner('أقرأ قائمة الطلاب…');
      }
      t = null;
    } else badSince = 0;
    if(t && t.loose && t.rows.length !== looseN){ looseN = t.rows.length; return; }   // حتى يكتمل تحميل القائمة
    if(t && visible(t.broken ? form : t.loose ? looseTb : t.rows[0].tr)){
      if(t.broken) return stop('تغيّرت صفحة الحضور في مدرستي ولا أستطيع التعبئة بأمان. انسخ التقرير وأرسله للمطوّر.', true);
      var proof = lessonProof();
      if(!proof){ proofSince = proofSince || Date.now(); if(Date.now() - proofSince > 6000) stop('هل هذه ' + lessonName() + '؟ لم أتأكد من: ' + why + '.'); return; }
      if(job.mode === 'roster') return gotRoster(t.rows);
      clearInterval(timer); timer = null;
      if(job.targets && oldMatches(t.rows, job.targets)) return saved();
      return review(t.rows);
    }
    if(job.targets){ banner('عُبّئ ولم يتأكد الحفظ. إن كنت حفظت، افتح الحضور للحصة نفسها لأتأكد.', null, true); return; }
    var cell = job.mode === 'roster' ? rosterCell() : timetableCell(), at = byText('الحضور والتحفيز'), manage = !cell && norm(document.body.innerText).indexOf('اداره الحصص') >= 0;
    if(manage && at.length){
      if(!lessonProof()){ proofSince = proofSince || Date.now(); if(Date.now() - proofSince > 8000) stop('هل هذه ' + lessonName() + '؟ لم أتأكد من: ' + why + '.'); return; }
      proofSince = 0;
      if(byText('إرسال للموافقة').length){
        var list = job.mode === 'roster' ? otherTable() : null;
        if(list) return gotRoster(list);
        if(job.mode !== 'roster' && Date.now() - clickedAt > 12000) return stop('صفحة «إرسال للموافقة» لم تعرض قائمة طلاب أعرفها.', true);
      }
      return auto('attend', at.length === 1 ? at[0] : null, 'الحصة مطابقة ✓ أفتح الحضور…', 'الحصة مطابقة ✓ اضغط «الحضور والتحفيز»');
    }
    var body = norm(document.body.innerText), dy = cell ? null : daily(body);
    if(dy){
      if(dy.el && dy.date) return auto('attend', dy.el, 'الحصة مطابقة ✓ أفتح الحضور…', 'الحصة مطابقة ✓ اضغط «الحضور والتحفيز»');
      if(dy.wrong || (job.mode !== 'roster' && !today())){ var wk = byText('الجدول الأسبوعي'); return auto('weekly', wk.length === 1 ? wk[0] : null, 'أفتح الجدول الأسبوعي…', 'اضغط «الجدول الأسبوعي»، ثم ' + lessonName()); }
      emptySince = since(emptySince);
      if(Date.now() - emptySince > 5000) banner('اضغط «الحضور والتحفيز» في ' + lessonName());
      return;
    }
    // صفحة الحضور المستقلة قبل ظهور الأسماء
    if(!cell && body.indexOf('معلومات الحصه') >= 0 && body.indexOf('الحضور والتحفيز') >= 0){
      emptySince = since(emptySince);
      if(Date.now() - emptySince > 15000) return stop('لم أجد قائمة الطلاب في هذه الصفحة.', true);
      return banner('أنتظر قائمة الطلاب…');
    }
    // الجدول الأسبوعي يفتح أحيانًا فاضيًا (فيديو المالك 2026-12-23): حصة اليوم تُفتح من اليومي
    if(!cell && !manage && body.indexOf('الجدول الاسبوعي للمعلم') >= 0){
      emptySince = since(emptySince);
      if(Date.now() - emptySince < 5000) return banner('أنتظر حصص الجدول…');
      var dl = byText('الجدول اليومي');
      if(job.mode === 'roster' || today()) return auto('daily', dl.length === 1 ? dl[0] : null, 'الجدول الأسبوعي فاضٍ. أفتح اليومي…', 'اضغط «الجدول اليومي»، ثم ' + lessonName());
      return banner('لم أجد خانة الحصة. اضغط «تحديث» أعلى الشاشة، أو اضغط في الجدول: ' + lessonName());
    }
    if(cell && job.mode !== 'roster' && otherClass(cell)) return;
    if(cell) return auto('cell', cell.el, 'أفتح الحصة…', 'اضغط في الجدول: ' + lessonName());
    var tt = byText('الجدول الدراسي');
    if(tt.length) return auto('timetable', tt.length === 1 ? tt[0] : null, 'أفتح الجدول الدراسي…', 'اضغط «الجدول الدراسي»، ثم ' + lessonName());
    if(/^\/dashboards\/schools\/?$/i.test(location.pathname)){
      var sc = byText('الصفحة الرئيسية', 'nav, header, footer, aside, .breadcrumb');
      return auto('school', sc.length === 1 ? sc[0] : null, 'أفتح صفحة المدرسة…', 'اضغط «الصفحة الرئيسية» في بطاقة مدرستك');
    }
    if(Date.now() - clickedAt > 6000) banner('افتح «الجدول الدراسي»، ثم ' + lessonName() + '، وأكمل أنا.');
  }
  function lessonName(){ if(job.mode === 'roster') return 'أي حصة لـ' + job.label; var g = job.dateIso.split('-'); return job.label + '، ' + job.dayName + ' ' + (+g[2]) + '/' + (+g[1]) + '، الحصة ' + job.period; }
  var PSHOW = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة', 'التاسعة', 'العاشرة'];
  /* الحصة التي طابقتها lessonProof، بكلمات شاهد: نص البطاقة نفسه يحمل كلمات أزرارها («حذف الدرس»، فيديو المالك 2026-12-24) */
  function lessonLine(){
    var h = hijri(job.dateIso), g = job.dateIso.split('-').map(Number);
    return job.dayName + ' ' + (h ? h[2] + '/' + h[1] : g[2] + '/' + g[1]) + '، الحصة ' + (PSHOW[job.period - 1] || job.period) + '، ' + job.label;
  }
  function loop(){ st.step = stepNow(); clearInterval(timer); timer = setInterval(tick, 500); tick(); }

  // ---- المراجعة والتعبئة ----------------------------------------------------------------------------
  var CB = 'width:22px;height:22px;flex:none;';
  function cancelBtn(){
    return btn('إلغاء', 'cancel', function(){ set('stopped', 'ألغيت النقل'); banner('ألغيت النقل. لم يتغير شيء.', [btn('حاول من جديد', 'retry', restart), btn('إخفاء', 'hide', function(){ host.remove(); })]); });
  }
  /* شاشة الربط: تظهر لمن لم يُربط بعد فقط. الإملاء القريب بلا علامة مسبقة: يؤكده المعلم واحدًا واحدًا */
  function linkStep(rows, m){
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
      if(!now || now.bad || now.broken || rows.some(function(r, i){ return !now.rows[i] || now.rows[i].tr !== r.tr || now.rows[i].id !== r.id || now.rows[i].key !== r.key; })) return stop('تغيّرت الصفحة أثناء المراجعة.');
      picks.forEach(function(x){ if(x[0].checked) add[x[1].s.id] = M.stamp(x[1].s, x[1].r); });
      sels.forEach(function(x){ var r = m.rows.filter(function(q){ return q.id === x[0].value; })[0]; if(!r) return; if(chosen[r.id]) dup = true; chosen[r.id] = 1; add[x[1].id] = M.stamp(x[1], r); });
      if(dup){ err.textContent = 'اخترت الاسم نفسه لطالبين. عدّل الاختيار.'; return; }
      st.links = Object.assign({}, st.links, keepLinks(add)); job.links = Object.assign({}, job.links, add);
      review(rows, true);
    }, true), cancelBtn()])]));
  }
  /* لا فرق بين شاهد والصفحة: هل الحضور محفوظ فعلًا، أم هو ما تعرضه الصفحة قبل الحفظ؟ فصل كله «حاضر» لا يثبت شيئًا،
     فلا يُقال «مطابق» إلا بدليل: غياب جاء من الموقع نفسه، أو حفظ تأكدنا منه سابقًا للحضور نفسه (job.saved) */
  function certain(pairs){
    var old = pairs.map(function(p){ return p.r.tr.getAttribute('data-old-status'); });
    var known = old.every(function(o){ return /^[0-4]$/.test(o || ''); });
    if(!pairs.length || (known ? pairs.some(function(p, i){ return MAIN[old[i]] !== p.code; }) : touched)) return false;
    return (!!job.saved && !touched) || (!approval() && pairs.some(function(p){ return p.code === 12; }));
  }
  function backBtn(main){ return btn('رجوع إلى شاهد', 'back', function(){ st.back = true; }, main); }
  function flagsBox(m){
    var f = el('div', null, 'background:#fff4d6;border-radius:10px;padding:8px 10px;margin-top:8px;'); f.id = 'flags';
    f.appendChild(el('div', '⚠ يحتاج انتباهك (' + m.flags.length + ')، لن ألمسهم:', 'font-weight:700;'));
    m.flags.forEach(function(x){ f.appendChild(el('div', x.name + ': ' + x.why, 'font-size:13.5px;')); });
    if(m.rows.length || m.open.length) f.appendChild(el('div', 'قائمة الفصل تختلف عن مدرستي. حدّثها لاحقًا من شاهد: الطلاب ← الفصل ← «تحديث الطلاب من مدرستي».', 'font-size:13.5px;font-weight:700;margin-top:6px;'));
    return f;
  }
  function same(m){
    var sure = certain(m.pairs), b, word = approval() ? 'إرسال للموافقة' : 'حفظ';
    st.approval = approval(); st.left = m.flags.length;
    if(!sure){ targets = {}; m.pairs.forEach(function(p){ targets[p.r.id] = p.code; }); }
    set(sure ? 'same' : 'unsaved', '');
    b = panel(false);
    b.appendChild(el('div', sure ? (m.flags.length ? '✓ المربوطون مطابقون في مدرستي' : '✓ الحضور مطابق في مدرستي') : 'الحالات صحيحة، بقي ' + (st.approval ? 'الإرسال' : 'الحفظ'), 'font-weight:700;font-size:18px;' + (sure ? 'color:#0b6b4f;' : '')));
    b.appendChild(el('div', lessonLine()));
    b.appendChild(el('div', 'الطلاب: ' + m.pairs.length + '، الغائبون: ' + m.pairs.filter(function(p){ return p.code === 12; }).length + (sure && !m.flags.length ? '. لا يلزمك شيء.' : ''), 'font-size:14px;color:#555;'));
    if(!sure) b.appendChild(el('div', 'لم أتأكد أن الحضور محفوظ في مدرستي. اضغط «' + word + '» في الصفحة بنفسك، وإن سبق أن ضغطته فلا يلزمك شيء.', 'background:#fff4d6;border-radius:10px;padding:8px 10px;margin-top:8px;font-weight:600;'));
    if(m.flags.length) b.appendChild(flagsBox(m));
    b.appendChild(el('div', null, 'display:flex;gap:8px;margin-top:12px;', sure ? [backBtn(true)] : [btn('أرني زر ' + (st.approval ? 'الإرسال' : 'الحفظ'), 'show', function(){ showSave(word); }, true), backBtn()]));
    if(!sure) watchSave();
  }
  /* يصل بالمعلم إلى زر الحفظ ويحيطه بإطار، ولا يضغطه أبدًا */
  function showSave(word){
    var w = norm(word), l = arr(document.querySelectorAll('button, a, input[type="button"], input[type="submit"], [role="button"]')).filter(function(e){
      var x = norm(e.tagName === 'INPUT' ? e.value : e.textContent); return x.indexOf(w) === 0 && x.length <= w.length + 12 && visible(e);
    });
    var e = l.filter(function(x){ return x.closest(FORM); })[0] || l[l.length - 1];
    banner(e ? 'اضغط «' + word + '» المحاط بإطار في الصفحة.' : 'لم أجد زر «' + word + '». ابحث عنه في الصفحة، ثم اضغطه.', [backBtn()], true);
    if(e){ e.style.outline = '4px solid #b8862b'; e.style.outlineOffset = '3px'; e.scrollIntoView({block: 'center'}); }
  }
  function review(rows, linked){
    var m = match(rows), b, fill, picks = [];
    giveRoster(rows, false);
    if(!linked && (m.fresh.length || (m.open.length && m.rows.length))) return linkStep(rows, m);
    // اسم مدرستي هو المعتمد (قرار المالك): أسماء المربوطين المختلفة تعود إلى شاهد ليعتمدها
    st.names = {};
    m.pairs.forEach(function(p){ var n = p.r.name.replace(/\s+/g, ' ').trim(); if(n && n !== p.s.name) st.names[p.s.id] = n; });
    // ما لم يؤكده المعلم لا يُنقل
    m.fresh.forEach(function(p){ m.flags.push({name: p.s.name, why: 'لم يُربط باسمه في مدرستي'}); });
    m.open.forEach(function(s){ m.flags.push({name: s.name, why: 'لم يُربط باسمه في مدرستي'}); });
    m.rows.forEach(function(r){ m.flags.push({name: r.name, why: 'في مدرستي وغير مربوط بأحد في شاهد'}); });
    if(m.pairs.length && m.pairs.every(function(p){ return p.cur === p.code; })) return same(m);
    set('review', '');
    b = panel(false);
    b.appendChild(el('div', 'مراجعة قبل التعبئة', 'font-weight:700;font-size:17px;'));
    var ln = el('div', '✓ ' + lessonLine(), 'color:#0b6b4f;font-weight:600;'); ln.id = 'lesson'; b.appendChild(ln);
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
    if(!picks.length) list.appendChild(el('div', 'لا يوجد طالب مربوط باسمه في مدرستي، فلا شيء يُعبّأ.', 'padding:8px 0;'));
    b.appendChild(el('div', 'ما سيتغير' + (picks.length ? ' (' + picks.length + ')' : ''), 'font-weight:700;margin-top:8px;'));
    b.appendChild(list);
    if(m.flags.length) b.appendChild(flagsBox(m));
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
        if(!now || now.bad || now.broken || now.rows.length !== rows.length || !lessonProof() ||
           rows.some(function(r, i){ return now.rows[i].tr !== r.tr || now.rows[i].id !== r.id; })) return stop('تغيّرت الصفحة أثناء المراجعة.');
        snap = rows.map(function(r){ return {r: r, code: read(r), raw: raw(r)}; });
        var want = {}; on.forEach(function(p){ want[p.r.id] = p.code; });
        touched = true;
        banner('جارٍ التعبئة…', null, true);
        for(var i = 0; i < on.length; i++) if(!(await mark(on[i].r, on[i].code))) return await undo('لم أستطع اختيار حالة أحد الطلاب.');
        await sleep(250);
        // إعادة القراءة: المطلوب كما طُلب، ومن لم يُطلب لم يتغيّر
        var bad = snap.some(function(x){ return !x.r.tr.isConnected || (want[x.r.id] !== undefined ? mainOf(x.r) !== want[x.r.id] : raw(x.r) !== x.raw); });
        if(bad) return await undo('الحالات بعد التعبئة لا تطابق المطلوب.');
        targets = want; st.approval = approval();
        st.targets = want; st.left = m.flags.length + picks.length - on.length;
        set('filled', '');
        filled(on.length);
      }catch(e){ await undo('حدث خطأ أثناء التعبئة.'); }
      finally{ busy = false; }
    }
  }
  function filled(n){
    banner('عُبّئ ' + n + ' ولم يُحفظ. راجع ثم اضغط «' + (st.approval ? 'إرسال للموافقة' : 'حفظ') + '» في الصفحة بنفسك.', [btn('تراجع', 'undo', async function(){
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
  /* هل لمس أحد الكشف منذ فُتحت الصفحة؟ عندها ما يُقرأ منه ليس دليلًا على ما حُفظ */
  var touched = false;
  document.addEventListener('click', function(e){ if(e.isTrusted && e.target.closest && e.target.closest('table, ' + FORM)) touched = true; }, true);
  var mo = null, onClick = null, oldTimer = null;
  function unwatch(){ if(mo) mo.disconnect(); if(onClick) document.removeEventListener('click', onClick, true); clearInterval(oldTimer); mo = onClick = null; }
  function okText(t){
    if(!t || t.length > 200 || /(لم يتم|تعذر|فشل|خطا|error|هل انت|هل تريد)/i.test(t)) return false;
    return /(تم|تمت).{0,30}(الحفظ|حفظ|بنجاح)|حفظ.{0,30}بنجاح/.test(t) || (st.approval && /(تم|تمت).{0,30}ارسال/.test(t));
  }
  /* آخر ما ضغطه المعلم هو «حفظ» والحالات كما طُلبت: يبقى معروفًا في الصفحة التالية دقيقة واحدة */
  var SAVE = 'shMdrSave', pressedSave = false, startedAt = 0;
  function savePressed(on){
    pressedSave = false;
    try{ if(on) sessionStorage.setItem(SAVE, JSON.stringify({run: job.run, t: Date.now()})); else sessionStorage.removeItem(SAVE); }catch(e){}
  }
  function wasSaved(){
    try{ var o = JSON.parse(sessionStorage.getItem(SAVE) || 'null'); return !!o && o.run === job.run && Date.now() - o.t < 60000; }catch(e){ return false; }
  }
  function watchSave(){
    unwatch();
    var clicked = false, before = {}, t0 = table();
    if(t0 && t0.rows) t0.rows.forEach(function(r){ before[r.id] = r.tr.getAttribute('data-old-status'); });
    onClick = function(e){
      var b = e.isTrusted && e.target.closest && e.target.closest('button, a, input, [role="button"], [onclick]');
      if(b && (st.approval ? /ارسال للموافقه/ : /حفظ/).test(norm(b.textContent || b.value))){   // ضغطة المعلم نفسه
        clicked = true; var t = table();
        savePressed(!(t && t.rows && t.rows.some(function(r){ return targets[r.id] !== undefined && mainOf(r) !== targets[r.id]; })));
      } else if(b && e.target !== host) savePressed(false);   // «رجوع» من تأكيد الرصد: لم يُحفظ
    };
    document.addEventListener('click', onClick, true);
    mo = new MutationObserver(function(list){
      if(!clicked) return;
      list.forEach(function(x){
        var c = x.type === 'childList' ? arr(x.addedNodes) : [x.target];
        c.forEach(function(n){
          var e = n.nodeType === 1 ? n : n.parentElement; if(!e || !visible(e) || e.closest(FORM)) return;
          if(okText(norm(e.innerText))) confirmSaved();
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
    if(st.phase !== 'filled' && st.phase !== 'unsaved') return;
    savePressed(false);
    var t = table();
    if(t && t.rows && t.rows.some(function(r){ return targets[r.id] !== undefined && mainOf(r) !== targets[r.id]; })){
      unwatch(); banner('حُفظت الصفحة، لكن بعض الحالات تختلف عن التعبئة لأنك غيّرتها. راجعها.', null, true); return;
    }
    saved();
  }
  function saved(){
    unwatch(); set('saved', '');
    banner((st.approval ? '✓ أُرسل للموافقة في مدرستي.' : '✓ تم الحفظ في مدرستي.') + (st.left || job.left ? ' وبقي ' + (st.left || job.left) + ' يحتاج انتباهك.' : ''), [backBtn(true), btn('إخفاء', 'hide', function(){ host.remove(); })], true);
  }

  /* ملخص يكفي من صورة شاشة واحدة: كيف كُتب صف الطالب وزرّاه، بلا أسماء ولا أرقام */
  function mini(){
    var m = function(s){ return String(s).replace(/[0-9٠-٩]+/g, '#').replace(/[\u0600-\u06FF]+/g, 'ع').slice(0, 60); }, out = ['t18 ' + m(location.pathname) + (approval() ? ' approval' : '')];
    var tag = function(e){ return e.tagName.toLowerCase() + (e.type ? ':' + m(e.type) : '') + (e.getAttribute('class') ? '.' + m(e.getAttribute('class')).replace(/\s+/g, '.') : '') + arr(e.attributes).filter(function(a){ return /^(for|name|role|data-|on|aria-)/.test(a.name); }).map(function(a){ return '[' + m(a.name) + ']'; }).join(''); };
    var tbs = arr(document.querySelectorAll('table')).filter(visible), c = counters();
    out.push('tables ' + tbs.map(function(t){ return t.rows.length + 'x' + (t.rows[0] ? t.rows[0].cells.length : 0); }).join(',') + ' count ' + (c ? (c[12] ? 'P+A' : 'P') : 'none'));
    ['حاضر', 'غائب'].forEach(function(w){
      var l = arr(document.body.querySelectorAll('*')).filter(function(e){ return !/^(SCRIPT|STYLE|OPTION)$/.test(e.tagName) && norm(e.value && e.tagName === 'INPUT' ? e.value : e.textContent) === w; });
      l = l.filter(function(e){ return !l.some(function(o){ return o !== e && e.contains(o); }); });
      var p = [], e = l[0]; for(var i = 0; e && e !== document.body && i < 4 && e.tagName !== 'TBODY'; i++, e = e.parentElement) p.push(tag(e));
      out.push((w === 'حاضر' ? 'P' : 'A') + ' x' + l.length + (l[0] && !visible(l[0]) ? ' hidden' : '') + ' ' + p.join(' < '));
    });
    var tb = tbs.filter(function(t){ return /اسم الطالب/.test(norm(t.textContent)); })[0], tr = tb && tb.rows[1];
    if(tr){ out.push('row ' + tag(tr) + ' ' + arr(tr.cells).map(function(x){ return 'td{' + arr(x.querySelectorAll('*')).slice(0, 6).map(tag).join(' ') + '}'; }).join(' ')); }
    return out.join('\n').slice(0, 1400);
  }

  // ---- تقرير بنية الصفحة (بلا أسماء ولا أرقام) --------------------------------------------------------
  function probe(){
    var K = /^(حاضر|غائب|متاخر|بعذر|بدون عذر|غائب بعذر|غائب بدون عذر|متاخر بعذر|متاخر بدون عذر|حفظ|ارسال للموافقه|معلومات الحصه|الحضور والتحفيز|الجدول الدراسي|الصفحه الرئيسيه|اداره الحصص|التاريخ|الحصه|الفصل|الصف|الشعبه|الماده|اسم الطالب)\s*:?$/;
    var m = function(s){ return String(s).replace(/\S*@\S*/g, '<mail>').replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, '<id>').replace(/[0-9٠-٩]+/g, '#').replace(/[\u0600-\u06FF]+/g, 'ع').slice(0, 70); };
    // شكل النص لا محتواه: التاريخ والحصة والفصل هي ما يلزم لإصلاح التحقق
    var shape = function(t){
      var w = {}; DAYS.concat(PORD, GORD, GM, ['الحصه', 'حصه', 'رقم', 'الفصل', 'فصل', 'الصف', 'الشعبه', 'شعبه', 'التاريخ', 'ثانوي', 'الثانوي', 'متوسط', 'المتوسط', 'ابتدائي', 'الابتدائي', 'الدراسي', 'هـ', 'م', 'ص', 'من', 'الي']).forEach(function(x){ w[x] = 1; });
      return norm(t).slice(0, 160).replace(/\d/g, '#').replace(/[\u0621-\u064A]+/g, function(x){ return w[x] || w[x.replace(/^ال/, '')] ? x : 'ع'; }).replace(/[A-Za-z]+/g, 'a');
    };
    var out = ['path ' + m(decodeURIComponent(location.pathname)) + ' w' + innerWidth], n = 0;
    var tb = arr(document.querySelectorAll('table')).filter(function(x){ return visible(x) && /اسم الطالب/.test(norm(x.textContent)); })[0];
    var walk = function(e, d){
      if(/^(SCRIPT|STYLE|LINK|META|NOSCRIPT|SVG|PATH|BR|TEMPLATE)$/i.test(e.tagName) || n > 700 || e === host || e.type === 'hidden' || e.type === 'password') return;
      n++; var s = e.tagName.toLowerCase();
      ['id', 'class', 'name', 'type', 'role', 'for'].forEach(function(a){ var v = e.getAttribute(a); if(v) s += ' ' + a + '=' + m(v); });
      arr(e.attributes).forEach(function(a){ if(/^(data-|on)/.test(a.name)) s += ' ' + m(a.name); });   // أسماؤها لا قيمها
      if(/^(radio|checkbox)$/.test(e.type)) s += ' value=' + String(e.value).slice(0, 3).replace(/[^\d]/g, '?') + (e.checked ? ' [on]' : '');
      if(!visible(e)) s += ' [مخفي]';
      var t = arr(e.childNodes).filter(function(x){ return x.nodeType === 3; }).map(function(x){ return x.data; }).join(' ').replace(/\s+/g, ' ').trim();
      if(t) s += ' "' + (K.test(norm(t)) ? t : e.closest(FORM) || (tb && tb.contains(e)) ? '…' : shape(t)) + '"';
      out.push(new Array(Math.min(d, 25) + 1).join(' ') + s);
      var seen = {}; arr(e.children).forEach(function(c){ var k = c.tagName + c.className; seen[k] = (seen[k] || 0) + 1; if(seen[k] <= (/^T[DH]$/.test(c.tagName) ? 12 : 2)) walk(c, d + 1); });
    };
    if(tb){ out.push('-- جدول الطلاب'); walk(tb, 0); out.push('-- الصفحة'); }
    n = 0; walk(document.body, 0);
    return out.join('\n');
  }

  window.__shMdr = {
    start: function(json){
      var j = JSON.parse(json);
      if(job && job.run === j.run && timer) return;
      job = j; job.dayName = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][new Date(job.dateIso + 'T12:00:00Z').getUTCDay()];
      if(job.targets) targets = job.targets;
      st.approval = !!job.approval;
      job.wasPeriod = job.period; if(steps().period > 0) job.period = steps().period;   // حصة أكّدها المعلم في هذا النقل
      pressedSave = wasSaved(); startedAt = Date.now();
      set(job.targets ? 'filled' : pressedSave ? 'saving' : 'nav', ''); loop();
    },
    state: function(){ return JSON.stringify(st); },
    probe: probe
  };
})();
