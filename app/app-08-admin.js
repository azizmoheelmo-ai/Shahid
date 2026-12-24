/* ============ نشاط الحسابات (بلا تتبع IP) ============ */
function renderAdminActivity(){
  const box = document.getElementById('adminActivity');
  if(!box) return;
  if(!adminProfiles.length){
    box.innerHTML = '<div class="empty-state">لا يوجد معلمون مسجّلون بعد.</div>';
    return;
  }

  const now = Date.now();
  const rows = adminProfiles.map(p => {
    const lastLogin = p.last_login_at ? new Date(p.last_login_at) : null;
    const daysAgo = lastLogin ? Math.floor((now - lastLogin.getTime()) / (1000*60*60*24)) : null;

    /* آخر شاهد وثّقه */
    const recs = adminAllRecords.filter(r => r.user_id === p.id);
    const lastShahid = recs.length
      ? new Date(Math.max(...recs.map(r => new Date(r.created_at).getTime())))
      : null;

    let statusText, statusColor;
    if(daysAgo === null){ statusText = 'لم يدخل بعد'; statusColor = '#8A2C2C'; }
    else if(daysAgo === 0){ statusText = 'اليوم'; statusColor = '#215C34'; }
    else if(daysAgo <= 7){ statusText = `قبل ${daysAgo} يوم`; statusColor = '#215C34'; }
    else if(daysAgo <= 30){ statusText = `قبل ${daysAgo} يومًا`; statusColor = '#6B5420'; }
    else { statusText = `قبل ${Math.floor(daysAgo/30)} شهر`; statusColor = '#8A2C2C'; }

    return { p, daysAgo, statusText, statusColor, lastShahid };
  }).sort((a, b) => (a.daysAgo === null ? 9999 : a.daysAgo) - (b.daysAgo === null ? 9999 : b.daysAgo));

  const inactive = rows.filter(r => r.daysAgo === null || r.daysAgo > 30).length;

  box.innerHTML = `
    ${inactive ? `<div style="background:#FBF3E6;border-right:3px solid var(--gold);padding:9px 12px;margin-bottom:12px;font-size:12px;color:#6B5420;">
      <b>${inactive}</b> ${inactive === 1 ? 'حساب' : 'حسابات'} بلا نشاط منذ أكثر من شهر — قد تحتاج متابعة أو تعطيلًا.
    </div>` : ''}
    <div style="overflow-x:auto;">
      <table class="report-table">
        <thead><tr>
          <th>المعلم</th><th>آخر دخول</th><th>مرات الدخول</th><th>أيام نشطة</th><th>آخر شاهد</th>
        </tr></thead>
        <tbody>
          ${rows.map(({p, statusText, statusColor, lastShahid}) => `
            <tr>
              <td>${escapeHtml(p.full_name || p.email || 'بدون اسم')}</td>
              <td style="color:${statusColor};font-weight:700;">${statusText}</td>
              <td>${p.login_count || 0}</td>
              <td>${p.active_days || 0}</td>
              <td>${lastShahid ? lastShahid.toLocaleDateString('ar-SA') : '—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p style="font-size:10.5px;color:var(--muted);margin-top:8px;line-height:1.75;">
      بيانات استخدام أساسية تُجمع لأغراض المتابعة الإدارية وأمن الحسابات. لا يجمع النظام بيانات تتبّع للموقع الجغرافي أو الأجهزة.
    </p>`;
}

function renderAdminReadiness(){
  const box = document.getElementById('adminReadiness');
  if(!box) return;
  if(!adminProfiles.length){
    box.innerHTML = '<div class="empty-state">لا يوجد معلمون مسجّلون بعد.</div>';
    return;
  }

  const rows = adminProfiles.map(p => {
    const r = computeTeacherReadiness(p.id);
    const color = r.readiness >= 70 ? '#215C34' : (r.readiness >= 35 ? '#A9852E' : '#B23A3A');
    return { p, r, color };
  }).sort((a, b) => b.r.readiness - a.r.readiness);

  box.innerHTML = `
    <div style="overflow-x:auto;">
      <table class="report-table">
        <thead><tr>
          <th>المعلم</th><th>الخطة</th><th>الشواهد</th><th>التوثيق الموزون</th><th>التقييم الذاتي</th><th>الجاهزية</th>
        </tr></thead>
        <tbody>
          ${rows.map(({p, r, color}) => `
            <tr>
              <td>${escapeHtml(p.full_name || p.email || 'بدون اسم')}</td>
              <td>${r.plannedCount}/${r.total}</td>
              <td>${r.shahidCount}</td>
              <td>${r.weightedPct}%</td>
              <td>${r.selfCount}/${r.total}</td>
              <td style="font-weight:800;color:${color};">${r.readiness}%</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p style="font-size:10.5px;color:var(--muted);margin-top:8px;line-height:1.75;">
      الجاهزية مؤشر مركّب = التخطيط (25%) + التوثيق الموزون (50%) + التقييم الذاتي (25%). يعكس مدى استعداد المعلم لجلسة التقييم، وليس درجة أداء رسمية.
    </p>`;
}

function renderAdminByElement(){
  const box = document.getElementById('adminByElement');
  if(!box) return;
  /* نستخدم كل العناصر بلا فلترة (لا getElementsOrder التي تعكس فقط عناصر
     المسؤول نفسه) لأن هذا مؤشر يجمع شواهد كل المعلمين، وقد يختلف نوع التكليف
     الإضافي بينهم — استخدام عناصر المسؤول فقط كان يُسقط عناصر تكليف معيّن من
     الرسم كليًا لو المسؤول نفسه ليس عليه هذا التكليف. */
  const elements = ALL_PERFORMANCE_ELEMENTS;
  const counts = {};
  elements.forEach(e => counts[e.key] = 0);
  adminAllRecords.forEach(r => { if(counts[r.element_key] !== undefined) counts[r.element_key]++; });
  const max = Math.max(1, ...Object.values(counts));

  box.innerHTML = elements.map(e => {
    const { name } = splitLabel(e.label);
    const c = counts[e.key];
    const pct = Math.round((c / max) * 100);
    return `<div class="admin-elem-row">
      <span style="flex:0 0 170px;">${escapeHtml(name)}</span>
      <div class="bar-wrap"><div class="bar-fill" style="width:${pct}%;"></div></div>
      <span style="flex:0 0 26px;text-align:left;font-weight:700;">${c}</span>
    </div>`;
  }).join('');
}

/* ============ إدارة المعلمين ============ */
function renderAdminProfiles(){
  const box = document.getElementById('adminProfilesList');
  if(!box) return;
  if(!adminProfiles.length){
    box.innerHTML = '<div class="empty-state">لا يوجد معلمون مسجّلون بعد.</div>';
    return;
  }
  box.innerHTML = adminProfiles.map(p => {
    const r = computeTeacherReadiness(p.id);
    return `
    <div class="profile-row ${p.disabled ? 'disabled-row' : ''}">
      <div>
        <div class="pr-name">${adminIds.has(p.id) ? '<span class="badge-admin">مسؤول</span>' : ''}${escapeHtml(p.full_name || 'بدون اسم')}</div>
        <div class="pr-sub">${escapeHtml(p.email || '')} — ${escapeHtml(p.school || '—')} — ${r.shahidCount} شاهد — جاهزية ${r.readiness}%</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
        <button class="btn btn-outline" style="padding:5px 10px;font-size:11px;" onclick="showTeacherDetail('${p.id}')">التفاصيل</button>
        <button class="btn btn-outline" style="padding:5px 10px;font-size:11px;" onclick="toggleTeacherDisabled('${p.id}', ${!p.disabled})">${p.disabled ? 'تفعيل' : 'تعطيل'}</button>
        <select class="goal-input" style="padding:5px 8px;font-size:11px;width:auto;" onchange="setTeacherDutyType('${p.id}', this.value)">
          ${DUTY_TYPES.map(d => `<option value="${d.value}" ${(p.duty_type || 'none') === d.value ? 'selected' : ''}>${escapeHtml(d.label)}</option>`).join('')}
        </select>
        ${adminIds.has(p.id)
          ? `<button class="btn btn-danger" style="padding:5px 10px;font-size:11px;" onclick="removeAdmin('${p.id}')">إزالة كمسؤول</button>`
          : ''}
      </div>
    </div>`;
  }).join('');
}

/* بطاقة تفصيلية لمعلم واحد: خطته وشواهده وتقييمه معًا */
function showTeacherDetail(uid){
  const p = adminProfiles.find(x => x.id === uid);
  if(!p) return;
  /* عناصر هذا المعلم بعينه (لا عناصر المسؤول الضمنية) — قد يختلف نوع تكليفه
     الإضافي عن تكليف المسؤول نفسه */
  const elements = computeEffectiveElements(ALL_PERFORMANCE_ELEMENTS, p.duty_type || 'none');
  const plan = adminAllPlans[uid] || {};
  const self = adminAllSelf[uid] || {};
  const recs = adminAllRecords.filter(r => r.user_id === uid);
  const counts = {};
  recs.forEach(r => { counts[r.element_key] = (counts[r.element_key] || 0) + 1; });
  const r = computeTeacherReadiness(uid);

  const rows = elements.map(e => {
    const { name } = splitLabel(e.label);
    const pl = plan[e.key] || {};
    const sf = self[e.key] || {};
    const done = counts[e.key] || 0;
    const t = pl.target_count || 0;
    const statusColor = done === 0 ? '#B23A3A' : (t > 0 && done >= t ? '#215C34' : '#6B5420');
    return `<tr>
      <td style="padding:6px 8px;border:1px solid var(--line);font-size:11px;text-align:right;">${escapeHtml(name)}</td>
      <td style="padding:6px 8px;border:1px solid var(--line);font-size:11px;text-align:center;">${pl.target_level || '—'}</td>
      <td style="padding:6px 8px;border:1px solid var(--line);font-size:11px;text-align:center;color:${statusColor};font-weight:700;">${done}${t ? '/' + t : ''}</td>
      <td style="padding:6px 8px;border:1px solid var(--line);font-size:11px;text-align:center;">${sf.self_level || '—'}</td>
    </tr>`;
  }).join('');

  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">${escapeHtml(p.full_name || p.email)}</h3>
      <p style="font-size:11.5px;color:var(--muted);margin:0 0 12px;">${escapeHtml(p.school || '—')} — ${escapeHtml(p.subject || '—')} • جاهزية ${r.readiness}%</p>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr style="background:#F1EEE6;">
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">العنصر</th>
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">مستهدفه</th>
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">شواهده</th>
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">تقييمه</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`, '460px');
}

async function toggleTeacherDisabled(userId, disabledVal){
  try{
    const { error } = await sb.from('profiles').update({ disabled: disabledVal }).eq('id', userId);
    if(error) throw error;
    showToast(disabledVal ? 'تم تعطيل الحساب' : 'تم تفعيل الحساب', 'ok');
    await showAdminPanel();
  } catch(err){
    showToast('تعذّر: ' + err.message, 'error');
  }
}

/* تعديل نوع التكليف الإضافي لمعلم من لوحة المسؤول — عبر الدالة المضبوطة
   set_duty_type بدل تحديث مباشر على profiles، لأنها تُستخدم أيضًا من المعلم
   نفسه بنفس الآلية (راجع saveDutyType في الإعدادات) */
async function setTeacherDutyType(userId, duty){
  try{
    const { error } = await sb.rpc('set_duty_type', { target_user_id: userId, duty });
    if(error) throw error;
    const label = (DUTY_TYPES.find(d => d.value === duty) || {}).label || duty;
    showToast(`تم ضبط تكليف هذا المعلم: ${label}`, 'ok');
    await showAdminPanel();
  } catch(err){
    showToast('تعذّر: ' + err.message, 'error');
  }
}

async function addAdminByEmail(){
  const email = document.getElementById('newAdminEmail').value.trim();
  const msg = document.getElementById('addAdminMsg');
  if(!email) return;
  msg.style.color = 'var(--muted)';
  msg.textContent = 'جارٍ البحث...';
  try{
    const { data: profile, error: pErr } = await sb.from('profiles').select('id').eq('email', email).maybeSingle();
    if(pErr) throw pErr;
    if(!profile){
      msg.style.color = '#8A2C2C';
      msg.textContent = 'ما فيه معلم مسجّل بهذا الإيميل. يجب أن ينشئ حسابًا أولًا.';
      return;
    }
    const { error } = await sb.from('admins').insert({ user_id: profile.id });
    if(error) throw error;
    msg.style.color = '#215C34';
    msg.textContent = 'تمت إضافته كمسؤول ✓';
    document.getElementById('newAdminEmail').value = '';
    showToast('تمت إضافة مسؤول جديد', 'ok');
    await showAdminPanel();
  } catch(err){
    msg.style.color = '#8A2C2C';
    msg.textContent = 'خطأ: ' + err.message;
  }
}

async function removeAdmin(userId){
  if(userId === currentUser.id){
    showToast('لا يمكنك إزالة نفسك من المسؤولين.', 'error');
    return;
  }
  const ok = await showConfirm('إزالة هذا المستخدم من قائمة المسؤولين؟');
  if(!ok) return;
  try{
    const { error } = await sb.from('admins').delete().eq('user_id', userId);
    if(error) throw error;
    showToast('تمت الإزالة', 'ok');
    await showAdminPanel();
  } catch(err){
    showToast('تعذّر: ' + err.message, 'error');
  }
}

/* ============ كل الشواهد حسب المعلم ============ */
function renderAdminTeachers(){
  const box = document.getElementById('adminTeachersList');
  if(!box) return;
  if(!adminAllRecords.length){
    box.innerHTML = '<div class="empty-state">لا توجد شواهد بعد من أي معلم.</div>';
    return;
  }
  const groups = {};
  adminAllRecords.forEach(r => {
    const key = r.user_id;
    if(!groups[key]) groups[key] = { name: r.teacher_name || 'بدون اسم', email: r.teacher_email || '', items: [] };
    groups[key].items.push(r);
  });

  box.innerHTML = Object.entries(groups).map(([uid, g], idx) => `
    <div class="criterion-group" id="admgrp-${idx}">
      <div class="criterion-head" onclick="toggleGroup('admgrp-${idx}')">
        <div class="left">
          <span class="dot"></span>
          <span class="name">${escapeHtml(g.name)}</span>
          <span class="weight">${escapeHtml(g.email)}</span>
        </div>
        <div class="left">
          <span class="count">${g.items.length}</span>
          <span class="chevron">▾</span>
        </div>
      </div>
      <div class="criterion-body">${g.items.map(adminRenderRecCard).join('')}</div>
    </div>`).join('');
}

function adminRenderRecCard(r){
  const date = r.created_at ? new Date(r.created_at).toLocaleDateString('ar-SA') : '';
  const photos = (r.photo_urls || []);
  const photosHtml = photos.length
    ? '<div class="rec-photos">' + photos.map(u => `<img src="${escapeHtml(u)}">`).join('') + '</div>' : '';
  const descSnippet = (r.description || '').slice(0, 140);
  const title = r.lesson_title || r.class_name || 'بدون عنوان';
  const refLine = r.ref_number ? `<div class="rec-ref">الرقم المرجعي: <b>${escapeHtml(r.ref_number)}</b></div>` : '';

  return `
    <div class="rec">
      ${refLine}
      <div class="rec-top">
        <span class="rec-title">${escapeHtml(r.element_label || '')} — ${escapeHtml(title)}</span>
        <span class="rec-date">${date}</span>
      </div>
      <div class="rec-desc">${escapeHtml(descSnippet)}${(r.description||'').length > 140 ? '…' : ''}</div>
      ${typeof shahidSourceStamp === 'function' && shahidSourceStamp(r) ? `<div class="rec-source">مصدره: ${escapeHtml(shahidSourceStamp(r))}</div>` : ''}
      ${photosHtml}
      <div class="rec-actions">
        <button class="btn btn-outline" onclick="adminPrintRecord('${r.id}', event)">طباعة</button>
        <button class="btn btn-danger" onclick="adminDeleteRecord('${r.id}')">حذف</button>
      </div>
    </div>`;
}

async function adminPrintRecord(id, evt){
  const rec = adminAllRecords.find(r => String(r.id) === String(id));
  if(!rec) return;
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
    await shahidWarmLogos();
    await printShahidRecord(rec, rec.photo_urls || []);
  } finally { endExportBusy(btn); }
}

async function adminDeleteRecord(id){
  return trashRunOnce('admin-shahid:' + id, () => adminDeleteRecordConfirmed(id));
}
async function adminDeleteRecordConfirmed(id){
  const rec = adminAllRecords.find(r => String(r.id) === String(id));
  if(!rec){ showToast('تعذّر إيجاد هذا الشاهد', 'error'); return; }
  const ok = await showConfirm('حذف هذا الشاهد من حساب المعلم؟ يبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا ويستطيع المعلم أو أنت استرجاعه (مع صوره).');
  if(!ok) return;
  try{
    /* اللقطة باسم صاحب الشاهد (لا المسؤول) ليراها المعلم في محذوفاته */
    const prot = await trashProtect(() => trashCaptureShahid(id, rec.user_id, null));
    if(!prot) return;
    const { error } = await sb.from('shawahid').delete().eq('id', id).eq('user_id', rec.user_id);
    if(error){ await trashDiscard(prot.id); throw error; }
    showToast('تم حذف الشاهد — يمكن استرجاعه من «المحذوفات»', 'ok');
    await showAdminPanel();
  } catch(err){
    showToast('تعذّر الحذف: ' + err.message, 'error');
  }
}

/* ============ سجل النشاط ============ */
async function loadAuditLog(){
  const box = document.getElementById('auditLogList');
  if(!box) return;
  box.innerHTML = '<div class="loading-state">جارِ التحميل...</div>';
  const { data, error } = await sb.from('audit_log')
    .select('*').order('created_at', { ascending: false }).limit(50);
  if(error){
    box.innerHTML = '<div class="empty-state">تعذّر التحميل: ' + error.message + '</div>';
    return;
  }
  if(!data || !data.length){
    box.innerHTML = '<div class="empty-state">لا يوجد نشاط مسجّل بعد.</div>';
    return;
  }
  box.innerHTML = data.map(item => {
    const date = new Date(item.created_at).toLocaleString('ar-SA');
    const d = item.details || {};
    return `<div class="report-detail-item">
      <span><b>${escapeHtml(item.performed_by_email || 'غير معروف')}</b> حذف شاهدًا (${escapeHtml(d.element_label || '')}) للمعلم <b>${escapeHtml(d.teacher_name || '')}</b></span>
      <span style="color:var(--muted);">${date}</span>
    </div>`;
  }).join('');
}

/* ============ إدارة عناصر الأداء ============ */
async function loadElementsMgmt(){
  const box = document.getElementById('elementsMgmtList');
  if(!box) return;
  box.innerHTML = '<div class="loading-state">جارِ التحميل...</div>';
  const { data, error } = await sb.from('performance_elements').select('*').order('sort_order', { ascending: true });
  if(error){
    box.innerHTML = '<div class="empty-state">تعذّر التحميل: ' + error.message + '</div>';
    return;
  }
  box.innerHTML = (data || []).map(el => `
    <div class="elem-mgmt-row" data-id="${el.id}">
      <input type="text" class="goal-input" maxlength="150" value="${escapeHtml(el.label)}" id="elLabel-${el.id}">
      <input type="number" class="goal-input" value="${el.weight}" id="elWeight-${el.id}" title="الوزن العادي">
      <input type="number" class="goal-input" value="${el.weight_with_duty != null ? el.weight_with_duty : ''}" id="elWeightDuty-${el.id}" placeholder="وزن مع تكليف إضافي" title="الوزن لمعلم عليه أي تكليف إضافي — اتركه فارغًا لاستخدام الوزن العادي">
      <select class="goal-input" style="width:auto;" id="elRequiredDuty-${el.id}" title="اجعله خاصًا بتكليف معيّن (لا يظهر إلا لمعلم عليه هذا التكليف)">
        <option value="" ${!el.required_duty_type ? 'selected' : ''}>يظهر للجميع</option>
        ${DUTY_TYPES.filter(d => d.value !== 'none').map(d => `<option value="${d.value}" ${el.required_duty_type === d.value ? 'selected' : ''}>خاص بـ: ${escapeHtml(d.label)}</option>`).join('')}
      </select>
      <button class="btn btn-outline" style="padding:5px 10px;font-size:11px;" onclick="savePerformanceElement('${el.id}')">حفظ</button>
      <button class="btn btn-danger" style="padding:5px 10px;font-size:11px;" onclick="deletePerformanceElement('${el.id}')">حذف</button>
    </div>`).join('');
}

async function savePerformanceElement(id){
  const label = document.getElementById('elLabel-' + id).value.trim();
  const weight = Number(document.getElementById('elWeight-' + id).value) || 0;
  const weightDutyRaw = document.getElementById('elWeightDuty-' + id).value.trim();
  const weight_with_duty = weightDutyRaw === '' ? null : (Number(weightDutyRaw) || 0);
  const required_duty_type = document.getElementById('elRequiredDuty-' + id).value || null;
  try{
    const { error } = await sb.from('performance_elements').update({ label, weight, weight_with_duty, required_duty_type }).eq('id', id);
    if(error) throw error;
    showToast('تم الحفظ', 'ok');
    loadPerformanceElements();
  } catch(err){
    showToast('تعذّر الحفظ: ' + err.message, 'error');
  }
}

async function deletePerformanceElement(id){
  const ok = await showConfirm('حذف هذا العنصر من القائمة؟ الشواهد القديمة المرتبطة به تبقى محفوظة.');
  if(!ok) return;
  try{
    const { error } = await sb.from('performance_elements').delete().eq('id', id);
    if(error) throw error;
    showToast('تم الحذف', 'ok');
    loadElementsMgmt();
    loadPerformanceElements();
  } catch(err){
    showToast('تعذّر الحذف: ' + err.message, 'error');
  }
}

async function addPerformanceElement(){
  const label = document.getElementById('newElementLabel').value.trim();
  const weight = Number(document.getElementById('newElementWeight').value) || 10;
  if(!label){ showToast('اكتب اسم العنصر أولًا.', 'error'); return; }
  try{
    const { data: maxRow } = await sb.from('performance_elements').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
    const nextOrder = maxRow ? (maxRow.sort_order || 0) + 1 : 1;
    const { error } = await sb.from('performance_elements').insert({ key: label, label, weight, sort_order: nextOrder });
    if(error) throw error;
    document.getElementById('newElementLabel').value = '';
    document.getElementById('newElementWeight').value = '';
    showToast('تمت إضافة العنصر', 'ok');
    loadElementsMgmt();
    loadPerformanceElements();
  } catch(err){
    showToast('تعذّر الإضافة: ' + err.message, 'error');
  }
}


/* اسم تبويب Excel صالح: أقل من 31 حرفًا، وبلا رموز محظورة */
function safeSheetName(name){
  return name.replace(/[:\\\/\?\*\[\]]/g, '-').slice(0, 31);
}

/* هامش طباعة معقول بدل هوامش إكسل الافتراضية الواسعة — أقصى استفادة من عرض
   الورقة عند الطباعة (خصوصًا تبويبات "دورة" ذات العمود الواسع الواحد).
   ملاحظة: مكتبة XLSX (community) لا تكتب orientation/fitToWidth عند الحفظ،
   فتبقى هذه إعدادات يضبطها المستخدم يدويًا من مربع حوار الطباعة بإكسل لو
   احتاج ملاءمة العرض لصفحة واحدة. */
function setXlsxPrintMargins(ws){
  ws['!margins'] = { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 };
}

/* يبني صفحة بيانات دورة واحدة: شواهدها، ثم خطتها، ثم تقييمها الذاتي — بجداول منفصلة داخل نفس التبويب */
/* أسماء ملفات الصور الفعلية المرتبطة بشاهد — بنفس منطق التسمية المستخدم فعليًا عند حفظها في مجلد "الصور/" */
function getPhotoFileNames(r){
  const names = [];
  (r.photo_urls || []).forEach((url, i) => {
    if(isImageUrl(url)){
      const ext = (url.split('.').pop() || 'jpg').split('?')[0].slice(0, 4);
      names.push(`${r.ref_number || String(r.id).slice(0, 8)}_${i + 1}.${ext}`);
    }
  });
  return names;
}

/* يبني صفحة الدورة عنصرًا بعنصر: كل هدف مع شواهده المرتبطة وصوره وتقييمه الذاتي —
   ويوضّح صراحة أي حقل غير معبَّأ بدل تركه فارغًا، لضمان فهم واضح لأي قارئ أو أداة ذكاء اصطناعي */
function buildCycleSheetAOA(year, shawahidYear, goalsYear, selfYear){
  const aoa = [];
  const NA = (v, fallback) => (v === null || v === undefined || v === '' ? fallback : v);
  const NAList = (arr, fallback) => (arr && arr.length ? arr.join(' | ') : fallback);

  aoa.push([`دورة الأداء ${year}`]);
  aoa.push(['هذا الملف مرتب حسب عناصر الأداء. كل عنصر يعرض أهدافه، وتحت كل هدف الشواهد الموثّقة المرتبطة به تحديدًا، وأسماء صورها، ثم التقييم الذاتي للعنصر. أي حقل غير معبَّأ يظهر بوضوح ولا يُترك فارغًا.']);
  aoa.push([]);

  /* عناصر التقرير الافتراضية + أي عنصر له سجلات بهذه الدورة لكن لم يعد ضمن
     قالب المعلم الحالي (مثلًا: شواهد/أهداف عناصر نشاط طلابي بعد إلغاء تفعيل
     الخيار لاحقًا) — بدون هذا كانت هذه السجلات تُستبعد بصمت من نسخة المعلم
     الاحتياطية الشخصية بمجرد تغيير الخيار، رغم بقائها محفوظة فعليًا بالقاعدة. */
  const elements = getElementsOrder();
  const activeKeys = new Set(elements.map(e => e.key));
  const orphanKeys = new Set();
  shawahidYear.forEach(r => { if(!activeKeys.has(r.element_key)) orphanKeys.add(r.element_key); });
  goalsYear.forEach(g => { if(!activeKeys.has(g.element_key)) orphanKeys.add(g.element_key); });
  selfYear.forEach(s => { if(!activeKeys.has(s.element_key)) orphanKeys.add(s.element_key); });
  const orphanElements = Array.from(orphanKeys).map(key => {
    const sample = shawahidYear.find(r => r.element_key === key) || goalsYear.find(g => g.element_key === key) || selfYear.find(s => s.element_key === key);
    return { key, label: (sample && sample.element_label) || key };
  });
  const allElements = elements.concat(orphanElements);

  allElements.forEach((el, idx) => {
    const { name, weight } = splitLabel(el.label);
    const elGoals = goalsYear.filter(g => g.element_key === el.key);
    const elShawahid = shawahidYear.filter(r => r.element_key === el.key);
    const elSelf = selfYear.find(s => s.element_key === el.key);

    aoa.push([`${idx + 1}. ${name} — الوزن: ${weight}`]);

    if(!elGoals.length){
      aoa.push(['  الأهداف: لا يوجد أي هدف محدد لهذا العنصر في الخطة.']);
    } else {
      elGoals.forEach((g, gi) => {
        const gShawahid = elShawahid.filter(r => r.goal_id === g.id);
        aoa.push([`  الهدف ${gi + 1}: ${NA(g.goal_name || g.template_name, 'بلا اسم محدد')}`]);
        aoa.push([`    المستوى المستهدف: ${NA(g.target_level, 'غير محدد')}`]);
        aoa.push([`    عدد الشواهد المستهدفة: ${g.target_count || 'غير محدد'}`]);
        aoa.push([`    الأداء المستهدف: ${NA(g.target_performance, 'لم يُكتب')}`]);
        aoa.push([`    مؤشرات النجاح: ${NAList(g.success_indicators, 'لم تُكتب')}`]);
        aoa.push([`    شواهد يوصى بتوثيقها: ${NAList(g.recommended_evidence, 'لم تُكتب')}`]);
        aoa.push([`    إجراء تنفيذي: ${NAList(g.action_steps, 'لم يُكتب')}`]);
        aoa.push([`    ملاحظة شخصية: ${NA(g.personal_note, 'لا توجد')}`]);
        aoa.push([`    الشواهد الموثّقة المرتبطة بهذا الهدف (${gShawahid.length}):`]);
        if(gShawahid.length){
          gShawahid.forEach(r => {
            const photos = getPhotoFileNames(r);
            aoa.push([`      • ${r.ref_number || ''} | ${r.lesson_date || 'بلا تاريخ'} | ${(r.description || 'بلا وصف').slice(0, 90)} | الصور: ${photos.length ? photos.join('، ') : 'لا توجد صور مرفقة'}`]);
          });
        } else {
          aoa.push(['      لا توجد شواهد مرتبطة بهذا الهدف بعد.']);
        }
      });
    }

    const unlinked = elShawahid.filter(r => !r.goal_id);
    aoa.push([`  شواهد هذا العنصر غير المرتبطة بهدف محدد (${unlinked.length}):`]);
    if(unlinked.length){
      unlinked.forEach(r => {
        const photos = getPhotoFileNames(r);
        aoa.push([`    • ${r.ref_number || ''} | ${r.lesson_date || 'بلا تاريخ'} | ${(r.description || 'بلا وصف').slice(0, 90)} | الصور: ${photos.length ? photos.join('، ') : 'لا توجد صور مرفقة'}`]);
      });
    } else {
      aoa.push(['    لا توجد.']);
    }

    aoa.push(['  التقييم الذاتي لهذا العنصر:']);
    if(elSelf && elSelf.self_level){
      aoa.push([`    المستوى الذاتي: ${elSelf.self_level} من 5`]);
      aoa.push([`    الملاحظة: ${NA(elSelf.self_note, 'لا توجد')}`]);
    } else {
      aoa.push(['    لم يُقيَّم هذا العنصر ذاتيًا بعد في هذه الدورة.']);
    }

    aoa.push([]);
    aoa.push(['─'.repeat(70)]);
    aoa.push([]);
  });

  return aoa;
}

/* جدول ميزة أحدث من ملف تحديث القاعدة: «غير موجود» = لا بيانات، وأي خطأ آخر يبقى خطأً يوقف النسخة */
async function backupOptionalTable(p){
  const r = await p;
  if(r && r.error && typeof improveTableMissing === 'function' && improveTableMissing(r.error)) return { data: [], error: null };
  return r;
}

async function exportBackup(evt){
  const btn = evt ? evt.target.closest('button') : null;
  /* بلا busyText: الزر "home-btn" له عنوان/وصف كعناصر فرعية، وأصلًا فيه
     شريط تقدّم حقيقي (personalBackupProgress) يظهر تحته أثناء العمل —
     التعطيل وحده كافٍ لمنع نقرة مكررة */
  beginExportBusy(btn);
  showToast('جارٍ تجهيز النسخة الاحتياطية...', 'ok');
  try{
    await ensureZipLib();
    await ensureXlsxLib();

    /* هذه نسخة احتياطية شخصية لبيانات المستخدم الحالي فقط (تظهر تحت
       "إعدادات ← نسخة احتياطية" لأي حساب، بما فيها حسابات المسؤول) — لازم
       فلترة صريحة بمعرّف المستخدم/المعلم على كل جدول، لا الاعتماد على RLS
       وحدها: نفس الجداول هنا لها صلاحية "المسؤول يشوف الكل"، فبدون هذا
       الفلتر يحصل حساب المسؤول على نسخة احتياطية تضم بيانات كل المعلمين
       مختلطة بدل بياناته الشخصية فقط (نفس فئة الخلل الذي عولج في loadPlan). */
    const uid = currentUser.id;
    const [shRes, goalsRes, selfRes, crmStudentsRes, crmGradesRes, crmSectionsRes, crmIncidentsRes, crmTypesRes, acCasesRes, programsRes, programSectionsRes, supportRes, tasksRes, ttRes, lessonsRes, attendanceRes, positivesRes, privateNotesRes, followupsRes, followupActionsRes, gradeColumnsRes, gradeScoresRes, lessonPlansRes, shahidDraftsRes, homeworkRes, homeworkStatusRes, tasksTblRes, taskStudentsRes, appSettingsRes, customToolsRes, toolMarksRes, periodScoresRes, rubricCriteriaRes, rubricMarksRes, rubricNotesRes, deletedItemsRes, surveyCampaignsRes, surveySectionsRes, surveyInvitesRes, surveyResponsesRes, planHeaderRes, lessonSkipsRes, letterCountersRes, attentionDismissalsRes, leaderFollowupsRes, leaderTemplatesRes, improvementsRes, improvementScoresRes, gradeExtraRes, gradeExtraMovesRes, portalPermsRes, portalMsgsRes, portalSelfRes, portalHwRes, portalReviewsRes, portalRoundsRes] = await Promise.all([
      fetchAllRows((from, to) => sb.from('shawahid').select('*').eq('user_id', uid).order('created_at', { ascending: false }).range(from, to)),
      sb.from('performance_goals').select('*').eq('user_id', uid).order('cycle_year', { ascending: false }),
      sb.from('self_assessment').select('*').eq('user_id', uid),
      sb.from('classroom_students').select('*').eq('teacher_id', uid),
      sb.from('classroom_grade_levels').select('*').eq('teacher_id', uid),
      sb.from('classroom_sections').select('*').eq('teacher_id', uid),
      fetchAllRows((from, to) => sb.from('classroom_incidents').select('*').eq('teacher_id', uid).order('created_at', { ascending: false }).range(from, to)),
      sb.from('classroom_incident_types').select('*'),
      fetchAllRows((from, to) => sb.from('academic_cases').select('*').eq('teacher_id', uid).order('created_at', { ascending: false }).range(from, to)),
      sb.from('activity_programs').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
      sb.from('program_sections').select('*').eq('teacher_id', uid),
      sb.from('support_messages').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
      sb.from('tasks').select('*').eq('user_id', uid).order('due_date', { ascending: true }),
      sb.from('classroom_timetable_slots').select('*').eq('teacher_id', uid),
      fetchAllRows((from, to) => sb.from('classroom_lessons').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_attendance').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_positive_notes').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_private_notes').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_followups').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_followup_actions').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_grade_columns').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_grade_scores').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('lesson_plans').select('*').eq('user_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('shahid_drafts').select('*').eq('user_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_homework').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_homework_status').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_tasks').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_task_students').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      sb.from('user_app_settings').select('*').eq('user_id', uid),
      sb.from('classroom_custom_tools').select('*').eq('teacher_id', uid),
      fetchAllRows((from, to) => sb.from('classroom_tool_marks').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_grade_period_scores').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_rubric_criteria').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_rubric_marks').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('classroom_rubric_notes').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('deleted_items').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('survey_campaigns').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('survey_campaign_sections').select('*').eq('teacher_id', uid).order('campaign_id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('survey_invites').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('survey_responses').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      sb.from('plan_header').select('*').eq('user_id', uid).order('cycle_year', { ascending: false }),
      fetchAllRows((from, to) => sb.from('classroom_lesson_skips').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      sb.from('classroom_letter_counters').select('*').eq('teacher_id', uid),
      fetchAllRows((from, to) => sb.from('classroom_attention_dismissals').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('leader_followups').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('leader_templates').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)),
      /* تحسين الدرجات (app-56): قبل تشغيل ملف التحديث لا جدول — يُكتب فارغًا بدل أن يوقف النسخة كلها */
      backupOptionalTable(fetchAllRows((from, to) => sb.from('classroom_improvements').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('classroom_improvement_scores').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      /* رصيد المشاركة الزائد وترحيله (app-57): اختياريان كذلك قبل تشغيل ملف التحديث */
      backupOptionalTable(fetchAllRows((from, to) => sb.from('classroom_grade_extra').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('classroom_grade_extra_moves').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      /* صفحة الطالب — التفاعل (app-60): اختياريان قبل تشغيل ملف التحديث */
      backupOptionalTable(fetchAllRows((from, to) => sb.from('student_portal_permissions').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('student_portal_messages').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('student_portal_self_assessments').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('student_portal_homework_files').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('student_portal_reviews').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to))),
      backupOptionalTable(fetchAllRows((from, to) => sb.from('student_portal_review_rounds').select('*').eq('teacher_id', uid).order('id', { ascending: true }).range(from, to)))
    ]);

    /* نسخة ناقصة بصمت أسوأ من نسخة لم تُنشأ: أي جدول تعذّر جلبه (انقطاع شبكة مثلًا) يوقف النسخة بدل أن يُكتب فارغًا،
       فيظن المعلم أن بياناته محفوظة وهي ليست كذلك. */
    const backupFetches = { shRes, goalsRes, selfRes, crmStudentsRes, crmGradesRes, crmSectionsRes, crmIncidentsRes, crmTypesRes, acCasesRes, programsRes, programSectionsRes, supportRes, tasksRes, ttRes, lessonsRes, attendanceRes, positivesRes, privateNotesRes, followupsRes, followupActionsRes, gradeColumnsRes, gradeScoresRes, lessonPlansRes, shahidDraftsRes, homeworkRes, homeworkStatusRes, tasksTblRes, taskStudentsRes, appSettingsRes, customToolsRes, toolMarksRes, periodScoresRes, rubricCriteriaRes, rubricMarksRes, rubricNotesRes, deletedItemsRes, surveyCampaignsRes, surveySectionsRes, surveyInvitesRes, surveyResponsesRes, planHeaderRes, lessonSkipsRes, letterCountersRes, attentionDismissalsRes, leaderFollowupsRes, leaderTemplatesRes, improvementsRes, improvementScoresRes, gradeExtraRes, gradeExtraMovesRes, portalPermsRes, portalMsgsRes, portalSelfRes, portalHwRes, portalReviewsRes, portalRoundsRes };
    const backupFailed = Object.keys(backupFetches).filter(k => !backupFetches[k] || backupFetches[k].error);
    if(backupFailed.length){
      console.error('backup fetch failed:', backupFailed.join(', '));
      throw new Error('تعذّر جلب بعض بياناتك (' + backupFailed.length + ' جدول)، فأُوقفت النسخة حتى لا تكون ناقصة. تأكد من الاتصال وحاول مرة أخرى، وإن تكرر راسلنا عبر «تواصل معنا»');
    }

    const shawahid = shRes.data || [];
    const goals = goalsRes.data || [];
    const selfAssess = selfRes.data || [];
    const crmStudents = crmStudentsRes.data || [];
    const crmGrades = crmGradesRes.data || [];
    const crmSections = crmSectionsRes.data || [];
    const myProgramSections = programSectionsRes.data || [];
    const crmIncidents = crmIncidentsRes.data || [];
    const crmTypes = crmTypesRes.data || [];
    const acCases = acCasesRes.data || [];
    /* اسم مختلف عمدًا عن المتغيّر العام activityPrograms (app-10-programs.js) —
       نفس بيئة النطاق المشتركة بين كل ملفات JS بالتطبيق، فالإبقاء على الاسم
       نفسه هنا (كمتغيّر محلي داخل هذه الدالة فقط) قد يُربك قارئًا مستقبليًا
       رغم عدم وجود أي خلل فعلي (const محلية لا تمسّ let العامة). */
    const myPrograms = programsRes.data || [];
    const supportMsgs = supportRes.data || [];
    const myTasksBackup = tasksRes.data || [];
    const meta = (currentUser && currentUser.user_metadata) || {};
    const teacherName = meta.full_name || '';
    const currentCycle = getCycleYear();

    /* تصنيف الشواهد القديمة بلا سنة محفوظة، وتجميع كل سنوات الدورة الموجودة فعليًا */
    shawahid.forEach(r => { if(!r.cycle_year) r.cycle_year = getCycleYear(r.lesson_date || r.created_at || undefined); });
    const years = Array.from(new Set([
      currentCycle,
      ...shawahid.map(r => r.cycle_year),
      ...goals.map(g => g.cycle_year),
      ...selfAssess.map(s => s.cycle_year)
    ].filter(Boolean))).sort().reverse();

    /* ============ بناء ملف Excel بتبويب "ملخص" + تبويب لكل دورة + تبويبات إدارة الصف ============ */
    const wb = XLSX.utils.book_new();
    /* كل محتوى الملف عربي — بدون هذا، إكسل يفتح كل تبويب باتجاه LTR افتراضيًا:
       يظهر العمود الأول (أ) على اليسار بدل اليمين، فينعكس ترتيب القراءة الطبيعي
       على الشاشة وعند الطباعة كذلك. */
    wb.Workbook = { Views: [{ RTL: true }] };

    const summaryAOA = [
      ['نسخة احتياطية — نظام شاهد الأداء الوظيفي'],
      [`المعلم: ${teacherName} (${currentUser.email})`],
      [`المدرسة: ${getProfileSchool() || '—'}    المادة: ${getProfileSubject() || '—'}`],
      [`تاريخ التصدير: ${new Date().toLocaleString('ar-SA')}`],
      [],
      ['في كل تبويب دورة: عناصر الأداء بالترتيب، وتحت كل عنصر أهدافه، وتحت كل هدف شواهده المرتبطة به وصوره، ثم التقييم الذاتي. أي حقل فارغ يُذكر صراحة (مثل "لم يُكتب").'],
      [],
      ['دورة الأداء', 'عدد الشواهد', 'عدد الأهداف', 'عناصر مُقيَّمة ذاتيًا']
    ];
    years.forEach(y => {
      summaryAOA.push([
        y + (y === currentCycle ? ' (الحالية)' : ''),
        shawahid.filter(r => r.cycle_year === y).length,
        goals.filter(g => g.cycle_year === y).length,
        selfAssess.filter(s => s.cycle_year === y).length
      ]);
    });
    summaryAOA.push([], ['إدارة الصف', '', '', '']);
    summaryAOA.push(['عدد الطلاب المضافين', crmStudents.length]);
    summaryAOA.push(['عدد الحوادث السلوكية المسجّلة', crmIncidents.length]);
    summaryAOA.push(['عدد الحالات المحالة', crmIncidents.filter(i => i.current_stage === 'referred').length]);
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryAOA);
    wsSummary['!cols'] = [{ wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 18 }];
    setXlsxPrintMargins(wsSummary);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'الملخص');

    years.forEach(y => {
      const aoa = buildCycleSheetAOA(
        y,
        shawahid.filter(r => r.cycle_year === y),
        goals.filter(g => g.cycle_year === y),
        selfAssess.filter(s => s.cycle_year === y)
      );
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = [{ wch: 130 }];
      setXlsxPrintMargins(ws);
      XLSX.utils.book_append_sheet(wb, ws, safeSheetName('دورة ' + y.replace('/', '-')));
    });

    /* ---- تبويب: طلاب إدارة الصف ---- */
    if(crmStudents.length){
      const studentsAOA = [['الاسم', 'المرحلة', 'الشعبة', 'رقم الطالب', 'السنة الدراسية']];
      crmStudents
        .slice()
        .sort((a, b) => (a.grade_level || '').localeCompare(b.grade_level || '') || (a.section_number || '').localeCompare(b.section_number || ''))
        .forEach(s => {
          studentsAOA.push([s.full_name, s.grade_level || 'غير محدد', s.section_number || '—', s.student_number || '', s.academic_year || '']);
        });
      const wsStudents = XLSX.utils.aoa_to_sheet(studentsAOA);
      wsStudents['!cols'] = [{ wch: 26 }, { wch: 16 }, { wch: 10 }, { wch: 12 }, { wch: 14 }];
      setXlsxPrintMargins(wsStudents);
      XLSX.utils.book_append_sheet(wb, wsStudents, 'طلاب إدارة الصف');
    }

    /* ---- تبويب: حوادث إدارة الصف ---- */
    if(crmIncidents.length){
      const stageLabel = { warning_1: 'تنبيه أول', warning_2: 'تنبيه ثانٍ', referred: 'محال' };
      const incidentsAOA = [['الطالب', 'المخالفة', 'المادة النظامية', 'الدرجة', 'التاريخ', 'المرة', 'الحالة', 'رقم خطاب التحويل', 'صورة توثيق التسليم', 'ملاحظة']];
      crmIncidents.forEach(inc => {
        const student = crmStudents.find(s => s.id === inc.student_id);
        const type = crmTypes.find(t => t.id === inc.incident_type_id);
        incidentsAOA.push([
          student ? student.full_name : 'طالب محذوف',
          type ? type.problem_name : '—',
          type ? type.regulation_article : '—',
          type ? type.problem_degree : '',
          inc.incident_date,
          inc.occurrence_number,
          stageLabel[inc.current_stage] || inc.current_stage,
          inc.referral_letter_number || '',
          inc.referral_receipt_photo_url ? 'نعم' : (inc.current_stage === 'referred' && inc.referral_letter_generated ? 'لا' : '—'),
          inc.notes || ''
        ]);
      });
      const wsIncidents = XLSX.utils.aoa_to_sheet(incidentsAOA);
      wsIncidents['!cols'] = [{ wch: 22 }, { wch: 32 }, { wch: 14 }, { wch: 8 }, { wch: 12 }, { wch: 6 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 30 }];
      setXlsxPrintMargins(wsIncidents);
      XLSX.utils.book_append_sheet(wb, wsIncidents, 'حوادث إدارة الصف');
    }

    /* ---- تبويب: المتابعة الأكاديمية ---- */
    if(acCases.length){
      const acStatusLabel = { plan_active: 'خطة علاجية جارية', referred: 'محال للموجه الطلابي' };
      const acAOA = [['الطالب', 'المادة', 'وصف الضعف', 'نوع الحصص', 'تاريخ بدء الخطة', 'تاريخ اعتماد اللجنة', 'الحالة', 'رقم خطاب الإحالة', 'صورة توثيق التسليم', 'ملاحظة']];
      acCases.forEach(c => {
        const student = crmStudents.find(s => s.id === c.student_id);
        acAOA.push([
          student ? student.full_name : 'طالب محذوف',
          c.subject,
          c.weakness_description,
          c.session_type || '',
          c.plan_started_at,
          c.committee_approved_at || '',
          acStatusLabel[c.status] || c.status,
          c.referral_letter_number || '',
          c.referral_receipt_photo_url ? 'نعم' : (c.status === 'referred' && c.referral_letter_generated ? 'لا' : '—'),
          c.notes || ''
        ]);
      });
      const wsAcademic = XLSX.utils.aoa_to_sheet(acAOA);
      wsAcademic['!cols'] = [{ wch: 22 }, { wch: 16 }, { wch: 30 }, { wch: 10 }, { wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 30 }];
      setXlsxPrintMargins(wsAcademic);
      XLSX.utils.book_append_sheet(wb, wsAcademic, 'المتابعة الأكاديمية');
    }

    /* ---- تبويب: برامج الأنشطة الطلابية ---- */
    if(myPrograms.length){
      /* اسم الشعبة من crmSections/crmGrades (مُحمَّلتان أصلًا أعلاه لتبويب
         "إدارة الصف") — مطابقة بمعرّف grade_level_id، لا نصًا حرًا، لأن
         program_sections يربط بمعرّف classroom_sections.id فعليًا. */
      const sectionLabel = sid => {
        const sec = crmSections.find(s => s.id === sid);
        const grade = sec ? crmGrades.find(g => g.id === sec.grade_level_id) : null;
        return sec ? `${grade ? grade.name + ' - ' : ''}شعبة ${sec.name}` : null;
      };
      const progAOA = [['اسم البرنامج', 'فتحات التوثيق المكتملة', 'إجمالي فتحات التوثيق', 'عدد الطلبة', 'السنة', 'الشُعب المرتبطة', 'تفاصيل الحصص']];
      myPrograms.forEach(p => {
        const sessions = p.sessions || [];
        const sectionIds = myProgramSections.filter(ps => ps.program_id === p.id).map(ps => ps.section_id);
        /* programProgress (app-10-programs.js) — نفس دالة حساب التقدّم
           المستخدمة بالواجهة، لا حساب مستقل قد ينحرف عنها لاحقًا. بلا شُعب
           مرتبطة: عدّ الحصص كما كان دائمًا (s.done). بشُعب مرتبطة: s.done
           لم يعد يُكتب إطلاقًا (التوثيق أصبح لكل شعبة بمفردها عبر
           section_status) — عدّه هنا كان سيُظهر صفرًا دائمًا بالخطأ. */
        const { done, total } = programProgress(p, sectionIds);
        const sessionsDetail = sectionIds.length
          ? sessions.flatMap(s => sectionIds.map(sid => {
              const st = (s.section_status && s.section_status[sid]) || {};
              return `${s.session_no} (${sectionLabel(sid) || '—'}): ${s.week_label || '—'} — ${st.done ? 'موثَّقة' + (st.done_date ? ' (' + st.done_date + ')' : '') : 'لم تُوثَّق بعد'}`;
            })).join(' | ')
          : sessions.map(s => `${s.session_no}: ${s.week_label || '—'} — ${s.done ? 'موثَّقة' + (s.done_date ? ' (' + s.done_date + ')' : '') : 'لم تُوثَّق بعد'}`).join(' | ');
        const sectionsLabel = sectionIds.map(sectionLabel).filter(Boolean).join('، ');
        progAOA.push([p.name, done, total, p.student_count || '—', p.cycle_year || '—', sectionsLabel || '—', sessionsDetail]);
      });
      const wsPrograms = XLSX.utils.aoa_to_sheet(progAOA);
      wsPrograms['!cols'] = [{ wch: 26 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 24 }, { wch: 80 }];
      setXlsxPrintMargins(wsPrograms);
      XLSX.utils.book_append_sheet(wb, wsPrograms, 'برامج الأنشطة الطلابية');
    }

    /* ---- تبويب: رسائل الدعم ---- */
    if(supportMsgs.length){
      const supportAOA = [['التاريخ', 'الرسالة', 'الحالة', 'تاريخ الحل', 'صورة مرفقة']];
      supportMsgs.forEach(m => {
        supportAOA.push([
          m.created_at ? new Date(m.created_at).toLocaleString('ar-SA') : '',
          m.message,
          m.status === 'resolved' ? 'محلولة' : 'مفتوحة',
          m.resolved_at ? new Date(m.resolved_at).toLocaleString('ar-SA') : '—',
          m.photo_url ? 'نعم' : 'لا'
        ]);
      });
      const wsSupport = XLSX.utils.aoa_to_sheet(supportAOA);
      wsSupport['!cols'] = [{ wch: 20 }, { wch: 50 }, { wch: 10 }, { wch: 20 }, { wch: 12 }];
      setXlsxPrintMargins(wsSupport);
      XLSX.utils.book_append_sheet(wb, wsSupport, 'رسائل الدعم');
    }

    /* ---- تبويب: المهام ---- */
    if(myTasksBackup.length){
      const tasksAOA = [['العنوان', 'الوصف', 'الأولوية', 'تاريخ الاستحقاق', 'الحالة', 'مرتبطة بـ']];
      const priorityLabels = { low: 'منخفضة', medium: 'متوسطة', high: 'عالية' };
      myTasksBackup.forEach(t => {
        tasksAOA.push([
          t.title,
          t.description || '—',
          priorityLabels[t.priority] || t.priority,
          t.due_date || '—',
          t.done ? 'مُنجَزة' : 'قيد الانتظار',
          t.linked_goal_id ? 'هدف أداء' : (t.linked_program_id ? 'برنامج نشاط' : '—')
        ]);
      });
      const wsTasks = XLSX.utils.aoa_to_sheet(tasksAOA);
      wsTasks['!cols'] = [{ wch: 26 }, { wch: 40 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 14 }];
      setXlsxPrintMargins(wsTasks);
      XLSX.utils.book_append_sheet(wb, wsTasks, 'المهام');
    }

    const xlsxArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

    /* ============ تجميع الملف النهائي: Excel + مفكرة توضيحية + نسخة تقنية ============ */
    const zip = new JSZip();

    const summary = [
      'نسخة احتياطية — نظام شاهد الأداء الوظيفي',
      '='.repeat(45),
      `المعلم: ${teacherName} (${currentUser.email})`,
      `تاريخ التصدير: ${new Date().toLocaleString('ar-SA')}`,
      `دورة الأداء الحالية: ${currentCycle}`,
      '',
      `إجمالي الشواهد: ${shawahid.length}  —  عبر ${years.length} ${years.length === 1 ? 'دورة أداء' : 'دورات أداء'}`,
      `إجمالي طلاب إدارة الصف: ${crmStudents.length}  —  إجمالي الحوادث السلوكية: ${crmIncidents.length}`,
      `إجمالي الحالات الأكاديمية: ${acCases.length}  —  المُحالة منها للموجه: ${acCases.filter(c => c.status === 'referred').length}`,
      `إجمالي برامج الأنشطة الطلابية: ${myPrograms.length}  —  إجمالي رسائل الدعم: ${supportMsgs.length}`,
      '',
      'محتوى هذا الملف:',
      '  • نسخة-احتياطية.xlsx   الملف الرئيسي — افتحه في Excel أو Google Sheets',
      '      - تبويب "الملخص": نظرة عامة على كل دورة أداء وإدارة الصف',
      '      - تبويب لكل دورة: عناصر الأداء بالترتيب، وتحت كل عنصر أهدافه،',
      '        وتحت كل هدف شواهده الموثّقة المرتبطة به تحديدًا مع أسماء صورها،',
      '        ثم التقييم الذاتي لذلك العنصر. أي حقل غير معبَّأ يُذكر صراحة',
      '        (مثل: "لم يُكتب" أو "لم يُقيَّم بعد") بدل تركه فارغًا.',
      '      - تبويب "طلاب إدارة الصف": كل طلابك مرتبين حسب المرحلة والشعبة',
      '      - تبويب "حوادث إدارة الصف": كل مخالفة مسجّلة، حالتها، وأرقام خطابات التحويل',
      '      - تبويب "المتابعة الأكاديمية": حالات الضعف الأكاديمي، الخطط العلاجية، والإحالات',
      '      - تبويب "برامج الأنشطة الطلابية": كل برنامج وجدول حصصه وحالة توثيقها',
      '      - تبويب "رسائل الدعم": كل رسالة أرسلتها عبر "تواصل معنا" وحالتها',
      '  • الصور/                 صور شواهد الأداء',
      '  • الصور/إدارة_الصف/      صور توثيق تسليم خطابات التحويل السلوكية',
      '  • الصور/المتابعة_الأكاديمية/  صور توثيق تسليم خطابات الإحالة الأكاديمية',
      '  • الصور/رسائل_الدعم/     صور رسائل الدعم المُرفَقة',
      '  • بيانات-كاملة.json    نسخة تقنية كاملة (لأغراض الاستعادة فقط، لا تحتاج فتحها بنفسك)',
      '',
      'خدمة إضافية: هذا الملف مصمَّم ليُفهم بسهولة من أي أداة ذكاء اصطناعي — ارفعه',
      '(وتقدر ترفق مجلد الصور معه) واطلب من الأداة تحليل تقدمك أو مراجعة عنصر معيّن',
      'أو حتى مقارنة دورتين. الربط بين الهدف وشواهده وصوره وتقييمه موجود صراحة',
      'داخل الملف، فلا تحتاج لأي تجهيز أو شرح إضافي قبل الرفع.',
      '',
      'نصيحة: احتفظ بهذا الملف في مكان آمن (جوجل درايف مثلًا) وكرّر التصدير شهريًا.'
    ].join('\n');
    zip.file('اقرأني.txt', '\uFEFF' + summary);
    zip.file('نسخة-احتياطية.xlsx', xlsxArray);

    const fullData = {
      exported_at: new Date().toISOString(),
      teacher: { name: teacherName, email: currentUser.email, school: getProfileSchool(), subject: getProfileSubject() },
      shawahid, performance_goals: goals, self_assessment: selfAssess,
      classroom_students: crmStudents,
      classroom_grade_levels: crmGrades,
      classroom_sections: crmSections,
      classroom_incidents: crmIncidents,
      classroom_incident_types_reference: crmTypes,
      academic_cases: acCases,
      activity_programs: myPrograms,
      program_sections: myProgramSections,
      support_messages: supportMsgs,
      tasks: myTasksBackup,
      classroom_timetable_slots: ttRes.data || [],
      classroom_lessons: lessonsRes.data || [],
      classroom_attendance: attendanceRes.data || [],
      classroom_positive_notes: positivesRes.data || [],
      classroom_private_notes: privateNotesRes.data || [],
      classroom_followups: followupsRes.data || [],
      classroom_followup_actions: followupActionsRes.data || [],
      classroom_grade_columns: gradeColumnsRes.data || [],
      classroom_grade_scores: gradeScoresRes.data || [],
      lesson_plans: lessonPlansRes.data || [],
      shahid_drafts: shahidDraftsRes.data || [],
      classroom_homework: homeworkRes.data || [],
      classroom_homework_status: homeworkStatusRes.data || [],
      classroom_tasks: tasksTblRes.data || [],
      classroom_task_students: taskStudentsRes.data || [],
      user_app_settings: appSettingsRes.data || [],
      classroom_custom_tools: customToolsRes.data || [],
      classroom_tool_marks: toolMarksRes.data || [],
      classroom_grade_period_scores: periodScoresRes.data || [],
      classroom_rubric_criteria: rubricCriteriaRes.data || [],
      classroom_rubric_marks: rubricMarksRes.data || [],
      classroom_rubric_notes: rubricNotesRes.data || [],
      deleted_items: deletedItemsRes.data || [],
      /* استبانة الرضا (SURVEYS.md): التذاكر بلا رمز الرابط فلا تُحيي النسخةُ المستعادة روابطَ قديمة؛ الردود بلا أي مرجع للطالب أصلًا */
      survey_campaigns: surveyCampaignsRes.data || [],
      survey_campaign_sections: surveySectionsRes.data || [],
      survey_invites: (surveyInvitesRes.data || []).map(r => Object.assign({}, r, { code: null })),
      survey_responses: surveyResponsesRes.data || [],
      plan_header: planHeaderRes.data || [],
      classroom_lesson_skips: lessonSkipsRes.data || [],
      classroom_improvements: improvementsRes.data || [],
      classroom_improvement_scores: improvementScoresRes.data || [],
      classroom_grade_extra: gradeExtraRes.data || [],
      classroom_grade_extra_moves: gradeExtraMovesRes.data || [],
      student_portal_permissions: portalPermsRes.data || [],
      student_portal_messages: portalMsgsRes.data || [],
      student_portal_self_assessments: portalSelfRes.data || [],
      student_portal_homework_files: portalHwRes.data || [],
      student_portal_reviews: portalReviewsRes.data || [],
      student_portal_review_rounds: portalRoundsRes.data || [],
      classroom_letter_counters: letterCountersRes.data || [],
      classroom_attention_dismissals: attentionDismissalsRes.data || [],
      /* روابط الطلبات بلا رمز كروابط الاستبانة: لا تُحيي النسخةُ المستعادة روابطَ قديمة (LEADER-FOLLOWUP.md) */
      leader_followups: (leaderFollowupsRes.data || []).map(r => Object.assign({}, r, { code: null })),
      leader_templates: leaderTemplatesRes.data || []
    };
    zip.file('بيانات-كاملة.json', JSON.stringify(fullData, null, 2));

    /* ============ تحميل الصور الفعلية (لا مجرد عددها) ============ */
    const progBox = document.getElementById('personalBackupProgress');
    const progBar = document.getElementById('personalBackupBar');
    const progMsg = document.getElementById('personalBackupMsg');
    const setProgress = (pct, msg) => {
      if(progBox) progBox.style.display = 'block';
      if(progBar) progBar.style.width = pct + '%';
      if(progMsg) progMsg.textContent = msg;
    };

    const photosFolder = zip.folder('الصور');
    const crmPhotosFolder = photosFolder.folder('إدارة_الصف');
    const acPhotosFolder = photosFolder.folder('المتابعة_الأكاديمية');
    const allPhotos = [];
    shawahid.forEach(r => {
      (r.photo_urls || []).forEach((url, i) => {
        if(isImageUrl(url)) allPhotos.push({ url, ref: r.ref_number || String(r.id).slice(0, 8), idx: i + 1, target: photosFolder });
      });
    });
    crmIncidents.forEach(inc => {
      if(inc.referral_receipt_photo_url){
        const student = crmStudents.find(s => s.id === inc.student_id);
        allPhotos.push({
          url: inc.referral_receipt_photo_url,
          ref: (student ? student.full_name : 'طالب') + '_' + String(inc.id).slice(0, 8),
          idx: 1,
          target: crmPhotosFolder
        });
      }
    });
    acCases.forEach(c => {
      if(c.referral_receipt_photo_url){
        const student = crmStudents.find(s => s.id === c.student_id);
        allPhotos.push({
          url: c.referral_receipt_photo_url,
          ref: (student ? student.full_name : 'طالب') + '_' + String(c.id).slice(0, 8),
          idx: 1,
          target: acPhotosFolder
        });
      }
    });
    const supportPhotosFolder = photosFolder.folder('رسائل_الدعم');
    supportMsgs.forEach(m => {
      if(m.photo_url){
        allPhotos.push({
          url: m.photo_url,
          ref: 'رسالة_' + String(m.id).slice(0, 8),
          idx: 1,
          target: supportPhotosFolder
        });
      }
    });

    let photosDone = 0, photosFailed = 0;
    for(const p of allPhotos){
      photosDone++;
      setProgress(Math.round((photosDone / Math.max(1, allPhotos.length)) * 90), `جارٍ تحميل الصور (${photosDone} من ${allPhotos.length})...`);
      try{
        const res = await fetch(p.url);
        if(!res.ok) throw new Error('fetch failed');
        const blob = await res.blob();
        const ext = (p.url.split('.').pop() || 'jpg').split('?')[0].slice(0, 4);
        p.target.file(`${p.ref}_${p.idx}.${ext}`, blob);
      } catch(e){ photosFailed++; }
    }

    setProgress(95, 'جارٍ ضغط الملف النهائي...');
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `نسخة-احتياطية-${new Date().toISOString().slice(0,10)}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    const sizeMb = (blob.size / (1024 * 1024)).toFixed(1);
    setProgress(100, `تم بنجاح — ${shawahid.length} شاهد، ${crmIncidents.length} حادثة صف، ${allPhotos.length - photosFailed} صورة، الحجم ${sizeMb} م.ب${photosFailed ? ` (تعذّر تحميل ${photosFailed} صورة)` : ''}`);
    localStorage.setItem('last_personal_backup_ts:' + currentUser.id, new Date().toISOString());
    setTimeout(() => { if(progBox) progBox.style.display = 'none'; }, 6000);

    showToast(`تم تصدير ${shawahid.length} شاهدًا و${crmIncidents.length} حادثة صف و${acCases.length} حالة أكاديمية و${myPrograms.length} برنامج نشاط و${allPhotos.length} صورة`, 'ok');
  } catch(err){
    showToast('تعذّر التصدير: ' + err.message, 'error');
  } finally {
    endExportBusy(btn);
  }
}

/* ============ (3) ملف الإنجاز الكامل ============ */
/* ============================================
   (5) تصدير التقييم الذاتي كملف مستقل
   ورقة جاهزة يحملها المعلم لجلسة التقييم مع مديره المباشر
   ============================================ */
/* ============================================
   تصدير خطة الأداء كملف رسمي
   وثيقة يحملها المعلم لجلسة التخطيط مع مديره المباشر
   ============================================ */
/* عرض تصميم الخطة = عرض الطباعة الفعلي (PRINT_PAGE_W بـapp-35) فلا يُصغَّر الخط عند الطباعة؛
   يُمرَّر designWidth: PLAN_DESIGN_W لـprintPages من كل من يطبع الخطة. */
const PLAN_DESIGN_W = 700;

/* هدف له نص يُعرض (لا مجرّد مستوى وعدد شواهد): أداء مستهدف أو مؤشر أو شاهد أو إجراء غير فارغ */
function planGoalHasText(g){
  if(!g) return false;
  const filled = a => Array.isArray(a) && a.some(s => s && String(s).trim());
  return !!(g.target_performance && String(g.target_performance).trim())
    || filled(g.success_indicators) || filled(g.recommended_evidence) || filled(g.action_steps);
}

/* أرقام ملخص عنصر واحد من أهدافه كلها (حتى التي بلا نص: المستوى وعدد الشواهد من اختيار المعلم) */
function planElementStats(goals){
  goals = goals || [];
  const levels = goals.map(g => g.target_level).filter(Boolean);
  return {
    goals: goals.length,
    level: levels.length ? Math.max(...levels) : null,
    evidence: goals.reduce((a, g) => a + (Number(g.target_count) || 0), 0)
  };
}

/* يبني خطة الأداء: صفحة ملخص (بطاقات أرقام + جدول العناصر) ثم تفاصيل كل هدف بجدول بتسميات جانبية.
   asDraft (افتراضيًا true): عنوان "مسودة" وتنويه "مسودة نقاش" — مناسب لما تُطبع الخطة بمفردها
   في جلسة التخطيط. exportPortfolio يمرّر false لأنها تُضمَّن داخل "ملف الإنجاز" النهائي.
   الأنماط مضمَّنة (لا أصناف جديدة، م5)؛ وكل نص يمرّ عبر escapeHtml. REPORTS.md ق23. */
function buildPlanHtml(asDraft){
  if(asDraft === undefined) asDraft = true;
  const elements = getElementsOrder();
  const anyFilled = elements.some(el => (myPlanGoals[el.key] || []).length > 0);
  if(!anyFilled) return null;

  const role = document.getElementById('phRole').value.trim() || (getProfileSubject() ? 'معلم ' + getProfileSubject() : 'معلم');
  const stage = document.getElementById('phStage').value.trim();
  const extra = document.getElementById('phExtra').value.trim() || 'لا يوجد مهام إضافية';

  const N = MOE_NAVY, B = MOE_BLUE, L = MOE_LINE, T = MOE_TINT, M = MOE_MUTED;
  const GREEN = '#07a869', PURPLE = '#7258a4';
  const stats = elements.map(el => planElementStats(myPlanGoals[el.key]));
  const withGoals = stats.filter(s => s.goals > 0);
  const totalGoals = withGoals.reduce((a, s) => a + s.goals, 0);
  const totalEvidence = withGoals.reduce((a, s) => a + s.evidence, 0);
  const levels = withGoals.map(s => s.level).filter(Boolean);
  const topLevel = levels.length ? Math.max(...levels) : null;
  const maxW = Math.max(1, ...elements.map(el => Number(getElementWeight(el.key)) || 0));
  /* المنجز: شواهد سنة الدورة فقط (planShahidCounts لكل عنصر، goalShahidCounts لكل هدف). لا يُعرض «0 / ن» قبل أي توثيق (م9) */
  const doneOf = el => Number(planShahidCounts[el.key]) || 0;
  const totalDone = elements.reduce((a, el) => a + doneOf(el), 0);
  const anyDone = totalDone > 0;
  /* التقييم الذاتي: يظهر عموده فقط إن قيّم المعلم عنصرًا واحدًا على الأقل */
  const selfOf = el => { const l = Number(((mySelfAssessment || {})[el.key] || {}).self_level); return LEVEL_NAMES[l] ? l : null; };
  const anySelf = elements.some(el => selfOf(el));
  const goalsWord = n => n === 1 ? 'هدف' : 'أهداف';
  const lvlText = l => LEVEL_NAMES[l] + ' (' + l + ')';

  /* ---- صفحة الملخص ---- */
  const kpi = (bg, big, small) => `<div style="flex:1;background:${bg};color:#fff;border-radius:8px;padding:9px 12px;"><div style="font-size:22px;font-weight:700;line-height:1.3;">${escapeHtml(String(big))}</div><div style="font-size:11px;">${escapeHtml(small)}</div></div>`;
  const kpis = `<div style="display:flex;gap:8px;margin-top:12px;">`
    + kpi(N, withGoals.length + ' من ' + elements.length, 'عناصر لها أهداف')
    + kpi(B, totalGoals, totalGoals === 1 ? 'هدف' : 'هدفًا')
    + (topLevel ? kpi(GREEN, LEVEL_NAMES[topLevel] + ' ' + topLevel, 'أعلى مستوى مستهدف') : '')
    + (anyDone ? kpi(PURPLE, totalDone + ' / ' + totalEvidence, 'شواهد موثّقة من المستهدف') : (totalEvidence ? kpi(PURPLE, totalEvidence, 'شاهدًا مستهدفًا') : ''))
    + `</div>`;
  const th = t => `<th style="background:${N};color:#fff;padding:6px 8px;text-align:right;font-size:11.5px;font-weight:700;">${t}</th>`;
  const td = (t, extraStyle) => `<td style="padding:5px 8px;border-top:1px solid ${L};font-size:12px;${extraStyle || ''}">${t}</td>`;
  const summaryRows = elements.map((el, i) => {
    const { name } = splitLabel(el.label);
    const w = Number(getElementWeight(el.key)) || 0;
    const s = stats[i];
    const bar = `<span style="display:inline-block;vertical-align:middle;width:84px;height:8px;border-radius:4px;background:#e6eef4;"><span style="display:block;width:${Math.round(w / maxW * 100)}%;height:100%;border-radius:4px;background:${MOE_GRAD};"></span></span>`;
    return `<tr>${td(i + 1)}${td(escapeHtml(name))}${td(bar + ' ' + w + '%', 'white-space:nowrap;')}`
      + `${td(s.goals || '—')}${td(s.level ? lvlText(s.level) : '—', 'white-space:nowrap;')}${td(anyDone ? doneOf(el) + (s.evidence ? ' / ' + s.evidence : '') : (s.evidence || '—'), 'white-space:nowrap;')}`
      + `${anySelf ? td(selfOf(el) ? lvlText(selfOf(el)) : '—', 'white-space:nowrap;') : ''}</tr>`;
  }).join('');
  const summaryTable = `<div style="margin-top:12px;border:1px solid ${L};border-radius:8px;overflow:hidden;"><table style="width:100%;border-collapse:collapse;"><thead><tr>${th('#')}${th('العنصر')}${th('الوزن')}${th('أهداف')}${th('المستوى')}${th('شواهد')}${anySelf ? th('التقييم الذاتي') : ''}</tr></thead><tbody>${summaryRows}</tbody></table></div>`;
  const summaryPage = `<div style="break-after:page;page-break-after:always;">
      ${moeHeaderHtml((asDraft ? 'مسودة أهداف الأداء الوظيفي' : 'أهداف الأداء الوظيفي'), 'دورة الأداء ' + getCycleYear() + ' — ' + role + (stage ? ' — ' + stage : ''), [], '0')}
      ${asDraft ? `<div style="background:#eaf2f8;border-right:3px solid ${B};padding:9px 12px;margin:12px 0 0;font-size:11px;color:${N};line-height:1.85;">هذه مسودة نقاش تُعرض على المدير المباشر في جلسة التخطيط، وليست نموذجًا رسميًا يُدخل في نظام فارس. الصياغة النهائية للأهداف تتم بالاتفاق المشترك بين المعلم والمدير وفق نموذج التقييم المعتمد في النظام التقني.</div>` : ''}
      ${kpis}${summaryTable}
      <div style="font-size:11px;color:${M};margin-top:10px;line-height:1.9;">${escapeHtml(extra)}<br>${anySelf ? 'سلم التقدير: 5 مثالي — 4 فاق التوقعات — 3 وافق التوقعات — 2 بحاجة إلى تطوير — 1 غير مرضٍ<br>' : ''}المصدر: عناصر التقييم الأحد عشر لنموذج (معلم) — الدليل الإرشادي لإدارة الأداء الوظيفي، الإصدار الثاني.</div>
    </div>`;

  /* ---- التفاصيل: كل هدف بجدول بتسميات جانبية؛ الصف الفارغ يُحذف ----
     كتل مسطّحة [شريط عنصر، هدف، هدف، ...] ليُربط آخر هدف بالتوقيعين فلا ينفردان بصفحة */
  const bullets = arr => '<ul style="margin:0;padding-right:16px;font-size:12px;line-height:1.8;">' + arr.filter(s => s && String(s).trim()).map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul>';
  const hasList = a => Array.isArray(a) && a.some(s => s && String(s).trim());
  const chip = (bg, fg, t) => `<span style="background:${bg};color:${fg};font-size:11px;border-radius:10px;padding:1px 10px;white-space:nowrap;">${escapeHtml(t)}</span>`;
  const detailRow = (label, color, content) => `<div style="display:grid;grid-template-columns:104px 1fr;border-top:1px solid ${L};font-size:12px;line-height:1.8;"><div style="padding:7px 12px;font-size:11.5px;font-weight:700;color:${N};background:${T};border-left:1px solid ${L};border-right:3px solid ${color};">${label}</div><div style="padding:5px 10px;">${content}</div></div>`;
  const goalEvidenceChip = g => !g.target_count ? '' : chip('#eaf2f8', '#2a6397', 'شواهد ' + (anyDone && g.id ? (Number(goalShahidCounts[g.id]) || 0) + ' / ' : '') + g.target_count);
  const goalBlock = (g, gi, elIndex) => `
    <div class="pdf-avoid-break" style="break-inside:avoid;page-break-inside:avoid;margin-top:10px;border:1px solid ${L};border-radius:6px;overflow:hidden;">
      <div style="display:flex;align-items:center;gap:8px;background:#e6eef4;padding:7px 12px;">
        <div style="flex:1;font-size:13px;font-weight:700;color:${N};">${escapeHtml(goalDisplayName(g, gi))}</div>
        ${gi > 0 ? chip('#fff', M, 'تابع العنصر ' + (elIndex + 1)) : ''}
        ${g.target_level ? chip('#e3f6ee', '#056c45', 'المستهدف ' + LEVEL_NAMES[g.target_level] + ' ' + g.target_level) : ''}
        ${goalEvidenceChip(g)}
      </div>
      ${g.target_performance && String(g.target_performance).trim() ? detailRow('الأداء المستهدف', B, escapeHtml(g.target_performance)) : ''}
      ${hasList(g.success_indicators) ? detailRow('مؤشرات النجاح', B, bullets(g.success_indicators)) : ''}
      ${hasList(g.recommended_evidence) ? detailRow('شواهد التوثيق', GREEN, bullets(g.recommended_evidence)) : ''}
      ${hasList(g.action_steps) ? detailRow('الإجراء التنفيذي', PURPLE, bullets(g.action_steps)) : ''}
    </div>`;

  const blocks = [];
  const undetailed = [];
  elements.forEach((el, i) => {
    const goals = myPlanGoals[el.key] || [];
    if(!goals.length) return;
    const shown = goals.map((g, gi) => ({ g, gi })).filter(x => planGoalHasText(x.g));
    if(!shown.length){ undetailed.push({ n: i + 1, name: splitLabel(el.label).name }); return; }
    const { name } = splitLabel(el.label);
    blocks.push(`<div style="break-after:avoid;page-break-after:avoid;margin-top:14px;display:flex;align-items:center;gap:10px;background:${N};color:#fff;border-radius:6px;padding:7px 12px;font-size:14px;font-weight:700;">
        <span style="width:22px;height:22px;border-radius:50%;background:#fff;color:${N};display:flex;align-items:center;justify-content:center;font-size:12px;">${i + 1}</span>
        <span>${escapeHtml(name)}</span>
        <span style="margin-right:auto;background:#2f6a86;color:#fff;font-size:11px;font-weight:400;border-radius:10px;padding:2px 10px;">وزن ${Number(getElementWeight(el.key)) || 0}% · ${goals.length} ${goalsWord(goals.length)}</span>
      </div>`);
    shown.forEach(x => blocks.push(goalBlock(x.g, x.gi, i)));
  });
  /* عناصر أهدافها بلا نصوص: سطر واحد بدل أقسام فارغة (م9)؛ عناصر بلا أهداف أصلًا لا تُذكر (مرئية بالملخص) */
  const undetailedNote = undetailed.length
    ? `<div style="margin-top:10px;border:1px dashed #b9c6cf;border-radius:6px;padding:9px 12px;font-size:12px;color:${M};background:#fafcfd;">عناصر لم تُكتب تفاصيل أهدافها بعد: ${undetailed.map(u => '<b>' + u.n + '</b> ' + escapeHtml(u.name)).join(' · ')}</div>`
    : '';
  const tail = (blocks.length ? blocks.pop() : '') + undetailedNote + moeSignHtml(['توقيع المعلم', 'اطّلاع المدير المباشر'], '22px 0 0');

  return `
    <div dir="rtl" style="width:${PLAN_DESIGN_W}px;background:#fff;font-family:${MOE_FONT};color:#232323;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
      ${summaryPage}
      <div>${blocks.join('')}<div style="break-inside:avoid;page-break-inside:avoid;">${tail}</div></div>
    </div>`;
}

/* طباعة الخطة / حفظها PDF بنص حقيقي (app-35) */
async function printPlan(evt){
  await shahidWarmLogos();
  try{ await loadSelfAssessment(); } catch(e){ /* عمود التقييم الذاتي اختياري: لا يمنع الطباعة */ }
  const html = buildPlanHtml();
  if(!html){
    showToast('لم تحدد أي مستهدف بعد — عبّئ خطتك أولًا.', 'error');
    return;
  }
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
    await printPages([{ html, fit: 'width', designWidth: PLAN_DESIGN_W }], printFileTitle('خطة-الأداء'));
  } catch(err){
    showToast('تعذّر تجهيز الطباعة: ' + err.message, 'error');
  } finally { endExportBusy(btn); }
}

/* ============ أدوات مشتركة لبناء صفحات PDF (تُستخدم في تحميل الخطة وملف الإنجاز) ============ */

/* هامش حقيقي حول كل صفحة بدل لصق المحتوى بحافة الورقة تمامًا — أغلب الطابعات
   أصلًا لا تطبع لحافة الورقة، وبدون هامش يلتصق النص بحافة الصفحة عند الطباعة
   أو التجليد. */
const PDF_MARGIN_PT = 28;

/* يضيف صفحة PDF واحدة تحتوي HTML، مُصغّرًا بالتناسب ليتسع كاملًا ضمن هامش
   الصفحة (لا يُقطع ولا يتجاوزها). state.firstPage تتحكم هل تُستهل صفحة جديدة
   أو تُستخدم الصفحة الأولى الفارغة أصلًا في مستند jsPDF. */
async function addPdfPage(pdf, area, html, state){
  area.innerHTML = html;
  /* document.fonts.ready وحدها لا تضمن تحميل أوزان/نطاقات الخط العربي المستخدمة
     فعليًا بهذه الصفحة؛ نطلبها صراحةً بنص عربي قبل الالتقاط، وإلا يقيس
     html2canvas بخط بديل ويرسم بغيره فتتداخل الحروف. */
  if(document.fonts && document.fonts.load){
    try{
      const sample = 'شاهد الأداء الوظيفي';
      await Promise.all([
        document.fonts.load("400 12px 'Cairo'", sample),
        document.fonts.load("600 12px 'Cairo'", sample),
        document.fonts.load("700 12px 'Cairo'", sample),
        document.fonts.load("400 12px 'Helvetica Neue W23 for SKY'", sample),
        document.fonts.load("700 12px 'Helvetica Neue W23 for SKY'", sample)
      ]);
    } catch(e){ /* تجاهل — لا يمنع التصدير */ }
  }
  await new Promise(r => setTimeout(r, 100));

  const canvas = await html2canvas(area, { scale: 2, backgroundColor: '#ffffff' });
  const imgData = canvas.toDataURL('image/jpeg', 0.95);

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const boxW = pageWidth - PDF_MARGIN_PT * 2;
  const boxH = pageHeight - PDF_MARGIN_PT * 2;
  const ratio = Math.min(boxW / canvas.width, boxH / canvas.height);
  const w = canvas.width * ratio;
  const h = canvas.height * ratio;

  if(!state.firstPage) pdf.addPage();
  pdf.addImage(imgData, 'JPEG', (pageWidth - w) / 2, PDF_MARGIN_PT, w, h);
  state.firstPage = false;
}

/* يوزّع محتوى HTML طويلًا على عدة صفحات بعرض كامل (ضمن الهامش)، مع الحرص على
   عدم قطع أي عنصر عليه class="pdf-avoid-break" (قسم عنصر أداء كامل، أو هدف
   واحد ضمن عنصر متعدد الأهداف) بين صفحتين. نقيس مواضع نهاية هذه العناصر قبل
   تصوير المحتوى، ثم نقسّم الصورة الملتقطة عند أقرب نقطة آمنة لا تتجاوز سعة
   الصفحة — بدل التقسيم الآلي كل ارتفاع صفحة بلا وعي بالمحتوى (وهو ما كان
   يقطع الأقسام والجداول في منتصفها بين صفحة وأخرى). */
/* الجزء الحسابي البحت من التقسيم (لا يلمس DOM ولا Canvas) — معزول في دالة
   مستقلة ليسهل اختباره: يُرجع نقاط [بداية، نهاية] كل صفحة بوحدة px CSS، بدون
   قطع أي مدى يتجاوز أقرب نقطة قطع آمنة ≤ سعة الصفحة. */
function computePdfSliceBoundaries(cssHeight, maxSliceCssPx, breakPoints){
  const slices = [];
  let cursor = 0;
  while(cursor < cssHeight - 0.5){
    const target = Math.min(cursor + maxSliceCssPx, cssHeight);
    let sliceEnd = target;
    if(target < cssHeight){
      const candidates = breakPoints.filter(bp => bp > cursor + 1 && bp <= target);
      if(candidates.length) sliceEnd = candidates[candidates.length - 1];
    }
    slices.push([cursor, sliceEnd]);
    cursor = sliceEnd;
  }
  return slices;
}

async function addPdfPagesMulti(pdf, area, html, state, breakSelector){
  area.innerHTML = html;
  await new Promise(r => setTimeout(r, 100));

  const cssWidth = area.offsetWidth;
  const cssHeight = area.offsetHeight;

  const areaTop = area.getBoundingClientRect().top;
  const breakPoints = Array.from(area.querySelectorAll(breakSelector || '.pdf-avoid-break'))
    .map(el => el.getBoundingClientRect().bottom - areaTop)
    .filter(y => y > 0 && y <= cssHeight)
    .sort((a, b) => a - b);

  const canvas = await html2canvas(area, { scale: 2, backgroundColor: '#ffffff' });
  const canvasScaleY = canvas.height / cssHeight;

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const boxW = pageWidth - PDF_MARGIN_PT * 2;
  const boxH = pageHeight - PDF_MARGIN_PT * 2;
  const ptPerCssPx = boxW / cssWidth;
  const maxSliceCssPx = boxH / ptPerCssPx;

  const slices = computePdfSliceBoundaries(cssHeight, maxSliceCssPx, breakPoints);
  for(const [start, end] of slices){
    const sy = Math.round(start * canvasScaleY);
    const sh = Math.max(1, Math.round((end - start) * canvasScaleY));

    const sliceCanvas = document.createElement('canvas');
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sh;
    sliceCanvas.getContext('2d').drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);
    const imgData = sliceCanvas.toDataURL('image/jpeg', 0.95);
    const h = (sh / canvasScaleY) * ptPerCssPx;

    if(!state.firstPage) pdf.addPage();
    pdf.addImage(imgData, 'JPEG', PDF_MARGIN_PT, PDF_MARGIN_PT, boxW, h);
    state.firstPage = false;
  }
}

/* يبني قالب ورقة التقييم الذاتي — يُستخدم للتحميل والطباعة معًا */
async function buildSelfAssessmentHtml(){
  await shahidWarmLogos();
  await loadPlan();
  await loadSelfAssessment();

  const elements = getElementsOrder();
  const meta = (currentUser && currentUser.user_metadata) || {};
  const wp = computeWeightedProgress();

  const filled = elements.filter(e => (mySelfAssessment[e.key] || {}).self_level);
  if(!filled.length) return null;

  {
    const rows = elements.map(e => {
      const { name } = splitLabel(e.label);
      const w = getElementWeight(e.key);
      const p = myPlan[e.key] || {};
      const s = mySelfAssessment[e.key] || {};
      const done = planShahidCounts[e.key] || 0;

      const noteHtml = s.self_note
        ? `<div style="font-size:9.5px;color:#51636d;margin-top:3px;line-height:1.65;">${escapeHtml(s.self_note)}</div>`
        : '';

      /* class="pdf-avoid-break" + page-break-inside:avoid: يمنعان قطع صف
         معلم واحد في منتصفه بين صفحتين — عند التصدير PDF (متعدد الصفحات
         الآن) وعند الطباعة المباشرة على السواء */
      return `<tr class="pdf-avoid-break" style="page-break-inside:avoid;">
        <td style="padding:7px 9px;border:1px solid #d3dee6;text-align:right;vertical-align:top;">
          <div style="font-size:11px;font-weight:700;color:#15445a;">${escapeHtml(name)}</div>
          ${noteHtml}
        </td>
        <td style="padding:7px 6px;border:1px solid #d3dee6;text-align:center;font-size:10.5px;vertical-align:top;">${w}%</td>
        <td style="padding:7px 6px;border:1px solid #d3dee6;text-align:center;font-size:10.5px;vertical-align:top;">${p.target_level || '—'}</td>
        <td style="padding:7px 6px;border:1px solid #d3dee6;text-align:center;font-size:10.5px;vertical-align:top;">${done}${p.target_count ? '/' + p.target_count : ''}</td>
        <td style="padding:7px 6px;border:1px solid #d3dee6;text-align:center;font-size:11px;font-weight:800;color:#15445a;vertical-align:top;">${s.self_level || '—'}</td>
      </tr>`;
    }).join('');

    const avgSelf = filled.length
      ? (filled.reduce((sum, e) => sum + mySelfAssessment[e.key].self_level, 0) / filled.length).toFixed(1)
      : '—';

    const html = `
      <div dir="rtl" style="width:794px;background:#fff;font-family:${MOE_FONT};color:#232323;">
        <div style="padding-top:20px;">${moeHeaderHtml('ورقة التقييم الذاتي', 'دورة الأداء ' + getCycleYear(), [meta.full_name || '', [getProfileSchool(), getProfileSubject()].filter(Boolean).join(' — ')])}</div>

        <div style="padding:14px 26px 8px;">
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
            <div style="flex:1;min-width:150px;border:1px solid #d3dee6;padding:9px 12px;background:#f4f8fb;">
              <div style="font-size:9.5px;color:#51636d;">متوسط التقييم الذاتي</div>
              <div style="font-size:17px;font-weight:800;color:#15445a;">${avgSelf} / 5</div>
            </div>
            <div style="flex:1;min-width:150px;border:1px solid #d3dee6;padding:9px 12px;background:#f4f8fb;">
              <div style="font-size:9.5px;color:#51636d;">الاكتمال الموزون للتوثيق</div>
              <div style="font-size:17px;font-weight:800;color:#15445a;">${wp.pct}%</div>
            </div>
            <div style="flex:1;min-width:150px;border:1px solid #d3dee6;padding:9px 12px;background:#f4f8fb;">
              <div style="font-size:9.5px;color:#51636d;">عناصر مُقيَّمة</div>
              <div style="font-size:17px;font-weight:800;color:#15445a;">${filled.length} / ${elements.length}</div>
            </div>
          </div>

          <table style="width:100%;border-collapse:collapse;">
            <thead><tr style="background:#f4f8fb;">
              <th style="padding:7px;border:1px solid #d3dee6;font-size:10.5px;">عنصر الأداء ومبرراتي</th>
              <th style="padding:7px;border:1px solid #d3dee6;font-size:10.5px;">الوزن</th>
              <th style="padding:7px;border:1px solid #d3dee6;font-size:10.5px;">المستهدف</th>
              <th style="padding:7px;border:1px solid #d3dee6;font-size:10.5px;">الشواهد</th>
              <th style="padding:7px;border:1px solid #d3dee6;font-size:10.5px;">تقييمي</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>

          <p style="font-size:9.5px;color:#51636d;margin-top:10px;line-height:1.7;">
            سلم التقدير: 5 مثالي — 4 فاق التوقعات — 3 وافق التوقعات — 2 بحاجة إلى تطوير — 1 غير مرضٍ<br>
            وفقًا للدليل الإرشادي لإدارة الأداء الوظيفي: التقييم الذاتي لا يدخل في احتساب الدرجة النهائية، ويُستخدم أساسًا للمناقشة الموضوعية في جلسة التقييم.
          </p>

          <div style="display:flex;gap:40px;margin-top:22px;padding-bottom:14px;">
            <div style="flex:1;border-top:1px solid #232323;padding-top:6px;font-size:10px;color:#51636d;">توقيع المعلم</div>
            <div style="flex:1;border-top:1px solid #232323;padding-top:6px;font-size:10px;color:#51636d;">توقيع المدير المباشر</div>
          </div>
        </div>
      </div>`;

    return html;
  }
}

/* طباعة ورقة التقييم الذاتي / حفظها PDF بنص حقيقي (app-35) */
async function printSelfAssessment(evt){
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
    const html = await buildSelfAssessmentHtml();
    if(!html){
      showToast('لم تُقيّم أي عنصر بعد — عبّئ التقييم الذاتي أولًا.', 'error');
      return;
    }
    await printPages([{ html, fit: 'width' }], printFileTitle('التقييم-الذاتي'));
  } catch(err){
    showToast('تعذّر تجهيز الطباعة: ' + err.message, 'error');
  } finally { endExportBusy(btn); }
}

async function exportPortfolio(evt){
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  showToast('جارٍ تجهيز ملف الإنجاز...', 'ok');
  try{
    await shahidWarmLogos();
    await loadPlan();
    await loadSelfAssessment();

    /* ملف الإنجاز شخصي لحساب المستخدم الحالي — فلترة صريحة بمعرّف المستخدم
       ضرورية هنا لنفس سبب exportBackup أعلاه (صلاحية "المسؤول يشوف الكل"
       على هذا الجدول)، وإلا يضم ملف إنجاز حساب المسؤول شواهد كل المعلمين. */
    const { data: allRecs } = await sb.from('shawahid').select('*').eq('user_id', currentUser.id).order('created_at', { ascending: true });
    const records = allRecs || [];
    const elements = getElementsOrder();
    const meta = (currentUser && currentUser.user_metadata) || {};

    /* صفحات تُطبع بنص حقيقي (app-35): الغلاف والملخص والشواهد صفحة كاملة، وتفاصيل الخطة تنساب */
    const pages = [];
    const addHtmlPage = (html) => pages.push({ html, fit: 'page' });
    const addHtmlPageMultiPage = (html, designWidth) => pages.push(designWidth ? { html, fit: 'width', designWidth } : { html, fit: 'width' });

    /* صفحة الغلاف */
    addHtmlPage(moeCoverHtml('ملف الإنجاز الوظيفي', 'شواهد الأداء الوظيفي — دورة ' + getCycleYear(), [
      ['المعلم', meta.full_name || ''], ['المدرسة', getProfileSchool() || '—'], ['المادة', getProfileSubject() || '—'],
      ['إجمالي الشواهد الموثّقة', records.length]
    ], 'تاريخ الإصدار: ' + new Date().toLocaleDateString('ar-SA')));

    /* لا صفحة ملخص منفصلة: ملخص الخطة (بالمنجز والتقييم الذاتي) أول صفحات تقرير الخطة التالي (ق24) */
    /* صفحات تفاصيل الخطة الكاملة — كل هدف بكل تفاصيله (الأداء المستهدف، المؤشرات، الشواهد الموصى بها، الإجراء)،
       بما يشمل أكثر من هدف واحد للعنصر الواحد إن وُجد — لا مجرد سطر ملخّص واحد */
    const planDetailHtml = buildPlanHtml(false);
    if(planDetailHtml){
      await addHtmlPageMultiPage(planDetailHtml, PLAN_DESIGN_W);
    }

    /* صفحات الشواهد مصنّفة حسب العنصر */
    let recDone = 0;
    for(const el of elements){
      const recs = records.filter(r => r.element_key === el.key);
      if(!recs.length) continue;
      for(const rec of recs){
        recDone++;
        setExportBusyText(btn, `جارٍ التجهيز (${recDone}/${records.length})...`);
        let photoDataUrls = [];
        if(rec.photo_urls && rec.photo_urls.length){
          const results = await Promise.all(rec.photo_urls.filter(isImageUrl).map(toDataUrl));
          photoDataUrls = results.filter(Boolean);
        }
        pages.push(await shahidFitPage(rec, photoDataUrls));
      }
    }

    await printPages(pages, printFileTitle('ملف-الإنجاز'));
  } catch(err){
    showToast('تعذّر التصدير: ' + err.message, 'error');
  } finally {
    endExportBusy(btn);
  }
}

