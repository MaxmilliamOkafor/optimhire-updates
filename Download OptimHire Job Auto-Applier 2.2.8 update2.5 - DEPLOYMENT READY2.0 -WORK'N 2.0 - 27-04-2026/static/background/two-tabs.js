/**
 * two-tabs.js — LinkedIn in one tab, ATS sites (Greenhouse, Workday, Ashby…) in another, at the same
 * time (asked for 30 Dec 2026). Loaded by oh-bg.js just before OptimHire's own background (index.js).
 *
 *  FIRST tab   OptimHire's own run, as always. "Start both tabs" gives it LinkedIn jobs; a run started
 *              on optimhire.com (a batch) keeps the jobs that batch holds.
 *  SECOND tab  a second copy of the same background (index.lane.js, made by tools/make-lane.py) with
 *              its own state: storage keys "L2:…" (assets/lane-storage.js), its own tab, its own
 *              messages. Nothing one tab does can move, stop or mark the other's job.
 *
 *  Jobs        both pick from YOUR saved search on optimhire.com, asked for by job site, then open that
 *              job by its id. OptimHire's "next job" request no longer honours a job site (asked for
 *              Greenhouse on 30 Dec it handed out LinkedIn), so it is not used for this. A job handed to
 *              one tab is never handed to the other.
 *  Results     one result per opened job. Two of OptimHire's detectors report the same LinkedIn
 *              confirmation, a second or two apart; the second one was booked on the NEXT job, which
 *              then counted as applied without being sent, and two jobs opened at once in one tab
 *              (batch 500, 30 Dec: jobs 1 and 2 "applied" 2 s apart, job 3 never reported).
 *  Counts      taken from what is reported to OptimHire's server, per application (ohTwoRun).
 *  LinkedIn's  after LinkedIn's daily Easy Apply limit nothing stops: the LinkedIn jobs of the run are put
 *  limit       aside (ohLiLater, taken up first once LinkedIn allows it again) and the first tab goes on
 *              with the other job sites. It used to stop the run, the batch then said "paused", and every
 *              Resume stopped at the next LinkedIn job (batch 535, 31 Dec: 38 of 50).
 *  Batches     a batch that stops part-way (its page kept saying "running") is taken up again, and a
 *              job that never got a result is reported so the server does not wait for it.
 */
/* global chrome, importScripts */
(function twoTabs() {
  'use strict';
  importScripts('/assets/lane-storage.js');
  var ST = chrome.storage.local, API = 'https://optimhire.com/api/v1', SITE = 'https://optimhire.com/index.php/';
  var PRE = self.__ohLaneKeys.pre, LANE = self.__ohLaneKeys.state, RUN = 'ohTwoRun', TAKEN = 'ohTakenJobs', LIMIT = 'ohLiLimit', LATER = 'ohLiLater';
  var MIN = 60000;
  function get(k) { return new Promise(function (r) { ST.get(k, function (d) { void chrome.runtime.lastError; r(d || {}); }); }); }
  function set(o) { return new Promise(function (r) { ST.set(o, function () { void chrome.runtime.lastError; r(); }); }); }
  function remove(k) { return new Promise(function (r) { ST.remove(k, function () { void chrome.runtime.lastError; r(); }); }); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function log(m) { try { console.info('[OH-Two] ' + m); } catch (_) {} }
  function tabGet(id) { return new Promise(function (r) { try { chrome.tabs.get(id, function (t) { r(chrome.runtime.lastError ? null : t); }); } catch (_) { r(null); } }); }
  var laneStore = self.__ohLaneArea({ get: get, set: set, remove: remove });

  /* ── state ── */
  var lane = { on: false, tab: null, cap: 0, handed: 0 };       // the second tab
  var run = null;                                               // what the panel shows
  var mainTab = null, mainLive = false, off = false, twoOn = true;
  /* LinkedIn says "continue applying tomorrow", not at what time: one LinkedIn job is tried again every 4 hours. */
  var LIMIT_FOR = 4 * 60 * MIN, limitUntil = 0, later = [], autoGo = false;
  var LIMIT_NOTE = 'LinkedIn\'s daily Easy Apply limit is reached: going on with the other job sites';
  function limited() { return Date.now() < limitUntil; }
  var ready = get([LANE, RUN, 'copilotTabId', 'isAutoProcessStartJob', 'ohAutomationDisabled', 'ohTwoTabs', LIMIT, LATER]).then(function (d) {
    if (d[LANE]) lane = d[LANE];
    run = d[RUN] || null;
    mainTab = d.copilotTabId == null ? null : d.copilotTabId; mainLive = !!d.isAutoProcessStartJob;
    off = d.ohAutomationDisabled === true; twoOn = d.ohTwoTabs !== false;
    limitUntil = Number(d[LIMIT]) || 0; later = Array.isArray(d[LATER]) ? d[LATER] : [];
  });
  function saveLater() { var o = {}; o[LATER] = later = later.slice(-300); return set(o); }
  /* A LinkedIn job the limit kept back: free again when the limit is over. */
  function putAside(j) {
    if (!j || !j.id) return;
    if (!later.some(function (x) { return x.id === j.id; })) { later.push({ id: String(j.id), title: j.title || '', url: j.url || '' }); saveLater(); }
    take(j.id, Math.max(MIN, limitUntil - Date.now()));
  }
  function onLinkedIn(url) { return /^https?:\/\/([^/]+\.)?linkedin\.com\//i.test(url || ''); }
  function saveLane() { var o = {}; o[LANE] = lane; return set(o); }
  function saveRun() { var o = {}; o[RUN] = run; return set(o); }
  function side(which) {
    if (!run) run = { startedAt: Date.now(), tabs: {} };
    return run.tabs[which] || (run.tabs[which] = { jobs: {}, now: null, live: false, note: '' });
  }
  function tally(s) {
    var c = { submitted: 0, skipped: 0, closed: 0, error: 0 };
    Object.keys(s.jobs).forEach(function (k) { var v = s.jobs[k]; if (v && c[v] != null) c[v]++; });
    c.done = c.submitted + c.skipped + c.closed + c.error;
    return c;
  }

  /* ── your saved search, by job site ── */
  var FIELDS = ['developer_id', 'dev_resume', 'country_code', 'country_id', 'title', 'overall_experince', 'email', 'is_copilot_automatic_apply_to_job',
    'payroll_availability', 'payroll_availability_date', 'noticePeriodDays', 'parttime_ClientRate_PerHour', 'search_keyword', 'is_it_candidate',
    'visa_status', 'current_currency_id', 'location_keyword', 'developer_working_eligible_countries', 'filters'];
  var ATS_FIRST = ['greenhouse', 'workable', 'smartrecruiters', 'workday', 'lever', 'ashby'];
  var CAREER = ['greenhouse', 'breezyhr', 'jazzhr', 'manatal', 'jobvite', 'lever', 'gohire', 'ashby', 'rippling', 'bamboohr',
    'paylocity', 'recruitee', 'recooty', 'comeet', 'smartrecruiters', 'freshteam', 'workable'];
  var search = null, lists = {};
  function auth() { return get(['Talent_Auth_Token', 'candidateId']).then(function (d) { return { token: d.Talent_Auth_Token || '', id: d.candidateId || '' }; }); }
  function raw(url, init, ms) {
    var f = self.__ohRawFetch || fetch, ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, ms || 30000);
    return f(url, Object.assign({}, init, { signal: ctl.signal })).then(function (r) { clearTimeout(t); return r; }, function (e) { clearTimeout(t); throw e; });
  }
  function json(url, body) {
    return raw(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', device_type: 'desktop' }, body: JSON.stringify(body) } : {})
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function arr(v) { if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } } return Array.isArray(v) ? v : []; }
  function low(v) { return String(v || '').trim().toLowerCase(); }
  var iso = null;
  function countryCode(name) {
    if (!iso) {
      iso = { uk: 'GB', 'great britain': 'GB', england: 'GB', usa: 'US', 'united states of america': 'US', 'czech republic': 'CZ', uae: 'AE' };
      try {
        var dn = new Intl.DisplayNames(['en'], { type: 'region' });
        for (var a = 65; a < 91; a++) for (var b = 65; b < 91; b++) {
          var c = String.fromCharCode(a, b), n = '';
          if (/^(UK|EU|EZ|UN|XA|XB|QO|ZZ)$/.test(c)) continue;
          try { n = dn.of(c); } catch (_) {}
          if (n && n !== c && !iso[low(n)]) iso[low(n)] = c;
        }
      } catch (_) {}
    }
    return iso[low(name)] || '';
  }
  /* The search as optimhire.com runs it for you (assets/oh-queue-order.js savedSearch): your saved
     places with their country code, and your saved keywords. */
  function savedSearch(p) {
    var f = {}; FIELDS.forEach(function (k) { f[k] = p[k]; });
    if (typeof f.filters === 'string') { try { f.filters = JSON.parse(f.filters); } catch (_) {} }
    f.filters = f.filters && typeof f.filters === 'object' && !Array.isArray(f.filters) ? f.filters : {};
    var before = arr(f.location_keyword), places = arr(f.filters.location_keywords);
    if (places.length) f.location_keyword = JSON.stringify(places.map(function (x) {
      if (arr(x.address_components).length) return x;
      var same = before.filter(function (o) { return o && x.place_id && o.place_id === x.place_id && arr(o.address_components).length; })[0];
      if (same) return same;
      var bits = String(x.name || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean), last = bits[bits.length - 1], code = countryCode(last);
      if (!code) return x;
      var parts = [{ long_name: last, short_name: code, types: ['country', 'political'] }];
      if (bits.length > 1) parts.unshift({ long_name: bits[0], short_name: bits[0], types: ['locality', 'political'] });
      return Object.assign({}, x, { address_components: parts });
    }));
    var kw = arr(f.filters.search_keywords); if (kw.length) f.search_keyword = kw.join(',');
    return f;
  }
  function loadSearch() {
    if (search && Date.now() - search.at < 15 * MIN) return Promise.resolve(search);
    return auth().then(function (a) {
      if (!a.token || !a.id) throw new Error('signed out of optimhire.com');
      var sites = json(SITE + 'developers/getJobSiteList', { developer_id: a.id, Auth_Token: a.token }).then(function (d) {
        var out = []; arr(d && d.data && d.data.job_site_groups).forEach(function (g) { if (g && Number(g.is_career) === 1) out = out.concat(arr(g.sites).map(low)); });
        return out.length ? out : CAREER;
      }).catch(function () { return CAREER; });
      return Promise.all([json(SITE + 'api/developers/talent/' + encodeURIComponent(a.id) + '/my_job/' + encodeURIComponent(a.token)), sites]).then(function (r) {
        var p = r[0] && r[0].data && r[0].data[0];
        if (!p) throw new Error('optimhire.com did not send your saved search');
        var filter = savedSearch(p), ticked = arr(filter.filters.jobsite_desktop).map(low), career = Number(filter.filters.career_jobsite_desktop) === 0 ? [] : r[1];
        var ats = career.concat(ticked.filter(function (k) { return k === 'workday' || r[1].indexOf(k) >= 0; }));
        ats = ats.filter(function (k, i) { return ats.indexOf(k) === i; });
        var groups = ATS_FIRST.filter(function (k) { return ats.indexOf(k) >= 0; }).map(function (k) { return [k]; });
        var rest = ats.filter(function (k) { return ATS_FIRST.indexOf(k) < 0; });
        if (rest.length) groups.push(rest);
        search = { at: Date.now(), a: a, filter: filter, groups: { ats: groups, linkedin: [['linkedin']] } };
        return search;
      });
    });
  }
  function page(s, sites, n, again) {
    var f = Object.assign({}, s.filter, { filters: Object.assign({}, s.filter.filters, { jobsite_desktop: sites, career_jobsite_desktop: 0 }) });
    return json(SITE + 'SearchJobController/matchingJobs', { step: 26, developer_id: s.a.id, Auth_Token: s.a.token, pageIndex: n, matching_job_filter: f,
      sortBy: 'recent', api_type: '', is_sort_by: '' }).then(function (d) {
      if (!d || !Array.isArray(d.allData)) throw new Error('not a job list');
      /* Now and then a page comes empty although it has jobs; the site asks again, and so is this. */
      if (!d.allData.length && (parseInt(d.count, 10) || 0) > (n - 1) * 20 && (again || 0) < 3) return wait(1200).then(function () { return page(s, sites, n, (again || 0) + 1); });
      return { count: parseInt(d.count, 10) || 0, jobs: d.allData.map(function (j) { return { id: String(j.id || j.job_id), title: j.job_title || '', url: j.apply_now_url || '', closed: String(j.is_closed) === '1' }; }) };
    });
  }
  function tries(fn, n) { return fn().catch(function (e) { if (n <= 1) throw e; return wait(2500).then(function () { return tries(fn, n - 1); }); }); }

  /* Jobs already handed out: 2 h without a result, 3 days when it did not go through, 60 days once sent. */
  var taken = null;
  function loadTaken() {
    if (taken) return Promise.resolve(taken);
    return get([TAKEN]).then(function (d) {
      if (taken) return taken;
      taken = {}; var now = Date.now(), t = d[TAKEN] || {};
      Object.keys(t).forEach(function (k) { if (t[k] > now) taken[k] = t[k]; });
      return taken;
    });
  }
  function take(id, ms) { if (!id) return; loadTaken().then(function (t) { t[String(id)] = Date.now() + ms; var o = {}; o[TAKEN] = t; set(o); }); if (taken) taken[String(id)] = Date.now() + ms; }

  /* The next job of a kind that nobody has had: {id,title} or null when the list is through. */
  function pick(kind) {
    var L = lists[kind] || (lists[kind] = { q: kind === 'linkedin' ? later.slice() : [], g: 0, p: 1, found: 0, pass: 0 });
    return loadTaken().then(function step(t) {
      while (L.q.length) { var j = L.q.shift(); if (!(t[j.id] > Date.now()) && !j.closed) { L.found++; return j; } }
      return tries(loadSearch, 3).then(function (s) {
        var groups = s.groups[kind];
        if (L.g >= groups.length) {
          /* Jobs leave the list as they are applied to, so the pages move up: go through once more. */
          if (!L.found) { lists[kind] = null; return null; }
          L.g = 0; L.p = 1; L.found = 0;
          return step(t);
        }
        return tries(function () { return page(s, groups[L.g], L.p); }, 3).then(function (r) {
          L.q = r.jobs;
          if (!r.jobs.length || L.p * 20 >= r.count) { L.g++; L.p = 1; } else L.p++;
          return step(t);
        });
      });
    });
  }
  var picking = {};
  function pickOne(kind) { var p = (picking[kind] || Promise.resolve()).then(function () { return pick(kind); }); picking[kind] = p.catch(function () {}); return p; }

  function answer(status, body) { return new Response(JSON.stringify(body), { status: status, headers: { 'Content-Type': 'application/json' } }); }
  function noMore(msg) { return answer(404, { status: 0, message: msg }); }
  /* The reply to OptimHire's "give me the next job", with a job from your list. */
  function nextFrom(kind, which, url, init) {
    var base = String(url).replace(/[?#].*$/, ''), s = side(which);
    function go(left) {
      if (left <= 0) return noMore('Too many jobs could not be prepared');
      return pickOne(kind).then(function (j) {
        if (!j) { s.note = kind === 'linkedin' ? 'No more LinkedIn jobs in your search' : 'No more ATS jobs in your search'; saveRun(); return noMore('No more jobs available'); }
        take(j.id, 2 * 60 * MIN);
        if (later.some(function (x) { return x.id === j.id; })) { later = later.filter(function (x) { return x.id !== j.id; }); saveLater(); }
        return raw(base + '?job_id=' + encodeURIComponent(j.id), init).then(function (res) {
          if (res.status === 401 || res.status === 403) return res;
          return res.text().then(function (text) {
            var b = null; try { b = JSON.parse(text); } catch (_) {}
            var d = b && b.status !== 0 && b.data;
            if (!res.ok || !d || !d.source || !d.source.apply_now_url) {
              take(j.id, (/already/i.test(b && b.message || '') ? 60 * 24 : 24) * 60 * MIN);
              return go(left - 1);
            }
            opened(which, d);
            return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } });
          });
        }, function () { return go(left - 1); });
      }, function (e) {
        s.note = 'Could not load your job list: ' + ((e && e.message) || e); log(s.note); saveRun();
        return noMore(s.note);
      });
    }
    return go(12);
  }
  function opened(which, d) {
    var s = side(which), src = d.source || {};
    s.now = { id: String(d.copilot_job_id || ''), app: String(d.application_id || ''), title: src.job_title || '', company: src.company_name || '', url: src.apply_now_url || '', at: Date.now() };
    if (s.now.app && !s.jobs[s.now.app]) s.jobs[s.now.app] = 'open';
    s.note = which === 'first' && limited() ? LIMIT_NOTE : '';
    saveRun();
  }

  /* ── what each copy of the background asks the server ── */
  var NEXT_RE = /\/candidate\/[^/?#]+\/application(?:[?#]|$)/, STATUS_RE = /\/application\/([^/?#]+)\/status(?:[?#]|$)/;
  var CODES = { 1: 'submitted', 2: 'error', 3: 'closed', 4: 'skipped' };
  function record(which, app, code) {
    var s = side(which), what = CODES[code]; if (!what) return;
    if (s.jobs[app] === 'submitted') return;
    s.jobs[app] = what;
    if (s.now && s.now.app === app && !(what === 'skipped' && later.some(function (x) { return x.id === s.now.id; }))) take(s.now.id, (what === 'submitted' ? 60 * 24 : what === 'closed' ? 30 * 24 : 72) * 60 * MIN);
    saveRun();
  }
  function wrapFetch(which, real) {
    return function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '', method = String((init && init.method) || 'GET').toUpperCase(), args = arguments;
      try {
        var put = method === 'PUT' && STATUS_RE.exec(url);
        if (put) {
          var code = ''; try { code = String(JSON.parse(init.body).status); } catch (_) {}
          return real.apply(self, args).then(function (r) { if (r.ok) ready.then(function () { record(which, put[1], code); }); return r; });
        }
        if (method === 'GET' && NEXT_RE.test(url)) {
          var q = url.split('?')[1] || '', batch = /(?:^|&)batch_id=([^&#]+)/.exec(q), byId = /(?:^|&)job_id=/.test(q);
          if (which === 'second' && !batch && !byId) return ready.then(function () {
            if (lane.cap && lane.handed >= lane.cap) { side('second').note = 'Done: ' + lane.cap + ' ATS jobs, as many as your batch'; saveRun(); return noMore('Done'); }
            return nextFrom('ats', 'second', url, init).then(function (r) { if (r.ok) { lane.handed++; saveLane(); } return r; });
          });
          if (which === 'first') return ready.then(function () {
            if (!batch && !byId && run && run.mode === 'both') return nextFrom(limited() ? 'ats' : 'linkedin', 'first', url, init);
            return firstAsIs(real, args, batch && decodeURIComponent(batch[1]), byId ? 0 : 15);
          });
        }
      } catch (_) {}
      return real.apply(self, args);
    };
  }
  /* A run you started on optimhire.com: its jobs, as they come. */
  function firstAsIs(real, args, batchId, pass) {
    return real.apply(self, args).then(function (res) {
      if (!res.ok) return res;
      return res.clone().json().then(function (b) {
        var d = b && b.status !== 0 && b.data;
        if (!d || !d.source) return res;
        if (!run || run.mode === 'both' || (batchId && run.batch !== batchId)) {
          run = { startedAt: Date.now(), mode: batchId ? 'batch' : 'site', batch: batchId || '', total: 0, tabs: {} };
        }
        opened('first', d); side('first').live = true; take(d.copilot_job_id, 2 * 60 * MIN);
        if (batchId) onBatch(batchId, d.batch || {});
        if (pass > 0 && limited() && onLinkedIn(d.source.apply_now_url)) {
          var app = String(d.application_id || '');
          putAside(side('first').now);
          return api('/application/' + encodeURIComponent(app) + '/status', { method: 'PUT', data: { status: '4', status_message: 'LinkedIn daily Easy Apply limit: put aside for later', applied_screenshot_url: '', screenshot_txt: '',
            error: JSON.stringify({ reason: 'linkedin_limit' }), ats_name: 'linkedin', job_apply_type: 1 } }).then(function () {
            record('first', app, '4');
            return batchId ? firstAsIs(real, args, batchId, pass - 1) : nextFrom('ats', 'first', args[0], args[1]);
          }, function () { return res; });
        }
        return res;
      }, function () { return res; });
    });
  }
  function api(path, body) {
    return auth().then(function (a) {
      return raw(API + '/candidate/' + encodeURIComponent(a.id) + path, { method: body ? body.method : 'GET',
        headers: { 'Content-Type': 'application/json', Auth_Token: a.token }, body: body ? JSON.stringify(body.data) : undefined });
    }).then(function (r) { return r.json(); }).then(function (b) { return (b && b.status !== 0 && b.data) || null; });
  }
  var asked = '';
  function onBatch(id, b) {
    if (asked === id) return; asked = id;
    api('/batches/' + encodeURIComponent(id)).then(function (d) {
      if (!d || !run || run.batch !== id) { asked = ''; return; }
      run.total = parseInt(d.count, 10) || 0; saveRun();
      arr(d.job_ids).forEach(function (j) { take(j, 12 * 60 * MIN); });               // the batch's jobs stay the batch's
      if ((d.mode || b.mode) === 'fast' && twoOn && !off && !lane.on && run.total > 0 && !run.askedSecond) { run.askedSecond = true; startLane(run.total); }
    }).catch(function () { asked = ''; });
  }

  /* ── one result per opened job ── */
  var settled = {}, opening = {};
  try {
    chrome.webNavigation.onCommitted.addListener(function (d) { if (d.frameId === 0 && opening[d.tabId]) { delete opening[d.tabId]; delete settled[d.tabId]; } });
    chrome.tabs.onRemoved.addListener(function (id) { delete opening[id]; delete settled[id]; });
  } catch (_) {}
  function willOpen(tabId) { opening[tabId] = Date.now(); setTimeout(function () { if (opening[tabId] && Date.now() - opening[tabId] >= 11000) { delete opening[tabId]; delete settled[tabId]; } }, 12000); }
  var RESULT = { COMPLEX_FORM_SUCCESS: 1, COMPLEX_FORM_ERROR: 1 };
  /* A page's result for a job that already has one, or from the page being left: not the new job's. */
  function stale(msg, sender) {
    var id = sender && sender.tab && sender.tab.id;
    if (!msg || !RESULT[msg.type] || id == null) return false;
    if (opening[id] || settled[id]) { log('a second result from the same page left out (' + msg.type + ': ' + String(msg.message || msg.errorType || '').slice(0, 80) + ')'); return true; }
    if (msg.type === 'COMPLEX_FORM_SUCCESS') settled[id] = Date.now();
    return false;
  }

  /* OptimHire's first copy: not the second tab's messages, and one result per job. */
  var ev = chrome.runtime.onMessage, add = ev.addListener, wrapping = true, verdict = new WeakMap();
  function once(msg, sender) { if (!msg || typeof msg !== 'object') return false; if (!verdict.has(msg)) verdict.set(msg, stale(msg, sender)); return verdict.get(msg); }
  function fromLane(sender) { return !!(lane.on && sender && sender.tab && sender.tab.id === lane.tab); }
  ev.addListener = function (fn) {
    if (!wrapping || typeof fn !== 'function') return add.apply(ev, arguments);
    return add.call(ev, function (msg, sender) {
      if (fromLane(sender) || once(msg, sender)) return false;
      return fn.apply(this, arguments);
    });
  };
  self.__ohTwoTabsLoaded = function () { wrapping = false; };
  self.fetch = wrapFetch('first', self.fetch);

  /* The first copy tells every tab to stop when its run ends: the second tab carries on. */
  var tabs = chrome.tabs, send0 = tabs.sendMessage, update0 = tabs.update, mine = new WeakSet();
  tabs.sendMessage = function (id, msg) {
    if (lane.on && id === lane.tab && msg && msg.type === 'STOP_ALL_PROCESSES' && !mine.has(msg)) return Promise.resolve(undefined);
    return send0.apply(tabs, arguments);
  };
  tabs.update = function (id, props) {
    if (typeof id === 'number' && props && typeof props.url === 'string') willOpen(id);
    return update0.apply(tabs, arguments);
  };
  /* The side panel stays available on every tab while both run (OptimHire hides it outside the job tab). */
  try {
    var sp = chrome.sidePanel, so = sp.setOptions.bind(sp);
    sp.setOptions = function (o) { if (o && o.enabled === false && (lane.on || (run && run.mode === 'both' && mainLive))) return Promise.resolve(); return so.apply(null, arguments); };
  } catch (_) {}

  /* ── the second copy's chrome ── */
  function noop() {} function resolved(v) { return function () { var cb = arguments[arguments.length - 1]; if (typeof cb === 'function') { setTimeout(function () { cb(v); }, 0); return undefined; } return Promise.resolve(v); }; }
  var deaf = { addListener: noop, removeListener: noop, hasListener: function () { return false; } };
  var laneFns = [], changeFns = [], watch = null, booted = false, gen = 0;
  /* A fresh copy for every start: OptimHire waits up to 12 s for a page to answer, and such a wait left
     over from a run you stopped used to push the next run past the job it had just opened. */
  function boot() {
    var my = ++gen; laneFns = []; changeFns = []; watch = null; booted = true;
    function live() { return my === gen && lane.on; }
    var gone = function () { return Promise.resolve({}); };
    var store = laneStore, guarded = {};
    ['get', 'set', 'remove'].forEach(function (k) { guarded[k] = function (q, cb) { if (my !== gen) { if (typeof cb === 'function') { cb({}); return undefined; } return gone(); } return store[k](q, cb); }; });
    var C = {
      runtime: {
        id: chrome.runtime.id, getURL: chrome.runtime.getURL.bind(chrome.runtime), getManifest: chrome.runtime.getManifest.bind(chrome.runtime),
        sendMessage: resolved(undefined), onMessage: { addListener: function (f) { if (my === gen) laneFns.push(f); }, removeListener: noop },
        onInstalled: deaf, onStartup: deaf, onUpdateAvailable: deaf, onConnect: deaf, setUninstallURL: noop, reload: noop, requestUpdateCheck: noop
      },
      storage: { local: Object.assign({ clear: function () { return remove(self.__ohLaneKeys.run.map(function (k) { return PRE + k; })); } }, guarded),
        sync: { get: chrome.storage.sync.get.bind(chrome.storage.sync), set: resolved(), remove: resolved() }, session: chrome.storage.session,
        onChanged: { addListener: function (f) { if (my === gen) changeFns.push(f); }, removeListener: noop } },
      tabs: {
        get: function () { return tabs.get.apply(tabs, arguments); },
        query: function (q, cb) { var p = (live() ? tabGet(lane.tab) : Promise.resolve(null)).then(function (t) { return t ? [t] : []; }); if (typeof cb === 'function') { p.then(cb); return undefined; } return p; },
        update: function (id, props) {
          if (!live() || id !== lane.tab) return Promise.resolve(undefined);
          props = Object.assign({}, props); delete props.active;
          if (props.url && /^https:\/\/(www\.)?optimhire\.com\//i.test(props.url)) delete props.url;      // the run's end: the tab is closed instead
          return Object.keys(props).length ? tabs.update(id, props) : tabGet(id);
        },
        create: function (p, cb) { var r = tabGet(lane.tab); if (typeof cb === 'function') { r.then(cb); return undefined; } return r; },
        sendMessage: function (id, msg) {
          if (!live() || id !== lane.tab) return Promise.resolve(undefined);
          if (msg && typeof msg === 'object') mine.add(msg);
          return tabs.sendMessage.apply(tabs, arguments);
        },
        captureVisibleTab: function () { var cb = arguments[arguments.length - 1]; if (typeof cb === 'function') { cb(''); return undefined; } return Promise.resolve(''); },
        onUpdated: { addListener: function (f) { return tabs.onUpdated.addListener(f); }, removeListener: function (f) { return tabs.onUpdated.removeListener(f); } },
        onRemoved: { addListener: function (f) { return tabs.onRemoved.addListener(f); }, removeListener: function (f) { return tabs.onRemoved.removeListener(f); } },
        onActivated: deaf
      },
      scripting: chrome.scripting, webNavigation: chrome.webNavigation,
      cookies: { get: chrome.cookies.get.bind(chrome.cookies), getAll: chrome.cookies.getAll.bind(chrome.cookies), set: resolved(null) },
      webRequest: { onBeforeRequest: { addListener: function (cb) { if (my === gen) { watch = cb; hook(); } } } },
      sidePanel: { open: resolved(), setOptions: resolved(), setPanelBehavior: resolved() },
      windows: { WINDOW_ID_NONE: -1, onFocusChanged: deaf, update: resolved() },
      alarms: { get: resolved({ name: 'x' }), getAll: resolved([]), create: noop, clear: resolved(true), onAlarm: deaf },
      notifications: { create: resolved(''), onClicked: deaf }, contextMenus: { create: noop, update: noop, onClicked: deaf },
      action: { onClicked: deaf }, offscreen: { hasDocument: resolved(true), createDocument: resolved(), closeDocument: resolved(), Reason: {} }
    };
    Object.defineProperty(C.runtime, 'lastError', { get: function () { return chrome.runtime.lastError; } });
    var vars = { chrome: C, parcelRequire46b6: undefined, define: undefined }, G;
    G = new Proxy(self, {
      get: function (t, k) { if (k === 'globalThis' || k === 'self') return G; return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : Reflect.get(t, k, t); },
      set: function (t, k, v) { vars[k] = v; return true; },
      has: function (t, k) { return k in vars || k in t; }
    });
    var ask = wrapFetch('second', function (u, i) { return (self.__ohRawFetch || fetch)(u, i); });
    self.__ohLaneEngine(C, G, G, function (u, i) { return live() ? ask(u, i) : Promise.resolve(noMore('Stopped')); });
    try { if (self.__ohTune) self.__ohTune(vars.parcelRequire46b6); } catch (_) {}
  }
  /* OptimHire's "the form's success request went out" check, for the second tab. */
  var hooked = null;
  function hook() {
    var wr = chrome.webRequest && chrome.webRequest.onBeforeRequest, want = lane.on && watch ? lane.tab : null;
    if (!wr || (hooked && hooked.tab === want)) return;
    if (hooked) { try { wr.removeListener(hooked.fn); } catch (_) {} hooked = null; }
    if (want == null) return;
    var fn = function (d) { return watch(d); };
    try { wr.addListener(fn, { urls: ['<all_urls>'], tabId: want, types: ['main_frame', 'sub_frame', 'xmlhttprequest', 'ping', 'other'] }); hooked = { fn: fn, tab: want }; } catch (_) {}
  }
  function toLane(msg, sender, reply) {
    var keep = false, r = typeof reply === 'function' ? reply : noop;
    laneFns.forEach(function (f) { try { if (f.call(null, msg, sender || { id: chrome.runtime.id, url: chrome.runtime.getURL('sidepanel.html') }, r) === true) keep = true; } catch (e) { log('second tab: ' + ((e && e.message) || e)); } });
    return keep;
  }
  add.call(ev, function (msg, sender, reply) {
    if (!fromLane(sender) || !msg || !booted) return undefined;
    if (msg.type === 'OH_WHOAMI' || msg.type === 'OH_TAB_HOLD' || msg.type === 'OH_TICK') return undefined;
    if (msg.type === 'OH_JOB_TAB_WHO') { reply({ job: true }); return undefined; }
    if (once(msg, sender)) return undefined;
    return toLane(msg, sender, reply) ? true : undefined;
  });

  /* ── the second tab's run ── */
  var moved = Date.now(), sig = '';
  function clearLane() { return remove(self.__ohLaneKeys.run.map(function (k) { return PRE + k; })); }
  function begin() { toLane({ action: 'START_TEST_AUTO_APPLICATION', openAutoAply: true }); }
  var starting = false;
  function startLane(cap) {
    if (lane.on || starting || off) return Promise.resolve(false);
    starting = true;
    return new Promise(function (r) { chrome.tabs.create({ url: 'about:blank', active: false }, function (t) { void chrome.runtime.lastError; r(t); }); }).then(function (t) {
      if (!t) { starting = false; return false; }
      return clearLane().then(function () {
        lane = { on: true, tab: t.id, cap: cap || 0, handed: 0, at: Date.now() };
        moved = Date.now(); sig = '';
        var s = side('second'); s.live = true; s.note = ''; s.now = null; s.jobs = {}; s.cap = cap || 0;
        return Promise.all([saveLane(), saveRun(), laneStore.set({ copilotTabId: t.id, ohJobTab: { id: t.id, ts: Date.now() }, ohAutoApplyEngaged: true, ohAutoApplyEngagedTs: Date.now() })]);
      }).then(function () { starting = false; boot(); hook(); begin(); log('second tab started: ATS jobs' + (cap ? ', up to ' + cap : '')); return true; });
    }).catch(function (e) { starting = false; log('second tab did not start: ' + e.message); return false; });
  }
  function endLane(why) {
    if (!lane.on) return Promise.resolve();
    var t = lane.tab; lane = Object.assign({}, lane, { on: false }); hook();
    var s = side('second'); s.live = false; if (why && !s.note) s.note = why; s.now = null;
    log('second tab ended' + (why ? ': ' + why : ''));
    return Promise.all([saveLane(), saveRun(), clearLane()]).then(function () { try { chrome.tabs.remove(t, function () { void chrome.runtime.lastError; }); } catch (_) {} });
  }
  var PROBLEM = /^(error|missing-questions|submission-?error|login-required|captcha-required|page-error|form-not-found|button-not-found|job-closed|already-applied|redirect-to-company-site)$/i;
  var SLOW = /myworkday|workday|oraclecloud|taleo|successfactors|icims/i;
  setInterval(function () {
    if (!lane.on || starting) return;
    laneStore.get(['isAutoProcessStartJob', 'autoApplyState', 'isAutoApplyPaused', 'ohJobActivity', 'appliedCount']).then(function (d) {
      if (!lane.on || starting) return;
      var now = Date.now();
      tabGet(lane.tab).then(function (t) { if (!t) endLane('You closed the tab'); });
      if (!d.isAutoProcessStartJob) { if (now - (lane.at || 0) > 20000) endLane(''); return; }
      laneStore.set({ ohJobTab: { id: lane.tab, ts: now }, ohAutoApplyEngaged: true, ohAutoApplyEngagedTs: now });      // also keeps this worker awake
      var a = d.autoApplyState || {}, j = a.applicationDetails || {}, x = [j.copilot_job_id, a.applicationState, a.statusMessage, a.progress, d.appliedCount].join('|');
      if (x !== sig || d.isAutoApplyPaused) { sig = x; moved = now; return; }
      var url = (j.source && j.source.apply_now_url) || '', busy = d.ohJobActivity && now - (d.ohJobActivity.ts || 0) < 30000;
      var limit = PROBLEM.test(a.applicationState || '') ? 75000 : (SLOW.test(url) ? 8 : 4) * MIN;
      if (busy && !PROBLEM.test(a.applicationState || '')) limit = 12 * MIN;
      if (now - moved < limit) return;
      moved = now; sig = '';
      log('second tab: nothing moved for ' + Math.round(limit / 1000) + ' s, on to the next job');
      toLane({ action: 'AUTO_APPLY_SKIP', skipReason: 'auto_skip', status: '4', status_message: 'Skipped automatically: no progress', applicationDetails: j.application_id ? j : undefined });
    });
  }, 5000);

  /* ── start and stop ── */
  var userStop = 0;
  function linkedInSignedIn() { return new Promise(function (r) { try { chrome.cookies.get({ url: 'https://www.linkedin.com', name: 'li_at' }, function (c) { void chrome.runtime.lastError; r(!!(c && c.value)); }); } catch (_) { r(true); } }); }
  /* A run that only looks alive: its tab is gone, or its batch was paused or ended by the server while
     the panel still said "running" (batch 500, 30 Dec). It is cleared, so the button simply works. */
  function clearDead() {
    if (!mainLive) return Promise.resolve();
    return Promise.all([tabGet(mainTab), get(['autoApplyBatch'])]).then(function (x) {
      var id = (x[1].autoApplyBatch && x[1].autoApplyBatch.batch_id) || (run && run.batch);
      if (!x[0]) return true;
      return id ? api('/batches/' + encodeURIComponent(id)).then(function (d) { return !!d && d.status !== 'running'; }, function () { return false; }) : false;
    }).then(function (dead) {
      if (!dead) return null;
      userStop = Date.now(); log('an earlier run that had already stopped was cleared');
      return set({ isAutoProcessStartJob: false, isManuallyStartJob: false, isAutoApplyPaused: false }).then(function () { return remove(['autoApplyState', 'autoApplyBatch']); }).then(function () { mainLive = false; return wait(300); });
    });
  }
  function startBoth() { return clearDead().then(startBoth1); }
  function startBoth1() {
    if (off) return Promise.resolve({ ok: false, why: 'Autofill is off. Turn it on at the top of this panel.' });
    if (mainLive || lane.on) return Promise.resolve({ ok: false, why: 'A run is already going. Stop it first.' });
    toFirst({ action: 'GET_AUTH_COOKIES' });                                           // a fresh sign-in token
    return wait(700).then(auth).then(function (a) {
      if (!a.token || !a.id) return { ok: false, why: 'You are signed out of optimhire.com. Sign in there, then start again.' };
      return linkedInSignedIn().then(function (li) {
        run = { startedAt: Date.now(), mode: 'both', total: 0, tabs: {} }; lists = {}; search = null; userStop = 0;
        side('first'); side('second');
        if (!li) { side('first').note = 'Sign in to LinkedIn in this browser, then start again'; saveRun(); return startLane(0).then(function (ok) { return { ok: ok, why: 'LinkedIn is signed out, so only the ATS tab started.' }; }); }
        return new Promise(function (r) { chrome.tabs.create({ url: 'about:blank', active: true }, function (t) { void chrome.runtime.lastError; r(t); }); }).then(function (t) {
          if (!t) return { ok: false, why: 'Chrome did not open a tab' };
          side('first').live = true; mainTab = t.id;
          return Promise.all([saveRun(), remove(['isSingleManualApplication', 'pageAutofillApplicationId', 'autoApplyBatch', 'submittedApplicationId']),
            set({ copilotTabId: t.id, ohJobTab: { id: t.id, ts: Date.now() }, isAutoApplyPaused: false, isSuccessProcessing: false, isErrorProcessing: false, ohAutoApplyEngaged: true, ohAutoApplyEngagedTs: Date.now() })]).then(function () {
            toFirst({ action: 'START_TEST_AUTO_APPLICATION', openAutoAply: true });
            return startLane(0);
          }).then(function () { return { ok: true }; });
        });
      });
    });
  }
  function toFirst(msg) { if (typeof self.__ohDispatch === 'function') self.__ohDispatch(msg); }
  function stopLane() { if (!lane.on) return; toLane({ type: 'AUTO_APPLY_STOP' }); endLane('Stopped'); }
  add.call(ev, function (msg, sender, reply) {
    if (!msg) return undefined;
    if (msg.type === 'OH_TWO_START') { ready.then(startBoth).then(reply, function (e) { reply({ ok: false, why: String((e && e.message) || e) }); }); return true; }
    if (msg.type === 'OH_TWO_STOP') { userStop = Date.now(); if (mainLive) toFirst({ type: 'AUTO_APPLY_STOP' }); stopLane(); reply({ ok: true }); return undefined; }
    if (msg.type === 'OH_TWO_SKIP') { toLane({ action: 'AUTO_APPLY_SKIP', skipReason: 'user_skip', status: '4' }); reply({ ok: true }); return undefined; }
    if (msg.type === 'OH_LINKEDIN_LIMIT' && sender && sender.tab && sender.tab.id === mainTab && mainLive) {
      var at = side('first').now;
      if (!at || !onLinkedIn(at.url) || later.some(function (x) { return x.id === at.id; })) return undefined;       // said twice by the same page
      limitUntil = Date.now() + LIMIT_FOR; var lim = {}; lim[LIMIT] = limitUntil; set(lim);
      side('first').note = LIMIT_NOTE; putAside(at); saveRun(); log(LIMIT_NOTE);
      /* OptimHire may still be opening this job (its state names the one before): a skip now would be lost or undone. */
      (function when(left) {
        return get(['autoApplyState', 'isAutoProcessStartJob', 'isAutoApplyPaused']).then(function (d) {
          var ad = (d.autoApplyState || {}).applicationDetails, now = side('first').now;
          if (!d.isAutoProcessStartJob || !now || now.id !== at.id || left <= 0) return null;
          if (d.isAutoApplyPaused || !ad || String(ad.copilot_job_id) !== at.id || Date.now() - at.at < 7000) return wait(500).then(function () { return when(d.isAutoApplyPaused ? left : left - 1); });
          return toFirst({ action: 'AUTO_APPLY_SKIP', skipReason: 'auto_skip', status: '4', status_message: 'LinkedIn daily Easy Apply limit: put aside for later', applicationDetails: ad });
        });
      })(80);
      return undefined;
    }
    /* Your Stop, from the panel or optimhire.com, stops both. */
    if (msg.type === 'AUTO_APPLY_STOP' || msg.type === 'MANUAL_APPLY_STOP') { userStop = Date.now(); stopLane(); }
    return undefined;
  });

  /* ── a batch that stopped part-way ── */
  function afterFirst(tab) {
    var r = run; if (!r) return;
    var s = side('first'); s.live = false; s.now = null; saveRun();
    if (r.mode !== 'batch' || userStop > r.startedAt || off) return;      // your own Stop is left alone
    wait(4000).then(function () {
      if (mainLive || run !== r || userStop > r.startedAt) return null;
      return Promise.all([api('/batches/' + encodeURIComponent(r.batch)), tabGet(tab)]).then(function (x) {
        var d = x[0], t = x[1], p = (d && d.progress) || {};
        if (!d || !/^(running|paused)$/.test(d.status || '') || (d.status === 'paused' && d.paused_reason !== 'inactive') || !(p.done < p.total)) return null;
        if (!t) { return api('/batches/' + encodeURIComponent(r.batch) + '/action', { method: 'POST', data: { action: 'pause' } }).then(function () { s.note = 'You closed the tab: the batch is paused'; saveRun(); }); }
        if ((r.resumed || 0) >= 3) { s.note = 'Stopped at ' + p.done + ' of ' + p.total + ' and could not go on'; saveRun(); return api('/batches/' + encodeURIComponent(r.batch) + '/action', { method: 'POST', data: { action: 'pause' } }); }
        r.resumed = (r.resumed || 0) + 1;
        /* A job opened but never reported keeps the server waiting for it. */
        var open = Object.keys(s.jobs).filter(function (k) { return s.jobs[k] === 'open'; });
        return Promise.all(open.map(function (app) {
          return api('/application/' + encodeURIComponent(app) + '/status', { method: 'PUT', data: { status: '2', status_message: 'No result from the job page', applied_screenshot_url: '', screenshot_txt: '',
            error: JSON.stringify({ reason: 'no result' }), ats_name: '', job_apply_type: 1 } }).then(function () { record('first', app, '2'); }, noop);
        })).then(function () {
          return d.status === 'paused' ? api('/batches/' + encodeURIComponent(r.batch) + '/action', { method: 'POST', data: { action: 'resume' } }) : null;
        }).then(function () { return set({ copilotTabId: tab }); }).then(function () {
          log('batch ' + r.batch + ' stopped at ' + p.done + ' of ' + p.total + ': carrying on (' + r.resumed + '/3)');
          s.live = true; s.note = ''; saveRun();
          autoGo = true; toFirst({ action: 'START_AUTO_APPLY_BATCH', batchId: r.batch });
        });
      });
    }).catch(function (e) { log('batch check: ' + ((e && e.message) || e)); });
  }
  chrome.storage.onChanged.addListener(function (c, area) {
    if (area !== 'local') return;
    if (c.copilotTabId && c.copilotTabId.newValue != null) mainTab = c.copilotTabId.newValue;
    if (c.ohTwoTabs) twoOn = c.ohTwoTabs.newValue !== false;
    if (c.isAutoProcessStartJob) {
      var was = mainLive; mainLive = !!c.isAutoProcessStartJob.newValue;
      if (was && !mainLive) afterFirst(mainTab);
      /* Resume on optimhire.com after a stop brings the second tab back too. */
      if (!was && mainLive) { if (!autoGo && run && !lane.on) { run.askedSecond = false; asked = ''; } autoGo = false; }
    }
    if (c.ohAutomationDisabled) { off = c.ohAutomationDisabled.newValue === true; if (off) { userStop = Date.now(); stopLane(); } }
    /* Pause and Resume hold both tabs. */
    if (c.isAutoApplyPaused && lane.on && !!c.isAutoApplyPaused.newValue !== !!c.isAutoApplyPaused.oldValue) laneStore.set({ isAutoApplyPaused: !!c.isAutoApplyPaused.newValue });
    if (booted && changeFns.length) { var m = self.__ohLaneChanges(c); if (Object.keys(m).length) changeFns.forEach(function (f) { try { f(m, area); } catch (_) {} }); }
  });
  /* This worker was put to sleep in the middle: the second tab goes on with its next job. */
  self.__ohTwoTabsResume = function () {
    ready.then(function () {
      if (!lane.on) return null;
      return Promise.all([laneStore.get(['isAutoProcessStartJob']), tabGet(lane.tab)]).then(function (r) {
        if (!r[1] || !r[0].isAutoProcessStartJob || off) return endLane('');
        lane.at = moved = Date.now(); boot(); hook(); begin(); log('second tab carried on after the browser put the extension to sleep');
        return null;
      });
    });
  };
  /* The first tab's run survives its page (run-keeper.js); the second tab has its own watch above. */
  try {
    importScripts('run-keeper.js');
    self.__ohRunKeeper({
      ready: ready,
      off: function () { return off; },
      laneOn: function () { return lane.on; },
      sides: function () {
        return [{ name: 'first', store: { get: get, set: set }, tab: function () { return mainTab; }, send: toFirst,
          moveTo: function (id) { mainTab = id; return set({ copilotTabId: id, ohJobTab: { id: id, ts: Date.now() } }); } }];
      }
    });
  } catch (e) { log('run keeper: ' + ((e && e.message) || e)); }
  self.__ohLimitOver = function () { limitUntil = 0; later.forEach(function (j) { if (taken) delete taken[j.id]; }); };   // tests
  self.__ohTwoTabsState = function () { return { lane: lane, run: run, counts: { first: run && run.tabs.first ? tally(run.tabs.first) : null, second: run && run.tabs.second ? tally(run.tabs.second) : null } }; };
})();
