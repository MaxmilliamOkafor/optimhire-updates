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
w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
t('the tabs directive is taken before the site starts', !!deco);
const link = deco[1]([dir])[0].compile(), watch = {};
const scope = (name, connected) => ({ name, connected, $watch(k, f) { watch[name] = f; return () => { delete watch[name]; }; } });
link(scope('open', true), {}, { mdConnectedIf: 'x' }); link(scope('hidden', false), {}, { mdConnectedIf: 'x' }); link(scope('label'), {}, {});
t('the open tab and the tab names are built at once', linked.join() === 'open,label');
watch.hidden(false); t('a tab out of sight is not built', linked.length === 2);
watch.hidden(true); t('it is built when opened, once', linked.join() === 'open,label,hidden' && !watch.hidden);
console.log(ok + ' passed, ' + bad + ' failed'); w.close(); process.exit(bad ? 1 : 0);
