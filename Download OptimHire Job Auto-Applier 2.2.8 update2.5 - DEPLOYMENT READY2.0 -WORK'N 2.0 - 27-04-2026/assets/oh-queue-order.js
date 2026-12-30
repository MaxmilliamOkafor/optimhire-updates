/**
 * oh-queue-order.js — optimhire.com's own job lists: ATS jobs first, job boards after,
 * Reed last.
 *
 * The site lists the jobs it found for you in its own order, so reed.co.uk,
 * eFinancialCareers and other boards' jobs came before jobs on the employer's own ATS
 * (the quickest to apply to and the ones that reach the hiring team). Every list of jobs
 * in optimhire.com's replies (/api/…) is put in this order before the page sees it:
 *   ATS in your order (Greenhouse, Workable, SmartRecruiters, Workday, Oracle, iCIMS, Lever,
 *   Ashby, BambooHR…) → company career sites → job boards / recruiters → Reed.
 * Order within each group is kept; nothing is added or removed. The service worker
 * (oh-bg.js, "ATS jobs first, Reed last") does the same for the next job it asks for.
 *
 * Runs in the page's own world (manifest "world": "MAIN") at document_start, before the
 * site's scripts.
 *
 * The Search Jobs list (SearchJobController/matchingJobs) comes 20 jobs a page and scores job boards
 * highest, so ordering one page is not enough: its page 1 was LinkedIn only. Each page is put together
 * here from one search per group (Greenhouse, Workable, SmartRecruiters, Workday, Lever, Ashby, the
 * other ATS, job boards, Reed): the same search, limited to that group's job sites. The groups never
 * overlap, so nothing is lost, shown twice or added; the page numbers and the total stay the site's.
 * If any of those searches fails, the site's own request goes out as it was.
 *
 * Off when "Quickest ATS first" is off (optimhire-patch.js marks the page
 * with data-oh-ats-first="0").
 */
(function () {
  'use strict';
  if (window.__ohQueueOrder) return;
  window.__ohQueueOrder = true;

  /* Your order: Greenhouse, Workable, SmartRecruiters, Workday, Oracle, iCIMS, Lever, Ashby, BambooHR,
     Jobvite, Teamtailor, Recruitee, Breezy, JazzHR, SuccessFactors, then the other ATS (as oh-bg.js). */
  var ATS_ORDER = [/greenhouse\.io|grnh\.se/, /workable/, /smartrecruiters/, /myworkdayjobs|myworkdaysite|myworkday\.com|workdayjobs|\.workday\.com/,
    /oraclecloud|careers\.oracle\.com/, /icims/, /lever\.co/, /ashbyhq/, /bamboohr/, /jobvite/, /teamtailor/, /recruitee/, /breezy\.hr/, /jazzhr|resumatorapi|applytojob/,
    /successfactors|sapsf/, /pinpointhq/, /rippling/, /comeet/, /personio/,
    /freshteam|manatal|careers-page\.com|recooty|gohire|forhyre|homerun|dover\.com|jobs\.gem\.com|join\.com|factorialhr|careerpuck|trakstar|softgarden|heyrecruit|careers\.hibob|hr-manager|jobylon|teamdash|traffit|people-jobs|revolutpeople|isolvedhire|talemetry|zohorecruit/,
    /taleo/, /paylocity|ultipro|ukg\.com|adp\.com|avature|bullhorn|dayforcehcm|brassring|csod\.com|paycom|paycor|zohorecruit/];
  var BOARD_HOST_RE = new RegExp('(^|\\.)(' + [
    'linkedin', 'indeed', 'glassdoor', 'ziprecruiter', 'adzuna', 'dice', 'monster', 'totaljobs', 'cwjobs', 'jobsite', 'cv-library',
    'caterer', 'milkround', 'efinancialcareers', 'efinancial', 'irishjobs', 'jobs\\.ie', 'nijobs', 'recruitireland', 'jobs\\.ac\\.uk',
    'simplyhired', 'careerbuilder', 'jooble', 'careerjet', 'jora', 'talent\\.com', 'neuvoo', 'lensa', 'snagajob', 'theladders', 'ladders',
    'hired', 'wellfound', 'angel\\.co', 'otta', 'welcometothejungle', 'builtin[a-z]*', 'stepstone', 'xing', 'seek', 'jobstreet', 'naukri',
    'foundit', 'bayt', 'gulftalent', 'workinstartups', 'jobserve', 'technojobs', 'jobs\\.theguardian', 'guardianjobs', 'charityjob',
    'escapethecity', 'idealist', 'remoteok', 'weworkremotely', 'remotive', 'flexjobs', 'himalayas', 'jobgether', 'jobleads', 'jobright',
    'hiring\\.cafe', 'getwork', 'joblist', 'clearancejobs', 'usajobs', 'civilservicejobs', 'findajob', 'jobs\\.nhs', 'hays', 'michaelpage',
    'pagepersonnel', 'roberthalf', 'randstad', 'adecco', 'jobteaser', 'gradcracker', 'targetjobs', 'prospects', 'jobindex',
    'infojobs', 'computrabajo', 'catho', 'bumeran', 'apec', 'jobat', 'jobs\\.ch', 'karriere\\.at', 'pracuj',
    'jobrapido', 'trovit', 'mitula', 'dailyremote', 'workingnomads', 'nodesk', 'jobbank', 'workopolis', 'eluta',
  ].join('|') + ')\\.', 'i');
  var BOARD_NAME_RE = /\b(linkedin|indeed|ziprecruiter|adzuna|dice|glassdoor|monster|totaljobs|cwjobs|jobsite|cv-?library|e-?financial ?careers|efc|irishjobs|jobs\.ie|stepstone|careerjet|jooble|simplyhired|careerbuilder|talent\.com|seek|naukri|wellfound|otta|welcome to the jungle|built ?in|hays|michael page|robert half|randstad|adecco|guardian jobs|jobserve|hired)\b/i;
  var ATS_NAME_RE = /greenhouse|lever|ashby|workable|smartrecruiters|recruitee|teamtailor|bamboo|breezy|jazz|pinpoint|rippling|comeet|personio|jobvite|workday|icims|successfactors|oracle|taleo|paylocity|ultipro|adp|avature/i;

  function on() { return document.documentElement.getAttribute('data-oh-ats-first') !== '0'; }
  function str(v) { return typeof v === 'string' ? v : ''; }
  function applyUrl(o) {
    var src = o.source && typeof o.source === 'object' ? o.source : {};
    return str(src.apply_now_url) || str(o.apply_now_url) || str(o.apply_url) || str(o.applyUrl) || str(o.application_url) ||
           str(src.job_url) || str(o.job_url) || str(o.jobUrl) || (/^https?:/i.test(str(o.url)) ? o.url : '');
  }
  function names(o) {
    var src = o.source && typeof o.source === 'object' ? o.source : {};
    var ai = o.additional_info && typeof o.additional_info === 'object' && !Array.isArray(o.additional_info) ? o.additional_info : {};
    return [o.ats_name, o.atsName, o.job_board, o.jobBoard, o.source_name, o.platform, o.jobsite, src.source_name, src.job_board, ai.source_name]
      .map(str).filter(Boolean).join(' ');
  }
  function looksLikeJob(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    var titled = !!(o.title || o.job_title || o.jobTitle || o.position || (o.source && (o.source.job_title || o.source.title)));
    return titled && !!(applyUrl(o) || names(o));
  }
  /* Lower = sooner. Where you apply decides first; where the job was found only when that is unknown. */
  function rank(o) {
    var url = applyUrl(o), host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch (_) {}
    var lu = url.toLowerCase(), i;
    if (host) {
      if (/(^|\.)reed\.co\.uk$/.test(host)) return 99;
      if (/(^|\.)efinancialcareers\.[a-z.]+$/.test(host)) return 100;   // after Reed, last of all
      if (BOARD_HOST_RE.test(host + '.')) return /(^|\.)linkedin\./.test(host) ? 40 : /(^|\.)indeed\./.test(host) ? 41 : 45;
      for (i = 0; i < ATS_ORDER.length; i++) if (ATS_ORDER[i].test(lu)) return i;
    }
    var n = names(o);
    if (/\breed\b/i.test(n)) return 99;
    if (/e-?financial ?careers|\befc\b/i.test(n)) return 100;
    if (BOARD_NAME_RE.test(n)) return 45;
    if (ATS_NAME_RE.test(n)) return 22;               // an ATS by name only: after the known ones
    return 30;                                     // a company's own career site
  }
  /* A copy of `v` with every list of jobs in order, or null when nothing moved. */
  function reorder(v, depth) {
    if (depth > 8 || !v || typeof v !== 'object') return null;
    var changed = false, out;
    if (Array.isArray(v)) {
      var jobs = v.filter(looksLikeJob).length;
      out = v.map(function (x) { var r = reorder(x, depth + 1); if (r) { changed = true; return r; } return x; });
      if (out.length >= 2 && jobs >= Math.max(2, Math.ceil(out.length * 0.8))) {
        var keyed = out.map(function (x, i) { return { x: x, i: i, r: looksLikeJob(x) ? rank(x) : 50 }; });
        keyed.sort(function (a, b) { return a.r - b.r || a.i - b.i; });
        if (keyed.some(function (k, i) { return k.i !== i; })) { changed = true; out = keyed.map(function (k) { return k.x; }); }
      }
      return changed ? out : null;
    }
    out = {};
    for (var k in v) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
      var r = reorder(v[k], depth + 1);
      if (r) { changed = true; out[k] = r; } else out[k] = v[k];
    }
    return changed ? out : null;
  }
  function reorderText(text) {
    if (!on() || typeof text !== 'string' || text.length < 20 || text.length > 5e6) return null;
    var c = text.charAt(0);
    if (c !== '{' && c !== '[') return null;
    try { var r = reorder(JSON.parse(text), 0); return r ? JSON.stringify(r) : null; } catch (_) { return null; }
  }
  var MATCH_RE = /\/SearchJobController\/matchingJobs\/?$/i;
  function wants(url) {
    try {
      var u = new URL(String(url || ''), location.href);
      return /(^|\.)optimhire\.com$/i.test(u.hostname) && (/\/api\//i.test(u.pathname) || MATCH_RE.test(u.pathname));
    } catch (_) { return false; }
  }

  /* ── The Search Jobs list, group by group ── */
  var PAGE = 20, COUNT_TTL_MS = 10 * 60 * 1000;
  var FIRST = [['greenhouse'], ['workable'], ['smartrecruiters'], ['workday'], ['lever'], ['ashby']];
  /* What the site's "All Employer Website Jobs" box stands for (developers/getJobSiteList, 29 Dec 2026),
     used until the site's own list has been read. */
  var CAREER = ['greenhouse', 'breezyhr', 'jazzhr', 'manatal', 'jobvite', 'lever', 'gohire', 'ashby', 'rippling', 'bamboohr',
    'paylocity', 'recruitee', 'recooty', 'comeet', 'smartrecruiters', 'freshteam', 'workable'];
  var LAST = ['reed', 'efinancialcareers'];
  var careerRead = null, counts = {};
  function isList(v) { return Array.isArray(v); }
  function low(v) { return String(v).trim().toLowerCase(); }
  /* The groups for the job sites you ticked, or null when there is nothing to put in order. */
  function groupsFor(filters, career) {
    if (!filters || !isList(filters.jobsite_desktop)) return null;
    var ticked = filters.jobsite_desktop.map(low).filter(Boolean);
    var ats = Number(filters.career_jobsite_desktop) === 1 ? career.map(low) : [];
    ticked.forEach(function (k) { if (k === 'workday' || career.map(low).indexOf(k) >= 0) ats.push(k); });
    ats = ats.filter(function (k, i) { return ats.indexOf(k) === i; });
    var boards = ticked.filter(function (k) { return ats.indexOf(k) < 0; });
    if (!ats.length) return null;
    var out = [], used = {};
    FIRST.forEach(function (g) {
      var have = g.filter(function (k) { return ats.indexOf(k) >= 0; });
      if (have.length) { out.push(have); have.forEach(function (k) { used[k] = 1; }); }
    });
    var rest = ats.filter(function (k) { return !used[k]; });
    if (rest.length) out.push(rest);
    var b = boards.filter(function (k) { return LAST.indexOf(k) < 0; });
    if (b.length) out.push(b);
    LAST.forEach(function (k) { if (boards.indexOf(k) >= 0) out.push([k]); });
    return out.length > 1 ? out : null;
  }
  function post(url, headers, body) {
    return realFetch.call(window, url, { method: 'POST', credentials: 'same-origin', headers: headers, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function careerSites(url, headers, body) {
    if (careerRead) return careerRead;
    var u = url.replace(/SearchJobController\/matchingJobs.*$/i, 'developers/getJobSiteList');
    careerRead = post(u, headers, { developer_id: body.developer_id, Auth_Token: body.Auth_Token }).then(function (d) {
      var gs = d && d.data && d.data.job_site_groups, out = [];
      (isList(gs) ? gs : []).forEach(function (g) { if (g && Number(g.is_career) === 1 && isList(g.sites)) out = out.concat(g.sites); });
      return out.length ? out : CAREER;
    }).catch(function () { careerRead = null; return CAREER; });
    return careerRead;
  }
  /* The places and keywords you saved. After a reload the site searches with an older copy kept in the
     profile (location_keyword, search_keyword) instead of the saved preferences, and it saves places
     without their country code, which its search needs. Both are put right here. */
  var isoOf = null;
  function countryCode(name) {
    if (!isoOf) {
      isoOf = { uk: 'GB', 'great britain': 'GB', england: 'GB', usa: 'US', 'united states of america': 'US', 'czech republic': 'CZ', uae: 'AE' };
      try {
        var dn = new Intl.DisplayNames(['en'], { type: 'region' });
        for (var a = 65; a < 91; a++) for (var b = 65; b < 91; b++) {
          var c = String.fromCharCode(a, b), n = '';
          if (/^(UK|EU|EZ|UN|XA|XB|QO|ZZ)$/.test(c)) continue;
          try { n = dn.of(c); } catch (_) {}
          if (n && n !== c && !isoOf[low(n)]) isoOf[low(n)] = c;
        }
      } catch (_) {}
    }
    return isoOf[low(name)] || '';
  }
  function withParts(place, old) {
    if (isList(place.address_components) && place.address_components.length) return place;
    for (var i = 0; i < old.length; i++) if (old[i] && place.place_id && old[i].place_id === place.place_id && isList(old[i].address_components)) return old[i];
    var bits = String(place.name || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var code = bits.length ? countryCode(bits[bits.length - 1]) : '';
    if (!code) return place;
    var parts = [{ long_name: bits[bits.length - 1], short_name: code, types: ['country', 'political'] }];
    if (bits.length > 1) parts.unshift({ long_name: bits[0], short_name: bits[0], types: ['locality', 'political'] });
    return Object.assign({}, place, { address_components: parts });
  }
  function savedSearch(body) {
    var m = body.matching_job_filter, f = m && m.filters;
    if (!f) return body;
    var out = Object.assign({}, m), old = [];
    try { old = typeof m.location_keyword === 'string' ? JSON.parse(m.location_keyword || '[]') : m.location_keyword || []; } catch (_) {}
    if (!isList(old)) old = [];
    var places = f.location_keywords;
    if (typeof places === 'string') { try { places = JSON.parse(places); } catch (_) { places = null; } }
    if (isList(places) && places.length) out.location_keyword = JSON.stringify(places.map(function (x) {
      var y = withParts(x || {}, old); y = Object.assign({}, y); delete y.$$hashKey; return y; }));
    if (isList(f.search_keywords) && f.search_keywords.length) out.search_keyword = f.search_keywords.join(',');
    return Object.assign({}, body, { matching_job_filter: out });
  }
  function keyOf(body) {
    var b = {};
    for (var k in body) if (k !== 'pageIndex' && k !== 'Auth_Token' && k !== 'api_type' && k !== 'is_sort_by') b[k] = body[k];
    return JSON.stringify(b);
  }
  /* One page of the list: {status, allData, count, …}, the shape the site expects. */
  function orderedPage(url, headers, body) {
    var page = Math.max(1, parseInt(body.pageIndex, 10) || 1), key = keyOf(body);
    var again = body.api_type === 'rematch';
    var first = null;
    function search(group, n) {
      var f = Object.assign({}, body.matching_job_filter);
      f.filters = Object.assign({}, f.filters, { jobsite_desktop: group, career_jobsite_desktop: 0 });
      return post(url, headers, Object.assign({}, body, { pageIndex: n, api_type: '', is_sort_by: '', matching_job_filter: f })).then(function (d) {
        if (!d || !isList(d.allData) || isNaN(parseInt(d.count, 10))) throw new Error('not a job list');
        return d;
      });
    }
    /* New preferences ("rematch") and a new sort order are saved by the site's own request: that one goes first, whole. */
    var saved = again || body.is_sort_by ? post(url, headers, body) : Promise.resolve(null);
    return saved.then(function (d) {
      first = d;
      return careerSites(url, headers, body);
    }).then(function (career) {
      var groups = groupsFor(body.matching_job_filter && body.matching_job_filter.filters, career);
      if (!groups) return null;
      var known = counts[key], fresh = known && !again && page > 1 && Date.now() - known.ts < COUNT_TTL_MS && known.n.length === groups.length;
      var pages = {};
      var ready = fresh ? Promise.resolve(known.n) : Promise.all(groups.map(function (g, i) {
        return search(g, 1).then(function (d) { pages[i + ':1'] = d; return parseInt(d.count, 10) || 0; });
      })).then(function (n) { counts[key] = { n: n, ts: Date.now() }; return n; });
      return ready.then(function (n) {
        var from = (page - 1) * PAGE, to = page * PAGE, at = 0, wanted = [], total = 0;
        n.forEach(function (c, i) {
          var a = Math.max(from, at) - at, b = Math.min(to, at + c) - at;
          if (b > a) for (var q = Math.floor(a / PAGE); q * PAGE < b; q++) wanted.push({ g: i, page: q + 1, a: Math.max(0, a - q * PAGE), b: Math.min(PAGE, b - q * PAGE) });
          at += c; total += c;
        });
        return Promise.all(wanted.map(function (w) { return pages[w.g + ':' + w.page] || search(groups[w.g], w.page); })).then(function (got) {
          var seen = {}, list = [];
          got.forEach(function (d, i) {
            d.allData.slice(wanted[i].a, wanted[i].b).forEach(function (j) { var id = String(j && (j.id || j.job_id)); if (!seen[id]) { seen[id] = 1; list.push(j); } });
          });
          if (!list.length && total > from) throw new Error('empty page');
          return Object.assign({}, first || got[0] || {}, { status: got[0] ? got[0].status : 1, allData: list, count: total,
            offset_result_start: total ? from + 1 : 0, offset_result_end: Math.min(to, total) });
        });
      });
    });
  }
  function canOrder(url, text) {
    if (!on() || typeof text !== 'string' || typeof realFetch !== 'function') return null;
    try {
      if (!MATCH_RE.test(new URL(url, location.href).pathname)) return null;
      var b = JSON.parse(text);
      return b && b.matching_job_filter && groupsFor(b.matching_job_filter.filters, CAREER) ? savedSearch(b) : null;
    } catch (_) { return null; }
  }

  /* fetch */
  var realFetch = window.fetch;
  if (typeof realFetch === 'function') {
    window.fetch = function (input, init) {
      var p = realFetch.apply(this, arguments);
      var url = '';
      try { url = typeof input === 'string' ? input : (input && input.url) || String(input || ''); } catch (_) {}
      if (!wants(url)) return p;
      return p.then(function (res) {
        try {
          if (!res || !res.ok || !/json/i.test(res.headers.get('content-type') || '')) return res;
          return res.clone().text().then(function (text) {
            var out = reorderText(text);
            if (out == null) return res;
            var h = new Headers(res.headers);
            h.delete('content-length'); h.delete('content-encoding');
            var r = new Response(out, { status: res.status, statusText: res.statusText, headers: h });
            try { Object.defineProperty(r, 'url', { value: res.url }); } catch (_) {}
            return r;
          }, function () { return res; });
        } catch (_) { return res; }
      });
    };
  }

  /* XMLHttpRequest (axios and most site code) */
  var proto = window.XMLHttpRequest && XMLHttpRequest.prototype;
  var rtDesc = proto && Object.getOwnPropertyDescriptor(proto, 'responseText');
  var rDesc = proto && Object.getOwnPropertyDescriptor(proto, 'response');
  if (proto && rtDesc && rtDesc.get && rDesc && rDesc.get && rtDesc.configurable && rDesc.configurable) {
    var realOpen = proto.open;
    var urls = new WeakMap(), cooked = new WeakMap();
    var asked = new WeakMap(), realSend = proto.send, realHeader = proto.setRequestHeader, realAbort = proto.abort;
    proto.open = function (method, url) {
      try {
        urls.set(this, String(url || '')); cooked.delete(this);
        var was = asked.get(this); if (was) was.gone = true;
        if (/^post$/i.test(method) && MATCH_RE.test(String(url).split(/[?#]/)[0])) asked.set(this, { open: arguments, headers: {} });
        else asked.delete(this);
      } catch (_) {}
      return realOpen.apply(this, arguments);
    };
    proto.setRequestHeader = function (k, v) {
      var a = asked.get(this);
      if (a) a.headers[k] = a.headers[k] ? a.headers[k] + ', ' + v : v;
      return realHeader.apply(this, arguments);
    };
    proto.abort = function () {
      var a = asked.get(this);
      if (a && a.waiting) { a.gone = true; a.waiting = false; try { this.dispatchEvent(new ProgressEvent('abort')); } catch (_) {} }
      return realAbort.apply(this, arguments);
    };
    proto.send = function (text) {
      var a = asked.get(this), xhr = this, args = arguments;
      var body = a && a.open[2] !== false ? canOrder(String(a.open[1]), text) : null;
      if (!body) return realSend.apply(this, args);
      a.waiting = true;
      orderedPage(new URL(String(a.open[1]), location.href).href, a.headers, body).then(function (d) {
        if (a.gone) return;
        a.waiting = false;
        if (!d) return realSend.apply(xhr, args);
        /* The page's own request then reads the finished list, so its handlers run as usual. */
        var u = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: 'application/json' }));
        xhr.addEventListener('loadend', function () { URL.revokeObjectURL(u); }, { once: true });
        var type = xhr.responseType;
        realOpen.call(xhr, 'GET', u, true); xhr.responseType = type;
        urls.set(xhr, String(a.open[1]));
        realSend.call(xhr);
      }).catch(function () {
        if (a.gone) return;
        a.waiting = false;
        realSend.apply(xhr, args);                      // the site's own request, as it was
      });
    };
    var cook = function (xhr) {
      if (xhr.readyState !== 4 || !wants(urls.get(xhr))) return null;
      if (cooked.has(xhr)) return cooked.get(xhr);
      var out = null;
      try {
        var t = xhr.responseType;
        if (t === '' || t === 'text') out = reorderText(rtDesc.get.call(xhr));
        else if (t === 'json' && on()) out = reorder(rDesc.get.call(xhr), 0);
      } catch (_) { out = null; }
      cooked.set(xhr, out);
      return out;
    };
    Object.defineProperty(proto, 'responseText', {
      configurable: true, enumerable: rtDesc.enumerable,
      get: function () { var c = cook(this); return typeof c === 'string' ? c : rtDesc.get.call(this); },
    });
    Object.defineProperty(proto, 'response', {
      configurable: true, enumerable: rDesc.enumerable,
      get: function () {
        var c = cook(this);
        if (c == null) return rDesc.get.call(this);
        var t = this.responseType;
        if (t === 'json') return typeof c === 'object' ? c : rDesc.get.call(this);
        if (t === '' || t === 'text') return typeof c === 'string' ? c : rDesc.get.call(this);
        return rDesc.get.call(this);
      },
    });
  }
})();
