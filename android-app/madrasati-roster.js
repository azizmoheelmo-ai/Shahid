/* «تحديث الطلاب من مدرستي» داخل صفحة الفصل بشاهد (تطبيق الأندرويد وحده، 2026-12-22).
   يفتح أي حصة للفصل في مدرستي ويقرأ قائمتها، ثم يعرض كل اختلاف. قواعد المالك:
   - لا يتغيّر شيء قبل ضغطة المعلم، ولا حذف أبدًا (الأرشفة = «نُقل خارج المدرسة»، وتُعاد بضغطة).
   - اسم مدرستي هو المعتمد. من له أثر في شاهد (فصل آخر، الأرشيف، اسم قريب) لا يُضاف مكررًا بل يُسأل عنه.
   - قوائم مدرستي المقروءة (أسماء) تُحفظ على الجوال وحده لمعرفة «هو في فصل آخر»، وتُمحى عند الخروج من الحساب. */
(function(){
  'use strict';
  if(window.__shRoster || !window.__shMatch) return;
  var M = window.__shMatch, KEY = 'mdr_rosters_', SKIP = '', busy = false;
  var native = function(m, a){ return window.Capacitor.nativePromise('ShahidNative', m, a || {}); };
  var $ = function(id){ return document.getElementById(id); };
  var say = function(m, t){ showToast(m, t); };
  function el(tag, text, css, kids){
    var e = document.createElement(tag); if(text != null) e.textContent = text; if(css) e.style.cssText = css;
    (kids || []).forEach(function(k){ if(k) e.appendChild(k); }); return e;
  }

  // ---- القوائم المحفوظة ------------------------------------------------------------------------------
  function saved(){ try{ return JSON.parse(localStorage.getItem(KEY + currentUser.id) || '{}') || {}; }catch(e){ return {}; } }
  function save(id, rows){
    var all = saved(); all[id] = {at: Date.now(), rows: rows.map(function(r){ return {id: r.id, name: r.name}; })};
    try{ localStorage.setItem(KEY + currentUser.id, JSON.stringify(all)); }catch(e){}
  }
  function forget(){ try{ Object.keys(localStorage).forEach(function(k){ if(k.indexOf(KEY) === 0) localStorage.removeItem(k); }); }catch(e){} }
  if(typeof window.handleLogout === 'function'){
    var out0 = window.handleLogout;
    window.handleLogout = function(){ forget(); return out0.apply(this, arguments); };
  }

  function noId(r){ return r.id.indexOf('n:') === 0; }   // المعرّف المؤقت فيه الاسم: لا يُحفظ في الربط

  // ---- المقارنة (دالة صرفة) --------------------------------------------------------------------------
  /* o: {sectionId, rows, students (النشطون كلهم), archived, links, rosters, sectionIds}
     sure/near: طلاب الفصل ومقابلهم في مدرستي. news: لا أثر لهم في شاهد. ask: لهم أثر فيُسأل عنهم.
     missing: في فصل شاهد وليسوا في قائمة مدرستي، مع foundIn إن ظهروا في قائمة فصل آخر قُرئت. */
  function plan(o){
    var mk = function(s, kind){ return {id: s.id, name: s.full_name, sectionId: s.section_id || null, kind: kind}; };
    var here = o.students.filter(function(s){ return s.section_id === o.sectionId; }).map(function(s){ return mk(s, 'same'); });
    var rows = o.rows.map(function(r){ return {id: r.id, name: r.name}; }), ids = {}; rows.forEach(function(r){ ids[r.id] = 1; });
    var p = M.pair(here, rows, o.links), linkId = function(s){ return o.links[s.id] ? String(o.links[s.id]).split('|')[0] : ''; };
    // طالب فصل آخر مؤكَّد في قائمة فصله بمعرّف مختلف = شخص آخر، لا يُقترح
    var elsewhere = o.students.filter(function(s){ return s.section_id !== o.sectionId; }).map(function(s){ return mk(s, 'move'); }).filter(function(s){
      var r = o.rosters[s.sectionId]; if(!r) return true;
      return !r.rows.some(function(x){ return !ids[x.id] && (linkId(s) === x.id || M.norm(x.name) === M.norm(s.name)); });
    });
    // قائمة بلا معرّفات (صفحة «إرسال للموافقة»): الاسم المطابق تمامًا لا يحتاج شيئًا
    p.fresh = p.fresh.filter(function(x){ if(!noId(x.r) || x.s.name !== x.r.name) return true; p.linked.push(x); return false; });
    var pool = p.open.concat(elsewhere, o.archived.map(function(s){ return mk(s, 'restore'); }));
    var news = [], ask = [];
    p.rows.forEach(function(r){
      var c = pool.map(function(s){ return {s: s, lv: linkId(s) === r.id ? 4 : M.level(s.name, r.name)}; }).filter(function(x){ return x.lv > 0; })
        .sort(function(a, b){ return b.lv - a.lv; }).map(function(x){ return x.s; });
      // «محمد آدم عبدالعظيم» في شاهد و«محمدادهم … عبدالعظيم» في مدرستي: طالب ناقص يشبهه، فلا يُضاف جديدًا بلا جواب (المالك 2026-12-22)
      if(!c.length) c = p.open.filter(function(s){ return M.related(s.name, r.name); });
      if(c.length) ask.push({r: r, cands: c}); else news.push(r);
    });
    var others = o.sectionIds.filter(function(id){ return id !== o.sectionId; });
    var missing = p.open.map(function(s){
      var f = others.filter(function(id){ return o.rosters[id] && o.rosters[id].rows.some(function(x){ return linkId(s) === x.id || M.level(s.name, x.name) >= 2; }); });
      return {s: s, foundIn: f, asked: ask.some(function(a){ return a.cands.some(function(c){ return c.kind === 'same' && c.id === s.id; }); })};
    });
    return {total: rows.length, here: here.length, linked: p.linked, sure: p.fresh.filter(function(x){ return x.level > 1; }), near: p.fresh.filter(function(x){ return x.level === 1; }),
      news: news, ask: ask, missing: missing, unread: others.filter(function(id){ return !o.rosters[id]; })};
  }

  // ---- فتح مدرستي ------------------------------------------------------------------------------------
  /* حصة من جدول الفصل في هذا الأسبوع، بترتيب dayRank */
  function pickSlot(slots, todayIso){
    var l = slots.map(function(s){ return {dateIso: addDaysIso(todayIso, s.weekday - weekdayOfIso(todayIso)), period: s.period, k: M.dayRank(weekdayOfIso(todayIso) - s.weekday)}; });
    l.sort(function(a, b){ return a.k - b.k; });
    return l[0] ? {dateIso: l[0].dateIso, period: l[0].period} : {dateIso: todayIso, period: null};
  }
  async function openFor(sectionId, b){
    var sec = crmSectionById(sectionId), g = sec && crmGradeLevels.find(function(x){ return x.id === sec.grade_level_id; });
    if(!sec || !g){ say('حدّد الصف والشعبة لهذا الفصل أولًا', 'error'); return; }
    b.disabled = true;
    try{
      if(!crmTimetableSlots.length) await loadCrmTimetable();
      var slot = pickSlot(crmTimetableSlots.filter(function(s){ return s.section_id === sectionId && s.period; }), localIsoDate(new Date()));
      await native('madrasatiOpen', {user: currentUser.id, job: {mode: 'roster', lessonId: '', sig: '', sectionId: sectionId, dateIso: slot.dateIso, period: slot.period, grade: g.name, section: String(sec.name), label: crmSectionLabel(sectionId), students: []}});
    }catch(e){ say('تعذّر فتح مدرستي', 'error'); }
    finally{ b.disabled = false; }
  }
  function button(){
    var old = $('mdrRosterBox'), bar = $('crmStuSecBar'), id = crmStuView.sectionId;
    if(old) old.remove();
    if(!bar || crmStuView.mode !== 'section' || !crmSectionById(id)) return;
    var b = el('button', 'تحديث الطلاب من مدرستي'); b.type = 'button'; b.id = 'mdrRosterBtn'; b.className = 'tlx-btn is-ghost';
    b.addEventListener('click', function(){ openFor(id, b); });
    var at = (saved()[id] || {}).at;
    var w = el('div', null, 'margin:8px 0;', [b, el('div', at ? 'آخر قراءة من مدرستي: ' + shortDateAr(localIsoDate(new Date(at))) : 'لم تُقرأ قائمة هذا الفصل من مدرستي بعد', 'font-size:12px;color:var(--muted);text-align:center;margin-top:4px;')]);
    w.id = 'mdrRosterBox'; bar.insertAdjacentElement('afterend', w);
  }
  var draw0 = window.renderCrmStuSectionPage;
  if(typeof draw0 === 'function') window.renderCrmStuSectionPage = function(){ var r = draw0.apply(this, arguments); try{ button(); }catch(e){} return r; };

  // ---- العودة من مدرستي ------------------------------------------------------------------------------
  async function take(){
    if(busy || typeof currentUser === 'undefined' || !currentUser) return;
    var got = null;
    try{ got = JSON.parse((await native('madrasatiRoster')).roster || 'null'); }catch(e){}
    if(!got || !Array.isArray(got.rows) || !crmSectionById(got.sectionId)) return;
    var seen = {}, rows = got.rows.filter(function(r){
      return r && typeof r.id === 'string' && r.id && r.id.length <= 130 && typeof r.name === 'string' && r.name.trim() && r.name.length <= 120 && !seen[r.id] && (seen[r.id] = 1);
    });
    if(!rows.length || rows.length > 200) return;
    save(got.sectionId, rows);
    if(got.open === true) await compare(got.sectionId, rows);
  }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden) take(); });

  // ---- شاشة المقارنة ---------------------------------------------------------------------------------
  async function compare(sectionId, rows){
    var links = {}; try{ links = JSON.parse((await native('madrasatiLinks')).links || '{}'); }catch(e){}
    var uid = currentUser.id;
    await loadCrmStudents();
    if(!currentUser || currentUser.id !== uid || !crmSectionById(sectionId)) return;
    var secIds = crmSections.filter(function(s){ return crmStudents.some(function(x){ return x.section_id === s.id; }); }).map(function(s){ return s.id; });
    var p = plan({sectionId: sectionId, rows: rows, students: crmStudents, archived: crmArchivedStudents, links: links, rosters: saved(), sectionIds: secIds});
    var checks = [], asks = [], misses = [], label = crmSectionLabel(sectionId);

    showInfoModal('<div id="mdrCompare" style="text-align:right;"></div>', '460px');
    var root = $('mdrCompare');
    var sec = function(title, note, kids, id){ if(!kids.length) return; var d = el('div', null, '', [el('div', title + ' (' + kids.length + ')'), note ? el('p', note, 'font-size:12px;color:var(--muted);margin:0 2px 6px;line-height:1.7;') : null]); d.firstChild.className = 'tlx-sec'; d.id = id;
      var box = el('div', null, 'padding:0 12px;', kids); box.className = 'tlx-box'; d.appendChild(box); root.appendChild(d); };
    var line = 'border-bottom:1px solid var(--ui-divider);padding:9px 0;font-size:14px;';
    var tick = function(item, on, main, sub){
      var c = el('input'); c.type = 'checkbox'; c.checked = on; c.style.cssText = 'width:20px;height:20px;flex:none;'; c.setAttribute('aria-label', main); c.addEventListener('change', sum);
      item.on = c; checks.push(item); item.note = el('div', sub || '', 'font-size:12px;color:var(--ui-body);');
      return el('label', null, line + 'display:flex;gap:10px;align-items:center;', [c, el('div', null, '', [el('b', main), item.note])]);
    };
    var choose = function(list, item, main, sub, options){
      var x = el('select'); x.className = 'tlx-inp'; x.setAttribute('aria-label', main); x.style.marginTop = '6px';
      x.appendChild(new Option('— اتركه الآن —', SKIP)); options.forEach(function(o){ x.appendChild(new Option(o[1], o[0])); }); x.addEventListener('change', sum);
      item.pick = x; list.push(item);
      return el('div', null, line, [el('b', main), el('div', sub, 'font-size:12px;color:var(--ui-body);line-height:1.7;'), x]);
    };
    root.appendChild(el('h3', 'مقارنة ' + label, 'margin:0 0 6px;font-size:16px;color:var(--navy);'));
    var renames = p.linked.filter(function(x){ return x.s.name !== x.r.name; }).map(function(x){ return {s: x.s, r: x.r}; });
    root.appendChild(el('p', 'في مدرستي ' + p.total + '، وفي شاهد ' + p.here + '. لن يتغيّر شيء حتى تضغط «نفّذ».', 'font-size:12.5px;color:var(--ui-body);margin:0 0 8px;line-height:1.8;'));
    if(p.here >= 6 && p.total < p.here / 2){ var w = el('p', 'قائمة مدرستي أقصر بكثير من قائمة شاهد. تأكد أنها الفصل الصحيح وأنها ظهرت كاملة قبل أي أرشفة أو نقل.'); w.className = 'tlx-note'; root.appendChild(w); }
    sec('هل هو نفس الطالب؟', 'في مدرستي في هذا الفصل، ويشبهه اسم في شاهد. لا يُضاف ولا يتغيّر حتى تختار.', p.ask.map(function(a){
      return choose(asks, a, a.r.name, 'اختر من هو في شاهد:', a.cands.map(function(s){
        return [s.kind + ':' + s.id, s.kind === 'same' ? 'هو نفسه: ' + s.name + ' (في هذا الفصل)'
          : s.kind === 'move' ? 'هو نفسه: ' + s.name + '، انقله من ' + (s.sectionId ? crmSectionLabel(s.sectionId) : 'بلا شعبة') : 'هو نفسه: ' + s.name + '، أعده من الأرشيف'];
      }).concat([['new', 'طالب آخر، أضفه جديدًا']]));
    }), 'mdrAsk');
    sec('عندك في شاهد وليسوا في مدرستي', 'راجعهم: قد يكون الطالب في فصل آخر أو ترك المدرسة.', p.missing.map(function(m){
      var opts = [];
      m.foundIn.forEach(function(id){ opts.push(['move:' + id, 'انقله إلى ' + crmSectionLabel(id) + ' (موجود هناك في مدرستي)']); });
      p.news.forEach(function(r){ opts.push(['same:' + r.id, 'هو نفسه في مدرستي: ' + r.name]); });
      crmSections.forEach(function(s){ if(s.id !== sectionId && m.foundIn.indexOf(s.id) < 0) opts.push(['move:' + s.id, 'انقله إلى ' + crmSectionLabel(s.id)]); });
      opts.push(['archive', 'أرشفه: نُقل خارج المدرسة (سجله محفوظ)']);
      var where = m.foundIn.length ? 'وجدته في مدرستي في: ' + m.foundIn.map(crmSectionLabel).join('، ')
        : p.unread.length ? 'لم أجده. وما قرأت بعد من مدرستي: ' + p.unread.map(crmSectionLabel).join('، ') : 'لم أجده في أي فصل من فصولك في مدرستي.';
      if(m.asked) where = 'قد يكون أحد الأسماء في «هل هو نفس الطالب؟» فوق. أجب هناك أولًا. ' + where;
      return choose(misses, m, m.s.name, where, opts);
    }), 'mdrMissing');
    sec('إملاء مختلف', 'ضع علامة إن كان الطالب نفسه.', p.near.map(function(x){ return tick({t: 'same', s: x.s, r: x.r}, false, x.r.name, 'في شاهد: ' + x.s.name); }), 'mdrNear');
    sec('طلاب جدد يُضافون', 'أزل العلامة عمّن لا تريده.', p.news.map(function(r){ return tick({t: 'new', r: r}, true, r.name); }), 'mdrNew');
    sec('أسماء تصير كما في مدرستي', '', renames.concat(p.sure).map(function(x){ return tick({t: 'same', s: x.s, r: x.r}, true, x.r.name, x.s.name === x.r.name ? 'مطابق' : 'في شاهد: ' + x.s.name); }), 'mdrNames');
    var note = el('div', '', 'font-size:12.5px;color:var(--ui-body);margin-bottom:6px;line-height:1.7;'); note.id = 'mdrSum';
    var go = el('button', 'نفّذ'); go.type = 'button'; go.id = 'mdrGo'; go.className = 'tlx-btn is-navy';
    root.appendChild(el('div', null, 'position:sticky;bottom:-24px;background:var(--card);padding:10px 0;', [note, go]));
    sum();

    /* الاختيارات كما هي الآن، مع كشف التعارض (طالب واحد لاثنين) */
    function ops(){
      var o = {same: [], add: [], move: [], restore: [], archive: []}, usedS = {}, usedR = {}, clash = false;
      var useS = function(s){ if(usedS[s.id]) clash = true; usedS[s.id] = 1; }, useR = function(r){ if(usedR[r.id]) clash = true; usedR[r.id] = 1; };
      misses.forEach(function(m){
        var v = m.pick.value; if(!v) return; var k = v.split(':')[0], arg = v.slice(k.length + 1); useS(m.s);
        if(k === 'archive') o.archive.push(m.s);
        else if(k === 'move') o.move.push({s: m.s, to: arg, r: null});
        else { var r = p.news.filter(function(x){ return x.id === arg; })[0]; useR(r); o.same.push({s: m.s, r: r}); }
      });
      asks.forEach(function(a){
        var v = a.pick.value; if(!v) return; useR(a.r);
        if(v === 'new'){ o.add.push(a.r); return; }
        var s = a.cands.filter(function(x){ return x.kind + ':' + x.id === v; })[0]; useS(s);
        if(s.kind === 'same') o.same.push({s: s, r: a.r}); else if(s.kind === 'move') o.move.push({s: s, to: sectionId, r: a.r}); else o.restore.push({s: s, to: sectionId, r: a.r});
      });
      checks.forEach(function(c){
        if(!c.on.checked) return;
        if(c.t === 'new'){ if(!usedR[c.r.id]) o.add.push(c.r); } else { useS(c.s); useR(c.r); o.same.push({s: c.s, r: c.r}); }
      });
      o.clash = clash; o.n = o.same.length + o.add.length + o.move.length + o.restore.length + o.archive.length;
      return o;
    }
    function sum(){
      var o = ops(), t = [], taken = {};
      // من اختير أنه «هو نفسه» لا يبقى بعلامة تحت «طلاب جدد» (صورة المالك 2026-12-22)
      misses.forEach(function(m){ if(m.pick.value.indexOf('same:') === 0) taken[m.pick.value.slice(5)] = m.s.name; });
      checks.forEach(function(c){
        if(c.t !== 'new') return;
        var by = taken[c.r.id];
        if(by && !c.on.disabled){ c.was = c.on.checked; c.on.checked = false; c.on.disabled = true; }
        else if(!by && c.on.disabled && !busy){ c.on.disabled = false; c.on.checked = c.was; }
        c.note.textContent = by ? 'لن يُضاف: اخترت أنه «' + by + '»' : '';
      });
      o = ops();
      [['add', 'يُضاف'], ['move', 'يُنقل'], ['restore', 'يعود من الأرشيف'], ['archive', 'يؤرشف'], ['same', 'يُعتمد اسمه']].forEach(function(x){ if(o[x[0]].length) t.push(x[1] + ' ' + o[x[0]].length); });
      note.textContent = o.clash ? 'اخترت الطالب نفسه مرتين. عدّل الاختيار.' : o.n ? t.join(' · ') : 'لا شيء محدد.';
      note.style.color = o.clash ? 'var(--ui-danger)' : ''; go.disabled = busy || o.clash || !o.n;
    }
    go.addEventListener('click', async function(){
      var o = ops(); if(busy || o.clash || !o.n) return;
      busy = true; go.disabled = true; go.textContent = 'جارٍ التنفيذ…';
      root.querySelectorAll('input, select').forEach(function(x){ x.disabled = true; });
      var close = $('confirmCancelBtn'); if(close) close.disabled = true;
      var res;
      try{ res = await apply(o, sectionId, uid); }
      catch(e){ res = {fatal: 'تعذّر التنفيذ. تحقق من الاتصال وأعد «تحديث الطلاب من مدرستي».'}; }
      finally{ busy = false; if(close) close.disabled = false; }
      if(!currentUser || currentUser.id !== uid) return;
      try{ await afterCrmStudentMoved(); }catch(e){}
      if(close) close.click();
      report(res, p.unread);
    });
  }

  // ---- التنفيذ ---------------------------------------------------------------------------------------
  async function apply(o, sectionId, uid){
    var res = {add: 0, move: 0, restore: 0, archive: 0, same: 0, failed: [], stay: 0}, links = {};
    // أحدث نسخة قبل الكتابة: من تغيّر من جهاز آخر أثناء المراجعة لا يُلمس
    await loadCrmStudents();
    if(!currentUser || currentUser.id !== uid) return {fatal: 'تغيّر الحساب. لم يتغيّر شيء.'};
    var fresh = function(s, list){ return list.filter(function(x){ return x.id === s.id && x.full_name === s.name && (x.section_id || null) === s.sectionId; })[0]; };
    var table = function(){ return sb.from('classroom_students'); };
    var put = async function(id, values, old){
      var q = table().update(values).eq('teacher_id', uid).eq('id', id); if(old !== undefined) q = q.eq('full_name', old);
      var r = await q.select('id'); return !r.error && !!r.data && r.data.length === 1;
    };
    var adopt = async function(s, r){
      if(!r || (s.name !== r.name && !(await put(s.id, {full_name: r.name}, s.name)))) return !r;
      if(r && !noId(r)) links[s.id] = M.stamp({name: r.name}, {id: r.id, key: M.norm(r.name)}); return true;
    };
    var each = async function(list, kind, name, fn){
      for(var i = 0; i < list.length; i++){ var ok = false; try{ ok = await fn(list[i]); }catch(e){} if(ok) res[kind]++; else res.failed.push(name(list[i])); }
    };
    var sName = function(x){ return x.s.name; }, sections = transferTargetSections(crmSections, crmGradeLevels, null);
    var target = function(id){ return sections.filter(function(t){ return t.id === id; })[0]; };
    var move = async function(s, to){
      var t = target(to); if(!t) return false; if(s.section_id === to) return true;
      var r = await moveCrmStudentToSection(s, t); if(r.error) return false;
      if(r.gradesRes && r.gradesRes.stay && r.gradesRes.stay.length) res.stay++; return true;
    };
    for(var i = 0; i < o.same.length; i += 6){
      await Promise.all(o.same.slice(i, i + 6).map(async function(x){
        var ok = false; try{ ok = !!fresh(x.s, crmStudents) && await adopt(x.s, x.r); }catch(e){} if(ok) res.same++; else res.failed.push(x.s.name);
      }));
    }
    await each(o.move, 'move', sName, async function(x){ var s = fresh(x.s, crmStudents); return !!s && await move(s, x.to) && await adopt(x.s, x.r); });
    await each(o.restore, 'restore', sName, async function(x){ var s = fresh(x.s, crmArchivedStudents); return !!s && await move(s, x.to) && await put(s.id, {is_active: true}) && await adopt(x.s, x.r); });
    await each(o.archive, 'archive', function(s){ return s.name; }, async function(s){ return !!fresh(s, crmStudents) && put(s.id, {is_active: false}); });
    // اسم صار في الفصل نفسه منذ المقارنة (أُضيف من جهاز آخر) لا يُضاف ثانية
    var sec = crmSectionById(sectionId), t0 = target(sectionId), names = {};
    crmStudents.forEach(function(s){ if(s.section_id === sectionId) names[M.norm(s.full_name)] = 1; });
    var add = o.add.filter(function(r){ var k = M.norm(r.name); if(names[k] || !t0){ res.failed.push(r.name); return false; } return true; });
    if(add.length){
      var ins = await table().insert(add.map(function(r){ return {teacher_id: uid, full_name: r.name, grade_level: t0.gradeName, section_number: sec.name, section_id: sectionId, academic_year: sec.academic_year || $('crmYearInput').value}; })).select('id, full_name');
      if(ins.error) add.forEach(function(r){ res.failed.push(r.name); });
      else {
        res.add = add.length;
        add.forEach(function(r){
          var m = (ins.data || []).filter(function(x){ return x.full_name === r.name; });
          if(m.length === 1 && !noId(r)) links[m[0].id] = M.stamp({name: r.name}, {id: r.id, key: M.norm(r.name)});
        });
      }
    }
    if(Object.keys(links).length) try{ await native('madrasatiLinks', {add: links}); }catch(e){}
    return res;
  }
  function report(res, unread){
    if(res.fatal){ say(res.fatal, 'error'); return; }
    var t = [['add', 'أُضيف'], ['move', 'نُقل'], ['restore', 'عاد من الأرشيف'], ['archive', 'أُرشف'], ['same', 'اعتُمد اسم']].filter(function(x){ return res[x[0]]; }).map(function(x){ return x[1] + ' ' + res[x[0]]; });
    showInfoModal('<div id="mdrReport" style="text-align:right;"></div>', '420px');
    var root = $('mdrReport'), p = function(x, c){ root.appendChild(el('p', x, 'margin:0 0 8px;font-size:13px;line-height:1.8;' + (c ? 'color:' + c : ''))); };
    root.appendChild(el('h3', 'تم التحديث', 'margin:0 0 8px;font-size:16px;color:var(--navy);'));
    if(t.length) p(t.join(' · '));
    if(res.failed.length) p('لم يكتمل (' + res.failed.length + '): ' + res.failed.join('، ') + '. أعد «تحديث الطلاب من مدرستي» لإكمالهم.', 'var(--ui-danger)');
    if(res.stay) p('بقيت درجات في الفصل القديم لـ' + res.stay + ' (لم تُحذف): لا يوجد عمود بالاسم نفسه في الفصل الجديد.');
    if(unread.length) p('فصول لم تُقرأ من مدرستي بعد: ' + unread.map(crmSectionLabel).join('، '));
  }

  window.__shRoster = {plan: plan, pickSlot: pickSlot, take: take};
  try{ if(crmStuView.mode === 'section') button(); }catch(e){}
})();
