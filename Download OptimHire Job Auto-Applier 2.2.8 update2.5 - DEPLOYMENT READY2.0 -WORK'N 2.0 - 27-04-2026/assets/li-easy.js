/* li-easy.js — LinkedIn Easy Apply, filled and sent by one driver (31 Dec 2026).
 *
 * Max's run of 30 Dec: every Easy Apply job WITHOUT screening questions was sent in 30–80 s and
 * every job WITH them ran into the 3-minute limit ("the form kept being re-filled"). Two causes:
 *   - OptimHire's own page loop and our step presser both pressed Next. The loop read the page
 *     while it was changing, found "0 questions", and never asked for the answers.
 *   - Job Genie marks every LinkedIn page as its own while its switch is on. OptimHire stood
 *     aside for it, and Job Genie stops at the first question the profile does not prove.
 *
 * Here one driver, built like Job Genie's (linkedin-autofill.js), owns the dialog during an
 * OptimHire run in the job's tab: it opens it, answers each page, presses Next / Review / Submit
 * once, and waits for LinkedIn to move. OptimHire's own loop still runs (it sees the
 * confirmation), but may not type or press inside the dialog.
 *
 * Answers, in this order: your knockout answers, answers that went through before, equal-
 * opportunity questions as you decided, your contact details, then OptimHire's server, which
 * answers from your profile. Nothing is guessed: a required question left without an answer
 * skips the job at once, with the question in the reason.
 * The CV is one already saved on LinkedIn; nothing is uploaded.
 */
(() => {
  'use strict';
  if (window.top !== window.self || !/(^|\.)linkedin\.com$/i.test(location.hostname) || window.__ohLi) return;
  const H = () => window.__ohLiHooks || null;                       // optimhire-patch.js
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const LOG = (m) => { try { H().log('LinkedIn: ' + m); } catch (_) {} };
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const fold = (t) => clean(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const bare = (t) => clean(t).replace(/\s*\*+\s*$/, '').replace(/\s*\((required|optional)\)$/i, '');
  const key = (t) => fold(bare(t)).replace(/[^a-z0-9]+/g, ' ').trim();
  const MAX_STEPS = 18, STEP_MS = 10000, ASK_MS = 60000;

  /* ---- only this driver touches the dialog while it owns it ---- */
  let owning = false, acting = 0;
  const act = (fn) => { acting++; try { return fn(); } finally { acting--; } };
  const inDialog = (el) => { try { return !!(el && el.closest && el.closest(DIALOG)); } catch (_) { return false; } };
  const held = (el) => owning && !acting && el && el.nodeType === 1 && inDialog(el);
  const _click = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function () { if (!held(this)) return _click.apply(this, arguments); };
  const _dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function () { return held(this) ? true : _dispatch.apply(this, arguments); };
  for (const [proto, props] of [[HTMLInputElement, ['value', 'checked', 'files']], [HTMLTextAreaElement, ['value']], [HTMLSelectElement, ['value', 'selectedIndex']]]) {
    for (const p of props) {
      const d = Object.getOwnPropertyDescriptor(proto.prototype, p);
      if (d && d.set) Object.defineProperty(proto.prototype, p, Object.assign({}, d, { set(v) { if (!held(this)) d.set.call(this, v); } }));
    }
  }

  /* ---- finding the dialog: the page, or the open shadow root LinkedIn also draws it in ---- */
  const DIALOG = '.jobs-easy-apply-modal,[data-test-modal][role="dialog"],dialog,[role="dialog"]';
  const roots = () => {
    const out = [document];
    for (const h of document.querySelectorAll('#interop-outlet,[data-testid*="interop" i]')) if (h.shadowRoot) out.push(h.shadowRoot);
    return out;
  };
  const qsa = (sel) => roots().flatMap(r => [...r.querySelectorAll(sel)]);
  function shown(el) {
    try {
      if (!el || !el.isConnected) return false;
      const st = getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden' && el.getClientRects().length > 0;
    } catch (_) { return false; }
  }
  const words = (b) => fold(b.innerText || b.textContent || '') || fold(b.getAttribute('aria-label'));
  const dead = (b) => b.disabled || b.getAttribute('aria-disabled') === 'true';
  const SUBMIT = /^(submit|send)( (your|my))?( application)?$/, REVIEW = /^review( your application)?$/;
  const NEXT = /^(next|continue|continue applying|continue to next step|continue to application|save and continue)$/;
  function stepButton(dlg) {
    const bs = [...dlg.querySelectorAll('button,[role="button"]')].filter(b => shown(b));
    for (const [kind, re, aria] of [['submit', SUBMIT, 'submit application'], ['review', REVIEW, 'review your application'], ['next', NEXT, 'continue to next step']]) {
      const b = bs.find(x => re.test(words(x)) || fold(x.getAttribute('aria-label')).includes(aria));
      if (b) return { el: b, kind };
    }
    return null;
  }
  const isSent = (t) => /\byour application was sent\b|\bapplication (was )?sent\b|\byour application (has been|was) submitted\b|\byour application is on the way\b/i.test(t || '');
  function findDialog() {
    for (const d of qsa(DIALOG)) {
      if (!shown(d) || d.closest('plasmo-csui') || /^(optimhire|oh-)/i.test(d.id || '')) continue;
      const h = d.querySelector('h1,h2,h3'), t = clean((d.getAttribute('aria-label') || '') + ' ' + (h && h.textContent));
      const apply = /\bapply to \S/i.test(t) || d.matches('.jobs-easy-apply-modal') || !!d.querySelector('[data-sdui-screen*="easyapply" i]');
      if (apply && !isSent(clean(d.textContent).slice(0, 400)) && stepButton(d)) return d;
    }
    return null;
  }
  const sentShown = () => qsa(DIALOG).some(d => shown(d) && !d.closest('plasmo-csui') && isSent(clean(d.textContent).slice(0, 1200)));

  /* ---- the page's own Easy Apply button; "Continue" when LinkedIn kept a draft ---- */
  function launcher() {
    for (const b of document.querySelectorAll('button,a,[role="button"]')) {
      if (!shown(b) || dead(b) || b.closest(DIALOG + ',nav,header,plasmo-csui,[role="toolbar"],[role="radiogroup"]') || b.hasAttribute('aria-pressed')) continue;
      const t = words(b), a = fold(b.getAttribute('aria-label'));
      if (t.length > 60 || b.querySelector('svg[id*="external" i],use[href*="external" i]')) continue;
      if (/^easy apply\b/.test(t) || /^easy apply\b/.test(a)) return b;
      if (/^jdp-continue-button-/.test(b.getAttribute('componentkey') || '') || /^continue applying\b/.test(t)) return b;
    }
    return null;
  }

  /* ---- reading one page's questions ---- */
  const WRAP = '[componentkey*="easyApplyFieldFocus" i],[data-test-form-element],.fb-dash-form-element,.jobs-easy-apply-form-element';
  function near(el) {
    const id = el.id && el.getRootNode().querySelector(`label[for="${CSS.escape(el.id)}"]`);
    return clean(id && id.textContent);
  }
  function headOf(box, el) {
    if (!box) return '';
    const leg = box.querySelector('legend span[aria-hidden="true"],legend');
    if (leg && clean(leg.textContent)) return clean(leg.textContent);
    for (const p of box.querySelectorAll('p,label,h3,h4')) {
      if (p.closest('[id$="-info"],[role="alert"]')) continue;
      if (el && !(p.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;       // text after the box is help, not the question
      if (clean(p.textContent)) return clean(p.textContent);
    }
    return '';
  }
  function above(el, stop) {                                         // the question printed just above the box, outside its wrapper
    for (let n = el, i = 0; n && n !== stop && i < 5; n = n.parentElement, i++) {
      const p = n.previousElementSibling;
      if (p && !p.querySelector('input,select,textarea') && /^(P|LABEL|SPAN|DIV|LEGEND)$/.test(p.tagName) && clean(p.textContent)) return clean(p.textContent);
    }
    return '';
  }
  function optionText(i, group) {
    const l = near(i); if (l) return l;
    for (let b = i.parentElement; b && b !== group && b.querySelectorAll('input').length === 1; b = b.parentElement) {
      const t = clean(b.textContent); if (t) return t;
    }
    return clean(i.value && i.value !== 'on' ? i.value : i.getAttribute('aria-label'));
  }
  function questions(dlg) {
    const out = [], seen = new Set();
    for (const el of dlg.querySelectorAll('input,select,textarea')) {
      const type = (el.type || '').toLowerCase();
      if (/^(hidden|submit|button|reset|image|password)$/.test(type) || seen.has(el)) continue;
      const wrap = el.closest(WRAP);
      if (type === 'radio' || type === 'checkbox') {
        const fs = el.closest('fieldset,[role="radiogroup"],[role="group"]');
        const same = type === 'radio' && el.name ? [...dlg.querySelectorAll('input[type="radio"]')].filter(r => r.name === el.name) : fs ? [...fs.querySelectorAll(`input[type="${type}"]`)] : [el];
        same.forEach(x => seen.add(x));
        const box = wrap || (fs && fs.parentElement);
        if (type === 'radio' && isCv(fs || el.parentElement, same)) { out.push({ kind: 'cv', els: same, q: 'Resume', group: fs }); continue; }
        if (/UploadedCoverLetter/i.test((fs && fs.innerHTML || '').slice(0, 4000))) continue;
        const raw = same.length > 1 ? headOf(box, same[0]) || clean(el.getAttribute('aria-label')) || above(fs || el, dlg) : near(el) || optionText(el, box) || headOf(box);
        const req = el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(raw) || !!(fs && fs.getAttribute('aria-required') === 'true');
        out.push({ kind: type === 'radio' ? 'radio' : same.length > 1 ? 'multi' : 'tick', els: same, q: bare(raw), req, group: fs, opts: same.map(x => optionText(x, fs)), wrap: box });
        continue;
      }
      if (type === 'file') {
        const about = fold((wrap && wrap.textContent) || (el.parentElement && el.parentElement.textContent) || '') + ' ' + fold(el.id + ' ' + el.name);
        out.push({ kind: 'file', el, q: /cover/.test(about) ? 'Cover letter' : /resume|\bcv\b/.test(about) ? 'Resume' : 'File', req: el.required || el.getAttribute('aria-required') === 'true', wrap });
        continue;
      }
      if (!shown(el)) continue;
      const raw = near(el) || above(el, dlg) || clean(el.getAttribute('aria-label')) || headOf(wrap, el) || clean(el.placeholder);
      const req = el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(raw);
      const list = el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('role') === 'combobox' || el.getAttribute('data-testid') === 'typeahead-input';
      const q = bare(el.getAttribute('aria-label') && !near(el) ? el.getAttribute('aria-label') : raw);
      out.push({ kind: el.tagName === 'SELECT' ? 'select' : list ? 'list' : 'text', el, q, req, wrap: wrap || el.parentElement,
        opts: el.tagName === 'SELECT' ? [...el.options].filter(o => o.value !== '' && !/^(select|choose|please select)( an?)?( option)?\b/i.test(clean(o.text))).map(o => clean(o.text)) : [] });
    }
    for (const x of out) if (forced.has(key(x.q))) x.req = true;
    return out;
  }
  function isCv(box, radios) {
    if (box && box.querySelector && box.querySelector('[id*="UploadedCoverLetter" i],[componentkey*="CoverLetter" i]')) return false;
    if (box && box.querySelector && box.querySelector('[id*="UploadedResume" i],[componentkey*="UploadedResume" i]')) return true;
    return radios.some(r => /\.(pdf|docx?|rtf|txt)$/i.test(clean(r.getAttribute('aria-label'))) || r.closest('[class*="document-upload"]')) && !/cover letter/i.test(clean(box && box.textContent).slice(0, 80));
  }
  const empty = (x) => x.kind === 'file' ? !(x.el.files && x.el.files.length) : x.els ? !x.els.some(e => e.checked) : !clean(x.el.value);

  /* ---- putting an answer in ---- */
  const val = { INPUT: HTMLInputElement, TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement };
  function type(el, v) {
    act(() => {
      try { el.focus({ preventScroll: true }); } catch (_) {}
      Object.getOwnPropertyDescriptor(val[el.tagName].prototype, 'value').set.call(el, v);
      if (el.tagName !== 'SELECT') el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: v }));
      else el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (el.tagName !== 'SELECT') el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    return el.value === v;
  }
  function press(el) {
    act(() => {
      const o = { bubbles: true, cancelable: true, view: window };
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, o));
      el.click();
    });
  }
  async function choose(input) {
    if (input.checked) return true;
    act(() => input.click());
    if (!input.checked) { const l = input.id && input.getRootNode().querySelector(`label[for="${CSS.escape(input.id)}"]`); if (l) act(() => l.click()); }
    await sleep(120);
    return input.checked;
  }
  const DECLINE = /prefer not|decline|(do not|don.?t) (wish|want)|not to (say|answer|disclose|self)|rather not/;
  function pickOption(opts, a) {
    const w = key(a), fs = opts.map(key);
    if (!w) return -1;
    let i = fs.indexOf(w);
    if (i < 0 && /^(yes|no)$/.test(w)) i = fs.findIndex(o => new RegExp('^' + w + '\\b').test(o));
    if (i < 0 && !/^(yes|no)$/.test(w)) i = fs.findIndex(o => o && (o.startsWith(w + ' ') || w.startsWith(o + ' ')));
    if (i < 0 && w.length > 3) { const hit = fs.map((o, n) => [o, n]).filter(([o]) => (' ' + o + ' ').includes(' ' + w + ' ')); if (hit.length === 1) i = hit[0][1]; }
    if (i < 0 && DECLINE.test(fold(a))) i = opts.findIndex(o => DECLINE.test(fold(o)));
    return i;
  }
  /* Text LinkedIn wants as a number ("Enter a whole number…"). */
  const wantsNumber = (x) => x.el && (x.el.type === 'number' || /numeric|decimal/.test(x.el.inputMode || '') || /-numeric/.test(x.el.id || '') || /\bhow many\b|\bnumber of\b|\bhow much\b/i.test(x.q) || /whole number|decimal number|numeric/i.test(clean(x.wrap && x.wrap.textContent)));
  function number(a) {
    let t = fold(a).replace(/(\d)[ ,](?=\d{3}\b)/g, '$1');
    const m = t.match(/\d+(\.\d+)?/);
    return m ? String(/\d\s*k\b/.test(t) ? Number(m[0]) * 1000 : Number(m[0])) : /^(no|none|zero)\b/.test(t) ? '0' : '';
  }
  async function put(x, answer) {
    const a = clean(Array.isArray(answer) ? answer.join(', ') : answer);
    if (!a) return false;
    if (x.kind === 'radio') { const i = pickOption(x.opts, a); return i >= 0 && choose(x.els[i]); }
    if (x.kind === 'multi') {
      const want = (Array.isArray(answer) ? answer : [a]).concat(a.split(/\s*[;|,]\s*/)).map(key);
      let n = 0;
      for (let i = 0; i < x.els.length; i++) if (want.includes(key(x.opts[i]))) { if (await choose(x.els[i])) n++; }
      return n > 0;
    }
    if (x.kind === 'tick') return /^(yes|true|agree|i agree|checked|ticked|on)\b/i.test(a) && choose(x.els[0]);
    if (x.kind === 'select') {
      const i = pickOption(x.opts, a); if (i < 0) return false;
      const o = [...x.el.options].find(p => clean(p.text) === x.opts[i]);
      return !!o && type(x.el, o.value);
    }
    if (x.kind === 'list') return fromList(x.el, a);
    let v = String(Array.isArray(answer) ? a : answer).trim();
    if (wantsNumber(x)) { const n = number(v); if (!n) return false; v = n; }
    const max = x.el.maxLength > 0 ? x.el.maxLength : Number((clean(x.wrap && x.wrap.textContent).match(/\b\d+ ?\/ ?(\d{2,5})\b/) || [])[1]) || 0;
    if (max && v.length > max) { v = v.slice(0, max); const cut = Math.max(v.lastIndexOf('. '), v.lastIndexOf('.\n')); if (cut > max * 0.5) v = v.slice(0, cut + 1); }
    return type(x.el, v);
  }
  /* A box that only takes one of its suggestions (Location). */
  async function fromList(el, a) {
    const city = clean(a.split(',')[0]);
    for (const text of [...new Set([a, city])]) {
      type(el, ''); await sleep(150); act(() => { try { el.focus(); } catch (_) {} }); type2(el, text);
      for (let i = 0; i < 16; i++) {
        await sleep(250);
        const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
        const box = (id && el.getRootNode().getElementById && el.getRootNode().getElementById(id)) || el.getRootNode();
        const os = [...box.querySelectorAll('[role="option"]')].filter(shown);
        if (!os.length) continue;
        const rest = fold(a).split(',').map(s => s.trim()).filter(Boolean);
        const hit = os.find(o => rest.every(p => fold(o.textContent).includes(p))) || os.find(o => fold(o.textContent).startsWith(fold(city)));
        if (hit) { press(hit); await sleep(350); return !!clean(el.value); }
        break;
      }
    }
    type(el, '');
    return false;
  }
  function type2(el, v) {                                            // as type(), without leaving the box
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: v }));
    });
  }

  /* ---- where answers come from ---- */
  const EEO = /\b(race|ethnic\w*|hispanic|latin[oax]|veteran|military status|disabilit\w*|sexual orientation|lgbt\w*|transgender|pronouns)\b/;
  const CONTACT = /^(first name|last name|full name|legal name|name|e ?mail( address)?|(mobile )?phone( number)?|mobile( number)?|city|location( city)?|current (location|city)|city state|(your )?linkedin( profile| url)?.*|(your )?github.*|(your )?(portfolio|website|personal website).*|notice period.*|what is your notice period.*|where are you (currently )?(based|located)|headline)$/;
  const PLACE = /\b(city|location|where are you)\b/;
  const CONSENT = /\b(agree|consent|acknowledge|confirm|certify|declare|have read|privacy|terms|accurate|truthful|gdpr|data protection)\b/;
  const OPT_IN = /\b(marketing|newsletter|job alerts?|talent (pool|community|network)|promotion\w*|updates about|other (jobs|opportunities)|follow|sms|text messages?|top choice)\b/;
  /* Details you never gave: left empty, never asked for (a middle name came back as an answer, live). */
  const NOT_GIVEN = /\bmiddle (name|initial)|\bmaiden\b|\b(name )?suffix\b|\baddress (line )?[23]\b|\b(phone|telephone) ext|social security|\bssn\b|passport (number|no)\b|national (id|insurance)\b|\bbirth\b|\bborn\b|\b(referr(er|al|ed)|reference)\b.*\b(name|e ?mail|phone|by)\b/;
  /* "How many years with Mendix?": your one number for every years question also covered tools you never
     used. A question that names what the years are in is put to OptimHire first, which reads your CV:
     when it says none, none it is; otherwise your number stands. */
  const YEARS = /\bhow many (years|yrs)\b|\b(years|yrs) of\b.*\bexperience\b/, GENERAL = /\b(years|yrs)( of)?( (total|overall|full time|paid|professional|relevant|work|working|industry|career|combined|cumulative|hands on))* experience( do you (currently )?have)?( in total| overall)?$/;
  const namedYears = (x) => { const l = key(x.q); return YEARS.test(l) && !GENERAL.test(l); };
  const none = (a) => /^\s*(0+([.,]0+)?\b|no\b|none\b|zero\b|less than (1|one)\b)/i.test(String(a));
  const asked = new Map();
  /* "How many weeks is your notice period?": your notice period (days, from your OptimHire profile) in the unit asked for. */
  const UNIT = { day: 1, week: 7, month: 30 };
  let noticeDays = 30;
  function notice(x, l) {
    if (!/\bnotice\b/.test(l) || /^(do|does|are|is|can|have|will|would)\b/.test(l)) return '';
    if (x.opts && x.opts.length) {
      for (const o of x.opts) {
        const t = fold(o), u = (t.match(/\b(day|week|month)s?\b/) || [])[1], n = (t.match(/\d+/g) || []).map(Number);
        if (!u || !n.length) continue;
        const near = u === 'week' ? 28 : noticeDays, lo = n[0] * UNIT[u], hi = (n[1] || n[0]) * UNIT[u];
        if (/less|under|up to|within/.test(t) ? near <= lo : /more|over|\+/.test(t) ? near > lo : near >= lo && near <= hi) return o;
      }
      return '';
    }
    const u = (l.match(/\b(day|week|month)s?\b/) || [])[1];
    return u ? String(Math.max(noticeDays ? 1 : 0, u === 'week' ? Math.round(noticeDays / 7.5) : Math.round(noticeDays / UNIT[u]))) : '';
  }
  /* The dates of a job or a school LinkedIn already lists but wants completed ("From*", "To*"): month and
     year from your CV, for that employer or school only. */
  const DATEBOX = /^(from|to|start date|end date|start|end|month|year|dates?)\b/;
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const word = (t) => ' ' + key(t).replace(/\b(inc|ltd|llc|plc|gmbh|limited|group|corp|corporation|company|co)\b/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  function dateFor(x) {
    if (!x.el || !DATEBOX.test(key(x.q))) return '';
    let end = /^(to|end)\b/.test(key(x.q)), entry = null;
    const h = H().history(), list = (h.work || []).map(w => ({ name: w.company, alt: w.title, s: w.start, e: w.end })).concat((h.education || []).map(e => ({ name: e.school, alt: '', s: e.start, e: e.end })));
    for (let b = x.el.parentElement, i = 0; b && i < 14 && !entry; b = b.parentElement, i++) {
      if (b.matches(DIALOG)) break;
      const text = [...b.querySelectorAll('input,textarea')].map(e => e.type === 'text' || e.type === 'search' || e.tagName === 'TEXTAREA' ? e.value : '').join(' | ') + ' | ' + [...b.querySelectorAll('h3,h4,p,span')].map(e => e.children.length ? '' : e.textContent).join(' | ');
      const t = word(text), hits = list.filter(w => word(w.name).trim().length > 2 && t.includes(word(w.name)));
      if (new Set(hits.map(w => word(w.name))).size > 1) break;                      // more than one employer in here: not told which
      if (hits.length === 1) entry = hits[0]; else if (hits.length) entry = hits.find(w => w.alt && t.includes(word(w.alt)));
    }
    const ym = entry && String((end ? entry.e : entry.s) || '').match(/^(\d{4})-(\d{2})/);
    if (!ym) return '';
    const m = Number(ym[2]), name = MONTHS[m - 1];
    if (x.opts && x.opts.length) {
      return x.opts.find(o => fold(o) === name || fold(o) === name.slice(0, 3)) || x.opts.find(o => clean(o) === ym[1]) || '';
    }
    const ph = fold(x.el.placeholder) + ' ' + fold(x.wrap && x.wrap.textContent);
    return x.el.type === 'month' ? ym[0] : x.el.type === 'date' ? ym[0] + '-01' : /mm\/dd\/yyyy/.test(ph) ? `${ym[2]}/01/${ym[1]}` : /dd\/mm\/yyyy/.test(ph) ? `01/${ym[2]}/${ym[1]}` : /mm\/yyyy/.test(ph) ? `${ym[2]}/${ym[1]}` : '';
  }
  /* Asked for as "optional", then refused when left empty: required from then on. */
  const forced = new Set();
  const PRIVACY = /\b(personal (data|information)|data (protection|processing)|privacy|gdpr|terms)\b/;
  async function ownAnswer(x) {
    const l = key(x.q), h = H();
    const when = dateFor(x); if (when) return when;
    const free = notice(x, l); if (free) return free;
    if (x.kind === 'text' && /\b(visa|work permit|residence permit)\b.*\bexpir|\bexpir\w*\b.*\b(visa|permit)\b/.test(l) && x.el.type === 'text' && !/yyyy/.test(fold(x.el.placeholder))) return 'N/A';
    if (x.req && x.opts && x.opts.length && CONSENT.test(l) && PRIVACY.test(l) && !OPT_IN.test(l)) {
      const yes = x.opts.find(o => /^(yes|i (agree|consent|accept|acknowledge|confirm|have read)|agree|accept)\b/.test(fold(o)) && !/\b(not|don.?t)\b/.test(fold(o))); if (yes) return yes;
    }
    if (NOT_GIVEN.test(l)) return '';
    if (x.opts && x.opts.length && EEO.test(l) && !/\bexperience\b/.test(l)) return x.opts.find(o => DECLINE.test(fold(o))) || '';
    if (x.opts && x.opts.length && /^(what is your |your )?(gender|sex)( identity)?\b/.test(l)) return 'Male';
    if (namedYears(x)) return '';                                    // OptimHire first, see fillPage
    const ko = h.knockout(x.q, x.opts && x.opts.length ? x.opts : null);
    if (ko) return ko;
    const was = await h.remembered(x.q).catch(() => null);
    if (was) return was;
    if (!(x.opts && x.opts.length) && CONTACT.test(l)) { const v = await h.guess(x.q); if (v) return x.kind === 'list' && PLACE.test(l) ? await h.home() || v : v; }
    return '';
  }
  const qType = (x) => x.kind === 'multi' || x.kind === 'tick' ? 'checkbox' : x.kind === 'text' ? (x.el.tagName === 'TEXTAREA' ? 'textarea' : wantsNumber(x) ? 'number' : 'text') : x.kind === 'list' ? 'text' : x.kind;
  async function askServer(xs, app) {
    const list = xs.filter(x => !asked.has(key(x.q)));
    if (!list.length || !app) return;
    const req = list.map(x => ({ name: x.q, type: qType(x), options: x.opts && x.opts.length ? JSON.stringify(x.opts) : '', is_required: !!x.req }));
    LOG(`asking OptimHire for ${req.length} answer(s)`);
    note(88, 'Fetching your answers');
    let got = null;
    for (let i = 0; i < 2 && !(got && got.length); i++) {
      const r = await Promise.race([sleep(ASK_MS), Promise.resolve(chrome.runtime.sendMessage({ action: 'FETCH_ADDITIONAL_REQUIREMENTS', jobId: app.copilot_job_id, applicationId: app.application_id, requirements: req })).catch(() => null)]);
      got = r && r.success && r.data && r.data.seeker && r.data.seeker.seeker_response;
      if (!(got && got.length)) await sleep(1200);
    }
    if (!got || !got.length) { LOG('OptimHire sent no answers'); return; }
    for (const g of got) { const a = g.a ?? g.answer; if (a != null && clean(a) !== '') asked.set(key(g.q ?? g.question), a); }
  }
  /* The saved CV: the one already chosen, else the first. Never an upload. */
  async function pickCv(x) {
    if (x.els.some(e => e.checked)) return true;
    const ok = await choose(x.els[0]);
    if (ok) LOG(`saved CV selected: ${clean(x.els[0].getAttribute('aria-label')) || 'the first one'}`);
    return ok;
  }

  async function fillPage(dlg, app) {
    const xs = questions(dlg), open = [];
    noticeDays = Number(((app || {}).seeker || {}).notice_period_in_days) || 30;
    let n = 0;
    for (const x of xs) {
      if (x.kind === 'cv') { await pickCv(x); continue; }
      if (x.kind === 'file') continue;
      if (x.kind === 'tick') {
        const l = fold(x.q);
        if (x.req && !x.els[0].checked && CONSENT.test(l) && !OPT_IN.test(l) && await choose(x.els[0])) n++;
        else if (x.req && !x.els[0].checked && !OPT_IN.test(l)) open.push(x);
        continue;
      }
      if (!empty(x)) {                                               // LinkedIn's own earlier answer: only a knockout answer replaces it
        const ko = H().knockout(x.q, x.opts && x.opts.length ? x.opts : null);
        if (ko && x.kind !== 'list' && !x.typed && !namedYears(x)) {
          const cur = x.els ? x.opts[x.els.findIndex(e => e.checked)] : x.kind === 'select' ? clean(x.el.selectedOptions[0] && x.el.selectedOptions[0].text) : clean(x.el.value);
          if (key(cur) !== key(ko) && !(x.kind === 'text' && !/^\d+$/.test(clean(ko))) && await put(x, ko)) { LOG(`"${x.q.slice(0, 80)}": "${cur}" → "${clean(ko)}"`); n++; }
        }
        continue;
      }
      const a = await ownAnswer(x);
      if (a && await put(x, a)) { n++; LOG(`"${x.q.slice(0, 80)}" → "${clean(a).slice(0, 60)}"`); continue; }
      open.push(x);
    }
    const ask = open.filter(x => x.q && !(EEO.test(key(x.q)) && x.opts && x.opts.length) && !NOT_GIVEN.test(key(x.q)));
    await askServer(ask, app);
    for (const x of ask) {
      let a = asked.get(key(x.q));
      if (a != null && namedYears(x)) a = none(a) ? (x.opts && x.opts.length ? a : '0') : H().knockout(x.q, x.opts && x.opts.length ? x.opts : null) || a;
      if (a == null || (x.els ? !x.els[0].isConnected : !x.el.isConnected)) continue;
      if (await put(x, a)) { n++; LOG(`"${x.q.slice(0, 80)}" → "${clean(a).slice(0, 60)}" (OptimHire)`); }
      await sleep(80);
    }
    return n;
  }
  /* Every required question of the page that is still empty. */
  const missing = (dlg) => questions(dlg).filter(x => x.req && x.kind !== 'cv' && empty(x)).map(x => x.q || 'a question without a title');
  const ERR = /field is required|please (enter|select|make|provide)|enter a (valid|whole|decimal)|valid (answer|date|number)|select an option|invalid input|must be|larger than|between \d+ and \d+/i;
  function errors(dlg) {
    const out = [];
    for (const e of dlg.querySelectorAll('[role="alert"],[id^="error-message"],.artdeco-inline-feedback--error,[aria-live],:is(' + WRAP + ') :is(p,span)')) {
      if (e.children.length > 3 || !shown(e)) continue;
      const t = clean(e.textContent);
      if (t.length < 160 && ERR.test(t) && !/^(how|what|do|did|are|is|have|can|will|please (select|enter) your)\b.*\?/i.test(t)) out.push({ t, wrap: e.closest(WRAP) || e.parentElement });
    }
    return out;
  }
  async function repair(dlg) {
    let n = 0;
    const xs = questions(dlg);
    for (const e of errors(dlg)) {
      const x = xs.find(q => q.wrap && (q.wrap === e.wrap || q.wrap.contains(e.wrap) || (e.wrap && e.wrap.contains(q.el || q.els[0]))));
      if (!x || !x.el) continue;
      if (/number|decimal|between|larger/i.test(e.t) && x.kind === 'text') {
        let v = number(x.el.value); if (v && /whole/i.test(e.t)) v = String(Math.round(Number(v)));
        const r = e.t.match(/between (\d+) and (\d+)/); if (v && r) v = String(Math.min(Number(r[2]), Math.max(Number(r[1]), Number(v))));
        if (v && v !== x.el.value && type(x.el, v)) n++;
      } else if (x.kind === 'list' && clean(x.el.value)) { const v = x.el.value; if (await fromList(x.el, v)) n++; }
    }
    return n;
  }
  const signature = (dlg) => {
    const b = stepButton(dlg), page = clean(dlg.textContent).match(/\b\d+ ?\/ ?\d+ pages\b|\b\d+ percent complete\b/);
    return (b && b.kind) + '|' + (page ? page[0] : '') + '|' + questions(dlg).map(x => x.q.slice(0, 40)).join('|') + '|' + clean((dlg.querySelector('h3') || {}).textContent).slice(0, 60);
  };

  const note = (progress, message) => { try { Promise.resolve(chrome.runtime.sendMessage({ type: 'COMPLEX_FORM_PROGRESS', progress, message, url: location.href })).catch(() => {}); } catch (_) {} };
  async function until(f, ms) { for (const t = Date.now(); Date.now() - t < ms;) { const v = f(); if (v) return v; await sleep(200); } return null; }

  /* ---- one application ---- */
  const jobId = () => (location.pathname.match(/\/jobs\/view\/(\d+)/) || location.search.match(/currentJobId=(\d+)/) || [])[1] || '';
  let done = '', running = false, opened = new Map(), since = Date.now(), lastJob = '';
  const go = async () => { const h = H(); return !!h && h.mode() !== 'paused' && await h.mine(); };

  async function apply() {
    const id = jobId(), h = H(), app = await h.application();
    const skip = async (why) => { done = id; LOG('skipping: ' + why); await h.skip(why); };
    let dlg = findDialog();
    if (!dlg) {
      const b = launcher(), n = opened.get(id) || 0;
      if (!b || n >= 3) return;                                      // closed / already applied / external: OptimHire's own checks decide
      opened.set(id, n + 1);
      LOG(`opening "${clean(b.innerText || b.getAttribute('aria-label')).slice(0, 40)}"`);
      note(76, 'Starting your application');
      if (b.tagName === 'A' && b.target && b.target !== '_self') b.target = '_self';
      act(() => b.click());
      let past = false;
      dlg = await until(() => {
        const d = findDialog() || (h.limit() && 'limit');
        if (d || past) return d;
        /* LinkedIn's safety reminder in between: "Continue applying". */
        const c = qsa(DIALOG).filter(shown).flatMap(w => [...w.querySelectorAll('button,a,[role="button"]')]).find(e => shown(e) && !dead(e) && /^continue (applying|to application|to apply)$/.test(words(e)));
        if (c) { past = true; act(() => c.click()); }
        return null;
      }, 9000);
      if (dlg === 'limit') { done = id; LOG("LinkedIn's daily Easy Apply limit is reached"); return; }     // the background goes on elsewhere (two-tabs.js)
      if (!dlg) { if (n >= 2) await skip('the Easy Apply window did not open'); return; }
    }
    owning = true;
    await sleep(350);
    const fixed = new Map();
    for (let step = 1; step <= MAX_STEPS; step++) {
      if (!(await go())) { LOG('stopped: the run was paused or ended'); return; }
      dlg = findDialog();
      if (!dlg) break;
      note(Math.min(94, 78 + step * 2), 'Reading application form');
      await fillPage(dlg, app);
      await sleep(250);
      dlg = findDialog(); if (!dlg) break;
      /* A question that only appears after an answer ("If yes, …"). */
      if (missing(dlg).length) { await fillPage(dlg, app); await sleep(200); dlg = findDialog(); if (!dlg) break; }
      const left = missing(dlg);
      if (left.length) return skip('no answer for: ' + left.map(q => `"${q.slice(0, 70)}"`).slice(0, 2).join(', '));
      const b = stepButton(dlg);
      if (!b) return skip('no Next or Submit button in the Easy Apply window');
      if (b.kind === 'submit' && h.mode() !== 'send') { done = id; note(100, 'Form filled - click on submit application button to proceed'); LOG('everything is filled: Submit is yours to press'); return; }
      if (dead(b.el) && !(await until(() => { const d = findDialog(), s = d && stepButton(d); return s && !dead(s.el); }, 4000))) return skip('LinkedIn keeps the ' + b.kind + ' button locked');
      await sleep(500 + Math.random() * 900);                        // a person's pace
      const sig = signature(dlg), now = stepButton(findDialog() || dlg) || b;
      if (b.kind === 'submit') { h.submitted(); note(95, 'Form filled'); }
      LOG(`pressing "${clean(now.el.innerText || now.el.getAttribute('aria-label'))}" (page ${step})`);
      for (let i = 0; i < 12 && now.el.isConnected && !press1(now.el); i++) await sleep(500);
      const moved = await until(() => { const d = findDialog(); return sentShown() ? 'sent' : !d ? 'closed' : signature(d) !== sig ? 'moved' : errors(d).length ? 'refused' : ''; }, b.kind === 'submit' ? 20000 : STEP_MS);
      if (moved === 'sent' || (b.kind === 'submit' && moved === 'closed' && await until(sentShown, 5000))) return finished(id, app);
      if (moved === 'moved') { await sleep(300); continue; }
      if (moved === 'closed') { LOG('the window closed without a confirmation'); return; }
      const tried = fixed.get(sig) || 0;
      /* LinkedIn wants an answer in a box it had not marked: put that right and go on. */
      if (moved === 'refused') {
        const d = findDialog(); let learnt = 0;
        if (d) for (const e of errors(d)) {
          const x = questions(d).find(q => q.wrap && e.wrap && (q.wrap === e.wrap || q.wrap.contains(e.wrap) || e.wrap.contains(q.wrap)) && empty(q));
          if (x && x.q && !forced.has(key(x.q))) { forced.add(key(x.q)); learnt++; }
        }
        if (learnt) { LOG(`LinkedIn asks for ${learnt} more answer(s)`); continue; }
      }
      if (tried < (moved === 'refused' ? 1 : b.kind === 'submit' ? 0 : 2)) {   // LinkedIn refused a value and says why: put that one right, once
        fixed.set(sig, tried + 1);
        dlg = findDialog();
        if (dlg && await repair(dlg)) LOG('corrected what LinkedIn refused');
        await sleep(300);
        continue;
      }
      const d = findDialog(), e = d ? errors(d) : [], xs = d ? questions(d) : [];
      const at = e[0] && xs.find(q => q.wrap && e[0].wrap && (q.wrap.contains(e[0].wrap) || e[0].wrap.contains(q.wrap)));
      return skip(e.length ? `LinkedIn refused "${(at ? at.q : 'an answer').slice(0, 60)}": ${e[0].t.slice(0, 50)}` : b.kind === 'submit' ? 'Submit was pressed but LinkedIn did not confirm it: check this one on LinkedIn' : `LinkedIn did not move on after ${b.kind}`);
    }
  }
  /* One click, and whether the page got it: another extension's turn can swallow it. */
  function press1(el) {
    let got = false;
    const see = (e) => { if (e.composedPath().includes(el)) got = true; };
    window.addEventListener('click', see, true);
    try { act(() => el.click()); } finally { window.removeEventListener('click', see, true); }
    return got;
  }
  async function finished(id, app) {
    done = id;
    LOG('LinkedIn confirms: application sent');
    /* OptimHire's own check usually reports it first; if this job is still here later, say so. */
    await sleep(7000);
    if (jobId() === id) await H().success(app);
  }

  async function tick() {
    if (running || !H()) return;
    const id = jobId();
    if (id !== lastJob) { lastJob = id; since = Date.now(); owning = false; forced.clear(); }
    if (!id || done === id || Date.now() - since < 1200) return;
    running = true;
    try { if (await go() && !H().lazy()) await apply(); }
    catch (e) { LOG('error: ' + (e && e.message)); }
    finally { running = false; if (!findDialog()) owning = false; }
  }
  window.__ohLi = { ownAnswer, owns: () => owning || running, questions, findDialog, errors };
  setInterval(tick, 700);
})();
