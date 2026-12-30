/**
 * oh-light.js — optimhire.com's own pages, without the work that froze them.
 *
 * The Search Jobs / My Jobs page builds every tab at once: the same 20 jobs about 15 times over
 * (some 28,000 elements), of which one tab is on screen. With a session recorder copying the whole
 * page on top, the tab was locked long enough for Chrome to say "Page Unresponsive". Here:
 *   1. a tab is built when you first open it, not before, and is not laid out while out of sight;
 *   2. the site's session recorder (a film of the visit, for its statistics) is not loaded. The rest
 *      of its statistics is untouched, and the site copes: ad blockers stop the same file;
 *   3. a job ad with a long run of blank lines is shortened before the site tidies it. Its pattern
 *      takes twice as long for every extra blank line: 24 take seconds, 40 never finish.
 *   4. the "success stories" slider, far down the page, is set up when you come near it. Doing it at the
 *      start made Chrome lay out the whole unfinished page there and then: a fifth of the start-up freeze;
 *   5. the few scripts the page fetches while everything stands still are fetched ahead;
 *   6. the page's 2.8 MB of source is handed over without its 2,300 comments and its indentation.
 *
 * Page's own world, document_start (manifest).
 */
(function () {
  'use strict';
  if (window.__ohLight) return;
  window.__ohLight = true;

  /* 1. Tabs out of sight */
  try {
    var style = document.createElement('style');
    style.id = 'oh-light';
    style.textContent = 'md-tab-content:not(.md-active){content-visibility:hidden}';
    (document.head || document.documentElement).appendChild(style);
  } catch (_) {}

  /* The tabs' own directive (Angular Material) fills every tab at the start. A tab that is not the open
     one now waits until it is; what fills it is the same code. Set before the site starts, which it
     does on DOMContentLoaded: this listener was added first. */
  var hooked = false;
  function lateTabs() {
    if (hooked) return;
    try {
      window.angular.module('material.components.tabs').config(['$provide', function ($provide) {
        $provide.decorator('mdTabsTemplateDirective', ['$delegate', function (list) {
          list.forEach(function (dir) {
            var compile = dir.compile;
            dir.compile = function () {
              var link = compile.apply(this, arguments);
              if (typeof link !== 'function') return link;
              return function (scope, el, attr) {
                var self = this, args = arguments;
                if (!attr.mdConnectedIf || scope.connected) return link.apply(self, args);   // a tab's name, or the open tab
                var stop = scope.$watch('connected', function (open) { if (open) { stop(); link.apply(self, args); } });
              };
            };
          });
          return list;
        }]);
      }]);
      hooked = true;
    } catch (_) {}
  }

  /* 4. Sliders */
  function lateSliders($) {
    if (!window.IntersectionObserver) return;
    var made = $.fn.owlCarousel && lazy($.fn.owlCarousel);
    function lazy(real) {
      var f = function (arg) {
        if (typeof arg === 'string') return real.apply(this, arguments);          // "destroy", "next"...
        var args = arguments;
        this.each(function () {
          var el = this;
          if (!el.parentElement || $(el).data('owl.carousel')) return void real.apply($(el), args);
          if (el.__ohWait) return void el.__ohWait.push(args);
          var todo = el.__ohWait = [args];
          /* the slider itself is display:none until it is set up, so its parent is watched */
          new IntersectionObserver(function (seen, ob) {
            if (!seen.some(function (x) { return x.isIntersecting; })) return;
            ob.disconnect(); el.__ohWait = null;
            todo.forEach(function (a) { real.apply($(el), a); });
          }, { rootMargin: '600px' }).observe(el.parentElement);
        });
        return this;
      };
      for (var k in real) f[k] = real[k];
      return f;
    }
    Object.defineProperty($.fn, 'owlCarousel', { configurable: true, enumerable: true, get: function () { return made; }, set: function (v) { made = typeof v === 'function' ? lazy(v) : v; } });
  }

  /* 5. Scripts inside the page's source are fetched by jQuery one at a time with the page stopped. The ones
     seen last time are asked for at the start; one that is not there yet, or new, is fetched as before. */
  var KEEP = 'oh-light-scripts', ahead = {}, seen = [];
  var OWN_RE = /^(?:https:\/\/optimhire\.com)?\/(?!\/)[^?#]+\.js(?:\?|$)/i;
  try {
    JSON.parse(localStorage.getItem(KEEP) || '[]').slice(0, 8).forEach(function (u) {
      if (!OWN_RE.test(u)) return;
      fetch(u, { credentials: 'same-origin' }).then(function (r) { return r.ok && /javascript/i.test(r.headers.get('content-type') || '') ? r.text() : null; })
        .then(function (t) { if (t) ahead[u] = t; }).catch(function () {});
    });
  } catch (_) {}
  function scriptsAhead($) {
    var real = $._evalUrl;
    if (typeof real !== 'function' || typeof $.globalEval !== 'function') return;
    $._evalUrl = function (url) {
      if (OWN_RE.test(url) && seen.indexOf(url) === -1 && seen.length < 8) { seen.push(url); try { localStorage.setItem(KEEP, JSON.stringify(seen)); } catch (_) {} }
      if (!Object.prototype.hasOwnProperty.call(ahead, url)) return real.apply(this, arguments);
      $.globalEval(ahead[url]);
    };
  }

  /* 6. The page's source: comments out, runs of white space down to one character (a space still parts words).
     Scripts, styles and texts that keep their spaces are left as they are. */
  var KEEP_RE = /<(script|style|pre|textarea)\b[\s\S]*?<\/\1\s*>/gi;
  function lighter(html) {
    var out = '', at = 0, m;
    var thin = function (t) { return t.replace(/<!--(?!\s*directive:)[\s\S]*?-->/g, '').replace(/>\s{2,}</g, '>\n<'); };
    /* a comment may hold half a script: those go first, with the scripts themselves out of reach */
    html = html.replace(/<!--(?!\s*directive:)[\s\S]*?-->|<(script|style|pre|textarea)\b[\s\S]*?<\/\1\s*>/gi, function (x, tag) { return tag ? x : ''; });
    KEEP_RE.lastIndex = 0;
    while ((m = KEEP_RE.exec(html))) { out += thin(html.slice(at, m.index)) + m[0]; at = m.index + m[0].length; }
    return out + thin(html.slice(at));
  }
  function lighterPages() {
    window.angular.module('material.components.tabs').config(['$httpProvider', function (p) {
      p.interceptors.push(function () {
        return { response: function (r) {
          try { if (typeof r.data === 'string' && r.data.length > 100000 && /\/developers\/[\w-]+(?:\?|$)/.test(r.config.url) && /^\s*</.test(r.data)) r.data = lighter(r.data); } catch (_) {}
          return r;
        } };
      });
    }]);
  }

  var eased = false;
  function start() {
    lateTabs();
    if (eased || !window.jQuery || !window.angular) return;
    eased = true;
    [function () { lateSliders(window.jQuery); }, function () { scriptsAhead(window.jQuery); }, lighterPages].forEach(function (f) { try { f(); } catch (_) {} });
  }
  document.addEventListener('readystatechange', start, true);
  document.addEventListener('DOMContentLoaded', start, true);

  /* 2. The session recorder */
  var RECORDER_RE = /^https:\/\/[a-z0-9.-]*posthog\.com\/static\/(?:[\w.-]+\/)?(?:posthog-recorder|lazy-recorder|recorder(?:-v2)?)\.js/i;
  try {
    var d = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    if (d && d.set && d.configurable) {
      Object.defineProperty(HTMLScriptElement.prototype, 'src', {
        configurable: true, enumerable: d.enumerable, get: d.get,
        set: function (v) {
          if (!RECORDER_RE.test(String(v))) return d.set.call(this, v);
          this.type = 'text/plain';                 // never fetched, never run
          var el = this;
          setTimeout(function () { try { el.dispatchEvent(new Event('error')); } catch (_) {} }, 0);
        },
      });
    }
  } catch (_) {}

  window.__ohLighter = lighter;   // the tests read it

  /* 3. Runs of blank lines in a job ad */
  var RUN_RE = /(?:\s|\\n|<br\s*\/?>|<\/?(?:p|div)(?:\s[^>]*)?>)+/gi;
  var BREAK_RE = /\n|\\n|<br\s*\/?>|<\/(?:p|div)>/gi;
  var HTML_RE = /<\/?(p|div|ul|ol|li|br|h[1-6]|strong|b|em|span)\b[^>]*>/i;
  function shorten(text) {
    if (typeof text !== 'string') return text;
    var gap = HTML_RE.test(text) ? '<br><br>' : '\n\n';
    return text.replace(RUN_RE, function (run) { return (run.match(BREAK_RE) || []).length > 6 ? gap : run; });
  }
  try {
    var real;
    Object.defineProperty(window, 'formatJobDescriptionHtml', {
      configurable: true, enumerable: true,
      get: function () { return real; },
      set: function (f) { real = typeof f === 'function' ? function (text) { return f.call(this, shorten(text)); } : f; },
    });
  } catch (_) {}
})();
