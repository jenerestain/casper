// Edge error pages: live "trying again in Ns" countdown, then reload. Reload re-requests the page that failed
// (the browser URL is the original one), so a recovered upstream just works.
(function () {
  var body = document.body;
  var total = parseInt(body.getAttribute('data-retry') || '0', 10);
  var out = document.getElementById('countdown');
  var path = document.getElementById('ref');
  if (path) path.textContent = new Date().toISOString() + ' ' + location.pathname;
  function reload() { location.reload(); }
  var btn = document.getElementById('retry');
  if (btn) btn.addEventListener('click', reload);
  window.addEventListener('online', function () { if (body.getAttribute('data-key') === 'offline') reload(); });
  if (!total || !out) return;
  var left = total;
  function tick() {
    out.textContent = left > 0 ? 'Trying again in ' + left + 's…' : 'Trying again…';
    if (left-- <= 0) return reload();
    setTimeout(tick, 1000);
  }
  tick();
})();
