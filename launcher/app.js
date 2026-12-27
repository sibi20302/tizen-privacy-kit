'use strict';
// CleanHome: a clean home screen for Samsung Tizen TVs (2018+, Tizen 4 / Chromium 56).
// Keep to that engine: no ?. or ??, no object spread, no padStart, no flex gap, no CSS grid.

// Edit these before packaging to theme the launcher.
var THEME = {
  dockNames: ['Netflix', 'YouTube', 'Prime Video', 'Disney+'], // default dock, matched by name prefix
  dockMax: 6,
  cols: 6,
  bg: '#0b0c10',
  accent: '#7c8cff'
};

var STORE = 'cleanhome';
var LONG_PRESS_MS = 600;
var S = load();          // persisted: dock, order, hidden, cols, anim
var apps = [];           // launchable apps: {id, name, icon}
var settingsAppId = null;
var sources = [];        // connected video sources from VIDEOSOURCE
var rows = [];           // focusable elements, row by row
var focusKey = null;
var mode = 'home';       // home | menu | move | tv
var menu = null;         // {title, build, items, i}
var moving = null;       // id of the app being moved
var colors = {};
var enterDown = false, longFired = false, longTimer = null;

function $(id) { return document.getElementById(id); }

function load() {
  var d = { dock: null, order: [], hidden: [], cols: THEME.cols, anim: true };
  try { var s = JSON.parse(localStorage.getItem(STORE)); if (s) Object.assign(d, s); } catch (e) {}
  return d;
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {} }

function byId(id) { for (var i = 0; i < apps.length; i++) if (apps[i].id === id) return apps[i]; return null; }
function iconUrl(p) { return !p ? '' : p.charAt(0) === '/' ? 'file://' + p : p; }

function toast(msg) {
  var t = $('toast');
  t.textContent = msg;
  t.className = 'on';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(function () { t.className = ''; }, 2500);
}

// ---- data ----

function refreshApps(done) {
  var self = tizen.application.getCurrentApplication().appInfo.id;
  tizen.application.getAppsInfo(function (list) {
    apps = [];
    settingsAppId = null;
    list.forEach(function (a) {
      // ponytail: Settings found by name only; Samsung's app id differs by year, the remote's own button always works
      if (!settingsAppId && /^settings$/i.test(a.name)) settingsAppId = a.id;
      if (a.show && a.id !== self) apps.push({ id: a.id, name: a.name, icon: iconUrl(a.iconPath) });
    });
    if (!S.dock) S.dock = defaultDock();
    save();
    if (done) done();
  }, function (e) { toast('Could not list apps: ' + e.message); });
}

function defaultDock() {
  var dock = [];
  THEME.dockNames.forEach(function (n) {
    var a = apps.filter(function (x) { return x.name.toLowerCase().indexOf(n.toLowerCase()) === 0; })[0];
    if (a) dock.push(a.id);
  });
  return dock;
}

function refreshSources() {
  var got = function (v) { sources = v.connected || []; render(); };
  try { tizen.systeminfo.getPropertyValue('VIDEOSOURCE', got, function () {}); } catch (e) {} // no inputs: button stays hidden
}

function dockApps() { return S.dock.map(byId).filter(Boolean); }

function gridApps() {
  var rank = function (a) { var i = S.order.indexOf(a.id); return i < 0 ? 1e6 : i; };
  return apps.filter(function (a) { return S.dock.indexOf(a.id) < 0 && S.hidden.indexOf(a.id) < 0; })
    .sort(function (a, b) { return rank(a) - rank(b) || a.name.localeCompare(b.name); });
}

// ---- rendering ----

function el(tag, cls, key, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (key) e.setAttribute('data-key', key);
  if (text) e.textContent = text;
  return e;
}

function tile(a, width) {
  var t = el('div', 'tile' + (a.id === moving ? ' moving' : ''), 'app:' + a.id);
  if (width) { t.style.width = width + 'px'; t.style.height = Math.round(width * 0.62) + 'px'; }
  var img = el('img');
  img.onerror = function () { img.parentNode.replaceChild(el('div', 'letter', null, a.name.charAt(0)), img); };
  if (a.icon) img.src = a.icon; else setTimeout(img.onerror, 0);
  t.appendChild(img);
  t.appendChild(el('div', 'label', null, a.name));
  return t;
}

function render() {
  if (!S.dock) return; // app list not loaded yet; refreshApps renders when it lands
  document.body.className = [mode === 'menu' ? 'menu' : '', mode === 'tv' ? 'tv' : '', S.anim ? '' : 'noanim'].join(' ');
  var bar = $('bar'), dock = $('dock'), grid = $('grid');
  bar.innerHTML = dock.innerHTML = grid.innerHTML = '';
  if (sources.length) bar.appendChild(el('div', 'btn', 'btn:inputs', 'Inputs'));
  if (settingsAppId) bar.appendChild(el('div', 'btn', 'btn:settings', 'Settings'));
  bar.appendChild(el('div', 'btn', 'btn:launcher', 'Launcher'));

  rows = [[].slice.call(bar.children), []];
  dockApps().forEach(function (a) { var t = tile(a); dock.appendChild(t); rows[1].push(t); });

  var g = gridApps(), w = Math.floor((1920 - 168) / S.cols) - 24;
  $('gridhead').style.display = g.length ? '' : 'none';
  g.forEach(function (a, i) {
    var t = tile(a, w);
    grid.appendChild(t);
    if (i % S.cols === 0) rows.push([]);
    rows[rows.length - 1].push(t);
  });
  rows = rows.filter(function (r) { return r.length; });

  var f = focusKey && document.querySelector('[data-key="' + focusKey.replace(/"/g, '\\"') + '"]');
  focus(f || rows[Math.min(1, rows.length - 1)][0]);
  if (mode === 'menu') renderMenu();
}

function focus(e) {
  var old = document.querySelector('#page .focused');
  if (old) old.classList.remove('focused');
  e.classList.add('focused');
  focusKey = e.getAttribute('data-key');
  var p = pos();
  var a = focusKey.indexOf('app:') === 0 && byId(focusKey.slice(4));
  $('title').textContent = a ? a.name : '';
  if (a) glowFor(a, function (c) { if (focusKey === 'app:' + a.id) document.documentElement.style.setProperty('--glow', c); });
  // Scroll the page so grid rows stay on screen; top bar and dock keep the page at rest.
  var y = p.r < 2 ? 0 : Math.max(0, e.offsetTop - 380);
  $('page').style.transform = 'translateY(' + -y + 'px)';
}

function pos() {
  for (var r = 0; r < rows.length; r++) {
    var c = rows[r].map(function (e) { return e.getAttribute('data-key'); }).indexOf(focusKey);
    if (c >= 0) return { r: r, c: c };
  }
  return { r: 0, c: 0 };
}

function hashColor(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return 'hsl(' + h + ', 60%, 35%)';
}

// Glow colour = saturation-weighted average of the icon, so a white-on-red icon reads as red.
function glowFor(a, cb) {
  if (colors[a.id]) return cb(colors[a.id]);
  var done = function (c) { cb(colors[a.id] = c); };
  if (!a.icon) return done(hashColor(a.id));
  var img = new Image();
  img.onload = function () {
    try {
      var c = document.createElement('canvas');
      c.width = c.height = 16;
      var x = c.getContext('2d');
      x.drawImage(img, 0, 0, 16, 16);
      var d = x.getImageData(0, 0, 16, 16).data, r = 0, g = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 128) continue;
        var w = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) + 1;
        r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
      }
      if (n) return done('rgb(' + [r / n | 0, g / n | 0, b / n | 0].join(',') + ')');
    } catch (e) {} // tainted canvas on some firmware: fall through to a stable per-app colour
    done(hashColor(a.id));
  };
  img.onerror = function () { done(hashColor(a.id)); };
  img.src = a.icon;
}

// ---- menus ----

function openMenu(title, build) {
  menu = { title: title, build: build, items: build(), i: 0 };
  mode = 'menu';
  render();
}

function renderMenu() {
  var m = $('menu');
  m.innerHTML = '';
  m.appendChild(el('h2', null, null, menu.title));
  menu.items.forEach(function (it, i) { m.appendChild(el('div', 'item' + (i === menu.i ? ' focused' : ''), null, it.label)); });
}

function closeMenu() { menu = null; mode = 'home'; save(); render(); }

function launcherMenu() {
  openMenu('Launcher', function () {
    var items = [
      { label: 'Apps per row: ' + S.cols, run: function () { S.cols = S.cols >= 7 ? 4 : S.cols + 1; return true; } },
      { label: 'Animations: ' + (S.anim ? 'On' : 'Off'), run: function () { S.anim = !S.anim; return true; } },
      { label: 'Refresh app list', run: function () { refreshApps(render); refreshSources(); } },
      { label: 'Reset layout', run: function () { S.dock = defaultDock(); S.order = []; S.hidden = []; } }
    ];
    if (S.hidden.length) items.splice(2, 0, { label: 'Show hidden apps (' + S.hidden.length + ')', run: function () { S.hidden = []; } });
    return items;
  });
}

function appMenu(id) {
  var a = byId(id);
  if (!a) return;
  openMenu(a.name, function () {
    var inDock = S.dock.indexOf(id) >= 0, items = [{ label: 'Open', run: function () { launch(id); } }];
    if (inDock) items.push({ label: 'Remove from dock', run: function () { S.dock.splice(S.dock.indexOf(id), 1); } });
    else if (S.dock.length < THEME.dockMax) items.push({ label: 'Add to dock', run: function () { S.dock.push(id); } });
    items.push({ label: 'Move', run: function () { moving = id; mode = 'move'; } });
    if (!inDock) items.push({ label: 'Hide from home', run: function () { S.hidden.push(id); focusKey = null; } });
    return items;
  });
}

function inputsMenu() {
  openMenu('Inputs', function () {
    return sources.map(function (s) {
      return { label: s.name || (s.type + ' ' + s.number), run: function () { showSource(s); } };
    });
  });
}

function runMenuItem() {
  var it = menu.items[menu.i];
  if (it.run()) { menu.items = menu.build(); render(); return; }
  if (mode === 'menu') closeMenu();
  else { menu = null; save(); render(); } // the item switched mode (move, tv)
}

// ---- actions ----

function launch(id) {
  tizen.application.launch(id, null, function (e) { toast('Could not open: ' + e.message); });
}

function fail(e) { mode = 'home'; render(); toast('Input failed: ' + e.message); }

// The source is shown in the app's own full-screen TV window, not a system-wide source switch; Back returns here.
function showSource(s) {
  tizen.tvwindow.setSource(s, function () {
    tizen.tvwindow.show(function () { mode = 'tv'; render(); }, fail, ['0px', '0px', '100%', '100%'], 'MAIN', 'FRONT');
  }, fail, 'MAIN');
}

function hideSource() {
  tizen.tvwindow.hide(function () {}, function () {}, 'MAIN');
  mode = 'home';
  render();
}

function activate() {
  if (focusKey.indexOf('app:') === 0) return launch(focusKey.slice(4));
  if (focusKey === 'btn:inputs') return inputsMenu();
  if (focusKey === 'btn:settings') return launch(settingsAppId);
  if (focusKey === 'btn:launcher') return launcherMenu();
}

function nav(dx, dy) {
  var p = pos(), row = rows[p.r];
  if (dx) return focus(row[Math.max(0, Math.min(row.length - 1, p.c + dx))]);
  var next = rows[p.r + dy];
  if (!next) return;
  // Pick the tile in the next row whose centre is closest horizontally.
  var cx = function (e) { var b = e.getBoundingClientRect(); return b.left + b.width / 2; };
  var x = cx(row[p.c]);
  focus(next.reduce(function (best, e) { return Math.abs(cx(e) - x) < Math.abs(cx(best) - x) ? e : best; }));
}

function moveBy(step) {
  var inDock = S.dock.indexOf(moving) >= 0;
  var list = inDock ? S.dock : gridApps().map(function (a) { return a.id; });
  var i = list.indexOf(moving), j = Math.max(0, Math.min(list.length - 1, i + step));
  list.splice(i, 1);
  list.splice(j, 0, moving);
  if (!inDock) S.order = list;
  render();
}

// ---- keys ----

var KEYS = { 37: 'L', 38: 'U', 39: 'R', 40: 'D', 13: 'OK', 10009: 'BACK', 27: 'BACK', 8: 'BACK', 403: 'RED' };
var KEY_NAMES = { ArrowLeft: 'L', ArrowUp: 'U', ArrowRight: 'R', ArrowDown: 'D', Enter: 'OK', Escape: 'BACK',
  Backspace: 'BACK', XF86Back: 'BACK', ColorF0Red: 'RED', F1: 'RED' };
function keyOf(e) { return KEYS[e.keyCode] || KEY_NAMES[e.key]; }

function onKey(k) {
  if (mode === 'tv') { if (k === 'BACK') hideSource(); return; }
  if (mode === 'menu') {
    if (k === 'U' || k === 'D') { menu.i = (menu.i + (k === 'D' ? 1 : -1) + menu.items.length) % menu.items.length; renderMenu(); }
    else if (k === 'OK') runMenuItem();
    else if (k === 'BACK') closeMenu();
    return;
  }
  if (mode === 'move') {
    var cols = S.dock.indexOf(moving) >= 0 ? 0 : S.cols;
    if (k === 'L' || k === 'R') moveBy(k === 'R' ? 1 : -1);
    else if ((k === 'U' || k === 'D') && cols) moveBy(k === 'D' ? cols : -cols);
    else if (k === 'OK' || k === 'BACK') { moving = null; mode = 'home'; save(); render(); }
    return;
  }
  if (k === 'L') nav(-1, 0);
  else if (k === 'R') nav(1, 0);
  else if (k === 'U') nav(0, -1);
  else if (k === 'D') nav(0, 1);
  else if (k === 'OK') activate();
  else if (k === 'RED' && focusKey.indexOf('app:') === 0) appMenu(focusKey.slice(4));
  // BACK on the home screen does nothing: this app is the home screen.
}

// OK fires on release so a held OK can open the app menu instead.
document.addEventListener('keydown', function (e) {
  var k = keyOf(e);
  if (!k) return;
  e.preventDefault();
  if (k !== 'OK') return onKey(k);
  if (enterDown) return; // key repeat while held
  enterDown = true;
  longFired = false;
  if (mode === 'home' && focusKey.indexOf('app:') === 0) {
    longTimer = setTimeout(function () { longFired = true; appMenu(focusKey.slice(4)); }, LONG_PRESS_MS);
  }
});
document.addEventListener('keyup', function (e) {
  if (keyOf(e) !== 'OK') return;
  e.preventDefault();
  clearTimeout(longTimer);
  if (enterDown && !longFired) onKey('OK');
  enterDown = false;
});

// ---- clock ----

function tick() {
  var d = new Date(), h = d.getHours();
  $('greet').textContent = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  $('time').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}

// ---- start ----

(function start() {
  document.documentElement.style.zoom = window.innerWidth / 1920;
  document.documentElement.style.setProperty('--bg', THEME.bg);
  document.documentElement.style.setProperty('--accent', THEME.accent);
  try { tizen.tvinputdevice.registerKey('ColorF0Red'); } catch (e) {}
  tick();
  setInterval(tick, 15000);
  refreshApps(render);
  refreshSources();
  // Apps installed or removed while we were in the background show up when we come back.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && mode !== 'tv') { refreshApps(render); refreshSources(); }
  });
})();
