/**
 * hidden-tab.js — a job tab nobody is looking at works at the pace of one you watch (30 Dec 2026).
 *
 * With LinkedIn in one tab and ATS sites in another, one of the two is always in the background.
 * There Chrome runs a page's timers once a second, after a while once a minute, and draws no
 * frames, so requestAnimationFrame never comes. OptimHire's filler waits with all three.
 * While a job runs in this tab and the tab is hidden (optimhire-patch.js OH_CLOCK says so and
 * lends its unslowed clock), the extension's own waits run on that clock. In a visible tab, and
 * in tabs without a job, the browser's own timers are used, unchanged. Only the extension's
 * script world is touched: the site keeps its own timers.
 * In the second tab the filler is also not told that the tab is hidden: on Paylocity it waited,
 * without end, for the tab to be looked at.
 */
(function (g) {
  'use strict';
  if (g.__ohHidden || typeof document === 'undefined' || !/^https?:$/.test(location.protocol) || g.top !== g.self) return;
  var N = { setTimeout: g.setTimeout.bind(g), clearTimeout: g.clearTimeout.bind(g), setInterval: g.setInterval.bind(g), clearInterval: g.clearInterval.bind(g),
    raf: g.requestAnimationFrame.bind(g), caf: g.cancelAnimationFrame.bind(g) };
  var hid = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden'), vis = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  function hidden() { try { return !!hid.get.call(document); } catch (_) { return false; } }
  var clock = null, pumping = false, next = 1000000000, late = new Map(), loops = new Map();
  /* clock: { after(ms, fn) → id, cancel(id), on() } — on(): a job runs here and the clock is not slowed */
  function use() { return !!(clock && hidden() && clock.on()); }
  function viaClock(ms, fn) { var n = next++; late.set(n, clock.after(ms, function () { late.delete(n); fn(); })); return n; }
  function drop(n) { if (!late.has(n)) return false; clock.cancel(late.get(n)); late.delete(n); return true; }

  g.setTimeout = function (fn, ms) {
    if (typeof fn !== 'function' || !use()) return N.setTimeout.apply(null, arguments);
    var a = Array.prototype.slice.call(arguments, 2);
    return viaClock(ms, function () { fn.apply(g, a); });
  };
  g.clearTimeout = function (n) { if (!drop(n)) N.clearTimeout(n); };
  g.requestAnimationFrame = function (fn) {
    if (use()) return viaClock(30, function () { fn(performance.now()); });
    /* Asked for while the tab was still in front, then hidden: the frame would not come either. */
    var done = false, id = N.raf(function (t) { if (!done) { done = true; waiting.delete(id); fn(t); } });
    waiting.set(id, function () { if (!done) { done = true; N.caf(id); fn(performance.now()); } });
    return id;
  };
  var waiting = new Map();
  g.cancelAnimationFrame = function (n) { waiting.delete(n); if (!drop(n)) N.caf(n); };
  g.setInterval = function (fn, ms) {
    if (typeof fn !== 'function') return N.setInterval.apply(null, arguments);
    var a = Array.prototype.slice.call(arguments, 2), rec = { ms: Math.max(50, Number(ms) || 0), last: Date.now() };
    rec.run = function () { rec.last = Date.now(); fn.apply(g, a); };
    var id = N.setInterval(rec.run, ms);
    loops.set(id, rec);
    return id;
  };
  g.clearInterval = function (n) { loops.delete(n); N.clearInterval(n); };

  /* Repeating checks, kept at their own pace while the tab is hidden. */
  function pump() {
    if (pumping || !use()) return;
    pumping = true;
    clock.after(250, function () {
      pumping = false;
      if (!use()) return;
      var now = Date.now();
      Array.from(waiting.keys()).forEach(function (id) { var f = waiting.get(id); waiting.delete(id); try { f(); } catch (_) {} });
      Array.from(loops.entries()).forEach(function (e) { if (loops.has(e[0]) && now - e[1].last >= e[1].ms) { try { e[1].run(); } catch (_) {} } });
      pump();
    });
  }
  document.addEventListener('visibilitychange', pump, true);

  function shown(real, asIf) { return { configurable: true, enumerable: true, get: function () { return g.__ohSecondTab === true ? asIf : real.get.call(document); } }; }
  try { Object.defineProperty(document, 'hidden', shown(hid, false)); Object.defineProperty(document, 'visibilityState', shown(vis, 'visible')); } catch (_) {}

  g.__ohHidden = { native: N, hidden: hidden, setClock: function (c) { clock = c; pump(); }, wake: pump };
})(typeof self !== 'undefined' ? self : this);
