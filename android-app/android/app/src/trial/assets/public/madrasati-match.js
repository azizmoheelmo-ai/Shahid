/* مطابقة أسماء شاهد بأسماء مدرستي: دوال صرفة يستعملها ملفان (نسخة «شاهد تجريبي» وحدها):
   madrasati-page.js داخل صفحة مدرستي، وmadrasati-roster.js داخل شاهد. لا بيانات هنا ولا واجهة. */
(function(){
  'use strict';
  if(window.__shMatch) return;
  function norm(s){
    return String(s == null ? '' : s)
      .replace(/[٠-٩]/g, function(d){ return d.charCodeAt(0) - 0x660; })
      .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/\s+/g, ' ').trim();
  }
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
  /* students: [{id, name}]، rows: [{id, name}]. من الأقوى للأضعف، ولا يُقترح إلا ما كان وحيدًا من الجهتين في مستواه */
  function pair(students, rows, links){
    var out = {linked: [], fresh: [], open: [], rows: []}, usedR = {}, usedS = {};
    rows.forEach(function(r){ if(!r.key) r.key = norm(r.name); });
    var use = function(s, r){ usedS[s.id] = usedR[r.id] = 1; return {s: s, r: r}; };
    students.forEach(function(s){
      if(!links[s.id]) return;
      var r = rows.filter(function(x){ return linkedTo(String(links[s.id]), s, x); })[0];
      if(r && !usedR[r.id]) out.linked.push(use(s, r));
    });
    [3, 2, 1].forEach(function(lv){
      var ss = students.filter(function(s){ return !usedS[s.id]; }), rr = rows.filter(function(r){ return !usedR[r.id]; }), hit = [];
      ss.forEach(function(s){
        var c = rr.filter(function(r){ return level(s.name, r.name) >= lv; });
        if(c.length === 1 && ss.filter(function(o){ return level(o.name, c[0].name) >= lv; }).length === 1) hit.push([s, c[0]]);
      });
      hit.forEach(function(h){ var p = use(h[0], h[1]); p.level = lv; out.fresh.push(p); });
    });
    out.open = students.filter(function(s){ return !usedS[s.id]; });
    out.rows = rows.filter(function(r){ return !usedR[r.id]; });
    return out;
  }
  /* شبه ضعيف: كلمة واحدة مشتركة أو بإملاء قريب. لا يكفي للربط، ويكفي لئلا يُضاف الاسم جديدًا بلا سؤال */
  function related(a, b){
    var y = words(b); return words(a).some(function(p){ return p.length >= 3 && y.some(function(q){ return near(p, q); }); });
  }
  /* ترتيب الحصص للقراءة: diff = اليوم − يوم الحصة. أمس، ثم اليوم، ثم الأقدم، ثم القادمة */
  function dayRank(diff){ return diff > 0 ? diff : diff === 0 ? 1.5 : 10 - diff; }
  window.__shMatch = {dayRank: dayRank, related: related, norm: norm, level: level, stamp: stamp, linkedTo: linkedTo, pair: pair};
})();
