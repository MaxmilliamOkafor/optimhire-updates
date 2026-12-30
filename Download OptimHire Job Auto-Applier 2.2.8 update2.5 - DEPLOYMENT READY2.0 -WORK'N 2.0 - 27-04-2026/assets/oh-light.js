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
  document.addEventListener('readystatechange', lateTabs, true);
  document.addEventListener('DOMContentLoaded', lateTabs, true);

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
