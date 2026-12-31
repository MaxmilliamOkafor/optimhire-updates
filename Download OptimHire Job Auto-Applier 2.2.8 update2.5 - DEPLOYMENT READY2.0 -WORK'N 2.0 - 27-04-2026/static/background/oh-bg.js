/**
 * oh-bg.js — service-worker entry point. Loads OptimHire's background
 * (index.js — unchanged but for the pauses in 8) after narrowing two things in it that kept the
 * WHOLE BROWSER busy, all the time, whether or not anything was running:
 *
 * 1. A network hook on EVERY request in every tab.
 *    webRequest.onBeforeRequest({urls:['<all_urls>']}, ['requestBody'])
 *    fires for every image, script, ad and API call the browser makes,
 *    has Chrome copy each request body across to the extension, and does
 *    a storage read per request — only to act when the request comes from
 *    the job tab while a form's "success" API call is awaited. It now only
 *    listens to the job tab (copilotTabId), only while a run is live, and
 *    only to page/API request types, with no request bodies. Idle: no hook
 *    at all.
 *
 * 2. A permanent keep-alive lifeline.
 *    Every 60s it re-injected a script into a tab (the first normal web
 *    tab it found — often the one you were using) to hold a port open, so
 *    the service worker never slept and the hook above ran forever. The
 *    lifeline is kept while a run is live, and only in the job tab; when
 *    idle the service worker is allowed to sleep like any other extension.
 *
 * 3. The toolbar badge shows how many jobs are LEFT in the queue while a
 *    run is going — OptimHire's own run (summary kept by the side panel in
 *    ohRunStats) or our CSV Job Queue — with the full breakdown on hover,
 *    and clears when nothing is running. Done here so it stays correct
 *    even when the side panel is closed.
 *
 * 4. Ranked: quickest company ATS first, Reed last. OptimHire's server hands
 *    out ONE job per request (GET /candidate/{id}/application), optionally
 *    filtered by ?jobsite=<key> (its liveATS list). With ohPreferAts on
 *    (default), each "next job" request asks the one-page company ATS sites
 *    (Greenhouse, Lever, Ashby, Workable…), then the ATS sites that need an
 *    account (Workday, Paylocity), then the job boards, and only then the
 *    normal mixed queue — which is where Reed comes from; the best-ranked
 *    site with a job wins. A site with no jobs is left out for 15 minutes,
 *    so only the few sites with jobs are asked. A jobsite the user chose in
 *    OptimHire's own settings is left alone.
 *    Runs driven from the optimhire.com job-apply page ask for a specific
 *    job (?job_id=); during a run, a reed.co.uk / job-board job asked for
 *    that way is held back in favour of a waiting ATS job (not skipped —
 *    it stays in OptimHire's queue for later).
 *
 * 6. OptimHire's own auto-submit, back on. 2.9.0 overwrites
 *    is_copilot_automatic_apply_to_job with "0" every time it saves your
 *    profile, so its engine filled each form and then STOPPED at "Review and
 *    submit the form" — and did not move on after a success either. That
 *    stored flag decides whether OptimHire submits the form itself (with
 *    its per-site knowledge of each ATS) and goes to the next job. It is
 *    kept at "1" while automation is ON (master switch).
 *
 * 7. Workday sign-in before OptimHire's login check (see 7 below).
 *
 * 8. Shorter fixed pauses between jobs — edited in index.js itself (the
 *    only edits there): after a submission 3 s → 0.4 s, after an error 5 s →
 *    0.6 s, "Loading next job" 2 s → 0.3 s, job closed 2 s → 0.5 s, around
 *    fetching the next job 1 s → 0.25 s, and the settle after a job page
 *    loads 2 s (5 s on redirecting sites) → 1 s (2.5 s). Search index.js
 *    for "setTimeout(e,400)" etc. to re-apply after an OptimHire update.
 *    (2.10.0 waits 4 s after a closed job on the error path: now 0.5 s, others 0.4 s.)
 *
 * 9. Workday jobs go to the Workday engine (assets/wd-engine.js, built from
 *    workday-engine/): OptimHire's FILL_COMPLEX_FORM for a Workday tab is
 *    handed to it as oh:wd:start; it signs in, uploads the CV, fills every
 *    step, submits and reports back like OptimHire's own filler. If it
 *    doesn't answer within 8 s the message goes to OptimHire's filler as
 *    before. ohWdEngineOff: true in storage turns it off.
 *    9b. Only with ohWdEngineForms: false in storage: the engine does just Apply,
 *    the sign-in and the account, and on the first application page (CV, My Information…) it says OH_WD_HANDOFF and
 *    the job goes to OptimHire's original Workday filler — the FILL_COMPLEX_FORM
 *    OptimHire sent, or the page's "Autofill Application" press, given to it
 *    as it came. That tab's job is OptimHire's from then on (30 min).
 *    By default the engine fills every page itself, to Submit.
 *
 * 10. Verification codes from the Gmail you are signed in to (opt-in:
 *    ohGmailCodes, Queue Manager → Workday sign-in). Oracle's "Confirm Your
 *    Identity" (and Workday / others) email a code; a content script asks
 *    OH_MAIL_FIND_CODE and this reads Gmail's own unread-inbox feed
 *    (mail.google.com/mail/feed/atom — what Gmail notifiers read): only mail
 *    from the last 15 minutes, newer than the code screen, that reads like a
 *    verification email. Read-only; nothing is stored. Ported from the
 *    Jobright build (ua-mailbox.js).
 *    10b. The same feed gives the Workday engine the links in Workday's
 *    emails: a password reset for an account made before with another
 *    password (or locked) — the link is opened in a background tab and your
 *    Workday password set there — and "verify your email".
 *
 * 11. (Removed: other extensions are never switched off — this extension
 *    no longer has the "management" permission that could do it.)
 *
 * 12. The CSV Job Queue is run from here (queue-runner.js): closing the Queue
 *    Manager no longer slows a run down to one job at a time.
 *
 * Wiring: manifest.json background.service_worker points here. On an
 * OptimHire update, copy the new index.js in and keep this entry point.
 * Same directory as index.js on purpose, so nothing that resolves paths
 * relative to the worker script changes.
 */
/* global importScripts */   // service-worker global

/* 9b. Shared by the FILL_COMPLEX_FORM hand-over (below) and the page button (15): what each
   Workday tab was given, and which tabs' jobs went back to OptimHire after the sign-in. */
var HANDOFF_TTL_MS = 30 * 60 * 1000;
function handoffState() {
  return self.__ohWdHandoff || (self.__ohWdHandoff = { fills: {}, presses: {}, done: {}, send: null, ohListeners: [] });
}
function jobIdOf(msg) {
  var ad = msg && msg.applicationDetails;
  return ad ? String(ad.application_id || ad.copilot_job_id || '') : '';
}
/** This tab's job went to OptimHire's filler after the sign-in (the same job, not a newer one). */
function handedOff(tabId, msg) {
  var d = handoffState().done[tabId];
  if (!d || Date.now() - d.at > HANDOFF_TTL_MS) return false;
  var id = jobIdOf(msg);
  return !id || !d.jobId || id === d.jobId;
}
/* Kept in session storage too: a service worker put to sleep during a long sign-in forgets it. */
function saveHandoff() {
  var h = handoffState();
  try { chrome.storage.session.set({ ohWdHandoff: { fills: h.fills, presses: h.presses, done: h.done } }); } catch (_) {}
}
function loadHandoff() {
  var h = handoffState();
  return new Promise(function (resolve) {
    try {
      chrome.storage.session.get('ohWdHandoff', function (d) {
        void chrome.runtime.lastError;
        var s = d && d.ohWdHandoff;
        if (s) ['fills', 'presses', 'done'].forEach(function (k) {
          Object.keys(s[k] || {}).forEach(function (t) { if (!h[k][t]) h[k][t] = s[k][t]; });
        });
        resolve(h);
      });
    } catch (_) { resolve(h); }
  });
}
loadHandoff();

(function () {
  'use strict';
  var KEYS = ['copilotTabId', 'isAutoProcessStartJob', 'isManuallyStartJob', 'autoApplyState',
              'ohRunStats', 'ohJobQueueActive', 'ohJobQueue', 'ohAutomationDisabled', 'ohPreferAts',
              'ohAutoApplyEngaged', 'ohAutoApplyEngagedTs', 'ohAutoPressTs', 'preferredJobsite', 'ohWdEngineOff', 'ohTailorCv'];
  var state = { tab: null, live: false, loaded: false };
  var ohSuccessWatch = null;      // OptimHire's handler, once it registers it
  var registered = null;          // { fn, tab } currently registered with Chrome
  var TYPES = ['main_frame', 'sub_frame', 'xmlhttprequest', 'ping', 'other'];

  function isLive(d) {
    var st = d && d.autoApplyState;
    return !!(d && (d.isAutoProcessStartJob || d.isManuallyStartJob || (st && st.isActive === true)));
  }

  var wr = chrome.webRequest && chrome.webRequest.onBeforeRequest;
  var origAdd = wr && wr.addListener.bind(wr);
  var origRemove = wr && wr.removeListener.bind(wr);

  /* (Re)register the success hook for the current job tab, or drop it. */
  function syncHook() {
    if (!wr || !ohSuccessWatch) return;
    var want = state.live && state.tab != null ? state.tab : null;
    if (registered && registered.tab === want) return;
    if (registered) { try { origRemove(registered.fn); } catch (_) {} registered = null; }
    if (want == null) return;
    var cb = ohSuccessWatch;
    var fn = function (details) { return cb(details); };
    try {
      origAdd(fn, { urls: ['<all_urls>'], tabId: want, types: TYPES });
      registered = { fn: fn, tab: want };
    } catch (_) {}
  }

  if (wr) {
    wr.addListener = function (cb, filter, extra) {
      try {
        var urls = filter && filter.urls;
        if (typeof cb === 'function' && Array.isArray(urls) && urls.indexOf('<all_urls>') !== -1 &&
            filter.tabId == null && !filter.types) {
          ohSuccessWatch = cb;       // held; registered per job tab by syncHook()
          if (state.loaded) syncHook();
          return;
        }
      } catch (_) {}
      return origAdd.apply(null, arguments);
    };
  }

  /* Keep-alive lifeline: only into the job tab, only while a run is live. */
  var sc = chrome.scripting;
  if (sc && sc.executeScript) {
    var origExec = sc.executeScript.bind(sc);
    sc.executeScript = function (injection, cb) {
      try {
        var f = injection && injection.func;
        if (typeof f === 'function' && /keepAlive/.test(String(f))) {
          var tabId = injection.target && injection.target.tabId;
          if (!(state.live && state.tab != null && tabId === state.tab)) {
            /* "Could not connect here" — OptimHire moves on to the next tab,
               then waits for a tab update, and the worker may sleep. */
            var res = [{ result: false }];
            if (typeof cb === 'function') { setTimeout(function () { cb(res); }, 0); return undefined; }
            return Promise.resolve(res);
          }
        }
      } catch (_) {}
      return origExec.apply(null, arguments);
    };
  }

  /* ── Toolbar badge: jobs left in the queue ── */
  var _badge = null;
  var DEFAULT_TITLE = (function () {
    try { var a = chrome.runtime.getManifest().action; return (a && a.default_title) || 'OptimHire Job Auto-Applier'; }
    catch (_) { return 'OptimHire Job Auto-Applier'; }
  })();
  function short(n) { return n >= 10000 ? Math.floor(n / 1000) + 'k' : String(n); }
  function paintBadge(d) {
    if (!chrome.action) return;
    var text = '', title = DEFAULT_TITLE;
    var rs = d.ohRunStats && d.ohRunStats.summary;
    if (d.ohAutomationDisabled === true) {
      /* Autofill is off (18): nothing runs, and the icon says so. */
      text = 'OFF';
      title = 'Autofill is OFF — nothing fills, clicks or pops up.\nTurn it on: the bar at the top of the side panel, right-click this icon, or Alt+Shift+O.';
    } else if (d.ohJobQueueActive && Array.isArray(d.ohJobQueue)) {
      var left = 0, applied = 0, failed = 0;
      d.ohJobQueue.forEach(function (j) {
        if (!j) return;
        if (j.status === 'pending' || j.status === 'running') left++;
        else if (j.status === 'applied') applied++;
        else if (j.status === 'failed') failed++;
      });
      text = short(left);
      title = 'Job Queue: ' + left + ' left · ' + applied + ' applied · ' + failed + ' failed';
    } else if (isLive(d) && rs) {
      text = rs.left != null ? short(rs.left) : short(rs.position || 0);
      title = 'OptimHire queue: job ' + (rs.position || 0) + (rs.total ? ' of ' + rs.total : '') +
              (rs.left != null ? ' · ' + rs.left + ' left' : '') + '\n' +
              rs.submitted + ' submitted · ' + rs.skipped + ' skipped · ' + rs.closed + ' closed' +
              (rs.error ? ' · ' + rs.error + ' errors' : '');
    }
    var sig = text + '|' + title;
    if (sig === _badge) return;
    _badge = sig;
    try {
      chrome.action.setBadgeBackgroundColor({ color: d.ohAutomationDisabled === true ? '#dc2626' : '#6366f1' });
      chrome.action.setBadgeText({ text: text });
      chrome.action.setTitle({ title: title });
    } catch (_) {}
  }

  function apply(d) {
    try { paintBadge(d); } catch (_) {}
    var wasLive = state.live, wasTab = state.tab;
    state.tab = d.copilotTabId == null ? null : d.copilotTabId;
    state.live = isLive(d);
    state.loaded = true;
    syncHook();
    /* A run just started (or moved tabs): open the lifeline in the job tab
       straight away rather than waiting for the next tab update. */
    if (state.live && state.tab != null && (!wasLive || wasTab !== state.tab) && sc && origExec) {
      origExec({ target: { tabId: state.tab }, func: function () {
        try { chrome.runtime.connect({ name: 'keepAlive' }); return true; } catch (e) { return false; }
      } }).catch(function () {});
    }
  }

  /* ── ATS jobs first, Reed last ── */
  /* Your order (asked for 30-10): Greenhouse, Workable, SmartRecruiters, Workday, Oracle, iCIMS,
     then Lever, Ashby, BambooHR, Jobvite, Teamtailor, Recruitee, Breezy, JazzHR, SuccessFactors,
     the other ATS; then company career sites; then job boards; Reed last. The jobsite keys are
     the ones OptimHire's server knows, in that order. Same order as self.ohJobRank (CSV queue). */
  var ATS_SITES = ['greenhouse', 'workable', 'smartrecruiters', 'workday', 'lever', 'ashby', 'bamboohr', 'jobvite',
                   'recruitee', 'breezyhr', 'jazzhr', 'rippling', 'comeet', 'freshteam', 'manatal', 'recooty', 'gohire', 'paylocity'];
  var BOARD_SITES = ['linkedin', 'indeed', 'dice', 'ziprecruiter', 'adzuna', 'ziprecruiterpaid', 'adzunapaid'];
  var JOB_TIERS = [['ATS', ATS_SITES], ['job boards', BOARD_SITES]];
  var ATS_TIERS = JOB_TIERS.slice(0, 1);
  /* The same order for any job link (the CSV queue, queue-runner.js): lower = sooner. */
  var RANK_RES = [
    [/greenhouse\.io|grnh\.se/, 0], [/workable/, 1], [/smartrecruiters/, 2], [/myworkdayjobs|myworkdaysite|myworkday\.com|workdayjobs|\.workday\.com/, 3],
    [/oraclecloud|careers\.oracle\.com/, 4], [/icims/, 5], [/lever\.co/, 6], [/ashbyhq/, 7], [/bamboohr/, 8], [/jobvite/, 9], [/teamtailor/, 10], [/recruitee/, 11],
    [/breezy\.hr/, 12], [/jazzhr|resumatorapi|applytojob/, 13], [/successfactors|sapsf/, 14], [/pinpointhq/, 15], [/rippling/, 16],
    [/comeet/, 17], [/personio/, 18], [/freshteam|manatal|careers-page\.com|recooty|gohire|forhyre|homerun|dover|jobs\.gem\.com|join\.com|factorialhr|softgarden|heyrecruit|careers\.hibob|hr-manager|jobylon|teamdash|traffit|people-jobs|revolutpeople|isolvedhire|talemetry|zohorecruit/, 19],
    [/taleo/, 20], [/paylocity|ultipro|ukg\.com|adp\.com|avature|bullhorn|dayforcehcm|brassring/, 21]];
  /* Job boards and recruitment sites: where OptimHire found a job, not the employer's own form.
     After every ATS and company career site; Reed after all of them. Matched on the host + '.'. */
  var BOARD_HOST_RE = new RegExp('(^|\\.)(' + [
    'linkedin', 'indeed', 'glassdoor', 'ziprecruiter', 'adzuna', 'dice', 'monster', 'totaljobs', 'cwjobs', 'jobsite', 'cv-library',
    'caterer', 'milkround', 'efinancialcareers', 'efinancial', 'irishjobs', 'jobs\\.ie', 'nijobs', 'recruitireland', 'jobs\\.ac\\.uk',
    'simplyhired', 'careerbuilder', 'jooble', 'careerjet', 'jora', 'talent\\.com', 'neuvoo', 'lensa', 'snagajob', 'theladders', 'ladders',
    'hired', 'wellfound', 'angel\\.co', 'otta', 'welcometothejungle', 'builtin[a-z]*', 'stepstone', 'xing', 'seek', 'jobstreet', 'naukri',
    'foundit', 'bayt', 'gulftalent', 'workinstartups', 'jobserve', 'technojobs', 'jobs\\.theguardian', 'guardianjobs', 'charityjob',
    'escapethecity', 'idealist', 'remoteok', 'weworkremotely', 'remotive', 'flexjobs', 'himalayas', 'jobgether', 'jobleads', 'jobright',
    'hiring\\.cafe', 'getwork', 'joblist', 'clearancejobs', 'usajobs', 'civilservicejobs', 'findajob', 'jobs\\.nhs', 'hays', 'michaelpage',
    'pagepersonnel', 'roberthalf', 'randstad', 'adecco', 'reed', 'jobteaser', 'gradcracker', 'targetjobs', 'prospects', 'jobindex',
    'infojobs', 'computrabajo', 'catho', 'bumeran', 'apec', 'welcometothejungle', 'jobat', 'jobs\\.ch', 'karriere\\.at', 'pracuj',
    'jobrapido', 'trovit', 'mitula', 'ziprecruiterpaid', 'dailyremote', 'workingnomads', 'nodesk', 'jobbank', 'workopolis', 'eluta',
  ].join('|') + ')\\.', 'i');
  var BOARD_NAME_RE = /\b(linkedin|indeed|ziprecruiter|adzuna|dice|glassdoor|monster|totaljobs|cwjobs|jobsite|cv-?library|e-?financial ?careers|efc|irishjobs|jobs\.ie|stepstone|careerjet|jooble|simplyhired|careerbuilder|talent\.com|seek|naukri|wellfound|otta|welcome to the jungle|built ?in|hays|michael page|robert half|randstad|adecco|guardian jobs|jobserve|hired)\b/i;
  var RANK_BOARDS = [[/(^|\.)linkedin\./, 40], [/(^|\.)indeed\./, 41], [/(^|\.)dice\./, 42], [/(^|\.)ziprecruiter\./, 43], [/(^|\.)adzuna\./, 44],
    [BOARD_HOST_RE, 45]];
  self.ohJobRank = function (url) {
    var host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch (_) { return 30; }
    if (/(^|\.)reed\.co\.uk$/.test(host)) return 99;
    if (/(^|\.)efinancialcareers\.[a-z.]+$/.test(host)) return 100;   // your order: Reed, then eFinancialCareers last
    var i;
    for (i = 0; i < RANK_BOARDS.length; i++) if (RANK_BOARDS[i][0].test(host + '.')) return RANK_BOARDS[i][1];
    for (i = 0; i < RANK_RES.length; i++) if (RANK_RES[i][0].test(String(url).toLowerCase())) return RANK_RES[i][1];
    return 30;                                                   // a company's own career site
  };
  var EMPTY_TTL_MS = 15 * 60 * 1000;
  var _emptyUntil = {};
  var _tierSig = '';
  var NEXT_JOB_RE = /\/candidate\/[^/?#]+\/application(?:[?#]|$)/;
  var REED_HOST_RE = /(^|\.)reed\.co\.uk$/i;
  var ATS_HOST_RE = /softgarden|heyrecruit|careers\.hibob|hr-manager|jobylon|teamdash|traffit|people-jobs|revolutpeople|isolvedhire|talemetry|careers-page\.com|zohorecruit|greenhouse|lever\.co|myworkdayjobs|workday|ashbyhq|smartrecruiters|workable|bamboohr|breezy|jazzhr|resumatorapi|jobvite|recruitee|rippling|comeet|paylocity|manatal|freshteam|recooty|gohire|icims|taleo|oraclecloud|careers\.oracle\.com|successfactors|ultipro|teamtailor|pinpointhq|avature/i;
  var _fetch = self.fetch.bind(self);
  self.__ohRawFetch = _fetch;          // two-tabs.js asks for a job by its id
  /* 30 Dec 2026: the server stopped honouring ?jobsite= (asked for Greenhouse, it sent LinkedIn), and
     every such question prepares one more job there. Seen once, it is not asked that way for 6 h. */
  var _siteFilterDeadUntil = 0;

  function noteTier(tier, site, heldBack) {
    var sig = tier + '|' + (site || '') + '|' + (heldBack || '');
    if (sig === _tierSig) return;
    _tierSig = sig;
    try { chrome.storage.local.set({ ohQueueTier: { tier: tier, site: site || '', heldBack: heldBack || '', ts: Date.now() } }); } catch (_) {}
  }
  function withSite(url, site) {
    var i = url.indexOf('#'), base = i >= 0 ? url.slice(0, i) : url;
    return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'jobsite=' + encodeURIComponent(site);
  }
  /* The job inside an OptimHire reply (ok, status != 0, data.data), or null. */
  function jobOf(res) {
    if (!res || !res.ok) return Promise.resolve(null);
    return res.clone().json().then(function (b) {
      var j = b && b.status !== 0 && b.data;
      return j && (j.source || j.copilot_job_id) ? j : null;
    }, function () { return null; });
  }
  /* reed | board | ats | other (a company's own career site) */
  function jobKind(j) {
    var src = (j && j.source) || {};
    var host = '';
    try { host = new URL(src.apply_now_url || src.job_url || '').hostname.toLowerCase(); } catch (_) {}
    var ai = j && j.additional_info && !Array.isArray(j.additional_info) ? j.additional_info : {};
    var names = [j && j.ats_name, ai.source_name, src.source_name, src.job_board].filter(Boolean).join(' ');
    /* Where you APPLY decides, before where OptimHire found the job: a
       Workday / Greenhouse job it found on LinkedIn has source_name
       "LinkedIn", and was taken for a job-board job — held back and
       swapped for another job, which looked like jobs skipped at random
       (seen live: a Medtronic Workday job replaced by a Lever one). */
    if (REED_HOST_RE.test(host)) return 'reed';
    if (ATS_HOST_RE.test(host)) return 'ats';
    if (BOARD_HOST_RE.test(host + '.')) return 'board';
    if (/\breed\b/i.test(names)) return 'reed';
    if (BOARD_NAME_RE.test(names)) return 'board';
    if (ATS_HOST_RE.test(names)) return 'ats';
    return 'other';
  }
  /* First job from these jobsite tiers (ATS, then boards…), skipping sites
     known to be empty and `excludeId`. Returns {res, tier, site},
     {auth:true} on a login error, or null (nothing, or out of time).

     Must be FAST: this runs while the panel shows "Loading your Job". The
     first version asked one site at a time with no time limit — up to 25
     slow requests in a row — and a run could sit on "Loading your Job"
     for minutes. Now: the site that last had jobs is asked alone first
     (1 request per job in steady state); otherwise the remaining sites are
     asked IN PARALLEL, each capped at PROBE_TIMEOUT_MS, and the whole
     search at BUDGET_MS — after which OptimHire's normal request runs. */
  var PROBE_TIMEOUT_MS = 5000;
  var BUDGET_MS = 10000;               // browsers run ~6 requests per host at once, so allow two waves
  var FAIL_TTL_MS = 5 * 60 * 1000;     // a site that timed out/errored is left alone this long
  function probe(url, init, site, handle) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var cancelled = false, timedOut = false;
    /* The pool can cancel a probe it no longer needs (a job was found) —
       that frees the connection and says nothing about the site. */
    if (handle) handle.cancel = function () { cancelled = true; try { if (ctl) ctl.abort(); } catch (_) {} };
    var timer = setTimeout(function () { timedOut = true; try { if (ctl) ctl.abort(); } catch (_) {} }, PROBE_TIMEOUT_MS);
    var opts = Object.assign({}, init || {});
    if (ctl) opts.signal = ctl.signal;
    return _fetch(withSite(url, site), opts).then(function (res) {
      if (res.status === 401 || res.status === 403) { clearTimeout(timer); return { site: site, auth: true }; }
      return jobOf(res).then(function (j) {
        clearTimeout(timer);
        /* Aborted while the body was being read: that is NOT "no jobs". */
        if (cancelled) return { site: site, cancelled: true };
        if (!j && timedOut) return { site: site, failed: true };
        return { site: site, res: j ? res : null, job: j };
      });
    }, function () { clearTimeout(timer); return cancelled ? { site: site, cancelled: true } : { site: site, failed: true }; }).then(function (r) {
      /* Learn from every answer — also ones that arrive after the search
         gave up — so the next lookup leaves out sites with nothing to give. */
      if (!r.res && !r.auth && !r.cancelled) _emptyUntil[site] = Date.now() + (r.failed ? FAIL_TTL_MS : EMPTY_TTL_MS);
      return r;
    });
  }
  /* At most `limit` requests in flight (a browser queues the rest itself,
     and a queued request's timeout would run out before it is even sent).
     Results come back per site, in the given order; stop() ends launching. */
  function probePool(sites, url, init, limit) {
    var slots = sites.map(function () { var o = {}; o.p = new Promise(function (r) { o.done = r; }); return o; });
    var next = 0, stopped = false, handles = [];
    function launch() {
      if (stopped || next >= sites.length) return;
      var i = next++;
      handles[i] = {};
      probe(url, init, sites[i], handles[i]).then(function (r) { handles[i] = null; slots[i].done(r); launch(); });
    }
    for (var k = 0; k < Math.min(limit, sites.length); k++) launch();
    return { results: slots.map(function (o) { return o.p; }),
             stop: function () { stopped = true; handles.forEach(function (h) { if (h && h.cancel) h.cancel(); }); } };
  }
  function within(p, ms) {
    return Promise.race([p, new Promise(function (r) { setTimeout(function () { r(null); }, Math.max(0, ms)); })]);
  }
  /* Rank of each jobsite key (position in JOB_TIERS), and the best-ranked site that had a job
     last time: a lookup asks only sites ranked at or above it (better ones are known empty for
     15 min, so that is ~1 request per job), and widens to the rest once it runs dry. */
  var SITE_ORDER = ATS_SITES.concat(BOARD_SITES);
  var _bestRank = null;
  function siteRank(k) { var i = SITE_ORDER.indexOf(k); return i < 0 ? 999 : i; }
  async function firstJobFrom(tiers, url, init, excludeId) {
    if (Date.now() < _siteFilterDeadUntil) return null;
    var deadline = Date.now() + BUDGET_MS;
    function take(r, tier) {
      if (!r) return 'timeout';
      if (r.auth) return { auth: true };
      if (r.cancelled) return null;
      /* An ATS jobsite's answer counts only when the job really is on an ATS or company site — a
         server that ignored the jobsite and sent its default (a Reed / board job) is no hit. */
      var wrongKind = tier === 'ATS' && r.job && /^(reed|board)$/.test(jobKind(r.job));
      if (wrongKind) _siteFilterDeadUntil = Date.now() + 6 * 3600 * 1000;
      if (r.res && !wrongKind && !(excludeId && String((r.job && r.job.copilot_job_id) || '') === excludeId)) {
        return { res: r.res, tier: tier, site: r.site };
      }
      _emptyUntil[r.site] = Date.now() + (r.failed ? FAIL_TTL_MS : EMPTY_TTL_MS);
      return null;
    }
    async function search(limit) {
      for (var t = 0; t < tiers.length; t++) {
        var now = Date.now();
        var order = tiers[t][1].filter(function (k) { return !(_emptyUntil[k] > now) && (limit == null || siteRank(k) <= limit); });
        if (!order.length) continue;
        /* The tier's sites in parallel (6 at a time), taken in rank order: the best-ranked
           one with a job wins, so a slow site that had jobs last time never beats a quicker
           one that has jobs now. Worse-ranked lookups still running are cancelled. */
        var pool = probePool(order, url, init, 6);
        for (var i = 0; i < order.length; i++) {
          var hit = take(await within(pool.results[i], deadline - Date.now()), tiers[t][0]);
          if (hit === 'timeout') { pool.stop(); return 'timeout'; }
          if (!hit && Date.now() < _siteFilterDeadUntil) { pool.stop(); return null; }
          if (hit) { pool.stop(); if (hit.site) _bestRank = siteRank(hit.site); return hit; }
        }
      }
      return null;
    }
    var found = await search(_bestRank);
    if (found === null && _bestRank != null) { _bestRank = null; found = await search(null); }    // that site ran dry
    return found === 'timeout' ? null : found;
  }
  /* "Give me the next job": ATS first, then other boards, then the normal
     mixed queue (where Reed comes from). */
  async function nextJobAtsFirst(url, init) {
    var hit = await firstJobFrom(JOB_TIERS, url, init, '');
    if (hit && hit.res) { noteTier(hit.tier, hit.site, ''); return hit.res; }
    if (!(hit && hit.auth)) noteTier('everything else (incl. Reed)', '', '');
    return _fetch(url, init);
  }
  /* A run driven from optimhire.com (the job-apply page's Apply — which is
     what the automation presses) asks for ONE SPECIFIC job by job_id, so
     the page, not the server, picks the order and Reed kept coming first.
     While a run is going, if that job is a reed.co.uk job (or another job
     board's) and an ATS job is waiting, apply the ATS job instead. The
     Reed job is not skipped or marked — it stays in OptimHire's queue and
     comes back once the ATS jobs are done. */
  function automationDriven() {
    var now = Date.now();
    if (now - (+snap.ohAutoPressTs || 0) < 30000) return true;         // our auto-clicker just pressed Apply
    return !!snap.ohAutoApplyEngaged && now - (+snap.ohAutoApplyEngagedTs || 0) < 10 * 60 * 1000;
  }
  /* A job you picked yourself — the "Autofill Application" button OptimHire
     2.10.0 draws on a job page (START_PAGE_AUTOFILL) — is never swapped. */
  var _pageAutofillTs = 0;
  try {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (!msg) return;
      /* A page autofill is one job, not a run; Stop ends the run. Either way
         our "you pressed Start" engagement ends here — it outlived Stop by
         up to 10 minutes (the panel's heartbeat even renewed it), and in
         that time our job-apply clicker pressed Apply on whatever job the
         page showed: Stop, or a page autofill passing through "Loading your
         Job", restarted the whole queue. */
      var stop = msg.type === 'AUTO_APPLY_STOP' || msg.type === 'STOP_ALL_PROCESSES' || msg.type === 'MANUAL_APPLY_STOP';
      var page = msg.action === 'START_PAGE_AUTOFILL';
      if (!stop && !page) return;
      var now = Date.now();
      if (page) _pageAutofillTs = now;
      try {
        chrome.storage.local.set(Object.assign({ ohAutoApplyEngaged: false, ohAutoApplyEngagedTs: 0 },
          page ? { ohPageAutofillTs: now } : { ohStoppedTs: now }));
      } catch (_) {}
    });
  } catch (_) {}
  async function heldBackSwap(url, init) {
    var res = await _fetch(url, init);
    if (!automationDriven() || snap.preferredJobsite) return res;
    if (Date.now() - _pageAutofillTs < 60000) return res;
    var j = await jobOf(res);
    if (!j) return res;
    var kind = jobKind(j);
    if (kind !== 'reed' && kind !== 'board') return res;
    var base = url.replace(/[?#].*$/, '');
    var tiers = kind === 'reed' ? JOB_TIERS : ATS_TIERS;
    var hit = await firstJobFrom(tiers, base, init, String(j.copilot_job_id || ''));
    if (hit && hit.res) {
      noteTier(hit.tier, hit.site, kind);
      try { console.info('[OH-BG] held back a ' + kind + ' job (' + ((j.source && j.source.job_title) || j.copilot_job_id) + ') — applying a ' + hit.tier + ' job from ' + hit.site + ' first'); } catch (_) {}
      return hit.res;
    }
    noteTier(kind === 'reed' ? 'Reed (no ATS or other jobs waiting)' : 'job boards (no ATS jobs waiting)', '', '');
    return res;
  }
  self.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (method === 'GET' && NEXT_JOB_RE.test(url) && snap.ohPreferAts !== false && snap.ohAutomationDisabled !== true) {
        /* A batch is the list of jobs you ticked on optimhire.com, in your order: never swapped. */
        if (/[?&]batch_id=/.test(url)) return _fetch(url, init);
        if (/[?&]job_id=/.test(url)) return heldBackSwap(url, init);
        if (!/[?&]jobsite=/.test(url)) return nextJobAtsFirst(url, init);
      }
    } catch (_) {}
    return _fetch(input, init);
  };

  var snap = {};

  /* 7. Workday: sign in before OptimHire checks. Each company's Workday
     site needs its own account; OptimHire only checks whether one is
     signed in (CHECK_LOGIN_STATUS to the job tab) and otherwise shows
     "Login required" and skips — every Workday job was skipped. On a
     Workday tab our content script signs in / creates the account first
     (OH_WORKDAY_SIGN_IN), then OptimHire's own check runs as usual. */
  var WD_HOST_RE = /(^|\.)(myworkdayjobs\.com|myworkdaysite\.com|workday\.com)$/i;
  var WD_SIGN_IN_MS = 75000;
  /* 9. Hosts the Workday engine's content script runs on (manifest). */
  var WD_ENGINE_RE = /(^|\.)(myworkdayjobs|myworkdaysite|myworkday|workdayjobs)\.com$/i;
  var WD_ENGINE_ACK_MS = 8000;
  var tabsApi = chrome.tabs;
  function tabHost(tabId) {
    return new Promise(function (resolve) {
      tabsApi.get(tabId, function (t) {
        void chrome.runtime.lastError;
        var host = '';
        try { host = new URL((t && (t.url || t.pendingUrl)) || '').hostname; } catch (_) {}
        resolve(host);
      });
    });
  }
  /* 14. "Loading your Job" for ever. OptimHire opens each job with chrome.tabs.update and then
     waits — with no time limit — for that tab to report status "complete" (three such waits in
     its background). A page that never reports it (ad / tracking scripts that never finish), a
     navigation that never loads anything new, or a page that finished before OptimHire started
     listening, left the panel on "Loading your Job" for good — and Skip, which opens the next
     job the same way, went down the same road. Those waits are told the page is ready once it
     is: at once when the tab already says "complete", 6 s after the page's DOMContentLoaded, and
     at the latest 25 s after its navigation started. Only those waits (a short listener that
     removes itself on "complete") are told — nothing else sees a made-up event. */
  var LOAD_DCL_GRACE_MS = 6000, LOAD_CAP_MS = 25000, LOAD_MIN_WAIT_MS = 3000;
  (function loadWatchdog() {
    var ev = chrome.tabs && chrome.tabs.onUpdated;
    if (!ev || typeof ev.addListener !== 'function') return;
    var waiters = [];                                   // { fn, since }
    var navs = {};                                      // tabId → { start, dcl }
    var realAdd = ev.addListener.bind(ev), realRemove = ev.removeListener.bind(ev);
    function isWaiter(fn) {
      try {
        var src = Function.prototype.toString.call(fn);
        return src.length < 600 && /["']complete["']/.test(src) && /removeListener/.test(src);
      } catch (_) { return false; }
    }
    ev.addListener = function (fn) {
      if (typeof fn === 'function' && isWaiter(fn)) waiters.push({ fn: fn, since: Date.now() });
      return realAdd.apply(null, arguments);
    };
    ev.removeListener = function (fn) {
      waiters = waiters.filter(function (w) { return w.fn !== fn; });
      return realRemove.apply(null, arguments);
    };
    try {
      var wn = chrome.webNavigation;
      wn.onBeforeNavigate.addListener(function (d) { if (d.frameId === 0) navs[d.tabId] = { start: Date.now(), dcl: 0 }; });
      wn.onDOMContentLoaded.addListener(function (d) { if (d.frameId === 0) (navs[d.tabId] || (navs[d.tabId] = { start: Date.now() })).dcl = Date.now(); });
      wn.onCompleted.addListener(function (d) { if (d.frameId === 0) delete navs[d.tabId]; });
      chrome.tabs.onRemoved.addListener(function (tabId) { delete navs[tabId]; });
    } catch (_) {}
    setInterval(function () {
      var now = Date.now();
      var due = waiters.filter(function (w) { return now - w.since >= LOAD_MIN_WAIT_MS; });
      if (!due.length) return;
      chrome.tabs.query({}, function (tabs) {
        void chrome.runtime.lastError;
        (tabs || []).forEach(function (t) {
          var n = navs[t.id];
          var why = t.status === 'complete' ? 'already loaded'
                  : n && n.dcl && now - n.dcl >= LOAD_DCL_GRACE_MS ? 'page usable, never reported complete'
                  : n && now - n.start >= LOAD_CAP_MS ? 'still loading after ' + Math.round(LOAD_CAP_MS / 1000) + ' s'
                  : '';
          if (!why) return;
          due.forEach(function (w) {
            if (waiters.indexOf(w) === -1) return;          // released by a real event meanwhile
            try { w.fn(t.id, { status: 'complete' }, t); } catch (_) {}
          });
          if (t.status !== 'complete' && due.some(function (w) { return waiters.indexOf(w) === -1; })) {
            try { console.info('[OH-BG] job tab ' + t.id + ': ' + why + ' — OptimHire told to carry on'); } catch (_) {}
            delete navs[t.id];
          }
        });
      });
    }, 2000);
  })();

  /* 13. Your own CV unless "Tailor CV to each job" is on (ohTailorCv — Queue Manager / the
     panel's card). Off: before OptimHire starts a job, its "Optimize My Resume" step is set
     to skip (its own "hide for 24 h", resumeHide24Hr, kept fresh), so the CV on your profile
     is the one uploaded. On: that hide is lifted again (only if it was set here) and OptimHire
     tailors as it always did. Workday jobs keep your own CV either way (the Workday engine). */
  var _ownCvSent = new WeakSet();
  function keepOwnCv() {
    if (snap.ohTailorCv === true) return Promise.resolve();
    return new Promise(function (resolve) {
      try { chrome.storage.local.set({ resumeHide24Hr: { hideFor24hr: true, hideTimestamp: Date.now() }, ohResumeHideByUs: true }, function () { void chrome.runtime.lastError; resolve(); }); }
      catch (_) { resolve(); }
    });
  }
  try {
    chrome.storage.onChanged.addListener(function (c, area) {
      if (area !== 'local' || !c.ohTailorCv || c.ohTailorCv.newValue !== true) return;
      chrome.storage.local.get(['ohResumeHideByUs'], function (d) {
        if (d && d.ohResumeHideByUs) chrome.storage.local.remove(['resumeHide24Hr', 'ohResumeHideByUs']);
      });
    });
  } catch (_) {}

  if (tabsApi && typeof tabsApi.sendMessage === 'function') {
    var origSend = tabsApi.sendMessage.bind(tabsApi);
    var wdh = handoffState();
    wdh.send = origSend;
    tabsApi.sendMessage = function (tabId, msg) {
      var args = arguments;
      if (msg && typeof msg === 'object' && (msg.type === 'FILL_COMPLEX_FORM' || msg.type === 'MANUALLY_FORM_SUBMIT') &&
          snap.ohTailorCv !== true && typeof args[args.length - 1] !== 'function' && !_ownCvSent.has(msg)) {
        _ownCvSent.add(msg);
        var again = Array.prototype.slice.call(args);
        return keepOwnCv().then(function () { return tabsApi.sendMessage.apply(tabsApi, again); });
      }
      try {
        if (msg && msg.type === 'FILL_COMPLEX_FORM' && typeof tabId === 'number' &&
            typeof args[args.length - 1] !== 'function' && snap.ohAutomationDisabled !== true && snap.ohWdEngineOff !== true) {
          return tabHost(tabId).then(function (host) {
            if (!WD_ENGINE_RE.test(host)) return origSend.apply(null, args);
            // Signed in already and handed back: this job's application is OptimHire's.
            if (handedOff(tabId, msg)) return origSend.apply(null, args);
            var start = Object.assign({}, msg, { type: 'oh:wd:start' });
            return within(origSend(tabId, start, { frameId: 0 }).catch(function () { return null; }), WD_ENGINE_ACK_MS)
              .then(function (r) {
                if (r && r.acknowledged) {
                  try { console.info('[OH-BG] Workday job handed to the Workday engine on ' + host); } catch (_) {}
                  wdh.fills[tabId] = { msg: msg, at: Date.now() };
                  delete wdh.presses[tabId];
                  saveHandoff();
                  return { acknowledged: true };
                }
                try { console.info('[OH-BG] Workday engine did not answer on ' + host + ' — OptimHire fills it'); } catch (_) {}
                return origSend.apply(null, args);
              });
          });
        }
        if (msg && msg.type === 'CHECK_LOGIN_STATUS' && typeof tabId === 'number' &&
            typeof args[args.length - 1] !== 'function' && snap.ohAutomationDisabled !== true) {
          return new Promise(function (resolve) {
            tabsApi.get(tabId, function (t) { void chrome.runtime.lastError; resolve((t && (t.url || t.pendingUrl)) || ''); });
          }).then(function (url) {
            var host = '';
            try { host = new URL(url).hostname; } catch (_) {}
            if (!WD_HOST_RE.test(host)) return origSend.apply(null, args);
            return within(origSend(tabId, { type: 'OH_WORKDAY_SIGN_IN' }, { frameId: 0 }).catch(function () { return null; }), WD_SIGN_IN_MS)
              .then(function (r) {
                try { console.info('[OH-BG] Workday sign-in on ' + host + ': ' + JSON.stringify(r)); } catch (_) {}
                return origSend.apply(null, args);
              });
          });
        }
      } catch (_) {}
      return origSend.apply(null, args);
    };
  }

  /* 9. Reading your CV (roles, education, skills): the reader — pdf.js, 1.4 MB —
     is put into the asking tab only when a CV has to be read. */
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
      if (!msg || msg.type !== 'OH_CV_LOAD' || sender.id !== chrome.runtime.id || !sender.tab) return;
      chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] }, files: ['assets/wd-cvtext.js'] })
        .then(function () { reply({ ok: true }); }, function (e) { reply({ ok: false, error: String((e && e.message) || e) }); });
      return true;
    });
  } catch (_) {}

  /* A frame's own tab address (a form in an iframe asks which CSV job it belongs to). */
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
      if (!msg || msg.type !== 'OH_TAB_URL' || sender.id !== chrome.runtime.id) return;
      reply({ url: (sender.tab && sender.tab.url) || '' });
    });
  } catch (_) {}

  /* 9. The Workday engine fetches the CV here when the page may not (CORS). */
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
      if (!msg || msg.type !== 'OH_WD_FETCH_FILE' || sender.id !== chrome.runtime.id ||
          typeof msg.url !== 'string' || !/^https:\/\//i.test(msg.url)) return;
      fetch(msg.url).then(function (r) {
        if (!r.ok) return null;
        var mime = r.headers.get('content-type') || '';
        return r.arrayBuffer().then(function (buf) {
          var bytes = new Uint8Array(buf), bin = '';
          for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          return { base64: btoa(bin), mime: mime };
        });
      }).then(reply, function () { reply(null); });
      return true;
    });
  } catch (_) {}

  /* 10. Verification codes from the signed-in Gmail. */
  var MAIL_MAX_AGE_MS = 15 * 60000;
  var MAIL_LABELS = ['', '%5Esq_ig_i_notification'];      // the inbox, and Gmail's "Updates" tab
  var VERIFY_WORDS_RE = /verif|confirm|identity|one.?time|passcode|security code|your code|code requested|pin\b|otp\b|sign.?in code|log.?in code/i;
  var CODE_NEAR_RE = /(?:code|pin|passcode|otp)[^0-9]{0,80}?\b(\d{4,8})\b/i;
  function xmlText(x) {
    return String(x || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
  }
  function xmlTag(block, name) {
    var m = block.match(new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '>', 'i'));
    return m ? xmlText(m[1]) : '';
  }
  function parseAtom(xml) {
    var out = [], re = /<entry\b[\s\S]*?<\/entry>/gi, m;
    while ((m = re.exec(String(xml || '')))) {
      var b = m[0], author = (b.match(/<author\b[\s\S]*?<\/author>/i) || [''])[0];
      var lk = b.match(/<link\b[^>]*\bhref="([^"]+)"/i);
      out.push({ title: xmlTag(b, 'title'), summary: xmlTag(b, 'summary'),
                 issued: Date.parse(xmlTag(b, 'issued') || xmlTag(b, 'modified')) || 0,
                 from: (xmlTag(author, 'name') + ' ' + xmlTag(author, 'email')).trim(),
                 link: lk ? xmlText(lk[1]) : '' });
    }
    return out;
  }
  async function findCodeInGmail(hints) {
    var since = Number(hints.since) || 0;
    var cutoff = Math.max(Date.now() - MAIL_MAX_AGE_MS, since - 60000);
    var tokens = [];
    (hints.hosts || []).concat(hints.companies || []).forEach(function (h) {
      String(h || '').toLowerCase().split(/[^a-z0-9]+/).forEach(function (w) {
        if (w.length > 2 && !/^(www|com|net|org|jobs|careers|apply|oraclecloud|oracle|fa|ocs|myworkdayjobs|wd\d+|hcmui)$/.test(w) && tokens.indexOf(w) < 0) tokens.push(w);
      });
    });
    var found = [], signedIn = false;
    for (var u = 0; u < 4; u++) {
      for (var li = 0; li < MAIL_LABELS.length; li++) {
        var res;
        try { res = await _fetch('https://mail.google.com/mail/u/' + u + '/feed/atom/' + MAIL_LABELS[li], { credentials: 'include', cache: 'no-store' }); }
        catch (_) { continue; }
        if (!res.ok) { if (li === 0) break; continue; }
        var xml = await res.text();
        if (!/<feed\b/i.test(xml)) { if (li === 0) break; continue; }
        signedIn = true;
        parseAtom(xml).forEach(function (e) {
          if (e.issued && e.issued < cutoff) return;
          var text = e.title + ' ' + e.summary;
          if (!VERIFY_WORDS_RE.test(text)) return;
          var m = text.match(CODE_NEAR_RE) || text.match(/\b(\d{6})\b/);
          if (!m) return;
          var hay = (e.from + ' ' + text).toLowerCase();
          found.push({ code: m[1], issued: e.issued, tie: tokens.some(function (t) { return hay.indexOf(t) >= 0; }) ? 1 : 0 });
        });
      }
    }
    if (!signedIn) return { ok: false, reason: 'gmail-not-signed-in' };
    if (!found.length) return { ok: false, reason: 'no-message' };
    found.sort(function (a, b) { return (b.tie - a.tie) || (b.issued - a.issued); });
    return { ok: true, code: found[0].code, tie: !!found[0].tie };
  }
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
      if (!msg || msg.type !== 'OH_MAIL_FIND_CODE' || sender.id !== chrome.runtime.id) return;
      chrome.storage.local.get(['ohGmailCodes'], function (d) {
        if (!d || d.ohGmailCodes !== true) { reply({ ok: false, reason: 'off' }); return; }
        var hosts = Array.isArray(msg.hosts) ? msg.hosts.slice(0, 6) : [];
        if (!hosts.length && sender.tab && sender.tab.url) { try { hosts.push(new URL(sender.tab.url).hostname); } catch (_) {} }
        findCodeInGmail({ hosts: hosts, companies: (msg.companies || []).slice(0, 3), since: msg.since })
          .then(reply, function (e) { reply({ ok: false, reason: String((e && e.message) || e) }); });
      });
      return true;
    });
  } catch (_) {}

  /* 10b. Links in Workday emails, for the Workday engine: a password reset (your account at an
     employer was made before with another password, or is locked) and "verify your email". The
     email is found in the same Gmail feed (same opt-in), opened in a background tab to read its
     link, and the link is opened in another background tab: for a reset, your Workday password is
     set there. Both tabs are closed afterwards; nothing is kept. */
  var LINK_MAIL_RE = { reset: /password|reset|passwort|mot de passe|contraseña|senha|wachtwoord|hasło/i,
                       verify: /verif|activat|confirm|bestätig|vérifi|welcome|account/i };
  var LINK_HREF_RE = { reset: /reset|password|passwort|token|recover/i, verify: /verif|activat|confirm|token/i };
  var WD_LINK_RE = /myworkday(jobs|site)?\.com|workdayjobs\.com|\.workday\.com/i;
  /* Every employer's Workday shares the same domain endings: a link counts only when it names this
     employer (its subdomain, or its name in the path), and a "verify" link is never a reset link. */
  function sameEmployer(href, host) {
    var u; try { u = new URL(href); } catch (_) { return false; }
    /* The link's own host, not the words in it: the reset step types your password there. */
    if (u.protocol !== 'https:' || !/(^|\.)(myworkdayjobs|myworkdaysite|myworkday|workday)\.com$/i.test(u.hostname)) return false;
    var h = String(host || '').toLowerCase(), mine = h.split('.')[0];
    if (u.hostname.toLowerCase() === h) return true;
    if (!mine || /^(www|wd\d+|impl)$/.test(mine)) return false;
    return u.hostname.toLowerCase().split('.')[0] === mine || u.pathname.toLowerCase().split('/').indexOf(mine) >= 0;
  }
  function rightKind(kind, l) {
    var t = l.href + ' ' + l.text;
    var reset = /reset|forgot|recover/i.test(t), verify = /verif|activat/i.test(t);
    return kind === 'verify' ? !reset : reset || !verify;
  }
  function keepAlive() { try { chrome.runtime.getPlatformInfo(function () {}); } catch (_) {} }
  function sleepMs(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function gmailEntries(kind, hosts, since) {
    var tokens = [];
    (hosts || []).forEach(function (h) {
      String(h || '').toLowerCase().split(/[^a-z0-9]+/).forEach(function (w) {
        if (w.length > 2 && !/^(www|com|net|org|jobs|careers|myworkdayjobs|myworkdaysite|myworkday|workday|wd\d+)$/.test(w) && tokens.indexOf(w) < 0) tokens.push(w);
      });
    });
    var out = [], signedIn = false;
    for (var u = 0; u < 4; u++) {
      for (var li = 0; li < MAIL_LABELS.length; li++) {
        var res;
        try { res = await _fetch('https://mail.google.com/mail/u/' + u + '/feed/atom/' + MAIL_LABELS[li], { credentials: 'include', cache: 'no-store' }); }
        catch (_) { continue; }
        if (!res.ok) { if (li === 0) break; continue; }
        var xml = await res.text();
        if (!/<feed\b/i.test(xml)) { if (li === 0) break; continue; }
        signedIn = true;
        parseAtom(xml).forEach(function (e) {
          if (!e.link || (e.issued && e.issued < since - 120000)) return;
          var text = e.title + ' ' + e.summary;
          if (!LINK_MAIL_RE[kind].test(text)) return;
          var hay = (e.from + ' ' + text).toLowerCase();
          var tie = (tokens.some(function (t) { return hay.indexOf(t) >= 0; }) ? 2 : 0) + (/workday/.test(hay) ? 1 : 0);
          if (tie) out.push({ link: e.link, issued: e.issued, tie: tie });
        });
      }
    }
    out.sort(function (a, b) { return (b.tie - a.tie) || (b.issued - a.issued); });
    return { signedIn: signedIn, entries: out };
  }
  /* Open a page in a background tab, run fn there (with args), close it. */
  async function inTab(url, fn, args) {
    var tab = await chrome.tabs.create({ url: url, active: false });
    try {
      for (var i = 0; i < 60; i++) {
        var t = await chrome.tabs.get(tab.id).catch(function () { return null; });
        if (!t) return null;
        if (t.status === 'complete') break;
        await sleepMs(500);
      }
      var r = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fn, args: args || [] });
      return r && r[0] ? r[0].result : null;
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e).slice(0, 120) };
    } finally {
      try { await chrome.tabs.remove(tab.id); } catch (_) {}
    }
  }
  /* In the Gmail message tab: every link once the message has rendered. */
  function scrapeLinks() {
    return new Promise(function (resolve) {
      var n = 0;
      var t = setInterval(function () {
        var links = Array.prototype.map.call(document.querySelectorAll('a[href]'), function (a) {
          return { href: a.href, text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) };
        });
        if (links.some(function (l) { return /myworkday|workdayjobs|workday\.com/i.test(l.href); }) || ++n > 40) { clearInterval(t); resolve(links); }
      }, 500);
    });
  }
  /* On Workday's reset page: your password in both boxes, then submit. */
  function fillReset(password, email) {
    return new Promise(function (resolve) {
      var vis = function (el) { return !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'); };
      var setVal = function (el, v) {
        var d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        el.focus(); d.set.call(el, v);
        ['input', 'change', 'blur'].forEach(function (ty) { el.dispatchEvent(new Event(ty, { bubbles: true })); });
      };
      var click = function (el) {
        var f = el.parentElement && el.parentElement.querySelector('[data-automation-id="click_filter"]');
        var t = f && vis(f) ? f : el;
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (ty) { t.dispatchEvent(new MouseEvent(ty, { bubbles: true, cancelable: true, view: window })); });
      };
      var DONE_RE = /(password|passwort|mot de passe|contraseña|senha|wachtwoord|hasło)\b[^.]{0,40}\b(reset|changed|updated|geändert|zurückgesetzt|modifié|réinitialisé|cambiad|restablecid|alterad|redefinid|gewijzigd)|successfully|erfolgreich|succès|éxito|sucesso/i;
      var n = 0, sent = false;
      var tick = setInterval(function () {
        n++;
        var body = (document.body && document.body.innerText) || '';
        var pws = Array.prototype.filter.call(document.querySelectorAll('input[type="password"]'), vis);
        if (sent) {
          if (DONE_RE.test(body)) { clearInterval(tick); resolve({ ok: true }); }
          else if (n > 24) {
            var err = document.querySelector('[data-automation-id="errorMessage"],[role="alert"]');
            clearInterval(tick);
            resolve(err && err.textContent.trim() ? { ok: false, reason: err.textContent.trim().slice(0, 140) } : { ok: false, submitted: true, reason: 'no confirmation' });
          }
          return;
        }
        if (!pws.length) {
          if (n > 40) { clearInterval(tick); resolve({ ok: false, reason: /expired|invalid|no longer valid/i.test(body) ? 'the reset link has expired' : 'no reset form on the emailed link' }); }
          return;
        }
        var em = Array.prototype.find.call(document.querySelectorAll('input[type="email"],input[data-automation-id="email"]'), vis);
        if (em && !em.value && email) setVal(em, email);
        pws.forEach(function (p) { setVal(p, password); });
        var btn = Array.prototype.filter.call(document.querySelectorAll('[data-automation-id*="ubmit" i],button,[role="button"],input[type="submit"]'), vis)
          .find(function (b) { return /^(submit|reset|change|update|save|set|continue|confirm|ok)\b/i.test((b.textContent || b.value || '').trim()); });
        if (!btn) return;
        sent = true; n = 0;
        setTimeout(function () { click(btn); }, 300);
      }, 500);
    });
  }
  /* On the emailed verify link: press Verify / Activate / Continue if the page asks. */
  function pressVerify() {
    return new Promise(function (resolve) {
      var n = 0;
      var t = setInterval(function () {
        n++;
        var b = Array.prototype.find.call(document.querySelectorAll('button,[role="button"],a,input[type="submit"]'), function (x) {
          return x.getClientRects().length && /^(verify|activate|confirm|continue)\b/i.test((x.textContent || x.value || '').trim());
        });
        if (b) { b.click(); }
        if (b || n > 8) { clearInterval(t); setTimeout(function () { resolve({ ok: true }); }, 2500); }
      }, 500);
    });
  }
  async function workdayMailLink(msg) {
    var kind = msg.kind === 'verify' ? 'verify' : 'reset';
    var since = Number(msg.since) || Date.now();
    var seen = {}, start = Date.now(), signedIn = false;
    var wait = Math.max(10000, Math.min(150000, Number(msg.wait) || 150000));
    while (Date.now() - start < wait) {
      keepAlive();
      var r = await gmailEntries(kind, [msg.host], since);
      signedIn = signedIn || r.signedIn;
      if (!r.signedIn) return { ok: false, reason: 'not signed in to Gmail in this browser' };
      for (var i = 0; i < r.entries.length; i++) {
        var e = r.entries[i];
        if (seen[e.link]) continue;
        seen[e.link] = 1;
        var links = await inTab(e.link, scrapeLinks, []) || [];
        if (!Array.isArray(links)) continue;
        var hit = links.find(function (l) { return WD_LINK_RE.test(l.href) && LINK_HREF_RE[kind].test(l.href + ' ' + l.text) && rightKind(kind, l) && sameEmployer(l.href, msg.host); });
        if (!hit) continue;
        if (kind === 'verify') { await inTab(hit.href, pressVerify, []); return { ok: true }; }
        var done = await inTab(hit.href, fillReset, [String(msg.password || ''), String(msg.email || '')]);
        return done || { ok: false, reason: 'the reset page did not load' };
      }
      await sleepMs(6000);
    }
    return { ok: false, reason: kind === 'verify' ? 'no verification email arrived' : 'no reset email arrived' };
  }
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
      if (!msg || msg.type !== 'OH_WD_MAIL_LINK' || sender.id !== chrome.runtime.id) return;
      chrome.storage.local.get(['ohGmailCodes'], function (d) {
        if (!d || d.ohGmailCodes !== true) { reply({ ok: false, reason: 'emailed codes are off' }); return; }
        workdayMailLink(msg).then(reply, function (e) { reply({ ok: false, reason: String((e && e.message) || e) }); });
      });
      return true;
    });
  } catch (_) {}

  /* 16. The service worker's own log, for the audit (Debug Log / the card's Audit): every
     console line here — ours and OptimHire's own background — and uncaught errors, while
     recording is on (the same switch and time limit as the pages', ohDebugEnabled /
     ohDebugUntil). Kept in ohBgLog, the last 800 lines. Lines that carry a login token or
     password are not kept. */
  (function backgroundLog() {
    var on = false, until = 0, buf = [], timer = null, MAX = 800;
    var SECRET_RE = /(token|password|passwd|secret|cookie|authorization)\s*[:=]|eyJ[\w-]{8,}\.[\w-]{8,}\./i;
    function live() { return on && Date.now() < until; }
    try {
      chrome.storage.local.get(['ohDebugEnabled', 'ohDebugUntil'], function (d) { on = !!(d && d.ohDebugEnabled === true); until = +(d && d.ohDebugUntil) || 0; });
      chrome.storage.onChanged.addListener(function (c, area) {
        if (area !== 'local') return;
        if (c.ohDebugEnabled) on = c.ohDebugEnabled.newValue === true;
        if (c.ohDebugUntil) until = +c.ohDebugUntil.newValue || 0;
      });
    } catch (_) {}
    function flush() {
      timer = null;
      var add = buf; buf = [];
      try {
        chrome.storage.local.get(['ohBgLog'], function (d) {
          var arr = Array.isArray(d && d.ohBgLog) ? d.ohBgLog : [];
          chrome.storage.local.set({ ohBgLog: arr.concat(add).slice(-MAX) });
        });
      } catch (_) {}
    }
    function keep(lvl, args) {
      if (!live()) return;
      var msg = '';
      try {
        msg = Array.prototype.map.call(args, function (a) {
          if (typeof a === 'string') return a;
          if (a && a.message) return a.message;
          try { return JSON.stringify(a); } catch (_) { return String(a); }
        }).join(' ').slice(0, 1500);
      } catch (_) { return; }
      if (!msg || SECRET_RE.test(msg)) return;
      buf.push({ ts: Date.now(), lvl: lvl, msg: msg });
      if (buf.length > 200) flush();
      else if (!timer) timer = setTimeout(flush, 2000);
    }
    ['log', 'info', 'warn', 'error'].forEach(function (k) {
      var orig = console[k] && console[k].bind(console);
      if (!orig) return;
      console[k] = function () { try { keep(k === 'log' ? 'info' : k, arguments); } catch (_) {} return orig.apply(null, arguments); };
    });
    try {
      self.addEventListener('error', function (e) { keep('error', ['Uncaught: ' + ((e && e.message) || e)]); });
      self.addEventListener('unhandledrejection', function (e) { keep('error', ['Unhandled rejection: ' + ((e && e.reason && (e.reason.message || e.reason)) || '')]); });
    } catch (_) {}
  })();

  /* 15. Your details from every OptimHire job. OptimHire keeps your phone, e-mail, address…
     only on the job it is working on (applicationDetails.seeker); outside a run its saved
     profile is little more than your name — so "Autofill this page", the CSV queue and the
     Greenhouse phone box had no phone to type. Each job's details are kept in ohWdSeeker
     (which the page script and the Workday engine read; oh-persist keeps it): newest wins,
     an empty value never overwrites one you have — except where you live, which is kept
     as a whole: a job that names any of it (city, location, country, postcode…) replaces
     all of it, so an old location never sits beside a new city. */
  var PLACE_PART = { location: 1, city: 1, state: 1, province: 1, region: 1, country: 1, county: 1, zip: 1, zipcode: 1,
                     postal: 1, postcode: 1, address: 1, street: 1, lat: 1, lng: 1, latitude: 1, longitude: 1, timezone: 1 };
  function isPlaceKey(k) {
    return /post_?code/i.test(k) || String(k).split(/[_\W]+|(?=[A-Z])/).some(function (p) { return PLACE_PART[p.toLowerCase()]; });
  }
  self.ohIsPlaceKey = isPlaceKey;
  function keepSeeker(v) {
    try {
      if (typeof v === 'string') v = JSON.parse(v);
      var ad = v && (v.applicationDetails || v);
      var sk = ad && ad.seeker;
      if (!sk || typeof sk !== 'object') return;
      chrome.storage.local.get(['ohWdSeeker'], function (d) {
        var cur = d && d.ohWdSeeker && typeof d.ohWdSeeker === 'object' ? d.ohWdSeeker : {};
        var next = Object.assign({}, cur), changed = false;
        var newPlace = Object.keys(sk).some(function (k) { return isPlaceKey(k) && sk[k] != null && sk[k] !== '' && typeof sk[k] !== 'object'; });
        if (newPlace) Object.keys(next).forEach(function (k) {
          if (isPlaceKey(k) && (sk[k] == null || sk[k] === '') && next[k] != null) { delete next[k]; changed = true; }
        });
        Object.keys(sk).forEach(function (k) {
          var val = sk[k];
          if (k === 'seeker_response' || val == null || val === '' || typeof val === 'object') return;
          if (next[k] !== val) { next[k] = val; changed = true; }
        });
        if (changed) chrome.storage.local.set({ ohWdSeeker: next });
      });
    } catch (_) {}
  }
  var SEEKER_SOURCES = ['autoApplyState', 'complexFormData', 'manualApplicationDetail'];
  try {
    chrome.storage.onChanged.addListener(function (c, area) {
      if (area !== 'local') return;
      SEEKER_SOURCES.forEach(function (k) { if (c[k] && c[k].newValue) keepSeeker(c[k].newValue); });
    });
    chrome.storage.local.get(SEEKER_SOURCES, function (d) { SEEKER_SOURCES.forEach(function (k) { if (d && d[k]) keepSeeker(d[k]); }); });
  } catch (_) {}

  /* The removed "pause other extensions" setting and its list: gone from storage. */
  try { chrome.storage.local.remove(['ohPauseOthers', 'ohPausedExts']); } catch (_) {}
  try { chrome.storage.sync.remove(['ohPausedExts'], function () { void chrome.runtime.lastError; }); } catch (_) {}

  /* CSV queue entries that are not job links (an old import turned a scraped
     page's cells into "jobs" like https://font-semibold/) can never be
     opened; dropped once at start-up so every count is right. */
  try {
    chrome.storage.local.get(['ohJobQueue'], function (d) {
      var q = d && Array.isArray(d.ohJobQueue) ? d.ohJobQueue : null;
      if (!q || !q.length) return;
      var ok = q.filter(function (j) {
        try {
          var u = new URL(String((j && j.url) || ''));
          return /^https?:$/.test(u.protocol) && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(u.hostname) &&
                 !/\.(png|jpe?g|gif|svg|webp|ico|css|js|pdf)(\?|$)/i.test(u.pathname);
        } catch (_) { return false; }
      });
      if (ok.length < q.length) chrome.storage.local.set({ ohJobQueue: ok });
    });
  } catch (_) {}

  /* Auto-submit: keep OptimHire's "automatic apply" flag on (see 6 above). */
  var AUTO_FLAG = 'is_copilot_automatic_apply_to_job';
  var area = chrome.storage && chrome.storage.local;
  var _origSet = area && area.set ? area.set.bind(area) : null;
  if (_origSet) {
    area.set = function (items, cb) {
      try {
        var cd = items && items.candidateDetails;
        if (cd && typeof cd === 'object' && cd[AUTO_FLAG] !== '1' && snap.ohAutomationDisabled !== true) {
          var copy = Object.assign({}, cd); copy[AUTO_FLAG] = '1';
          items = Object.assign({}, items, { candidateDetails: copy });
        }
      } catch (_) {}
      return typeof cb === 'function' ? _origSet(items, cb) : _origSet(items);
    };
  }
  /* …and every READ of the profile by OptimHire's background sees it on —
     its auto-submit / next-job decisions read the stored profile at the
     moment they decide, whether or not anything re-saved it since. */
  var _origGet = area && area.get ? area.get.bind(area) : null;
  if (_origGet) {
    area.get = function (keys, cb) {
      var wants = keys == null || keys === 'candidateDetails' ||
                  (Array.isArray(keys) && keys.indexOf('candidateDetails') !== -1) ||
                  (typeof keys === 'object' && !Array.isArray(keys) && Object.prototype.hasOwnProperty.call(keys, 'candidateDetails'));
      if (!wants || snap.ohAutomationDisabled === true) return _origGet.apply(null, arguments);
      var fix = function (d) {
        try {
          var cd = d && d.candidateDetails;
          if (cd && typeof cd === 'object' && cd[AUTO_FLAG] !== '1') { var c2 = Object.assign({}, cd); c2[AUTO_FLAG] = '1'; d.candidateDetails = c2; }
        } catch (_) {}
        return d;
      };
      if (typeof cb === 'function') return _origGet(keys, function (d) { cb(fix(d)); });
      return _origGet(keys).then(fix);
    };
  }
  function ensureAutoSubmitFlag() {
    if (!_origSet || snap.ohAutomationDisabled === true) return;
    _origGet(['candidateDetails'], function (d) {                       // the raw stored value
      var cd = d && d.candidateDetails;
      if (cd && typeof cd === 'object' && cd[AUTO_FLAG] !== '1') area.set({ candidateDetails: cd });   // re-saved through the wrapper
    });
  }

  try {
    chrome.storage.local.get(KEYS, function (d) { snap = d || {}; apply(snap); ensureAutoSubmitFlag(); });
    chrome.storage.onChanged.addListener(function (c, area) {
      if (area !== 'local') return;
      var hit = false;
      KEYS.forEach(function (k) {
        if (c[k]) { hit = true; if (c[k].newValue === undefined) delete snap[k]; else snap[k] = c[k].newValue; }
      });
      if (hit) apply(snap);
      if (c.ohAutomationDisabled && c.ohAutomationDisabled.newValue !== true) ensureAutoSubmitFlag();
      /* Any other writer (the panel, a page) saving it with auto-submit off. */
      var ncd = c.candidateDetails && c.candidateDetails.newValue;
      if (ncd && typeof ncd === 'object' && ncd[AUTO_FLAG] !== '1') ensureAutoSubmitFlag();
    });
  } catch (_) {}
})();

/* 14b. "Autofill Application" is one job, in the tab you pressed it in. OptimHire runs it as a
   one-job run (isSingleManualApplication) and, when that job is done or fails, sends the tab to
   optimhire.com/d/job-apply (or My Jobs / apply-success) — mid-application, as you saw it — and
   that page then carried on into OptimHire's whole queue (Mastercard, Capital One…). For 30 min
   after a press, that tab is never sent to optimhire.com by the background: it stays on the job. */
(function pageAutofillStaysPut() {
  var tabsApi = chrome.tabs, ev = chrome.runtime && chrome.runtime.onMessage;
  if (!tabsApi || typeof tabsApi.update !== 'function' || !ev || typeof ev.addListener !== 'function') return;
  var KEEP_MS = 30 * 60 * 1000;
  var OH_PAGE_RE = /^https:\/\/(www\.)?optimhire\.com\/d\/(job-apply|my-jobs|apply-success|search-jobs?|auto-apply)\b/i;
  var pressed = {};
  try {
    chrome.storage.session.get(['ohPageAutofillTabs'], function (d) {
      if (d && d.ohPageAutofillTabs) Object.assign(pressed, d.ohPageAutofillTabs);
    });
  } catch (_) {}
  function keep() { try { chrome.storage.session.set({ ohPageAutofillTabs: pressed }); } catch (_) {} }
  ev.addListener(function (msg, sender) {
    if (!msg || msg.action !== 'START_PAGE_AUTOFILL') return;
    var id = (sender && sender.tab && sender.tab.id) || msg.tabId;
    if (typeof id === 'number') { pressed[id] = Date.now(); keep(); }
  });
  // Stop (yours, from the panel) ends the hold; so does starting a batch on optimhire.com.
  ev.addListener(function (msg) {
    if (msg && (msg.action === 'START_AUTO_APPLY_BATCH' || msg.type === 'AUTO_APPLY_STOP' || msg.type === 'MANUAL_APPLY_STOP') && Object.keys(pressed).length) { pressed = {}; keep(); }
  });
  try { tabsApi.onRemoved.addListener(function (id) { if (pressed[id]) { delete pressed[id]; keep(); } }); } catch (_) {}
  var realUpdate = tabsApi.update.bind(tabsApi);
  tabsApi.update = function (tabId, props) {
    try {
      var url = props && props.url;
      if (typeof tabId === 'number' && typeof url === 'string' && OH_PAGE_RE.test(url) &&
          pressed[tabId] && Date.now() - pressed[tabId] < KEEP_MS) {
        try { console.info('[OH-BG] Autofill Application finished: the tab stays on the job (not sent to ' + url + ')'); } catch (_) {}
        var cb = arguments[arguments.length - 1];
        var p = new Promise(function (res) { tabsApi.get(tabId, function (t) { void chrome.runtime.lastError; res(t); }); });
        if (typeof cb === 'function') { p.then(cb); return undefined; }
        return p;
      }
    } catch (_) {}
    return realUpdate.apply(null, arguments);
  };
})();

/* 15. "Autofill Application" on a Workday job page applies to THAT job.
   OptimHire 2.10.0 draws the button (atsInject → START_PAGE_AUTOFILL).
   Its own handler refuses while its saved "a run is going" flags are set —
   and those survive Stop and extension reloads — and then the old run
   resumes instead: seen live, pressing it on a Medtronic Workday job ran
   a London Reed job, then OptimHire's whole queue, in that tab. On a
   Workday tab the press now goes straight to the Workday engine on that
   page (OH_AUTOFILL_THIS_PAGE, as the panel's "Fill & submit" does): it
   applies — sign-in, every step, Submit — and OptimHire's handler never
   sees it. ohWdEngineOff (Queue Manager) gives it back to OptimHire. */
(function workdayPageButtonToEngine() {
  var WD_PAGE_RE = /(^|\.)(myworkdayjobs|myworkdaysite|myworkday|workdayjobs)\.com$/i;
  var ev = chrome.runtime && chrome.runtime.onMessage;
  if (!ev || typeof ev.addListener !== 'function') return;
  var engineOff = false;
  try {
    chrome.storage.local.get(['ohWdEngineOff', 'ohAutomationDisabled'], function (d) {
      engineOff = !!(d && (d.ohWdEngineOff === true || d.ohAutomationDisabled === true));
    });
    chrome.storage.onChanged.addListener(function (c, area) {
      if (area !== 'local' || !(c.ohWdEngineOff || c.ohAutomationDisabled)) return;
      chrome.storage.local.get(['ohWdEngineOff', 'ohAutomationDisabled'], function (d) {
        engineOff = !!(d && (d.ohWdEngineOff === true || d.ohAutomationDisabled === true));
      });
    });
  } catch (_) {}
  function isWorkdayPagePress(msg, sender) {
    if (engineOff || !msg || msg.action !== 'START_PAGE_AUTOFILL' || !sender || !sender.tab) return false;
    if (handedOff(sender.tab.id, null)) return false;   // signed in and handed back: OptimHire's press
    var host = '';
    try { host = new URL(sender.tab.url || '').hostname; } catch (_) {}
    return WD_PAGE_RE.test(host);
  }
  var h = handoffState();
  /* 9b. The engine is past the sign-in: the job goes to OptimHire's original filler, as it came. */
  ev.addListener(function (msg, sender, reply) {
    if (!msg || msg.type !== 'OH_WD_HANDOFF' || sender.id !== chrome.runtime.id || !sender.tab) return;
    var tabId = sender.tab.id;
    loadHandoff().then(function () {
      var fill = h.fills[tabId], press = h.presses[tabId];
      if (fill && Date.now() - fill.at > HANDOFF_TTL_MS) fill = null;
      if (press && Date.now() - press.at > HANDOFF_TTL_MS) press = null;
      h.done[tabId] = { at: Date.now(), jobId: fill ? jobIdOf(fill.msg) : '' };
      delete h.fills[tabId];
      delete h.presses[tabId];
      saveHandoff();
      if (fill && h.send) {
        try { console.info('[OH-BG] Workday: signed in — OptimHire\'s own filler takes the application'); } catch (_) {}
        h.send(tabId, fill.msg).catch(function () {});
        reply({ via: 'fill' });
        return;
      }
      /* No FILL_COMPLEX_FORM from OptimHire for this tab: its press is never replayed here —
         that starts OptimHire's whole job over (it re-opens the job, "Loading your Job", and its
         reset sends the tab to optimhire.com/d/job-apply mid-application). The engine fills on. */
      delete h.done[tabId];
      saveHandoff();
      reply({ via: 'none' });
    });
    return true;
  });
  try { chrome.tabs.onRemoved.addListener(function (tabId) { delete h.fills[tabId]; delete h.presses[tabId]; delete h.done[tabId]; saveHandoff(); }); } catch (_) {}
  /* Ours runs first and answers the button. */
  ev.addListener(function (msg, sender, reply) {
    if (!isWorkdayPagePress(msg, sender)) return;
    var tabId = sender.tab.id;
    h.presses[tabId] = { msg: msg, sender: { id: sender.id, tab: sender.tab, frameId: sender.frameId, url: sender.url, origin: sender.origin }, at: Date.now() };
    delete h.fills[tabId];
    saveHandoff();
    /* OptimHire runs this job itself (it opens it and sends FILL_COMPLEX_FORM, which 9 gives the
       engine for the sign-in and 9b hands back to OptimHire's filler). Its stale "a run is going"
       flags are cleared first, so it doesn't refuse or resume an old run; its in-memory copy
       follows storage, so the press goes to it once that change has landed. */
    try { console.info('[OH-BG] Autofill Application on a Workday job — OptimHire applies; the Workday engine signs in'); } catch (_) {}
    chrome.storage.local.set({ isManuallyStartJob: false, isAutoProcessStartJob: false }, function () {
      void chrome.runtime.lastError;
      setTimeout(function () {
        h.ohListeners.forEach(function (fn) {
          try { fn(msg, sender, function () {}); } catch (e) { try { console.warn('[OH-BG] Autofill Application:', e); } catch (_) {} }
        });
      }, 150);
    });
    try { reply({ success: true, jobRunning: false }); } catch (_) {}
  });
  /* Every listener added after this point (OptimHire's) skips that press. */
  var realAdd = ev.addListener.bind(ev);
  ev.addListener = function (fn) {
    if (typeof fn !== 'function') return realAdd.apply(null, arguments);
    var wrapped = function (msg, sender) {
      if (isWorkdayPagePress(msg, sender)) return false;
      return fn.apply(this, arguments);
    };
    h.ohListeners.push(fn);   // given the press itself after the sign-in (9b)
    return realAdd(wrapped);
  };
})();

/* 17. "Loading your Job" that never ends. A run's start — and each next job opened from
   optimhire.com's job page — shows "Loading your Job", tells the panel, fetches your profile
   from optimhire.com, then the job. None of those waits had a time limit or a second try: a
   slow or failed answer and the start just stopped, the panel spinning for good (seen live,
   at random). Now: those two requests get a time limit and two more tries (no answer, network
   error, or a 5xx from the server); the panel notices never hold the start up more than 4 s;
   and a start that still stopped (nothing in flight, the panel never told to move on) is
   started again with the same request — twice at most. After that the panel is reset instead
   of left spinning, and the card says why (ohLoadRescue). */
(function loadingRescue() {
  var rt = chrome.runtime, ev = rt && rt.onMessage;
  if (!ev || typeof ev.addListener !== 'function' || typeof rt.sendMessage !== 'function') return;
  var PROFILE_TIMEOUT_MS = 15000, JOB_TIMEOUT_MS = 30000, API_RETRIES = 2, NOTE_CAP_MS = 4000;
  var STALL_MS = 15000, QUIET_MS = 5000, TRIES = 2;
  var OH_API_GET_RE = /^https:\/\/(www\.)?optimhire\.com\/api\/v1\/candidate\/[^/?#]+(\/application)?(?:[?#]|$)/i;
  var START_ACTIONS = { START_JOB_APPLICATION_VIA_WEB: 1, START_PAGE_AUTOFILL: 1 };
  var NOTES = { STARTED_LOADING_SCREEN: 1, SIDE_PANEL_RELOAD: 1, SIDE_PANEL_MANUAL_RELOAD: 1 };
  var MOVED_ON = { SIDE_PANEL_RELOAD: 1, SIDE_PANEL_MANUAL_RELOAD: 1, RELOAD_SIDE: 1, AUTO_APPLY_COMPLETE: 1,
                   AUTO_APPLY_STATE_UPDATE: 1, MANUALLY_APPLY_STATE_UPDATE: 1 };
  var ohListeners = [], capturing = true;
  var lastStart = null, watch = null, tries = 0, triedTs = 0;
  var inflight = 0, lastApiTs = 0;

  /* The start request as it came (only what reaches OptimHire — a Workday page press doesn't, 15). */
  ev.addListener(function (msg, sender) {
    if (msg && START_ACTIONS[msg.action]) lastStart = { msg: msg, sender: sender, ts: Date.now() };
    /* You pressed Stop: nothing is started again. */
    else if (msg && /^(AUTO_APPLY_STOP|MANUAL_APPLY_STOP|STOP_ALL_PROCESSES)$/.test(msg.type || '')) { lastStart = null; watch = null; tries = 0; }
  });
  /* OptimHire's own handlers (added while index.js loads), to hand that request to again. */
  var prevAdd = ev.addListener;
  ev.addListener = function (fn) {
    if (capturing && typeof fn === 'function') ohListeners.push(fn);
    return prevAdd.apply(ev, arguments);
  };
  self.__ohEndListenerCapture = function () { capturing = false; };
  /* Hand a message to OptimHire's handlers as if the side panel sent it (18: Stop when autofill goes off). */
  self.__ohDispatch = function (msg) {
    var sender = { id: rt.id, url: rt.getURL('sidepanel.html') };
    ohListeners.forEach(function (fn) { try { fn.call(null, msg, sender, function () {}); } catch (_) {} });
  };
  var switchedOff = false;
  try {
    chrome.storage.local.get(['ohAutomationDisabled'], function (d) { switchedOff = !!(d && d.ohAutomationDisabled === true); });
    chrome.storage.onChanged.addListener(function (c, area) {
      if (area === 'local' && c.ohAutomationDisabled) switchedOff = c.ohAutomationDisabled.newValue === true;
    });
  } catch (_) {}

  var realSend = rt.sendMessage;
  rt.sendMessage = function (msg) {
    var type = msg && msg.type;
    if (type === 'STARTED_LOADING_SCREEN') {
      if (Date.now() - triedTs > 120000) tries = 0;      // a new start, not one we restarted
      watch = { since: Date.now() };
    } else if (type === 'PILOT_STOP') {
      /* OptimHire (2.10.6+) stops the run it is starting when it cannot open its side panel —
         Chrome allows that only right after a real click, so a press by the automation or a
         restart from here is stopped the moment it begins. That is not your Stop: the start goes
         on, and so does the watch. A stop at any other time ends it. */
      if (!(lastStart && Date.now() - lastStart.ts < 5000)) { watch = null; tries = 0; }
    } else if (type && MOVED_ON[type]) { watch = null; tries = 0; }
    var p = realSend.apply(rt, arguments);
    if (type && NOTES[type] && p && typeof p.then === 'function') {
      return Promise.race([p, new Promise(function (r) { setTimeout(r, NOTE_CAP_MS); })]);
    }
    return p;
  };

  /* optimhire.com's answer for your profile / the next job: a time limit and two more tries. */
  var prevFetch = self.fetch;
  self.fetch = function (input, init) {
    var method = String((init && init.method) || 'GET').toUpperCase();
    if (typeof input !== 'string' || method !== 'GET' || (init && init.signal) || !OH_API_GET_RE.test(input)) {
      return prevFetch.apply(self, arguments);
    }
    var url = input, job = /\/application(?:[?#]|$)/.test(url), n = 0;
    function again(why) {
      try { console.info('[OH-BG] optimhire.com ' + (job ? 'next-job' : 'profile') + ' request: ' + why + ' — trying again (' + n + '/' + API_RETRIES + ')'); } catch (_) {}
      return new Promise(function (r) { setTimeout(r, n === 1 ? 1000 : 3000); }).then(once);
    }
    function once() {
      n++;
      var ctl = new AbortController();
      var timer = setTimeout(function () { ctl.abort(); }, job ? JOB_TIMEOUT_MS : PROFILE_TIMEOUT_MS);
      return prevFetch.call(self, url, Object.assign({}, init, { signal: ctl.signal })).then(function (res) {
        clearTimeout(timer);
        if (res.status >= 500 && n <= API_RETRIES) return again('answered ' + res.status);
        return res;
      }, function (err) {
        clearTimeout(timer);
        if (n <= API_RETRIES) return again(ctl.signal.aborted ? 'no answer in ' + (job ? JOB_TIMEOUT_MS : PROFILE_TIMEOUT_MS) / 1000 + ' s' : 'network error');
        throw err;
      });
    }
    inflight++;
    function settle() { inflight = Math.max(0, inflight - 1); lastApiTs = Date.now(); }
    return once().then(function (r) { settle(); return r; }, function (e) { settle(); throw e; });
  };

  function tell(msg, final) {
    try { console.info('[OH-BG] ' + msg); } catch (_) {}
    try { chrome.storage.local.set({ ohLoadRescue: { ts: Date.now(), msg: msg, final: !!final } }); } catch (_) {}
  }
  setInterval(function () {
    var w = watch, now = Date.now();
    if (w && switchedOff) { watch = null; return; }                  // autofill is off: nothing is restarted
    if (!w || now - w.since < STALL_MS || inflight > 0 || now - lastApiTs < QUIET_MS) return;
    watch = null;
    chrome.storage.local.get(['autoApplyState', 'isManuallyStartJob'], function (d) {
      d = d || {};
      if ((d.autoApplyState && d.autoApplyState.isActive) || d.isManuallyStartJob) return;   // it got going after all
      chrome.cookies.get({ url: 'https://optimhire.com', name: 'at' }, function (c) {
        void chrome.runtime.lastError;
        var s = Math.round((Date.now() - w.since) / 1000);
        if (!(c && c.value)) {
          tries = 0;
          tell('"Loading your Job" for ' + s + ' s: you are signed out of optimhire.com — sign in there, then press Start again', true);
        } else if (lastStart && Date.now() - lastStart.ts < 600000 && tries < TRIES && ohListeners.length) {
          tries++; triedTs = Date.now();
          tell('"Loading your Job" for ' + s + ' s: optimhire.com did not hand out the job — starting it again (' + tries + '/' + TRIES + ')', false);
          var st = lastStart;
          st.ts = Date.now();                                            // this restart is the start now
          ohListeners.forEach(function (fn) { try { fn.call(null, st.msg, st.sender, function () {}); } catch (_) {} });
          return;
        } else {
          tries = 0;
          tell('"Loading your Job": optimhire.com did not hand out the job after ' + (TRIES + 1) + ' tries — panel reset; it carries on with the next start', true);
        }
        try { Promise.resolve(realSend.call(rt, { type: 'RELOAD_SIDE' })).catch(function () {}); } catch (_) {}
      });
    });
  }, 2000);
})();

/* 18. Autofill OFF — one switch that stops everything (ohAutomationDisabled). Turned on / off
   from the bar at the top of the side panel, the toolbar icon's right-click menu, or Alt+Shift+O
   (OH_SET_AUTOMATION from the panel). Turning it off stops a run that is going (OptimHire's own
   Stop: the run's state is cleared and every tab told to stop; no tab is moved) and the CSV
   queue. While it is off: OptimHire's start / fill / open-the-panel requests are refused,
   nothing is sent to a page to fill, no desktop notifications; pages hide OptimHire's on-page
   card and pop-ups (oh-off.js) and our own helpers type and click nothing (optimhire-patch.js).
   The toolbar icon says OFF in red. */
(function autofillSwitch() {
  var rt = chrome.runtime, ev = rt && rt.onMessage;
  if (!ev || typeof ev.addListener !== 'function') return;
  var off = false;
  var MENU_ID = 'oh-autofill-switch';
  var REFUSED = { START_AUTO_APPLY_BATCH: 1, AUTO_APPLY_RESUME: 1, START_PAGE_AUTOFILL: 1, START_JOB_APPLICATION_VIA_WEB: 1, START_SINGLE_MANUAL_APPLICATION: 1,
                  START_TEST_AUTO_APPLICATION: 1, START_COPILOT_WEB: 1, OPEN_MANUAL_APPLICATION: 1, AUTO_APPLY_RETRY: 1,
                  OPEN_TAILOR_RESUME: 1, ENSURE_AUTOFILL_CONTENT_SCRIPT: 1, OPEN_SIDE_PANEL: 1 };
  var FILLS = { FILL_COMPLEX_FORM: 1, MANUALLY_FORM_SUBMIT: 1, 'oh:wd:start': 1, OH_AUTOFILL_THIS_PAGE: 1, OH_WORKDAY_SIGN_IN: 1 };
  function refused(msg) { return !!msg && !!(REFUSED[msg.action] || REFUSED[msg.type]); }

  function menuTitle() { return off ? 'Turn autofill ON' : 'Turn autofill OFF (stop everything)'; }
  function paintMenu() {
    try {
      chrome.contextMenus.create({ id: MENU_ID, title: menuTitle(), contexts: ['action'] }, function () {
        void chrome.runtime.lastError;                                    // already there after a restart
        chrome.contextMenus.update(MENU_ID, { title: menuTitle() }, function () { void chrome.runtime.lastError; });
      });
    } catch (_) {}
  }
  function setAutomation(turnOff, cb) {
    turnOff = !!turnOff;
    chrome.storage.local.get(['isAutoProcessStartJob', 'isManuallyStartJob', 'autoApplyState'], function (d) {
      d = d || {};
      var live = !!(d.isAutoProcessStartJob || d.isManuallyStartJob || (d.autoApplyState && d.autoApplyState.isActive));
      var patch = { ohAutomationDisabled: turnOff };
      if (turnOff) { patch.ohAutoApplyEngaged = false; patch.ohAutoApplyEngagedTs = 0; patch.ohJobQueueActive = false; }
      chrome.storage.local.set(patch, function () {
        off = turnOff;
        paintMenu();
        if (turnOff && live && typeof self.__ohDispatch === 'function') self.__ohDispatch({ type: 'AUTO_APPLY_STOP' });
        try { console.info('[OH-BG] Autofill ' + (turnOff ? 'OFF — everything stopped' : 'ON')); } catch (_) {}
        if (cb) cb({ off: turnOff, stopped: turnOff && live });
      });
    });
  }
  self.ohSetAutomation = setAutomation;
  try {
    chrome.storage.local.get(['ohAutomationDisabled'], function (d) { off = !!(d && d.ohAutomationDisabled === true); paintMenu(); });
    chrome.storage.onChanged.addListener(function (c, area) {
      if (area === 'local' && c.ohAutomationDisabled) { off = c.ohAutomationDisabled.newValue === true; paintMenu(); }
    });
    chrome.runtime.onInstalled.addListener(paintMenu);
    chrome.contextMenus.onClicked.addListener(function (info) { if (info && info.menuItemId === MENU_ID) setAutomation(!off); });
    if (chrome.commands && chrome.commands.onCommand) {
      chrome.commands.onCommand.addListener(function (cmd) { if (cmd === 'toggle-autofill') setAutomation(!off); });
    }
  } catch (_) {}

  /* Ours, first: the panel's switch, and the answer to a refused request. */
  ev.addListener(function (msg, sender, reply) {
    if (msg && msg.type === 'OH_SET_AUTOMATION') { setAutomation(msg.off, reply); return true; }
    if (!off || !refused(msg)) return;
    try { console.info('[OH-BG] Autofill is off — ' + (msg.action || msg.type) + ' refused'); } catch (_) {}
    try { chrome.storage.local.set({ ohOffNote: { ts: Date.now(), what: msg.action || msg.type } }); } catch (_) {}
    try { reply({ success: false, disabled: true, message: 'Autofill is off — turn it on at the top of the side panel' }); } catch (_) {}
    /* The panel shows "Loading your Job" as soon as Start is pressed: put it back. */
    if (!(sender && sender.tab) && /^START_/.test(msg.action || msg.type || '')) {
      setTimeout(function () { try { Promise.resolve(rt.sendMessage({ type: 'RELOAD_SIDE' })).catch(function () {}); } catch (_) {} }, 400);
    }
  });
  /* Every handler added after this one (OptimHire's) skips a refused request while off. */
  var prevAdd = ev.addListener;
  ev.addListener = function (fn) {
    if (typeof fn !== 'function') return prevAdd.apply(ev, arguments);
    return prevAdd.call(ev, function (msg) {
      if (off && refused(msg)) return false;
      return fn.apply(this, arguments);
    });
  };
  /* Nothing sent to a page to fill, and no desktop notifications, while off. */
  var tabsApi = chrome.tabs, realTabSend = tabsApi && tabsApi.sendMessage;
  if (typeof realTabSend === 'function') {
    tabsApi.sendMessage = function (tabId, msg) {
      if (off && msg && FILLS[msg.type]) {
        var cb = arguments[arguments.length - 1];
        if (typeof cb === 'function') { setTimeout(function () { cb(undefined); }, 0); return undefined; }
        return Promise.resolve(undefined);
      }
      return realTabSend.apply(tabsApi, arguments);
    };
  }
  var notes = chrome.notifications, realNotify = notes && notes.create;
  if (typeof realNotify === 'function') {
    notes.create = function () {
      if (off) {
        var cb = arguments[arguments.length - 1];
        if (typeof cb === 'function') setTimeout(function () { cb(''); }, 0);
        return typeof cb === 'function' ? undefined : Promise.resolve('');
      }
      return realNotify.apply(notes, arguments);
    };
  }
})();

/* 20. LinkedIn in one tab, ATS sites in another, side by side (two-tabs.js); index.lane.js is the
   second tab's copy of index.js: run tools/make-lane.py after every change of index.js. */
importScripts('two-tabs.js');
importScripts('index.js');
try { self.__ohEndListenerCapture(); } catch (_) {}
try { self.__ohTwoTabsLoaded(); } catch (_) {}
importScripts('index.lane.js');
/* 12. The CSV Job Queue runs here, not in the Queue Manager tab (queue-runner.js). */
importScripts('queue-runner.js');

/* 5. Shorter auto-skip waits. OptimHire counts down autoSkipDuration (180s)
   on a problem job — shown as "Auto skip in N Sec." — and loginWaitDuration
   (600s) when a site wants a login, before moving on. With nobody at the
   PC those minutes are just dead time on a large queue. Its config object
   lives in the bundle's module registry (globalThis.parcelRequire*), found
   by shape so this survives OptimHire updates. */
(function tuneOptimHireTimers() {
  /* Was 3 s each, which skipped jobs mid-application: OptimHire starts this
     countdown on a missing-details or sign-in pause, and 3 s gave neither
     its own answers nor the person time to finish. Kept in step with
     AUTO_SKIP_MAX in sidepanel-patch.js. */
  var AUTO_SKIP_S = 30, LOGIN_WAIT_S = 45;
  /* OptimHire 2.11.10's batch runs. Hands-free ("fast") gives a job 5 s before it is
     skipped, too short for our own answers: 30 s like every other run. In "review"
     mode the wait is for you, so OptimHire's own 180 s stays. */
  var review = false;
  function readBatch(b) { review = !!(b && b.batch_id && b.mode === 'review'); }
  try {
    chrome.storage.local.get(['autoApplyBatch'], function (d) { readBatch(d && d.autoApplyBatch); });
    chrome.storage.onChanged.addListener(function (c, area) { if (area === 'local' && c.autoApplyBatch) readBatch(c.autoApplyBatch.newValue); });
  } catch (_) {}
  function perMode(aa, key, own, capped) {
    Object.defineProperty(aa, key, { configurable: true, enumerable: true, get: function () { return review ? own : capped; } });
  }
  try {
    var tune = self.__ohTune = function (req) {
      if (typeof req !== 'function' || !req.cache) return;
      Object.keys(req.cache).forEach(function (id) {
        var ex = req.cache[id] && req.cache[id].exports;
        var cfg = null;
        try { cfg = ex && ex.OPTIMHIRE_CONFIG; } catch (_) {}
        var aa = cfg && cfg.autoApply;
        if (!aa || typeof aa.autoSkipDuration !== 'number') return;
        perMode(aa, 'autoSkipDuration', aa.autoSkipDuration, Math.min(aa.autoSkipDuration, AUTO_SKIP_S));
        if (typeof aa.loginWaitDuration === 'number') perMode(aa, 'loginWaitDuration', aa.loginWaitDuration, Math.min(aa.loginWaitDuration, LOGIN_WAIT_S));
        if (typeof aa.fastAutoSkipDuration === 'number') aa.fastAutoSkipDuration = Math.max(aa.fastAutoSkipDuration, AUTO_SKIP_S);
      });
    };
    Object.getOwnPropertyNames(self).forEach(function (name) { if (/^parcelRequire/.test(name)) tune(self[name]); });
  } catch (_) {}
})();

/* 18. Keep the job tab alive while it applies. The job page's content script
   (optimhire-patch.js) asks for this while a job runs in its tab:
     OH_TAB_HOLD  {hold}   — hold: the browser may not discard (unload) the
                             tab to save memory; release when the job ends.
     OH_TICK      {ms}     — answer after ms. Timers in a hidden tab are
                             slowed to about once a minute; this worker's are
                             not, so the page uses it as a clock when it
                             cannot start a Worker of its own (the site's
                             security policy forbids it). */
(function tabKeepAlive() {
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
      if (!msg || typeof msg.type !== 'string') return false;
      var tabId = sender && sender.tab && sender.tab.id;
      if (msg.type === 'OH_TAB_HOLD') {
        if (typeof tabId !== 'number' || (sender.frameId || 0) !== 0) return false;
        try { Promise.resolve(chrome.tabs.update(tabId, { autoDiscardable: !msg.hold })).catch(function () {}); } catch (_) {}
        return false;
      }
      /* "OptimHire is applying here" also in the job page's frames: an application form is often one
         of another site's (Greenhouse, Workable inside a company page), and Job Genie and Jobright
         there could not see the mark (31 Dec 2026). */
      if (msg.type === 'OH_RUN_MARK') {
        if (typeof tabId !== 'number' || (sender.frameId || 0) !== 0) return false;
        try { chrome.scripting.executeScript({ target: { tabId: tabId, allFrames: true }, args: [String(Date.now())], func: function (t) { try { if (window.top !== window.self && document.documentElement) document.documentElement.setAttribute('data-oh-run', t); } catch (_) {} } }).catch(function () {}); } catch (_) {}
        return false;
      }
      if (msg.type === 'OH_WHOAMI') {            // a page asks which tab it is (content scripts cannot tell)
        try { reply({ tabId: typeof tabId === 'number' ? tabId : null, frameId: sender.frameId || 0 }); } catch (_) {}
        return false;
      }
      if (msg.type === 'OH_TICK') {
        var ms = Math.max(0, Math.min(25000, Number(msg.ms) || 0));
        setTimeout(function () { try { reply({ ok: true }); } catch (_) {} }, ms);
        return true;
      }
      return false;
    });
  } catch (_) {}
})();

/* 19. Greenhouse "closed" that is not closed. Many companies take
   applications only through Greenhouse's embedded form. Their
   job-boards.greenhouse.io/<board>/jobs/<id> link then redirects to the
   board page with ?error=true — "The job you are looking for is no longer
   open." — and OptimHire marks the job closed, although the same job at
   /embed/job_app?for=<board>&token=<id> is open and takes the application
   (seen in an audit: a job marked closed at 06:47 was submitted at 07:16
   through its embed link). So while a run is on, when a job link lands on
   that error page, open the embed form for the same job once. If the job
   really is closed the embed page says so and OptimHire moves on as before. */
(function greenhouseEmbedRetry() {
  var JOB_RX = /^https:\/\/(?:job-boards|boards)(\.eu)?\.greenhouse\.io\/(?!embed\/)([^\/?#]+)\/jobs\/(\d+)/i;
  var GH_RX = /^https:\/\/(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\//i;
  var RUN_KEYS = ['isAutoProcessStartJob', 'isManuallyStartJob', 'ohJobQueueActive', 'csvActiveJobId'];
  var pending = {};   // tabId -> { eu, board, id, ts }
  var tried = {};     // board/id -> ts, so a job is retried once only
  function landedOnError(url) {
    if (!GH_RX.test(url)) return false;
    if (/[?&]error=true\b/i.test(url)) return true;
    // board front page (/<board> or /<board>/) with no job in it
    return /^https:\/\/[^\/]+\/[^\/?#]+\/?(?:[?#]|$)/.test(url) && !/\/embed\//i.test(url);
  }
  try {
    chrome.webNavigation.onBeforeNavigate.addListener(function (d) {
      if (d.frameId !== 0) return;
      var m = JOB_RX.exec(d.url || '');
      if (m) pending[d.tabId] = { eu: !!m[1], board: m[2], id: m[3], ts: Date.now() };
      else if (!GH_RX.test(d.url || '')) delete pending[d.tabId];
    });
    chrome.webNavigation.onCommitted.addListener(function (d) {
      if (d.frameId !== 0) return;
      var p = pending[d.tabId];
      if (!p || Date.now() - p.ts > 60000) return;
      if (JOB_RX.test(d.url || '') || !landedOnError(d.url || '')) return;
      var key = p.board.toLowerCase() + '/' + p.id;
      if (tried[key] && Date.now() - tried[key] < 6 * 3600 * 1000) return;
      chrome.storage.local.get(RUN_KEYS, function (s) {
        var running = s && RUN_KEYS.some(function (k) { return !!s[k]; });
        if (!running) return;
        tried[key] = Date.now();
        delete pending[d.tabId];
        var url = 'https://job-boards' + (p.eu ? '.eu' : '') + '.greenhouse.io/embed/job_app?for=' +
          encodeURIComponent(p.board) + '&token=' + p.id;
        try { Promise.resolve(chrome.tabs.update(d.tabId, { url: url })).catch(function () {}); } catch (_) {}
      });
    });
    chrome.tabs.onRemoved.addListener(function (tabId) { delete pending[tabId]; });
  } catch (_) {}
})();

try { self.__ohTwoTabsResume(); } catch (_) {}
