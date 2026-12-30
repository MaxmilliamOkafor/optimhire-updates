/**
 * lane-storage.js — two runs side by side: LinkedIn in one tab, ATS sites in another.
 *
 * OptimHire keeps ONE run in chrome.storage.local (which job, which tab, paused or not…), and
 * every page script reads it there. The second tab (static/background/two-tabs.js) has its own
 * copy of those keys, stored as "L2:<key>". This file is where the two are kept apart:
 *   - in the second tab (its page, its frames and OptimHire's own pop-ups in it) every read,
 *     write and change of a run key goes to that tab's copy. Settings, answers, your profile
 *     and the sign-in are shared by both tabs as before;
 *   - in the side panel, messages from the second tab are not shown as if they came from the first;
 *   - everywhere else nothing is changed.
 * The service worker uses the same mapping (self.__ohLaneArea).
 */
(function (g) {
  'use strict';
  if (g.__ohLaneArea) return;
  var PRE = 'L2:', STATE = 'ohLane2';
  var KEYS = {};
  ('isAutoProcessStartJob isManuallyStartJob isAutoApplyPaused autoApplyState autoApplyBatch autoApplyStateUpdate appliedCount batchStartedAt ' +
   'copilotTabId isSingleManualApplication submittedApplicationId pageAutofillApplicationId returnPageUrl preferredJobsite ' +
   'isSuccessProcessing isErrorProcessing complexFormInProgress complexFormData manualApplicationDetail manualComplexInstructions ' +
   'manualApplyState isManualSubmit isManualAppliedCount pageQuestions matching_score active_copilot_job_id applicationDetails ' +
   'waitingForSubmissionResult submissionApplicationId submissionApplicationStatus submissionJobId submissionTimestamp ' +
   'updatedResume coverLetterInstruction coverLetterQuestion opneResumeModel opneManulResumeModel isMyApplication ' +
   'csvActiveJobId csvActiveTabId ohJobQueueActive ohJobQueueCurrentId ohJobQueueAdvanceReq ' +
   'ohJobTab ohAutoApplyEngaged ohAutoApplyEngagedTs ohAutoPressTs ohPanelActivityTs ohJobActivity ohStoppedTs ohPageAutofillTs')
    .split(' ').forEach(function (k) { KEYS[k] = 1; });
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function to(k) { return own(KEYS, k) ? PRE + k : k; }
  function toKeys(q) {
    if (typeof q === 'string') return to(q);
    if (Array.isArray(q)) return q.map(to);
    if (q && typeof q === 'object') { var o = {}; Object.keys(q).forEach(function (k) { o[to(k)] = q[k]; }); return o; }
    return q;
  }
  function from(d) {
    var o = {};
    Object.keys(d || {}).forEach(function (k) {
      if (k.indexOf(PRE) === 0) o[k.slice(PRE.length)] = d[k];
      else if (!own(KEYS, k)) o[k] = d[k];
    });
    return o;
  }
  /* An area like chrome.storage.local, seen from the second tab. `real` has promise get/set/remove. */
  function laneArea(real) {
    function done(p, cb) { if (typeof cb === 'function') { p.then(function (v) { cb(v); }, function () { cb(); }); return undefined; } return p; }
    return {
      get: function (q, cb) { if (typeof q === 'function') { cb = q; q = null; } return done(real.get(toKeys(q)).then(from), cb); },
      set: function (o, cb) { return done(real.set(toKeys(o)), cb); },
      remove: function (q, cb) { return done(real.remove(toKeys(q)), cb); }
    };
  }
  g.__ohLaneArea = laneArea;
  g.__ohLaneChanges = from;                       // storage changes, as the second tab should see them
  g.__ohLaneKeys = { pre: PRE, state: STATE, run: Object.keys(KEYS) };

  if (typeof document === 'undefined') return;    // the service worker takes only the functions
  var st = g.chrome && chrome.storage, area = st && st.local, rt = g.chrome && chrome.runtime;
  if (!area || !rt || !rt.id) return;

  /* Side panel: the second tab reports to the service worker only. */
  if (/^chrome-extension:$/.test(location.protocol) && /\/sidepanel\.html$/.test(location.pathname)) {
    var laneTab = null;
    area.get(STATE, function (d) { var l = d && d[STATE]; laneTab = l && l.on ? l.tab : null; });
    st.onChanged.addListener(function (c, a) { if (a === 'local' && c[STATE]) { var l = c[STATE].newValue; laneTab = l && l.on ? l.tab : null; } });
    var ev = rt.onMessage, add = ev.addListener.bind(ev), rem = ev.removeListener.bind(ev), wrapped = new Map();
    ev.addListener = function (fn) {
      if (typeof fn !== 'function') return add(fn);
      var w = function (msg, sender) {
        if (laneTab != null && sender && sender.tab && sender.tab.id === laneTab && !(msg && msg.type === 'IS_PANEL_OPEN')) return false;
        return fn.apply(this, arguments);
      };
      wrapped.set(fn, w);
      return add(w);
    };
    ev.removeListener = function (fn) { var w = wrapped.get(fn); wrapped.delete(fn); return rem(w || fn); };
    return;
  }

  /* Pages: is this the second tab? Known after one storage read when no second run is on. */
  var real = { get: area.get.bind(area), set: area.set.bind(area), remove: area.remove.bind(area) };
  var lane = null, view = laneArea(real);
  function whoami(n) {
    return new Promise(function (res) {
      try { rt.sendMessage({ type: 'OH_WHOAMI' }, function (r) { void rt.lastError; res(r && typeof r.tabId === 'number' ? r.tabId : null); }); }
      catch (_) { res(null); }
    }).then(function (id) {
      if (id != null || n <= 0) return id;
      return new Promise(function (r) { setTimeout(r, 300); }).then(function () { return whoami(n - 1); });
    });
  }
  var known = real.get(STATE).then(function (d) {
    var l = d && d[STATE];
    if (!l || !l.on || l.tab == null) return false;
    return whoami(4).then(function (id) { return id === l.tab; });
  }).catch(function () { return false; }).then(function (v) { lane = v; g.__ohSecondTab = v; return v; });

  ['get', 'set', 'remove'].forEach(function (k) {
    area[k] = function (q, cb) {
      if (lane === false) return arguments.length > 1 ? real[k](q, cb) : arguments.length ? real[k](q) : real[k]();
      if (k === 'get' && typeof q === 'function') { cb = q; q = null; }
      var p = known.then(function (v) { return v ? view[k](q) : k === 'get' && q == null ? real.get(null) : real[k](q); });
      if (typeof cb === 'function') { p.then(function (d) { cb(d); }, function () { cb(k === 'get' ? {} : undefined); }); return undefined; }
      return p;
    };
  });
  var oc = st.onChanged, ocAdd = oc.addListener.bind(oc), ocRem = oc.removeListener.bind(oc), seen = new Map();
  oc.addListener = function (fn) {
    if (typeof fn !== 'function') return ocAdd(fn);
    var w = function (c, a) {
      if (lane === false || a !== 'local') return fn(c, a);
      if (lane === true) { var m = from(c); if (Object.keys(m).length) fn(m, a); return undefined; }
      known.then(function (v) { var m = v ? from(c) : c; if (Object.keys(m).length) fn(m, a); });
      return undefined;
    };
    seen.set(fn, w);
    return ocAdd(w);
  };
  oc.removeListener = function (fn) { var w = seen.get(fn); seen.delete(fn); return ocRem(w || fn); };
})(typeof self !== 'undefined' ? self : this);
