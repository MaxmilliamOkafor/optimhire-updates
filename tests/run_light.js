/* node tests/run_light.js <extension folder> — optimhire.com's page is not frozen by its own work. */
const fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');
const src = fs.readFileSync(path.join(process.argv[2], 'assets/oh-light.js'), 'utf8');
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'ok   ' : 'FAIL ') + n); };
const w = new JSDOM('<body></body>', { url: 'https://optimhire.com/d/search-jobs', runScripts: 'outside-only' }).window;
w.eval(src);
/* the site's own function, as served on 30 Dec 2026 */
const site = function (e) { if (!e || typeof e !== 'string') return e; var t = e.replace(/(\?{3,4})/g, '').replace(/\\n/g, '\n'), i = /<\/?(p|div|ul|ol|li|br|h[1-6]|strong|b|em|span)\b[^>]*>/i.test(t); return (t = t.replace(/\r?\n/g, i ? ' ' : '<br>')).replace(/<div[^>]*>/gi, '').replace(/<\/div>/gi, '<br>').replace(/<p(\s[^>]*)?>/gi, '').replace(/<\/p>/gi, '<br>').replace(/(\s*<br\s*\/?>\s*)+(?=<\/?(ul|ol|li)\b)/gi, '').replace(/(<\/?(ul|ol|li)\b[^>]*>)(\s*<br\s*\/?>)+/gi, '$1').replace(/(<br\s*\/?>\s*){3,}/gi, '<br><br>').replace(/^(\s*<br\s*\/?>)+|(<br\s*\/?>\s*)+$/gi, ''); };
w.formatJobDescriptionHtml = site;
const f = w.formatJobDescriptionHtml, blank = s => 'Role' + s.repeat(200) + 'Team';
for (const [n, s] of [['<br> ', '<br> '], ['empty paragraphs', '<p> </p>\n'], ['empty divs', '<div class="a"> </div> '], ['line ends', '\n \n'], ['written \\n', '\\n '], ['mixed', '<br/> \n<p></p> ']]) {
  const at = Date.now(), out = f(blank(s)); t(`200 blank lines (${n}) are quick`, Date.now() - at < 200);
  t(`  and both texts stay, apart (${n})`, /^Role\s*(<br>\s*)+Team$/.test(out));
}
for (const s of ['<p>One</p><p>Two</p><ul><li>a</li>\n<li>b</li></ul>', 'One\n\nTwo\nThree', '<div>One</div><br><br><div>Two</div>']) t('an ordinary ad is unchanged', f(s) === site(s));
t('no text stays no text', f(null) === null);
const a = w.document.createElement('script'); a.src = 'https://us-assets.i.posthog.com/static/posthog-recorder.js?v=1.4.0';
t('the session recorder is not loaded', !a.getAttribute('src') && a.type === 'text/plain');
for (const u of ['https://us-assets.i.posthog.com/static/surveys.js', 'https://optimhire.com/assets/js/owl.carousel.min.js', 'https://example.com/recorder.js']) { const b = w.document.createElement('script'); b.src = u; t('loaded as before: ' + u, b.src === u); }
t('tabs out of sight are not laid out', /md-tab-content:not\(\.md-active\)\{content-visibility:hidden\}/.test(w.document.getElementById('oh-light').textContent));
/* the tabs: a stand-in for Angular that keeps what the site would run */
let deco; const linked = [], dir = { compile: () => function (sc) { linked.push(sc.name); } };
w.angular = { module: n => ({ config: c => { if (n === 'material.components.tabs') c[1]({ decorator: (k, d) => { if (k === 'mdTabsTemplateDirective') deco = d; } }); } }) };
/* a stand-in for jQuery, a slider plugin, and the browser's "is it near?" */
const calls = [], near = [], got = []; let ran = [];
w.IntersectionObserver = class { constructor(f) { this.f = f; } observe(e) { near.push([e, this]); } disconnect() { this.off = true; } };
const $ = w.jQuery = function (e) { return Object.assign(Object.create($.fn), { 0: e, length: 1 }); };
$.fn = { each(f) { f.call(this[0]); return this; }, data() { return this[0].made; } };
$.globalEval = c => ran.push(c); $._evalUrl = u => got.push(u);
const http = []; { const m = w.angular.module; w.angular.module = n => ({ config: c => (c[0] === '$httpProvider' ? c[1]({ interceptors: http }) : m(n).config(c)) }); }
w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
t('the tabs directive is taken before the site starts', !!deco);
const link = deco[1]([dir])[0].compile(), watch = {};
const scope = (name, connected) => ({ name, connected, $watch(k, f) { watch[name] = f; return () => { delete watch[name]; }; } });
link(scope('open', true), {}, { mdConnectedIf: 'x' }); link(scope('hidden', false), {}, { mdConnectedIf: 'x' }); link(scope('label'), {}, {});
t('the open tab and the tab names are built at once', linked.join() === 'open,label');
watch.hidden(false); t('a tab out of sight is not built', linked.length === 2);
watch.hidden(true); t('it is built when opened, once', linked.join() === 'open,label,hidden' && !watch.hidden);
/* sliders */
const plug = function (o) { calls.push(o); this[0].made = 1; }; plug.Defaults = {}; $.fn.owlCarousel = plug; $.fn.owlCarousel.Constructor = 'C';
const box = w.document.createElement('div'), el = w.document.createElement('div'); box.appendChild(el);
$(el).owlCarousel({ items: 3 }); $(el).owlCarousel();
t('a slider out of sight is not set up', !calls.length && near.length === 1 && near[0][0] === box);
near[0][1].f([{ isIntersecting: false }], near[0][1]); t('  nor while still far away', !calls.length);
near[0][1].f([{ isIntersecting: true }], near[0][1]); t('  it is, with its settings first, when you come near', calls.length === 2 && calls[0].items === 3 && near[0][1].off);
$(el).owlCarousel('next'); t('  its commands go straight through', calls[2] === 'next' && $.fn.owlCarousel.Constructor === 'C' && $.fn.owlCarousel.Defaults === plug.Defaults);
/* the page's source */
const big = '<div class="a">  <!-- <script>x("<b>")</script> <p>old</p> --> <b>One</b>\n     <i>two</i> <!-- c --></div><pre>a    b <!-- k --></pre><script>var s = "<!-- keep -->";\n     run()</script><p>x   y</p>';
const thin = w.__ohLighter(big), read = h => { const d = w.document.createElement('div'); d.innerHTML = h; return [[...d.querySelectorAll('*')].map(e => e.outerHTML.split('>')[0]).join(), d.textContent.replace(/\s+/g, ' ')].join(); };
t('comments go, scripts stay as written', !/old|<!-- c/.test(thin) && thin.includes('var s = "<!-- keep -->";\n     run()'));
t('  every element and word stays', read(thin) === read(big));
const reply = (url, data) => http[0]().response({ config: { url }, data }).data, long = big + '<p>z</p>'.repeat(20000);
t('only the site\'s own large pages are touched', reply('https://optimhire.com/developers/my-jobs-view', long).length < long.length && reply('https://optimhire.com/index.php/api/x', long) === long && typeof reply('https://optimhire.com/developers/x', { a: 1 }) === 'object');
/* scripts fetched ahead */
$._evalUrl('https://optimhire.com/assets/js/a.js?v=1'); $._evalUrl('https://cdn.example.com/b.js');
t('a script seen for the first time is fetched the site\'s way', got.length === 2 && w.localStorage.getItem('oh-light-scripts') === '["https://optimhire.com/assets/js/a.js?v=1"]');
(async () => {
  const w2 = new JSDOM('<body></body>', { url: 'https://optimhire.com/d/search-jobs', runScripts: 'outside-only' }).window, asked = [];
  w2.localStorage.setItem('oh-light-scripts', '["https://optimhire.com/assets/js/a.js?v=1","https://evil.example/x.js"]');
  w2.fetch = async u => { asked.push(u); return { ok: true, headers: { get: () => 'application/javascript' }, text: async () => 'A()' }; };
  w2.IntersectionObserver = class {}; w2.angular = w.angular; w2.jQuery = Object.assign(() => {}, { fn: {}, globalEval: c => ran.push(c), _evalUrl: u => got.push(u) });
  w2.eval(src); w2.document.dispatchEvent(new w2.Event('DOMContentLoaded')); await new Promise(r => setTimeout(r, 20));
  w2.jQuery._evalUrl('https://optimhire.com/assets/js/a.js?v=1');
  t('next time it is there already, and only the site\'s own scripts are asked for', asked.length === 1 && ran.join() === 'A()' && got.length === 2);
  w2.close();
console.log(ok + ' passed, ' + bad + ' failed'); w.close(); process.exit(bad ? 1 : 0);
})();
