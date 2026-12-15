const STATUSES = ['QUEUING', 'PROCESSING', 'READY TO CLAIM'];
const $ = id => document.getElementById(id);
let adminToken = sessionStorage.getItem('rtuAdminToken') || '';

function setNotice(text, isErr = false) {
  const el = $('admNotice');
  el.textContent = text || '';
  el.classList.toggle('err', isErr);
}

async function api(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (adminToken) headers.Authorization = 'Bearer ' + adminToken;
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && adminToken && !url.includes('/api/admin/login')) {
    adminToken = '';
    sessionStorage.removeItem('rtuAdminToken');
    showPanel(false);
    throw new Error('Admin session expired. Please sign in again.');
  }
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function showPanel(loggedIn) {
  $('adminLoginBox').classList.toggle('active', !loggedIn);
  $('adminLoginBox').classList.toggle('hidden', loggedIn);
  $('adminPanel').classList.toggle('hidden', !loggedIn);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function openImageModal(title, src) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = `<img src="${src}" alt="${escapeHtml(title)}" />`;
  $('detailModal').classList.remove('hidden');
}

function openInfoModal(app) {
  $('modalTitle').textContent = `${app.name} (${app.sn})`;
  $('modalBody').innerHTML = `
    <p style="text-align:left;margin-bottom:6px;"><strong>Program / Block:</strong> ${escapeHtml(app.college)} — ${escapeHtml(app.block)}</p>
    <p style="text-align:left;margin-bottom:6px;"><strong>Transferee:</strong> ${escapeHtml(app.transferee)}</p>
    <p style="text-align:left;margin-bottom:6px;"><strong>Emergency Guardian:</strong> ${escapeHtml(app.gName)} (${escapeHtml(app.gRelation)})</p>
    <p style="text-align:left;margin-bottom:6px;"><strong>Guardian Contact:</strong> ${escapeHtml(app.gContact)}</p>
    <p style="text-align:left;margin-bottom:6px;"><strong>Guardian Address:</strong> ${escapeHtml(app.gAddress)}</p>
    <p style="text-align:left;margin-bottom:6px;"><strong>Current Status:</strong> ${escapeHtml(app.status)}</p>
    <p style="text-align:left;margin-bottom:0;"><strong>Submitted:</strong> ${new Date(app.submittedAt).toLocaleString()}</p>
  `;
  $('detailModal').classList.remove('hidden');
}

$('modalCloseBtn').addEventListener('click', () => $('detailModal').classList.add('hidden'));
$('detailModal').addEventListener('click', e => { if (e.target === $('detailModal')) $('detailModal').classList.add('hidden'); });

async function loadApplications() {
  const params = new URLSearchParams();
  if ($('fCollege').value) params.set('college', $('fCollege').value);
  if ($('fStatus').value) params.set('status', $('fStatus').value);
  if ($('fSearch').value.trim()) params.set('q', $('fSearch').value.trim());

  const { applications } = await api('/api/admin/applications?' + params.toString());
  const tbody = $('admRows');
  tbody.innerHTML = '';

  if (!applications.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#555;">No matching applications.</td></tr>';
    return;
  }

  for (const app of applications) {
    const tr = document.createElement('tr');

    const sel = document.createElement('select');
    STATUSES.forEach(st => {
      const opt = document.createElement('option');
      opt.value = st;
      opt.textContent = st;
      opt.selected = app.status === st;
      sel.appendChild(opt);
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'Update';
    saveBtn.className = 'btn-sm';
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        await api(`/api/admin/applications/${app.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value })
        });
        app.status = sel.value;
        setNotice(`Updated ${app.sn} (${app.name}) to "${sel.value}".`);
      } catch (err) {
        setNotice(err.message, true);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Update';
      }
    };

    const detailsBtn = document.createElement('button');
    detailsBtn.type = 'button';
    detailsBtn.textContent = 'Info';
    detailsBtn.className = 'btn-sm btn-outline';
    detailsBtn.style.marginLeft = '6px';
    detailsBtn.onclick = () => openInfoModal(app);

    tr.innerHTML = `
      <td>${escapeHtml(app.sn)}</td>
      <td>${escapeHtml(app.name)}</td>
      <td>${escapeHtml(app.college)} — ${escapeHtml(app.block)}</td>
      <td>${escapeHtml(app.transferee)}</td>
      <td class="photo-cell"></td>
      <td class="sig-cell"></td>
      <td class="status-cell"></td>
      <td class="action-cell"></td>
    `;

    if (app.photo) {
      const pImg = document.createElement('img');
      pImg.src = app.photo;
      pImg.alt = 'ID Photo';
      pImg.className = 'photo-thumb';
      pImg.onclick = () => openImageModal(`ID Picture — ${app.name}`, app.photo);
      tr.querySelector('.photo-cell').appendChild(pImg);
    } else {
      tr.querySelector('.photo-cell').textContent = '—';
    }

    if (app.signature) {
      const sImg = document.createElement('img');
      sImg.src = app.signature;
      sImg.alt = 'Signature';
      sImg.className = 'sig-thumb';
      sImg.onclick = () => openImageModal(`E-Signature — ${app.name}`, app.signature);
      tr.querySelector('.sig-cell').appendChild(sImg);
    } else {
      tr.querySelector('.sig-cell').textContent = '—';
    }

    tr.querySelector('.status-cell').appendChild(sel);
    tr.querySelector('.action-cell').append(saveBtn, detailsBtn);
    tbody.appendChild(tr);
  }
}

async function loadSchedule() {
  const { items } = await api('/api/schedule');
  const ul = $('admSchedList');
  ul.innerHTML = '';
  if (!items.length) {
    ul.innerHTML = '<li style="color:#555;font-size:13px;">No schedule items posted yet.</li>';
    return;
  }
  for (const item of items) {
    const li = document.createElement('li');
    li.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #eee;';
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Remove';
    del.className = 'btn-sm';
    del.onclick = async () => {
      await api(`/api/admin/schedule/${item.id}`, { method: 'DELETE' });
      loadSchedule();
    };
    li.innerHTML = `<span><strong>${escapeHtml(item.subject)}</strong> — ${escapeHtml(item.time)}</span>`;
    li.appendChild(del);
    ul.appendChild(li);
  }
}

async function doAdminLogin() {
  const btn = $('admLoginBtn');
  btn.disabled = true;
  btn.textContent = 'Signing in...';
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username: $('admUser').value.trim(), password: $('admPass').value })
    });
    adminToken = data.token;
    sessionStorage.setItem('rtuAdminToken', adminToken);
    $('admLoginMsg').textContent = '';
    showPanel(true);
    await Promise.all([loadApplications(), loadSchedule()]);
  } catch (err) {
    $('admLoginMsg').textContent = err.message;
    $('admLoginMsg').classList.add('err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign In';
  }
}

$('admLoginBtn').addEventListener('click', doAdminLogin);
$('admPass').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdminLogin(); } });

$('admLogoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  adminToken = '';
  sessionStorage.removeItem('rtuAdminToken');
  showPanel(false);
});

$('fRefresh').addEventListener('click', () => loadApplications().catch(e => setNotice(e.message, true)));
$('fCollege').addEventListener('change', () => loadApplications().catch(e => setNotice(e.message, true)));
$('fStatus').addEventListener('change', () => loadApplications().catch(e => setNotice(e.message, true)));
$('fSearch').addEventListener('input', () => loadApplications().catch(e => setNotice(e.message, true)));

$('schAddBtn').addEventListener('click', async () => {
  try {
    await api('/api/admin/schedule', {
      method: 'POST',
      body: JSON.stringify({ subject: $('schSubject').value.trim(), time: $('schTime').value.trim() })
    });
    $('schSubject').value = '';
    $('schTime').value = '';
    loadSchedule();
  } catch (err) {
    setNotice(err.message, true);
  }
});

(async function restoreAdminSession() {
  if (!adminToken) return;
  try {
    await api('/api/admin/me');
    showPanel(true);
    await Promise.all([loadApplications(), loadSchedule()]);
  } catch (_) {
    adminToken = '';
    sessionStorage.removeItem('rtuAdminToken');
    showPanel(false);
  }
})();
