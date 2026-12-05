(function () {
  var fontLink = document.getElementById('pf-google-fonts');
  if (fontLink) {
    fontLink.media = 'all';
  }

  var bootShown = false;
  function showBootFallback(reason) {
    if (bootShown || window.__PF_APP_MOUNTED__) return;
    var root = document.getElementById('root');
    if (!root || root.children.length > 0) return;
    bootShown = true;

    var outer = document.createElement('div');
    outer.style.cssText =
      'min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#F7F8FA;font-family:system-ui,-apple-system,sans-serif;color:#111827;';

    var card = document.createElement('div');
    card.style.cssText =
      'max-width:440px;width:100%;background:#FFFFFF;border:1px solid #E4E7EC;border-radius:12px;padding:24px;';

    var heading = document.createElement('h1');
    heading.style.cssText = 'margin:0 0 8px;font-size:18px;font-weight:700;';
    heading.textContent = 'PressDocumentFit could not finish loading';

    var body = document.createElement('p');
    body.style.cssText = 'margin:0 0 16px;font-size:13px;line-height:1.5;color:#4B5563;';
    body.textContent = reason ? String(reason) : 'A script module failed to load cleanly.';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.style.cssText =
      'background:#1D4ED8;color:#FFFFFF;border:none;border-radius:8px;padding:9px 16px;font-size:13px;font-weight:600;cursor:pointer;';
    btn.textContent = 'Reload Workspace';
    btn.addEventListener('click', function () {
      window.location.reload();
    });

    card.appendChild(heading);
    card.appendChild(body);
    card.appendChild(btn);
    outer.appendChild(card);
    root.replaceChildren(outer);
  }

  window.addEventListener('error', function (e) {
    if (!window.__PF_APP_MOUNTED__) {
      showBootFallback(e && (e.message || (e.error && e.error.message)));
    }
  });

  window.addEventListener('unhandledrejection', function (e) {
    if (!window.__PF_APP_MOUNTED__) {
      var msg = e && e.reason ? (e.reason.message || String(e.reason)) : '';
      showBootFallback(msg);
    }
  });

  window.setTimeout(function () {
    if (!window.__PF_APP_MOUNTED__) {
      showBootFallback('The workspace module took too long to initialize. Reload to retry.');
    }
  }, 8000);
})();
