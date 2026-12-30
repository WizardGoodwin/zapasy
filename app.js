import { FIREBASE_CONFIG } from './firebase-config.js';

const FB_VERSION = '13.5.1';
const LS_ITEMS = 'zapasy.items.v1';
const LS_PREFS = 'zapasy.prefs.v1';
const LS_MIGRATED = 'zapasy.migrated.v1';

const LOCS = [
  { id: 'flat', label: 'Квартира' },
  { id: 'dacha', label: 'Дача' },
];
const LOC_LABEL = Object.fromEntries(LOCS.map(l => [l.id, l.label]));
const CATS = [
  { id: 'stuff', label: 'Бытовые предметы' },
  { id: 'food', label: 'Продукты' },
];
const CAT_LABEL = Object.fromEntries(CATS.map(c => [c.id, c.label]));

// Стартовый набор — из таблицы пользователя (скриншот): [название, категория, есть в квартире, есть на даче]
const SEED = [
  ['Зубная паста', 'stuff', 1, 1],
  ['Туалетная бумага', 'stuff', 1, 1],
  ['Бумажные полотенца', 'stuff', 1, 1],
  ['Пена для бритья', 'stuff', 0, 1],
  ['Лезвия для бритвы', 'stuff', 1, 1],
  ['Гель для душа', 'stuff', 1, 1],
  ['Мыло жидкое', 'stuff', 1, 1],
  ['Капсулы для стирки', 'stuff', 1, 1],
  ['Капсулы для посудомойки', 'stuff', 1, 1],
  ['Средство для посуды', 'stuff', 1, 1],
  ['Зубочистки', 'stuff', 1, 1],
  ['Мусорные пакеты', 'stuff', 1, 1],
  ['Маленькие пакеты', 'stuff', 0, 0],
  ['Гречка', 'food', 1, 1],
  ['Рис', 'food', 1, 1],
  ['Булгур', 'food', 0, 1],
  ['Овсяные хлопья', 'food', 1, 1],
  ['Пшеничные хлопья', 'food', 1, 1],
  ['Раст. масло', 'food', 1, 1],
  ['Чай чёрный', 'food', 1, 1],
  ['Чай зелёный', 'food', 1, 1],
  ['Кофе', 'food', 1, 1],
  ['Масло оливковое', 'food', 1, 1],
  ['Соль крупная', 'food', 1, 1],
  ['Соль мелкая', 'food', 1, 1],
];

const state = {
  mode: 'local', // 'local' | 'cloud'
  fb: null,      // { auth, db, Auth, Fs }
  user: null,
  unsub: null,
  cloudReady: false,
  authMode: 'signin', // 'signin' | 'signup'
  items: [],
  prefs: loadPrefs(),
};

/* ---------- Утилиты ---------- */

const $ = sel => document.querySelector(sel);

function newId() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

function loadPrefs() {
  const base = { loc: 'flat', cat: 'stuff', filter: 'all' };
  try { return { ...base, ...JSON.parse(localStorage.getItem(LS_PREFS) || '{}') }; }
  catch { return base; }
}

function savePrefs() {
  try { localStorage.setItem(LS_PREFS, JSON.stringify(state.prefs)); } catch {}
}

function lsRead() {
  try { return JSON.parse(localStorage.getItem(LS_ITEMS) || '[]'); }
  catch { return []; }
}

function lsWrite() {
  try { localStorage.setItem(LS_ITEMS, JSON.stringify(state.items)); }
  catch { toast('Не удалось сохранить данные браузера (приватный режим?)'); }
}

function fields(item) {
  return { name: item.name, cat: item.cat, flat: !!item.flat, dacha: !!item.dacha, created: item.created || 0 };
}

function sorted() {
  return [...state.items].sort((a, b) =>
    (a.created || 0) - (b.created || 0) || a.name.localeCompare(b.name, 'ru'));
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => { t.hidden = true; }, 300);
  }, 2600);
}

function askConfirm(text) {
  return new Promise(resolve => {
    $('#confirmText').textContent = text;
    const box = $('#confirmBox');
    box.hidden = false;
    const done = val => {
      box.hidden = true;
      $('#confirmOk').onclick = $('#confirmCancel').onclick = box.onclick = null;
      resolve(val);
    };
    $('#confirmOk').onclick = () => done(true);
    $('#confirmCancel').onclick = () => done(false);
    box.onclick = e => { if (e.target === box) done(false); };
  });
}

/* ---------- Firebase (облачная синхронизация) ---------- */

async function initCloud() {
  const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}`;
  const [A, Auth, Fs] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`),
  ]);
  const app = A.initializeApp(FIREBASE_CONFIG);
  const auth = Auth.getAuth(app);
  let db;
  try {
    const cacheOpts = { tabManager: Fs.persistentMultipleTabManager ? Fs.persistentMultipleTabManager() : undefined };
    db = Fs.initializeFirestore(app, { localCache: Fs.persistentLocalCache(cacheOpts) });
  } catch {
    db = Fs.getFirestore(app);
  }
  state.fb = { auth, db, Auth, Fs };
  state.mode = 'cloud';
  Auth.onAuthStateChanged(auth, user => {
    state.user = user;
    if (user) {
      state.cloudReady = false;
      subscribeItems();
    } else if (state.unsub) {
      state.unsub();
      state.unsub = null;
    }
    render();
  });
}

function subscribeItems() {
  const { Fs, db, Auth } = state.fb;
  if (state.unsub) state.unsub();
  const ref = Fs.collection(db, 'users', state.user.uid, 'items');
  state.unsub = Fs.onSnapshot(ref, snap => {
    state.items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.cloudReady = true;
    maybeMigrate();
    render();
  }, err => {
    toast('Ошибка чтения данных: ' + (err.code || err.message));
  });
}

function cRef(id) {
  const { Fs, db } = state.fb;
  return Fs.doc(db, 'users', state.user.uid, 'items', id);
}

// Разово переносит локальные записи в облако, чтобы ничего не потерялось
// при переходе от локального режима к синхронизации.
async function maybeMigrate() {
  if (!state.user || localStorage.getItem(LS_MIGRATED)) return;
  const local = lsRead();
  if (!local.length || state.items.length) {
    localStorage.setItem(LS_MIGRATED, '1');
    return;
  }
  try {
    const { Fs, db } = state.fb;
    const batch = Fs.writeBatch(db);
    local.forEach(it => batch.set(cRef(it.id), fields(it)));
    await batch.commit();
    localStorage.setItem(LS_MIGRATED, '1');
    toast(`Перенесено позиций с этого устройства: ${local.length}`);
  } catch { /* повторится при следующей загрузке */ }
}

function friendlyAuthError(code) {
  const map = {
    'auth/invalid-email': 'Неверный формат e-mail.',
    'auth/missing-password': 'Введите пароль.',
    'auth/weak-password': 'Пароль должен быть минимум 6 символов.',
    'auth/invalid-credential': 'Неверный e-mail или пароль.',
    'auth/wrong-password': 'Неверный e-mail или пароль.',
    'auth/user-not-found': 'Неверный e-mail или пароль.',
    'auth/email-already-in-use': 'Аккаунт с таким e-mail уже существует — войдите в него.',
    'auth/too-many-requests': 'Слишком много попыток. Подождите немного и попробуйте снова.',
    'auth/network-request-failed': 'Нет соединения с интернетом.',
    'auth/operation-not-allowed':
      'Вход по e-mail не включён.\nFirebase Console → Authentication → Sign-in method → Email/Password → Enable.',
    'auth/unauthorized-domain':
      `Домен ${location.hostname} не разрешён.\nFirebase Console → Authentication → Settings → Authorized domains → Add domain.`,
  };
  return map[code] || ('Ошибка: ' + (code || 'неизвестная'));
}

async function authSubmit(e) {
  e.preventDefault();
  if (!state.fb) return;
  const email = $('#authEmail').value.trim();
  const pass = $('#authPass').value;
  const { Auth, auth } = state.fb;
  const btn = $('#authBtn');
  btn.disabled = true;
  $('#authError').hidden = true;
  try {
    if (state.authMode === 'signup') {
      await Auth.createUserWithEmailAndPassword(auth, email, pass);
    } else {
      await Auth.signInWithEmailAndPassword(auth, email, pass);
    }
  } catch (err) {
    const el = $('#authError');
    el.textContent = friendlyAuthError(err.code);
    el.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

/* ---------- Действия со списком ---------- */

function findItem(id) { return state.items.find(i => i.id === id); }

function isDup(name, cat) {
  const n = name.toLowerCase();
  return state.items.some(i => i.cat === cat && i.name.toLowerCase() === n);
}

async function addItem(name, cat, have) {
  name = name.trim();
  if (!name) return;
  if (isDup(name, cat)) {
    toast(`«${name}» уже есть в разделе «${CAT_LABEL[cat]}»`);
    return;
  }
  const loc = state.prefs.loc;
  const item = {
    id: newId(), name, cat,
    flat: have && loc === 'flat',
    dacha: have && loc === 'dacha',
    created: Date.now(),
  };
  if (state.mode === 'cloud' && state.user) {
    try { await state.fb.Fs.setDoc(cRef(item.id), fields(item)); }
    catch { toast('Не удалось сохранить — проверьте связь с интернетом'); }
  } else {
    state.items.push(item);
    lsWrite();
    render();
  }
}

async function toggleItem(id) {
  const item = findItem(id);
  if (!item) return;
  const loc = state.prefs.loc;
  const patch = { [loc]: !item[loc] };
  if (state.mode === 'cloud' && state.user) {
    try { await state.fb.Fs.updateDoc(cRef(id), patch); }
    catch { toast('Не удалось сохранить — проверьте связь с интернетом'); }
  } else {
    Object.assign(item, patch);
    lsWrite();
    render();
  }
}

async function renameItem(id, newName) {
  newName = newName.trim();
  const item = findItem(id);
  if (!item || !newName || newName === item.name) return;
  if (isDup(newName, item.cat)) {
    toast(`«${newName}» уже есть в этом разделе`);
    return;
  }
  if (state.mode === 'cloud' && state.user) {
    try { await state.fb.Fs.updateDoc(cRef(id), { name: newName }); }
    catch { toast('Не удалось сохранить — проверьте связь с интернетом'); }
  } else {
    item.name = newName;
    lsWrite();
    render();
  }
}

async function removeItem(id) {
  const item = findItem(id);
  if (!item) return;
  const ok = await askConfirm(`Удалить «${item.name}»?\nПозиция исчезнет из обеих вкладок — и «Квартира», и «Дача».`);
  if (!ok) return;
  if (state.mode === 'cloud' && state.user) {
    try { await state.fb.Fs.deleteDoc(cRef(id)); }
    catch { toast('Не удалось удалить — проверьте связь с интернетом'); }
  } else {
    state.items = state.items.filter(i => i.id !== id);
    lsWrite();
    render();
  }
}

async function seedExample() {
  const missing = SEED.filter(([n, c]) => !isDup(n, c));
  if (!missing.length) {
    toast('Все позиции из примера уже добавлены');
    return;
  }
  const base = Date.now();
  const make = (i, [n, c, f, d]) =>
    ({ id: newId(), name: n, cat: c, flat: !!f, dacha: !!d, created: base + i });
  if (state.mode === 'cloud' && state.user) {
    const { Fs, db } = state.fb;
    const batch = Fs.writeBatch(db);
    missing.forEach((row, i) => {
      const it = make(i, row);
      batch.set(cRef(it.id), fields(it));
    });
    try {
      await batch.commit();
      toast(`Добавлено позиций: ${missing.length}`);
    } catch { toast('Не удалось сохранить — проверьте связь с интернетом'); }
  } else {
    missing.forEach((row, i) => state.items.push(make(i, row)));
    lsWrite();
    render();
    toast(`Добавлено позиций: ${missing.length}`);
  }
}

function exportJson() {
  const data = JSON.stringify({ app: 'zapasy', exportedAt: new Date().toISOString(), items: state.items }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'zapasy-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  URL.revokeObjectURL(url);
}

/* ---------- Отрисовка ---------- */

function visibleItems(cat) {
  const loc = state.prefs.loc;
  return sorted().filter(i =>
    i.cat === cat && (state.prefs.filter === 'all' || !i[loc]));
}

function uncheckedCount(loc, cat) {
  return state.items.filter(i => (!cat || i.cat === cat) && !i[loc]).length;
}

function renderTabs() {
  document.querySelectorAll('.tab').forEach(btn => {
    const loc = btn.dataset.loc;
    btn.classList.toggle('active', loc === state.prefs.loc);
    const n = uncheckedCount(loc);
    const badge = btn.querySelector('.badge');
    badge.textContent = n || '';
    badge.hidden = !n;
  });
}

function renderFilters() {
  document.querySelectorAll('.fchip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === state.prefs.filter);
  });
  const n = uncheckedCount(state.prefs.loc);
  const el = $('#needCount');
  el.textContent = n ? ' · ' + n : '';
  el.hidden = !n;
}

function rowEl(item) {
  const loc = state.prefs.loc;
  const other = loc === 'flat' ? 'dacha' : 'flat';
  const li = document.createElement('li');
  li.className = 'row' + (item[loc] ? ' done' : '');
  li.dataset.id = item.id;

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.className = 'cb';
  cb.checked = !!item[loc];
  cb.setAttribute('aria-label', item.name);

  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = item.name;
  name.title = 'Нажмите, чтобы переименовать';

  li.append(cb, name);

  if (item[other]) {
    const pill = document.createElement('span');
    pill.className = 'else-pill';
    pill.textContent = other === 'flat' ? 'кв. ✓' : 'дача ✓';
    pill.title = 'Есть ' + (other === 'flat' ? 'в квартире' : 'на даче');
    li.append(pill);
  }

  const del = document.createElement('button');
  del.className = 'del';
  del.type = 'button';
  del.textContent = '✕';
  del.setAttribute('aria-label', 'Удалить ' + item.name);
  li.append(del);

  return li;
}

function renderSection(cat) {
  const sec = document.querySelector(`.section[data-cat="${cat}"]`);
  const list = sec.querySelector('.list');
  list.textContent = '';
  const items = visibleItems(cat);

  items.forEach(item => list.append(rowEl(item)));

  const n = uncheckedCount(state.prefs.loc, cat);
  const countEl = sec.querySelector('.seccount');
  countEl.textContent = n + ' нет';
  countEl.hidden = !n;

  const empty = sec.querySelector('.empty');
  empty.textContent = '';
  if (!items.length) {
    if (!state.items.length) {
      empty.append('Список пуст. Можно заполнить его примером из вашей таблицы');
      const b = document.createElement('button');
      b.className = 'btn-ghost';
      b.type = 'button';
      b.textContent = 'Заполнить примером';
      b.addEventListener('click', seedExample);
      empty.append(b);
    } else if (state.prefs.filter === 'need' && itemsForCat(cat).some(i => i[state.prefs.loc])) {
      empty.textContent = 'Всё есть 🎉';
    } else {
      empty.textContent = 'Пока ничего нет — добавьте первый пункт ниже.';
    }
    empty.hidden = false;
  } else {
    empty.hidden = true;
  }
}

function itemsForCat(cat) { return state.items.filter(i => i.cat === cat); }

function renderAuthMode() {
  const signup = state.authMode === 'signup';
  $('#authTitle').textContent = signup ? 'Регистрация' : 'Вход';
  $('#authBtn').textContent = signup ? 'Создать аккаунт' : 'Войти';
  $('#authSwitch').textContent = signup ? 'У меня уже есть аккаунт — войти' : 'Создать аккаунт';
  $('#authPass').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
  $('#authNote').textContent = signup
    ? 'Создайте аккаунт один раз. На остальных устройствах нажимайте «Войти» с этим же e-mail и паролем.'
    : 'Войдите с тем же e-mail и паролем на телефоне и компьютере — списки будут одинаковыми.';
  $('#authError').hidden = true;
}

function renderFooter() {
  const cloud = state.mode === 'cloud';
  $('#modeChip').textContent = cloud ? '☁️ синхронизация' : '📱 локально';
  $('#btnSignout').hidden = !cloud;
  $('#footHint').textContent = cloud
    ? 'Данные синхронизируются через Firebase: изменения с телефона появляются на компьютере автоматически.'
    : 'Данные хранятся только в этом браузере (локальный режим). Как включить синхронизацию между телефоном и компьютером — в README.md проекта.';
}

function render() {
  const signedOutCloud = state.mode === 'cloud' && !state.user;
  $('#authCard').hidden = !signedOutCloud;
  $('#appView').hidden = signedOutCloud;
  $('#loading').hidden = !(state.mode === 'cloud' && state.user && !state.cloudReady);
  renderFooter();
  if (signedOutCloud) { renderAuthMode(); return; }
  renderTabs();
  renderFilters();
  document.querySelectorAll('.section').forEach(sec => {
    const have = sec.querySelector('.havecb');
    if (have) have.checked = false;
    sec.querySelector('.havelabel').textContent =
      'уже есть ' + (state.prefs.loc === 'flat' ? 'в квартире' : 'на даче') + ' — сразу поставить галочку';
  });
  renderSection('stuff');
  renderSection('food');
}

/* ---------- Переименование по нажатию на название ---------- */

function startRename(id, nameEl) {
  const item = findItem(id);
  if (!item) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'rename-input';
  input.maxLength = 60;
  input.value = item.name;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const commit = () => {
    if (finished) return;
    finished = true;
    const v = input.value.trim();
    if (v && v !== item.name) renameItem(id, v);
    else render();
  };
  const cancel = () => { if (finished) return; finished = true; render(); };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') cancel();
  });
  input.addEventListener('blur', commit);
}

/* ---------- Обработчики ---------- */

function bindUI() {
  $('#tabs').addEventListener('click', e => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    state.prefs.loc = btn.dataset.loc;
    savePrefs();
    render();
  });

  $('#filters').addEventListener('click', e => {
    const btn = e.target.closest('.fchip');
    if (!btn) return;
    state.prefs.filter = btn.dataset.filter;
    savePrefs();
    render();
  });

  $('#appView').addEventListener('click', e => {
    const li = e.target.closest('.row');
    if (!li) return;
    const id = li.dataset.id;
    if (e.target.closest('.del')) { removeItem(id); return; }
    if (e.target.classList.contains('cb')) return;
    if (e.target.classList.contains('name')) { startRename(id, e.target); return; }
    toggleItem(id);
  });

  $('#appView').addEventListener('change', e => {
    if (!e.target.classList.contains('cb')) return;
    const li = e.target.closest('.row');
    if (li) toggleItem(li.dataset.id);
  });

  document.querySelectorAll('.addform').forEach(form => {
    form.addEventListener('submit', e => {
      e.preventDefault();
      const input = form.querySelector('.addinput');
      const name = input.value;
      if (!name.trim()) return;
      const sec = form.closest('.section');
      const have = sec.querySelector('.havecb').checked;
      addItem(name, form.dataset.cat, have);
      input.value = '';
    });
  });

  $('#authForm').addEventListener('submit', authSubmit);

  $('#authSwitch').addEventListener('click', () => {
    state.authMode = state.authMode === 'signup' ? 'signin' : 'signup';
    renderAuthMode();
  });

  $('#modeChip').addEventListener('click', () => {
    toast(state.mode === 'cloud'
      ? 'Данные синхронизируются через Firebase — на всех устройствах одинаковые списки.'
      : 'Локальный режим: данные видны только в этом браузере. Инструкция по синхронизации — в README.md.');
  });

  $('#btnExport').addEventListener('click', exportJson);

  $('#btnSignout').addEventListener('click', async () => {
    if (!state.fb) return;
    try { await state.fb.Auth.signOut(state.fb.auth); }
    catch { toast('Не удалось выйти'); }
  });
}

/* ---------- Запуск ---------- */

function init() {
  bindUI();

  if (FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey) {
    initCloud().catch(err => {
      console.error(err);
      toast('Firebase недоступен, работаем в локальном режиме');
      state.mode = 'local';
      state.items = lsRead();
      render();
    });
  } else {
    state.items = lsRead();
    render();
  }

  window.addEventListener('storage', e => {
    if (state.mode !== 'local' || e.key !== LS_ITEMS) return;
    state.items = lsRead();
    render();
  });

  const httpsLike = location.protocol === 'https:'
    || ['localhost', '127.0.0.1'].includes(location.hostname);
  if ('serviceWorker' in navigator && httpsLike) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();
