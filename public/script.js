const SCHOOL = 'Rizal Technological University - Pasig Branch';
const COLORS = { ICS: '#555555', CBEA: '#00799f', CENG: '#ae3235', CED: '#2e7800', IA: '#7f6000', CAS: '#8a409c' };
const FULL_NAMES = {
  ICS: 'Institute of Computer Studies',
  CBEA: 'College of Business Entrepreneurship and Accountancy',
  CENG: 'College of Engineering',
  CED: 'College of Education',
  IA: 'Institute of Architecture',
  CAS: 'College of Arts and Sciences'
};
const COLLEGES = {};
for (const c in COLORS) {
  COLLEGES[c] = {
    color: COLORS[c],
    blocks: ['101A', '101P', '201A', '201P', c === 'CBEA' ? '302A' : '301A', c === 'CBEA' ? '302P' : '301P']
      .map(b => `${c} - 01 - ${b}`)
  };
}

const $ = id => document.getElementById(id);
const NAME_RE = /^[A-Za-z\u00C0-\u00FF][A-Za-z\u00C0-\u00FF .,'-]{2,59}$/;

let me = null;
let token = sessionStorage.getItem('rtuStudentToken') || '';
let cachedMyApp = null;
let statusPollTimer = null;
let pendingResetBtn = null;
const state = { college: null, block: null };

function say(id, text, isError) {
  const el = $(id);
  el.textContent = text || '';
  el.classList.toggle('err', !!isError);
}

async function apiFetch(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && !url.includes('/api/auth/login')) {
    forceSignOut('Your session expired. Please log in again.');
    throw new Error('Session expired.');
  }
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function showForm(which) {
  $('login-form').classList.toggle('active', which === 'login-form');
  $('register-form').classList.toggle('active', which === 'register-form');
}

$('toRegister').addEventListener('click', e => { e.preventDefault(); say('loginMsg', ''); showForm('register-form'); });
$('toLogin').addEventListener('click', e => { e.preventDefault(); say('regMsg', ''); showForm('login-form'); });
$('forgot').addEventListener('click', e => { e.preventDefault(); say('loginMsg', 'Please contact the RTU Pasig ID Office to reset your password.'); });

$('rSn').addEventListener('input', () => {
  $('rSn').value = $('rSn').value.replace(/[^\d-]/g, '');
});

async function doRegister() {
  const name = $('rName').value.trim(), sn = $('rSn').value.trim(), pw = $('rPw').value;
  if (!NAME_RE.test(name))                 return say('regMsg', 'Enter your full name (letters only).', true);
  if (!/^(?=.*\d)[\d-]{4,20}$/.test(sn))   return say('regMsg', 'Student number must be 4-20 characters, numbers and dashes only.', true);
  if (pw.length < 6)                       return say('regMsg', 'Password must be at least 6 characters.', true);

  const btn = $('registerBtn');
  btn.disabled = true;
  btn.textContent = 'Creating account...';
  try {
    await apiFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, sn, password: pw })
    });
    $('registerForm').reset(); say('regMsg', '');
    $('loginForm').reset();
    showForm('login-form');
    say('loginMsg', 'Account created! Now log in with your student number and password.');
  } catch (err) {
    say('regMsg', err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create account';
  }
}

$('registerBtn').addEventListener('click', doRegister);
$('registerForm').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doRegister(); } });

async function doLogin() {
  const sn = $('studentNumber').value.trim(), pw = $('password').value;
  if (!sn || !pw) return say('loginMsg', 'Enter your student number and password.', true);

  const btn = $('loginBtn');
  btn.disabled = true;
  btn.textContent = 'Logging in...';
  try {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ sn, password: pw })
    });
    token = data.token;
    sessionStorage.setItem('rtuStudentToken', token);
    enter(data.user);
  } catch (err) {
    say('loginMsg', err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Login';
  }
}

$('loginBtn').addEventListener('click', doLogin);
$('loginForm').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doLogin(); } });

async function refreshMyApp() {
  try {
    const data = await apiFetch('/api/applications/mine');
    cachedMyApp = data.application || null;
  } catch (_) {
    cachedMyApp = null;
  }
  return cachedMyApp;
}

async function enter(acc) {
  me = acc;
  $('loginForm').reset(); $('registerForm').reset(); say('loginMsg', ''); say('regMsg', '');
  $('login-wrap').classList.add('hidden');
  $('portal').classList.remove('hidden');
  document.body.classList.add('in-portal');
  await refreshMyApp();
  show('home');
}

function forceSignOut(message) {
  if (statusPollTimer) { clearInterval(statusPollTimer); statusPollTimer = null; }
  pendingResetBtn = null;
  if ($('resetModal')) $('resetModal').classList.add('hidden');
  $('logoutModal').classList.add('hidden');
  me = null; token = ''; cachedMyApp = null; sigData = ''; photoData = '';
  sessionStorage.removeItem('rtuStudentToken');
  $('appForm').reset(); delete $('aSurname').dataset.set; fillAppBlocks(); setSigPreview(''); setPhotoPreview(''); say('aMsg', '');
  $('applyDone').classList.add('hidden'); $('appForm').classList.remove('hidden');
  $('portal').classList.add('hidden');
  $('login-wrap').classList.remove('hidden');
  document.body.classList.remove('in-portal');
  showForm('login-form');
  if (message) say('loginMsg', message, true);
}

$('logout').addEventListener('click', () => $('logoutModal').classList.remove('hidden'));
$('logoutCancel').addEventListener('click', () => $('logoutModal').classList.add('hidden'));
$('logoutConfirm').addEventListener('click', async () => {
  try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  forceSignOut('');
});

if ($('resetCancel')) {
  $('resetCancel').addEventListener('click', () => {
    $('resetModal').classList.add('hidden');
    pendingResetBtn = null;
  });
}

if ($('resetConfirm')) {
  $('resetConfirm').addEventListener('click', async () => {
    $('resetModal').classList.add('hidden');
    if (!pendingResetBtn) return;
    const btn = pendingResetBtn;
    pendingResetBtn = null;
    btn.disabled = true;
    btn.textContent = 'Resetting...';
    try {
      await apiFetch('/api/applications/mine', { method: 'DELETE' });
      cachedMyApp = null; sigData = ''; photoData = '';
      $('appForm').reset(); delete $('aSurname').dataset.set; fillAppBlocks(); setSigPreview(''); setPhotoPreview(''); say('aMsg', '');
      renderApply();
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
      btn.textContent = 'Reset application';
    }
  });
}

document.querySelectorAll('.sidebar nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));

const TITLES = {
  home: 'Home',
  apply: 'Application Form',
  status: 'Status Viewer',
  password: 'Change Password'
};

function show(view, keepPlace) {
  if (statusPollTimer) { clearInterval(statusPollTimer); statusPollTimer = null; }
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
  $('v-' + view).classList.remove('hidden');
  $('pageTitle').textContent = TITLES[view];
  document.querySelectorAll('.sidebar nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'home') renderHome();
  if (view === 'apply') renderApply();
  if (view === 'status') {
    if (!keepPlace) { state.college = state.block = null; }
    renderStatus();
    statusPollTimer = setInterval(() => {
      if (state.college && state.block && !$('v-status').classList.contains('hidden')) {
        renderStatus(true);
      }
    }, 10000);
  }
}

async function renderHome() {
  const first = splitName(me.name).first || me.name;
  $('pName').textContent = me.name;
  $('welcomeMsg').textContent = 'Welcome, ' + first + '!';
  $('pSn').textContent = 'Student number: ' + me.sn;
  $('pSchool').textContent = SCHOOL;

  const app = cachedMyApp || await refreshMyApp();
  const fr = $('pPhotoFrame');
  fr.textContent = '';
  if (app && app.photo) {
    const im = document.createElement('img');
    im.src = app.photo;
    im.alt = 'Your ID picture';
    fr.appendChild(im);
  } else {
    fr.textContent = 'No ID picture';
  }

  const list = $('schedList');
  list.innerHTML = '';
  let items = [];
  try {
    const data = await apiFetch('/api/schedule');
    if (Array.isArray(data.items)) items = data.items;
  } catch (_) {}

  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No schedule added yet.';
    list.appendChild(li);
    return;
  }
  items.forEach(s => {
    const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
    a.textContent = s.subject; b.textContent = s.time; li.append(a, b); list.appendChild(li);
  });
}

let sigData = '', photoData = '';
const PART_RE = /^[A-Za-z\u00C0-\u00FF][A-Za-z\u00C0-\u00FF .'-]{0,39}$/;
const MI_RE = /^[A-Za-z]\.?$/;
const fullName = (surname, first, mi) => `${surname}, ${first}${mi ? ' ' + mi.replace('.', '').toUpperCase() + '.' : ''}`;
function splitName(full) {
  const parts = full.split(',');
  if (parts.length < 2) return { surname: '', first: full.trim(), mi: '' };
  const words = parts.slice(1).join(' ').trim().split(/\s+/).filter(Boolean);
  let mi = '';
  if (words.length > 1 && MI_RE.test(words[words.length - 1])) mi = words.pop().replace('.', '').toUpperCase();
  return { surname: parts[0].trim(), first: words.join(' '), mi };
}
const opt = (text, value) => { const o = document.createElement('option'); o.textContent = text; if (value !== undefined) o.value = value; return o; };

function fillAppBlocks() {
  const sel = $('aBlockSel'), c = $('aCollege').value;
  sel.innerHTML = ''; sel.disabled = !c;
  sel.appendChild(opt(c ? 'Select block / section' : 'Choose a program first', ''));
  if (c) COLLEGES[c].blocks.forEach(b => sel.appendChild(opt(b)));
}
$('aCollege').appendChild(opt('Select program', ''));
Object.keys(COLLEGES).forEach(c => $('aCollege').appendChild(opt(c)));
$('aCollege').addEventListener('change', fillAppBlocks);
fillAppBlocks();

async function renderApply() {
  const app = await refreshMyApp();
  if (app) return showSummary(app);
  $('applyDone').classList.add('hidden'); $('appForm').classList.remove('hidden');
  $('aSn').value = me.sn;
  if (!$('aSurname').dataset.set) {
    const n = splitName(me.name);
    $('aSurname').value = n.surname; $('aFirst').value = n.first; $('aMi').value = n.mi;
    $('aSurname').dataset.set = '1';
  }
}

function setSigPreview(src) {
  const p = $('sigPreview'); p.textContent = '';
  if (!src) { p.textContent = 'No signature'; return; }
  const im = document.createElement('img'); im.src = src; im.alt = 'Your signature preview'; p.appendChild(im);
}

$('aSig').addEventListener('change', e => {
  const f = e.target.files[0]; sigData = ''; setSigPreview('');
  if (!f) return;
  if (!/^image\/(jpeg|png)$/.test(f.type)) return say('aMsg', 'Please choose a JPG or PNG image of your signature.', true);
  if (f.size > 2 * 1024 * 1024) return say('aMsg', 'The signature image is too large. Maximum is 2 MB.', true);
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    if (img.width < 100 || img.height < 30) return say('aMsg', 'The signature image is too small. Use a clearer photo or scan.', true);
    const scale = Math.min(1, 600 / img.width);
    const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    sigData = c.toDataURL('image/jpeg', 0.9); setSigPreview(sigData); say('aMsg', '');
  };
  img.onerror = () => say('aMsg', 'That file could not be read as an image.', true);
  img.src = url;
});

function setPhotoPreview(src) {
  const p = $('photoPreview'); p.textContent = '';
  if (!src) { p.textContent = 'No ID picture'; return; }
  const im = document.createElement('img'); im.src = src; im.alt = 'Your ID picture preview'; p.appendChild(im);
}

$('aPhoto').addEventListener('change', e => {
  const f = e.target.files[0]; photoData = ''; setPhotoPreview('');
  if (!f) return;
  if (!/^image\/(jpeg|png)$/.test(f.type)) return say('aMsg', 'Please choose a JPG or PNG ID picture.', true);
  if (f.size > 5 * 1024 * 1024) return say('aMsg', 'The ID picture is too large. Maximum is 5 MB.', true);
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const side = Math.min(img.width, img.height);
    if (side < 300) return say('aMsg', 'The ID picture is too small. Use at least 300 x 300 pixels.', true);
    const c = document.createElement('canvas'); c.width = c.height = 400;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 400, 400);
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) * 0.3, side, side, 0, 0, 400, 400);
    photoData = c.toDataURL('image/jpeg', 0.85); setPhotoPreview(photoData); say('aMsg', '');
  };
  img.onerror = () => say('aMsg', 'That file could not be read as an image.', true);
  img.src = url;
});

async function submitApp() {
  const v = id => $(id).value.trim();
  const existing = await refreshMyApp();
  if (existing)                       return showSummary(existing);
  if (!PART_RE.test(v('aSurname')))   return say('aMsg', 'Enter your surname (letters only).', true);
  if (!PART_RE.test(v('aFirst')))     return say('aMsg', 'Enter your first name (letters only).', true);
  if (v('aMi') && !MI_RE.test(v('aMi'))) return say('aMsg', 'Middle initial must be one letter.', true);
  if (!$('aTransferee').value)        return say('aMsg', 'Tell us if you are a transferee or not.', true);
  if (!$('aCollege').value)           return say('aMsg', 'Choose your program.', true);
  if (!$('aBlockSel').value)          return say('aMsg', 'Choose your block / section.', true);
  if (!photoData)                     return say('aMsg', 'Please upload your ID picture.', true);
  if (!sigData)                       return say('aMsg', 'Please upload your e-signature.', true);
  if (!PART_RE.test(v('gSurname')))   return say('aMsg', "Enter your guardian's surname (letters only).", true);
  if (!PART_RE.test(v('gFirst')))     return say('aMsg', "Enter your guardian's first name (letters only).", true);
  if (v('gMi') && !MI_RE.test(v('gMi'))) return say('aMsg', "The guardian's middle initial must be one letter.", true);
  if (!/^[A-Za-z\u00C0-\u00FF .'-]{2,30}$/.test(v('gRelation'))) return say('aMsg', 'Enter your relationship to your guardian (example: Mother).', true);
  if (!/^[0-9+\-\s]{7,15}$/.test(v('gContact'))) return say('aMsg', 'Enter a valid contact number for your guardian.', true);
  if (v('gAddress').length < 10)      return say('aMsg', "Enter your guardian's complete address.", true);
  if (!$('aConfirm').checked)         return say('aMsg', 'Please tick the confirmation box before submitting.', true);

  const btn = $('aSubmit');
  btn.disabled = true;
  btn.textContent = 'Submitting...';
  try {
    await apiFetch('/api/applications', {
      method: 'POST',
      body: JSON.stringify({
        name: fullName(v('aSurname'), v('aFirst'), v('aMi')),
        college: $('aCollege').value,
        block: $('aBlockSel').value,
        transferee: $('aTransferee').value,
        photo: photoData,
        signature: sigData,
        gName: fullName(v('gSurname'), v('gFirst'), v('gMi')),
        gRelation: v('gRelation'),
        gContact: v('gContact'),
        gAddress: v('gAddress')
      })
    });
    state.college = $('aCollege').value;
    state.block = $('aBlockSel').value;
    await refreshMyApp();
    show('status', true);
  } catch (err) {
    say('aMsg', err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Submit application';
  }
}

$('aSubmit').addEventListener('click', submitApp);
$('appForm').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submitApp(); } });

function showSummary(app) {
  const box = $('applyDone'); box.innerHTML = '';
  $('appForm').classList.add('hidden'); box.classList.remove('hidden');
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  box.appendChild(el('h3', 'Application submitted!'));
  const wrap = el('div', undefined, 'summary');
  const img = el('img'); img.src = app.photo; img.alt = 'Your ID picture'; wrap.appendChild(img);
  const sg = el('img', undefined, 'sig'); sg.src = app.signature; sg.alt = 'Your signature';
  const dl = el('dl');
  [['Name', app.name], ['Student number', app.sn], ['Transferee', app.transferee], ['Program', app.college], ['Block / section', app.block],
   ['E-signature', sg], ['Guardian', app.gName], ['Relationship', app.gRelation], ['Guardian contact', app.gContact], ['Address of guardian', app.gAddress],
   ['Status', app.status], ['Submitted', new Date(app.submittedAt).toLocaleString()]]
    .forEach(([k, val]) => { dl.appendChild(el('dt', k)); const dd = el('dd'); if (typeof val === 'string') dd.textContent = val; else dd.appendChild(val); dl.appendChild(dd); });
  wrap.appendChild(dl); box.appendChild(wrap);
  box.appendChild(el('p', "Submitted applications can't be edited. Please contact the ID office if something needs to be corrected.", 'note'));
  const actions = el('div', undefined, 'actions');
  const see = el('button', 'See my place in the list', 'btn'); see.type = 'button';
  see.onclick = () => { state.college = app.college; state.block = app.block; show('status', true); };
  const reset = el('button', 'Reset application', 'btn ghost'); reset.type = 'button';
  reset.onclick = () => {
    if ($('resetModal')) {
      pendingResetBtn = reset;
      $('resetModal').classList.remove('hidden');
      return;
    }
    if (!confirm('Reset your submitted application? It will be deleted and you can fill out the form again.')) return;
    reset.disabled = true;
    reset.textContent = 'Resetting...';
    apiFetch('/api/applications/mine', { method: 'DELETE' })
      .then(() => {
        cachedMyApp = null; sigData = ''; photoData = '';
        $('appForm').reset(); delete $('aSurname').dataset.set; fillAppBlocks(); setSigPreview(''); setPhotoPreview(''); say('aMsg', '');
        renderApply();
      })
      .catch(err => {
        alert(err.message);
        reset.disabled = false;
        reset.textContent = 'Reset application';
      });
  };
  actions.append(see, reset);
  box.appendChild(actions);
}

function makeBanner(college) {
  const banner = document.createElement('div');
  banner.className = 'program-banner';
  banner.style.setProperty('--c', COLLEGES[college].color);
  const bi = document.createElement('img');
  bi.src = 'Images/' + college + '.jpg'; bi.alt = college + ' logo';
  const bt = document.createElement('div');
  const ba = document.createElement('span'); ba.className = 'banner-acronym'; ba.textContent = college;
  const bn = document.createElement('span'); bn.className = 'banner-name'; bn.textContent = FULL_NAMES[college];
  bt.append(ba, bn); banner.append(bi, bt);
  return banner;
}

async function renderStatus(silent = false) {
  const body = $('statusBody'), crumbs = $('crumbs');
  const mine = await refreshMyApp();

  crumbs.innerHTML = '';
  crumbs.className = 'crumbs level-' + (state.block ? 3 : state.college ? 2 : 1);
  const crumb = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'crumb-link'; b.textContent = label; b.onclick = fn; crumbs.appendChild(b); };
  const sep = () => { const s = document.createElement('span'); s.className = 'crumb-sep'; s.textContent = '/'; crumbs.appendChild(s); };

  crumb('Programs', () => { state.college = state.block = null; renderStatus(); });
  if (state.college) {
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'crumb-back'; back.setAttribute('aria-label', 'Go back');
    back.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>';
    back.onclick = () => { if (state.block) state.block = null; else state.college = null; renderStatus(); };
    crumbs.appendChild(back);
  }

  if (!state.college) {
    body.innerHTML = '<div class="program-grid"></div>';
    Object.entries(COLLEGES).forEach(([name, c]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'program-card';
      b.style.setProperty('--c', c.color);
      const img = document.createElement('img');
      img.src = 'Images/' + name + '.jpg'; img.alt = name + ' logo';
      const title = document.createElement('span');
      title.className = 'program-name';
      title.textContent = FULL_NAMES[name];
      const acr = document.createElement('span');
      acr.className = 'program-acronym';
      acr.textContent = name + (mine && mine.college === name ? ' (your program)' : '');
      b.append(img, title, acr);
      b.onclick = () => { state.college = name; renderStatus(); };
      body.firstChild.appendChild(b);
    });
    return;
  }

  sep(); crumb(state.college, () => { state.block = null; renderStatus(); });
  const col = COLLEGES[state.college];

  if (!state.block) {
    body.innerHTML = '';
    const banner = makeBanner(state.college);

    const row = document.createElement('div');
    row.className = 'sections-row';
    const rt = document.createElement('span'); rt.className = 'sections-title'; rt.textContent = 'Sections';
    const rc = document.createElement('span'); rc.className = 'sections-count'; rc.textContent = col.blocks.length + ' sections';
    row.append(rt, rc);

    const grid = document.createElement('div');
    grid.className = 'program-grid section-grid';
    col.blocks.forEach(blk => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'program-card section-card';
      b.style.setProperty('--c', col.color);
      const title = document.createElement('span');
      title.className = 'program-name';
      title.textContent = blk;
      b.appendChild(title);
      if (mine && mine.block === blk) {
        const tag = document.createElement('span');
        tag.className = 'program-acronym';
        tag.textContent = '(your block)';
        b.appendChild(tag);
      }
      b.onclick = () => { state.block = blk; renderStatus(); };
      grid.appendChild(b);
    });

    body.append(banner, row, grid);
    return;
  }

  sep(); const here = document.createElement('span'); here.textContent = state.block; crumbs.appendChild(here);

  if (!silent) body.innerHTML = '<p>Loading status list...</p>';
  let list = [];
  try {
    const data = await apiFetch('/api/status-board?block=' + encodeURIComponent(state.block));
    list = Array.isArray(data.items) ? data.items : [];
  } catch (err) {
    body.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'note err';
    p.textContent = err.message || 'Could not load status list.';
    body.appendChild(p);
    return;
  }

  body.innerHTML = '';
  body.appendChild(makeBanner(state.college));

  const bar = document.createElement('div');
  bar.className = 'status-bar';
  const info = document.createElement('span');
  info.style.fontSize = '13px';
  info.style.color = '#5b6478';
  info.textContent = `Showing ${list.length} applicant(s) in ${state.block}`;
  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'refresh-mini';
  refBtn.textContent = 'Refresh Status';
  refBtn.onclick = () => renderStatus();
  bar.append(info, refBtn);
  body.appendChild(bar);

  const table = document.createElement('table'); table.className = 'students'; table.style.background = col.color;
  table.innerHTML = '<thead><tr><th>STUDENT LIST</th><th>PROCESSING, QUEUING,<br>READY TO CLAIM</th></tr></thead>';
  const tb = document.createElement('tbody');
  if (!list.length) {
    const tr = document.createElement('tr'), td = document.createElement('td');
    td.className = 'empty'; td.colSpan = 2; td.textContent = 'No students listed yet.'; tr.appendChild(td); tb.appendChild(tr);
  }
  list.forEach(x => {
    const tr = document.createElement('tr'), n = document.createElement('td'), s = document.createElement('td');
    const isMe = x.sn === me.sn; if (isMe) tr.className = 'mine';
    n.textContent = x.name + (isMe ? ' (you)' : ''); s.textContent = x.status; tr.append(n, s); tb.appendChild(tr);
  });
  table.appendChild(tb);
  const wrap = document.createElement('div'); wrap.className = 'table-wrap'; wrap.appendChild(table);
  body.appendChild(wrap);
  if (list.some(x => x.sn === me.sn)) {
    const p = document.createElement('p');
    p.className = 'legend';
    p.textContent = 'The highlighted row is your application.';
    body.appendChild(p);
  }
}

async function savePw() {
  const cur = $('oldPw').value, nw = $('newPw').value, nw2 = $('newPw2').value;
  if (!cur)                      return say('pwMsg', 'Current password is required.', true);
  if (nw.length < 6)             return say('pwMsg', 'New password must be at least 6 characters.', true);
  if (!/\d/.test(nw))            return say('pwMsg', 'New password must contain at least one number.', true);
  if (!/[^A-Za-z0-9]/.test(nw))  return say('pwMsg', 'New password must contain at least one symbol (example: ! @ # $).', true);
  if (nw !== nw2)                return say('pwMsg', 'New passwords do not match.', true);
  if (nw === cur)                return say('pwMsg', 'New password must be different from the current one.', true);

  const btn = $('pwBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';
  try {
    await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPw: cur, newPw: nw })
    });
    $('pwForm').reset();
    document.querySelectorAll('#pwRules li').forEach(li => li.classList.remove('ok'));
    say('pwMsg', 'Password changed. Use the new one next time you log in.');
  } catch (err) {
    say('pwMsg', err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save password';
  }
}

$('pwBtn').addEventListener('click', savePw);
$('pwForm').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); savePw(); } });

document.querySelectorAll('.pw-field .eye').forEach(btn => {
  btn.addEventListener('keydown', e => e.stopPropagation());
  btn.addEventListener('click', () => {
    const input = btn.previousElementSibling;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.classList.toggle('showing', show);
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
});

$('newPw').addEventListener('input', () => {
  const v = $('newPw').value;
  const checks = { len: v.length >= 6, num: /\d/.test(v), sym: /[^A-Za-z0-9]/.test(v) };
  document.querySelectorAll('#pwRules li').forEach(li => li.classList.toggle('ok', checks[li.dataset.rule]));
});

// Restore active student session on page reload
(async function restoreSession() {
  if (!token) return;
  try {
    const data = await apiFetch('/api/auth/me');
    if (data.user) await enter(data.user);
  } catch (_) {
    forceSignOut('');
  }
})();
