/**
 * run-keeper.js — a run whose job page died goes on with the next job (31 Dec 2026).
 *
 * Max, 31 Dec: "after a while of application it just crashes". Batch 521: 31 of 50 jobs, then silence
 * on job 32; the server wrote "paused: inactive" six minutes later. Reproduced by crashing the job tab:
 * OptimHire's background writes "Could not establish connection to content script" and returns, and
 * every timer that skips a stuck job lives IN the page that has just died, so the run sat there for good.
 * (The second tab has had a watch of its own in the background since 30 Dec, two-tabs.js.)
 *
 * This watch lives in the background, with an alarm that wakes the worker if it sleeps:
 *   crashed / unloaded page             reported and skipped at once, the tab is used again
 *   page that answers nothing for 60 s  the same, in a new tab (a frozen page does not open the next address)
 *   job that could not be opened        skipped after 20 s
 *   job with no result far past the page's own limit (3 min, Workday 8): skipped
 *   worker restarted between two jobs   the next job is fetched
 * The job is reported as skipped, never as applied, and never tried a second time: whether it went
 * out just before the crash cannot be known. Your Pause, Stop and Off, and a "review" batch waiting
 * for you, are left alone. What happened is kept in ohRunKeeper (last 40), with the page's memory.
 */
/* global chrome */
self.__ohRunKeeper = function (io) {
  'use strict';
  var EVERY = 10000, HUNG = 60000, UNOPENED = 20000, CAP = 330000, CAP_WD = 660000, AGAIN = 60000, PING = 15000;
  var BOOT = String(Date.now()) + Math.random(), SES = chrome.storage.session, KEY = 'ohKeeper', busy = false;
  function wait(ms, v) { return new Promise(function (r) { setTimeout(function () { r(v); }, ms); }); }
  function sget() { return new Promise(function (r) { try { SES.get([KEY], function (d) { void chrome.runtime.lastError; r((d && d[KEY]) || {}); }); } catch (_) { r({}); } }); }
  function sset(v) { return new Promise(function (r) { var o = {}; o[KEY] = v; try { SES.set(o, function () { void chrome.runtime.lastError; r(); }); } catch (_) { r(); } }); }
  function tabGet(id) { return new Promise(function (r) { try { chrome.tabs.get(id, function (t) { r(chrome.runtime.lastError ? null : t); }); } catch (_) { r(null); } }); }
  /* true: the page answered, or said nobody is listening — either way it is alive. */
  function alive(id) {
    return Promise.race([
      new Promise(function (r) { try { chrome.scripting.executeScript({ target: { tabId: id }, func: function () { return performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0; } }, function (x) { void chrome.runtime.lastError; r({ mb: (x && x[0] && x[0].result) || 0 }); }); } catch (_) { r({ mb: 0 }); } }),
      wait(PING, null)
    ]);
  }
  function note(e) {
    try { chrome.storage.local.get(['ohRunKeeper'], function (d) { chrome.storage.local.set({ ohRunKeeper: ((d && d.ohRunKeeper) || []).concat(e).slice(-40) }); }); } catch (_) {}
    try { console.info('[OH-Keeper] ' + JSON.stringify(e)); } catch (_) {}
  }
  function freshTab(side, old) {
    return new Promise(function (r) {
      chrome.tabs.create({ url: 'about:blank', active: !!(old && old.active), windowId: old && old.windowId, index: old ? old.index + 1 : undefined }, function (t) { void chrome.runtime.lastError; r(t || null); });
    }).then(function (t) {
      if (!t) return null;
      return side.moveTo(t.id).then(function () { if (old) chrome.tabs.remove(old.id, function () { void chrome.runtime.lastError; }); return t; });
    });
  }
  /* Only a run that sends by itself: one that waits for your own Submit is never hurried. */
  function mayCap(d) { return d.autoApplyBatch && d.autoApplyBatch.batch_id ? d.autoApplyBatch.mode === 'fast' : String((d.candidateDetails || {}).is_copilot_automatic_apply_to_job) === '1'; }
  function look(side, w) {
    return side.store.get(['isAutoProcessStartJob', 'isAutoApplyPaused', 'autoApplyState', 'autoApplyBatch', 'candidateDetails']).then(function (d) {
      var st = d.autoApplyState || {}, ad = st.applicationDetails || null, now = Date.now();
      if (!d.isAutoProcessStartJob || d.isAutoApplyPaused || io.off() || st.applicationState === 'no-jobs' || st.applicationState === 'paused') return null;
      var job = ad ? String(ad.application_id || ad.copilot_job_id || '?') : '';
      if (!w || w.job !== job) w = { job: job, since: now, boot: BOOT, tries: 0, last: 0, hung: 0, gone: 0 };
      return tabGet(side.tab()).then(function (t) {
        if (!t) return w;                                    // closed by you: OptimHire's own Stop
        if (!job) {
          if (w.boot !== BOOT && now - Math.max(w.since, w.last) > 30000) { w.boot = BOOT; w.last = now; note({ ts: now, tab: side.name, why: 'worker restarted between two jobs' }); side.send({ action: 'AUTO_APPLY_SKIP', skipReason: 'restart', stopStatus: true }); }
          return w;
        }
        var crashed = t.status === 'unloaded';
        return (crashed ? Promise.resolve(undefined) : alive(t.id)).then(function (a) {
          now = Date.now();
          if (a) { w.hung = 0; w.gone = 0; if (a.mb) w.mb = a.mb; }
          else if (crashed) w.gone = w.gone || now;
          else w.hung = w.hung || now - PING;
          var url = String(t.url || ''), wd = /myworkday(jobs|site)?\.com/i.test(url + ' ' + ((ad.source || {}).apply_now_url || '')), age = now - w.since, why = '';
          /* While OptimHire is still opening the job (up to 45 s) it is left to finish: two jobs opened at once would answer each other's form. */
          var opened = st.applicationState === 'error' || age > 50000;
          if (w.gone && opened && now - w.gone >= 8000) why = 'the page crashed';
          else if (w.hung && now - w.hung >= HUNG) why = 'the page stopped responding';
          else if (st.applicationState === 'error' && /could not (load page|establish connection)|no job url/i.test(st.statusMessage || '')) { w.err = w.err || now; if (now - w.err >= UNOPENED) why = 'the page did not open'; }
          else { w.err = 0; if (age > (wd ? CAP_WD : CAP) && mayCap(d)) why = 'no result after ' + Math.round(age / 60000) + ' min'; }
          if (!why || now - w.last < AGAIN || w.tries >= 6) return w;
          w.tries++; w.last = now;
          note({ ts: now, tab: side.name, job: job, title: (ad.source || {}).job_title || '', why: why, mb: w.mb || 0, min: Math.round(age / 6000) / 10, tries: w.tries, url: url.slice(0, 160) });
          /* A flag left up by the dead page would hold the next job. */
          return side.store.set({ isSuccessProcessing: false, isErrorProcessing: false })
            .then(function () { return w.tries > 1 || /responding/.test(why) ? freshTab(side, t) : null; /* a frozen page also holds the next address */ })
            .then(function () { side.send({ action: 'AUTO_APPLY_SKIP', skipReason: 'auto_skip', status: '4', status_message: 'Skipped automatically: ' + why, applicationDetails: ad }); w.gone = w.hung = w.err = 0; return w; });
        });
      });
    }).catch(function () { return w; });
  }
  function round() {
    if (busy) return; busy = true;
    var end = function () { busy = false; };
    Promise.race([io.ready.then(sget).then(function (all) {
      return Promise.all(io.sides().map(function (s) { return look(s, all[s.name]).then(function (w) { return [s.name, w]; }); })).then(function (r) {
        var o = {}, any = false; r.forEach(function (x) { if (x[1]) { o[x[0]] = x[1]; any = true; } });
        return (any || Object.keys(all).length) ? sset(o) : null;
      });
    }), wait(60000)]).then(end, end);
  }
  setInterval(round, EVERY);
  try {
    chrome.alarms.onAlarm.addListener(function (a) { if (a && a.name === 'ohRunKeeper') round(); });
    var alarm = function (on) { if (on) chrome.alarms.create('ohRunKeeper', { periodInMinutes: 0.5 }); else chrome.alarms.clear('ohRunKeeper'); };
    chrome.storage.onChanged.addListener(function (c, area) { if (area === 'local' && c.isAutoProcessStartJob) alarm(!!c.isAutoProcessStartJob.newValue || io.laneOn()); });
    io.ready.then(function () { return io.sides(); }).then(function () { chrome.storage.local.get(['isAutoProcessStartJob'], function (d) { if ((d && d.isAutoProcessStartJob) || io.laneOn()) alarm(true); }); });
  } catch (_) {}
};
