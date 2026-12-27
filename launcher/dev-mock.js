// Off-TV stand-in for the parts of window.tizen that app.js uses. index.html loads it only when
// window.tizen is missing, and scripts/build.sh leaves it out of the .wgt.
// Open index.html?selftest to run the scripted check; the result lands in document.title.
(function () {
  function icon(color, letter) {
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160">' +
      '<rect width="160" height="160" rx="32" fill="' + color + '"/><text x="80" y="108" font-size="80" font-family="Arial" ' +
      'font-weight="bold" fill="#fff" text-anchor="middle">' + letter + '</text></svg>');
  }
  var list = [['Netflix', '#e50914'], ['YouTube', '#ff0033'], ['Prime Video', '#00a8e1'], ['Disney+', '#113ccf'],
    ['Spotify', '#1db954'], ['Plex', '#e5a00d'], ['Apple TV', '#555'], ['Twitch', '#9146ff'], ['Internet', '#4285f4'],
    ['Gallery', '#ff7043'], ['SmartThings', '#15bfff'], ['Samsung TV Plus', '#1428a0'], ['Ambient Mode', '#777'], ['Max', '#002be7']]
    .map(function (a, i) { return { id: 'mock.app' + i, name: a[0], iconPath: icon(a[1], a[0].charAt(0)), show: true }; });
  list.push({ id: 'mock.settings', name: 'Settings', iconPath: '', show: false },
    { id: 'mock.helper', name: 'Helper', iconPath: '', show: false },
    { id: 'CYTVTIZEN1.CleanHome', name: 'CleanHome', iconPath: '', show: true });

  window.__log = [];
  window.tizen = {
    application: {
      getCurrentApplication: function () { return { appInfo: { id: 'CYTVTIZEN1.CleanHome' } }; },
      getAppsInfo: function (ok) { setTimeout(function () { ok(list); }, 0); },
      launch: function (id) { window.__log.push('launch ' + id); }
    },
    systeminfo: {
      getPropertyValue: function (p, ok) {
        ok({ connected: [{ type: 'HDMI', number: 1, name: 'HDMI 1' }, { type: 'HDMI', number: 2, name: 'PlayStation' }] });
      }
    },
    tvwindow: {
      setSource: function (s, ok) { window.__log.push('source ' + s.name); ok(s, 'MAIN'); },
      show: function (ok) { window.__log.push('tv show'); ok([]); },
      hide: function (ok) { window.__log.push('tv hide'); ok(); }
    },
    tvinputdevice: { registerKey: function () {} }
  };

  if (location.search.indexOf('selftest') < 0) return;
  try { localStorage.removeItem('cleanhome'); } catch (e) {}

  var KEY = { L: 'ArrowLeft', R: 'ArrowRight', U: 'ArrowUp', D: 'ArrowDown', OK: 'Enter', BACK: 'Escape', RED: 'F1' };
  function press(k, holdMs) {
    return function (next) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: KEY[k] }));
      setTimeout(function () { document.dispatchEvent(new KeyboardEvent('keyup', { key: KEY[k] })); next(); }, holdMs || 10);
    };
  }
  function check(name, fn) {
    return function (next) {
      if (!fn()) throw new Error(name + ' | focus=' + focusKey + ' mode=' + mode + ' log=' + window.__log.join(';'));
      next();
    };
  }
  function last() { return window.__log[window.__log.length - 1]; }
  function dockNames() { return dockApps().map(function (a) { return a.name; }).join(','); }

  var steps = [
    check('dock defaults to themed apps', function () { return dockNames() === 'Netflix,YouTube,Prime Video,Disney+'; }),
    check('hidden and self apps excluded', function () { return !byId('mock.helper') && !byId('CYTVTIZEN1.CleanHome'); }),
    check('settings button found by name', function () { return settingsAppId === 'mock.settings'; }),
    check('starts on first dock app', function () { return focusKey === 'app:mock.app0'; }),
    press('R'), press('OK'),
    check('OK launches focused app', function () { return last() === 'launch mock.app1'; }),
    press('D'), press('OK'),
    check('down reaches grid', function () { return /^launch /.test(last()) && last() !== 'launch mock.app1' && pos().r === 2; }),
    press('U'), press('U'), press('L'), press('L'),
    check('up reaches top bar', function () { return focusKey === 'btn:inputs'; }),
    press('OK'), press('D'), press('OK'),
    check('input shown full screen', function () { return mode === 'tv' && window.__log.slice(-2).join(';') === 'source PlayStation;tv show'; }),
    press('BACK'),
    check('back leaves the input', function () { return mode === 'home' && last() === 'tv hide'; }),
    press('D'), press('L'), press('L'), press('L'), press('OK', 800),
    check('long press opens app menu', function () { return mode === 'menu' && menu.title === 'Netflix'; }),
    press('D'), press('OK'),
    check('remove from dock', function () { return dockNames() === 'YouTube,Prime Video,Disney+' && mode === 'home'; }),
    check('removed app lands in grid', function () { return focusKey === 'app:mock.app0' && pos().r >= 2; }),
    press('U'), press('L'), press('L'), press('L'),
    press('RED'), press('D'), press('D'), press('OK'), press('R'), press('OK'),
    check('move within dock', function () { return dockNames() === 'Prime Video,YouTube,Disney+'; }),
    press('U'), press('R'), press('R'), press('OK'), press('OK'), press('OK'),
    check('apps per row cycles', function () { return S.cols === 4 && rows[2].length === 4; }),
    press('BACK'),
    check('layout persisted', function () { return JSON.parse(localStorage.getItem('cleanhome')).cols === 4; })
  ];

  window.addEventListener('load', function () {
    var i = 0;
    function next() {
      if (i >= steps.length) { document.title = 'SELFTEST PASS (' + steps.length + ' steps)'; return; }
      try { steps[i++](function () { setTimeout(next, 20); }); }
      catch (e) { document.title = 'SELFTEST FAIL: ' + e.message; }
    }
    setTimeout(next, 200);
  });
})();
