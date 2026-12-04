// Edge error pages: live "trying again in Ns" countdown, then reload. Reload re-requests the page that failed
// (the browser URL is the original one), so a recovered upstream just works. These are real error responses, so
// auto-retry is right here; it never navigates anywhere but the same URL, and "Stop retrying" cancels it.
(function () {
  var body = document.body;
  var total = parseInt(body.getAttribute('data-retry') || '0', 10);
  var out = document.getElementById('countdown');
  var announce = document.getElementById('announce');
  var stop = document.getElementById('stop');
  var path = document.getElementById('ref');
  if (path) path.textContent = new Date().toISOString() + ' ' + location.pathname;
  function reload() { location.reload(); }
  var btn = document.getElementById('retry');
  if (btn) btn.addEventListener('click', reload);
  window.addEventListener('online', function () { if (body.getAttribute('data-key') === 'offline') reload(); });
  if (!total || !out) return;
  var left = total;
  var timer = 0;
  // Announced once to screen readers; the per-second text is aria-hidden.
  if (announce) announce.textContent = 'Casper will try again automatically in ' + total + ' seconds.';
  function tick() {
    out.textContent = left > 0 ? 'Trying again in ' + left + 's\u2026' : 'Trying again\u2026';
    if (left-- <= 0) return reload();
    timer = setTimeout(tick, 1000);
  }
  if (stop) stop.addEventListener('click', function () {
    clearTimeout(timer);
    out.textContent = 'Automatic retry stopped.';
    if (announce) announce.textContent = 'Automatic retry stopped.';
    stop.hidden = true;
  });
  tick();
})();
