/**
 * Control-level recipes for Workday's React widgets. Every setter verifies its
 * write and throws (or returns false) when the value didn't stick, because
 * Workday silently discards input that React never saw.
 */
import {
  DECLINE_RX,
  NeedsHuman,
  bestMatch,
  humanClick,
  isVisible,
  labelOf,
  norm,
  q,
  qa,
  similarity,
  sleep,
  text,
  waitFor,
  waitStable,
} from "./dom.js";
import { sel } from "./selectors.js";

export type ControlKind =
  | "text"
  | "textarea"
  | "dropdown"
  | "multiselect"
  | "radio"
  | "checkbox"
  | "checkboxGroup"
  | "date"
  | "file"
  | "none";

let trustedFallback = false;
export function enableTrustedFallback(v: boolean) {
  trustedFallback = v;
}

export function kindOf(el: HTMLElement): ControlKind {
  if (el.matches('input[type="file"]') || q('input[type="file"]', el)) return "file";
  if (el.matches(sel("dateMonth") + "," + sel("dateYear")) || q(sel("dateYear"), el) || q(sel("dateMonth"), el)) return "date";
  if (q(sel("searchBox"), el) || q('[data-uxi-widget-type="multiselect"]', el) || q(sel("selectedItem"), el)) return "multiselect";
  if (el.matches('button[aria-haspopup="listbox"]') || q('button[aria-haspopup="listbox"]', el)) return "dropdown";
  if (el.matches('input[type="radio"], [role="radio"]') || q('input[type="radio"], [role="radio"]', el)) return "radio";
  const boxes = el.matches('input[type="checkbox"]') ? [el] : qa('input[type="checkbox"], [role="checkbox"]', el);
  if (boxes.length > 1) return "checkboxGroup";
  if (boxes.length === 1) return "checkbox";
  if (el.matches("textarea") || q("textarea", el)) return "textarea";
  if (el.matches("input") || q('input:not([type="hidden"])', el)) return "text";
  return "none";
}

function inputIn(el: HTMLElement): HTMLInputElement | HTMLTextAreaElement | null {
  if (el.matches("input, textarea")) return el as HTMLInputElement;
  return q<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])', el);
}

/** Native value setter + the events React's onChange listens for. */
/** [oh] Workday's robots-only box on its sign-in and account forms (data-automation-id "beecatcher",
 *  name "website", "This input is for robots only…"): anything typed there marks the visitor a bot. */
export function isBotTrap(el: Element): boolean {
  if (el.getAttribute("data-automation-id") === "beecatcher") return true;
  if (/robots only|do not enter if you'?re human|leave (this )?(field )?(blank|empty)/i.test(el.getAttribute("aria-label") || "")) return true;
  // Other honeypots: named like one, and kept out of sight (hidden inline, or pushed off-screen).
  const id = `${el.getAttribute("name") || ""} ${el.id || ""} ${el.getAttribute("data-automation-id") || ""}`;
  if (!/honey ?pot|bot ?catcher|leave ?blank|do ?not ?fill|dont ?fill/i.test(id)) return false;
  const st = (el as HTMLElement).style;
  const r = (el as HTMLElement).getBoundingClientRect?.();
  return st?.display === "none" || st?.visibility === "hidden" || st?.opacity === "0" || (!!r && (r.right < 0 || r.bottom < 0 || r.width <= 1 || r.height <= 1));
}

/* ---------------- the page-world bridge (assets/wd-bridge.js) ---------------- */

export type BridgeReply = { ok: boolean; options?: string[]; label?: string; value?: string; error?: string };
let bridgeSeq = 0;

/** Ask wd-bridge.js (running in the page's own world) to set `el` through Workday's React
 *  handlers: "date", "select", "options", "search". null when the bridge isn't on this page or
 *  doesn't answer in time — the caller then fills the field the way it always did. */
export async function bridgeCall(el: HTMLElement, verb: "date" | "select" | "options" | "search", value = "", timeout = 6000): Promise<BridgeReply | null> {
  if (document.documentElement.getAttribute("data-oh-wdb") !== "1") return null;
  const id = `${Date.now().toString(36)}.${++bridgeSeq}`;
  el.removeAttribute("data-oh-wdb-res");
  el.setAttribute("data-oh-wdb-req", JSON.stringify({ id, verb, value }));
  el.dispatchEvent(new CustomEvent("oh-wdb", { bubbles: true, composed: true }));
  el.removeAttribute("data-oh-wdb-req");
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const raw = el.getAttribute("data-oh-wdb-res");
    if (raw) {
      try {
        const r = JSON.parse(raw) as BridgeReply & { id?: string };
        if (r.id === id) {
          el.removeAttribute("data-oh-wdb-res");
          return r;
        }
      } catch {
        /* half-written: read again */
      }
    }
    await sleep(50);
  }
  return null;
}

export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  if (value && isBotTrap(el)) return;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  el.focus();
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function blur(el: HTMLElement) {
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur"));
  el.blur();
}

/** Ask the service worker to type with trusted (chrome.debugger) input into the focused element. */
async function trustedType(el: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<boolean> {
  if (!trustedFallback) return false;
  el.focus();
  el.select?.();
  const res = (await chrome.runtime.sendMessage({ type: "wd:trustedType", text: value })) as { ok: boolean } | undefined;
  return !!res?.ok;
}

export async function setText(target: HTMLElement, value: string): Promise<boolean> {
  const el = inputIn(target);
  if (!el || el.disabled || el.readOnly || isBotTrap(el)) return false;
  const max = Number(el.getAttribute("maxlength")) || 0;
  const v = max > 0 ? value.slice(0, max) : value;
  if (el.value === v) return true;
  setNativeValue(el, v);
  blur(el);
  await sleep(40);
  if (el.value === v) return true;
  if (await trustedType(el, v)) {
    blur(el);
    await sleep(60);
    return el.value === v;
  }
  return false;
}

/** The listbox belonging to `btn` (aria-controls, same field, or the only one open). */
function openListbox(btn?: HTMLElement | null): HTMLElement | null {
  const ctl = btn?.getAttribute("aria-controls");
  if (ctl) {
    const byId = document.getElementById(ctl);
    if (isVisible(byId) && byId.matches('[role="listbox"]')) return byId;
  }
  const field = btn?.closest('[data-automation-id^="formField-"]');
  const local = field ? qa('[role="listbox"]', field).find(isVisible) : null;
  if (local) return local;
  const open = qa('[role="listbox"]').filter(isVisible);
  // A listbox inside some other field belongs to that field's dropdown.
  return open.find((l) => !l.closest('[data-automation-id^="formField-"]') || l.closest('[data-automation-id^="formField-"]') === field) ?? null;
}

async function closeListbox(btn: HTMLElement) {
  btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
  await sleep(80);
  // Some builds only close on a second click of the button.
  if (openListbox(btn)) {
    await humanClick(btn);
    await sleep(80);
  }
}

function dropdownButton(target: HTMLElement): HTMLButtonElement | null {
  return target.matches('button[aria-haspopup="listbox"]')
    ? (target as HTMLButtonElement)
    : q<HTMLButtonElement>('button[aria-haspopup="listbox"]', target);
}

export function dropdownValue(target: HTMLElement): string {
  const b = dropdownButton(target);
  const t = text(b);
  return /^select one$|^select$/i.test(t) ? "" : t;
}

/** Enter as Workday's search box reads it: Chrome ignores keyCode / which in a
 *  KeyboardEvent's init, so a handler checking 13 never ran and nothing was searched. */
function pressEnter(el: HTMLElement) {
  for (const t of ["keydown", "keypress", "keyup"]) {
    const ev = new KeyboardEvent(t, { key: "Enter", code: "Enter", bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(ev, "keyCode", { get: () => 13 });
    Object.defineProperty(ev, "which", { get: () => 13 });
    el.dispatchEvent(ev);
  }
}

/** A row already ticked (the tick sits beside the option text, so the row is read too):
 *  clicking it again removes the pick. */
function ticked(o: HTMLElement): boolean {
  const row = (o.closest('[role="option"], li, [data-automation-id="menuItem"], [data-automation-id="promptLeafNode"]') as HTMLElement | null) ?? o;
  for (const el of [o, row]) {
    if (el.getAttribute("aria-checked") === "true") return true;
    const box = el.querySelector<HTMLInputElement>('input[type="checkbox"], [role="checkbox"]');
    if (box && (box.checked === true || box.getAttribute("aria-checked") === "true")) return true;
  }
  return false;
}

/** A key press on `el` (letters and digits get their KeyX / DigitN code). */
function key(el: HTMLElement, k: string) {
  const code = k.length === 1 ? (/\d/.test(k) ? `Digit${k}` : `Key${k.toUpperCase()}`) : k;
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true }));
  el.dispatchEvent(new KeyboardEvent("keyup", { key: k, code, bubbles: true }));
}

function optionIn(list: HTMLElement, wanted: string, min: number): HTMLElement | null {
  const opts = qa('[role="option"]', list).filter((o) => text(o) && !/^select one$/i.test(text(o)));
  return wanted === "decline" ? opts.find((o) => DECLINE_RX.test(text(o))) ?? null : bestMatch(opts, wanted, min);
}

/**
 * Long lists (countries, schools) render only the rows in view: type the first letters to
 * jump, then scroll down until the option appears.
 */
async function findInLongList(btn: HTMLElement, wanted: string, min: number): Promise<HTMLElement | null> {
  let list = openListbox(btn);
  if (!list || wanted === "decline") return null;
  const typed = norm(wanted).replace(/[^a-z0-9 ]/g, "").slice(0, 4);
  for (const ch of typed) key(list, ch);
  await sleep(250);
  list = openListbox(btn) ?? list;
  let m = optionIn(list, wanted, min);
  for (let i = 0; !m && i < 40 && list.scrollHeight > list.clientHeight; i++) {
    const before = list.scrollTop;
    list.scrollTop = before + Math.max(120, list.clientHeight - 20);
    list.dispatchEvent(new Event("scroll", { bubbles: true }));
    await sleep(60);
    m = optionIn(list, wanted, min);
    if (list.scrollTop === before) break;
  }
  return m;
}

/**
 * Single-select dropdown (a button + listbox). `wanted` may be "decline"
 * to pick the decline-to-answer option.
 */
export async function selectDropdown(target: HTMLElement, wanted: string, min = 0.6): Promise<boolean> {
  const btn = dropdownButton(target);
  if (!btn) return false;
  const current = dropdownValue(target);
  if (current && (wanted === "decline" ? DECLINE_RX.test(current) : similarity(wanted, current) >= 0.92)) return true;
  if (!openListbox(btn)) await humanClick(btn);
  let list = await waitFor(() => openListbox(btn), 4000).catch(() => null);
  if (!list) {
    btn.focus();
    key(btn, "ArrowDown");
    list = await waitFor(() => openListbox(btn), 2000).catch(() => null);
  }
  if (!list) return bridgeSelect(target, btn, wanted, min);
  const match = optionIn(list, wanted, min) ?? (await findInLongList(btn, wanted, min));
  if (!match) {
    await closeListbox(btn);
    // The popup only renders the rows in view: the list's full options come from the page.
    return bridgeSelect(target, btn, wanted, min);
  }
  const wantText = text(match);
  match.scrollIntoView?.({ block: "nearest" });
  await humanClick(match);
  await sleep(120);
  await waitStable(250, 4000);
  // The value shown must be the option picked, not just any value.
  if (dropdownValue(target) && similarity(wantText, dropdownValue(target)) >= 0.85) return true;
  // Some tenants ignore the option click: focus the box, Down arrow to the option, Enter.
  if (!openListbox(btn)) {
    btn.focus();
    key(btn, "ArrowDown");
    await waitFor(() => openListbox(btn), 2000).catch(() => null);
  }
  const l2 = openListbox(btn);
  if (l2) {
    const opts = qa('[role="option"]', l2);
    const idx = opts.findIndex((o) => text(o) === wantText);
    if (idx >= 0) {
      opts[idx].focus?.();
      for (let i = 0; i <= idx; i++) key(document.activeElement instanceof HTMLElement ? document.activeElement : l2, "ArrowDown");
      key(document.activeElement instanceof HTMLElement ? document.activeElement : opts[idx], "Enter");
      await sleep(150);
      await waitStable(250, 4000);
    } else await closeListbox(btn);
  }
  if (!!dropdownValue(target) && similarity(wantText, dropdownValue(target)) >= 0.85) return true;
  if (openListbox(btn)) await closeListbox(btn);
  return bridgeSelect(target, btn, wantText, Math.max(min, 0.85));
}

/** Pick `wanted` from the dropdown's whole option list, through the list's own handler (wd-bridge.js). */
async function bridgeSelect(target: HTMLElement, btn: HTMLElement, wanted: string, min: number): Promise<boolean> {
  const all = await bridgeCall(btn, "options", "", 3000);
  if (!all?.ok || !all.options?.length) return false;
  const opts = all.options.filter((o) => o && !/^select one$/i.test(o));
  let pick = "";
  if (wanted === "decline") pick = opts.find((o) => DECLINE_RX.test(o)) ?? "";
  else {
    let score = 0;
    for (const o of opts) {
      const sc = similarity(wanted, o);
      if (sc > score || (sc === score && pick && o.length < pick.length)) [pick, score] = [o, sc];
    }
    if (score < min) pick = "";
  }
  if (!pick) return false;
  await bridgeCall(btn, "select", pick, 6000);
  await sleep(120);
  await waitStable(250, 3000);
  return !!dropdownValue(target) && similarity(pick, dropdownValue(target)) >= 0.85;
}

export function dropdownOptions(btn?: HTMLElement | null): string[] {
  const list = openListbox(btn);
  return list ? qa('[role="option"]', list).map(text).filter(Boolean) : [];
}

/** Read a dropdown's options by opening and closing it. */
export async function readDropdownOptions(target: HTMLElement): Promise<string[]> {
  const btn = dropdownButton(target);
  if (!btn) return [];
  // The popup renders only the rows in view; the page holds the whole list.
  const all = await bridgeCall(btn, "options", "", 3000);
  if (all?.ok && all.options?.length) return all.options.filter((o) => o && !/^select one$/i.test(o));
  if (!openListbox(btn)) await humanClick(btn);
  await waitFor(() => openListbox(btn), 3000).catch(() => null);
  const out = dropdownOptions(btn).filter((o) => !/^select one$/i.test(o));
  await closeListbox(btn);
  return out;
}

export function multiselectSelected(target: HTMLElement): string[] {
  return qa(sel("selectedItem"), target).map(text).filter(Boolean);
}

/** The choices of this search box's own list (Workday ties the two by data-uxi-multiselect-id),
 *  else whatever list is open. */
function visibleOptions(input?: HTMLElement | null): HTMLElement[] {
  const id = input?.getAttribute("data-uxi-multiselect-id");
  if (id) {
    const roots = qa(`[data-uxi-popup-anchor="${CSS.escape(id)}"], [data-associated-widget="${CSS.escape(id)}"] [data-automation-id="activeListContainer"]`).filter(isVisible);
    const own = [...new Set(roots.flatMap((r) => qa(sel("promptOption"), r)))].filter(isVisible);
    if (own.length) return own;
  }
  return qa(sel("promptOption")).filter(isVisible);
}

/** Long lists draw only the rows in their box: one page further down, or null at the end. */
async function scrollOptions(input: HTMLElement): Promise<HTMLElement[] | null> {
  let box = visibleOptions(input).pop()?.parentElement ?? null;
  while (box && box !== document.body && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box || box === document.body || box.scrollTop + box.clientHeight >= box.scrollHeight - 2) return null;
  box.scrollTop += Math.max(48, box.clientHeight - 24);
  box.dispatchEvent(new Event("scroll", { bubbles: true }));
  await sleep(300);
  return settledOptions(3000, input);
}

/** Workday's "loading" spinner, shown while a prompt searches. */
function spinning(): boolean {
  return qa(sel("spinner")).some(isVisible) || qa('[data-automation-id*="oading"], [aria-busy="true"]').some(isVisible);
}

/**
 * Options once the search has finished and the list stopped changing. Picking while the
 * spinner shows clicks a row that is about to be replaced.
 */
function noItems(): boolean {
  return qa('[data-automation-id="noItems"], [data-automation-id="noResults"], [data-automation-id="activeListContainer"], [role="listbox"]').some(
    (e) => isVisible(e) && /^(no (items|results|matches)\b|keine (elemente|ergebnisse|treffer)|aucun |sin resultados|no hay |nenhum )/i.test(text(e))
  );
}
async function settledOptions(timeout = 6000, input?: HTMLElement | null): Promise<HTMLElement[]> {
  const end = Date.now() + timeout;
  let last = "";
  let stableSince = Date.now();
  while (Date.now() < end) {
    const o = visibleOptions(input);
    const sig = o.map(text).join("|");
    if (sig !== last) {
      last = sig;
      stableSince = Date.now();
    }
    const quiet = spinning() ? 0 : Date.now() - stableSince;
    if (spinning()) stableSince = Date.now();
    if (o.length && quiet >= 200) return o;
    // Nothing found: Workday says so ("No Items."), or stays quiet; no use waiting the rest out.
    if (!o.length && (quiet >= 3000 || (quiet >= 500 && noItems()))) return [];
    await sleep(100);
  }
  return visibleOptions(input);
}

/** Other names a skill / source goes by in Workday's lists. */
const MULTI_ALIASES: [RegExp, string[]][] = [
  [/^aws$|amazon web services/i, ["Amazon Web Services (AWS)", "AWS", "Amazon Web Services"]],
  [/^gcp$|google cloud/i, ["Google Cloud Platform (GCP)", "Google Cloud Platform", "GCP"]],
  [/^azure$|microsoft azure/i, ["Microsoft Azure", "Azure"]],
  [/^k8s$|^kubernetes$/i, ["Kubernetes"]],
  [/^js$|^javascript$/i, ["JavaScript"]],
  [/^ts$|^typescript$/i, ["TypeScript"]],
  [/^golang$|^go$/i, ["Go (Programming Language)", "Go", "Golang"]],
  [/^c#$|^csharp$/i, ["C# (Programming Language)", "C#"]],
  [/^c\+\+$/i, ["C++ (Programming Language)", "C++"]],
  [/^ci\/?cd$/i, ["Continuous Integration and Continuous Delivery (CI/CD)", "CI/CD", "Continuous Integration"]],
  [/^ml$|^machine learning$/i, ["Machine Learning"]],
  [/^ai$|^artificial intelligence$/i, ["Artificial Intelligence (AI)", "Artificial Intelligence"]],
  [/^sql$/i, ["SQL (Programming Language)", "SQL"]],
  [/^linkedin$/i, ["LinkedIn", "LinkedIn Jobs", "LinkedIn.com"]],
];

const SKILL_GENERIC = new Set(["programming", "language", "languages", "software", "framework", "library", "platform", "database", "tool", "tools", "the", "and", "development", "computer", "cloud", "services", "service", "system", "systems"]);
const skillWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#.\s]/gu, " ").replace(/\.(?=\s|$)/g, " ").split(/\s+/).filter(Boolean);
/**
 * Is Workday's skill yours? The same name, its bracketed short form, or your words with only
 * generic ones around them ("Python (Programming Language)"). By likeness alone "FASTA" went in
 * for FastAPI, "SAP Frontend" for Frontend and JavaScript for Java.
 */
export function skillFits(mine: string, theirs: string): boolean {
  const names = [mine, ...MULTI_ALIASES.filter(([rx]) => rx.test(mine.trim())).flatMap(([, alts]) => alts)];
  return names.some((n) => sameSkill(n, theirs));
}
function sameSkill(a: string, b: string): boolean {
  const n = (x: string) => skillWords(x).join(" ");
  const parts = (x: string) => [x.match(/\(([^)]+)\)/)?.[1] ?? "", x.replace(/\s*\([^)]*\)\s*/g, " ").trim()];
  if (!n(a) || !n(b)) return false;
  for (const x of [a, ...parts(a)]) for (const y of [b, ...parts(b)]) if (n(x) && n(x) === n(y)) return true;
  const mw = skillWords(parts(a)[1] || a);
  const tw = skillWords(parts(b)[1] || b);
  return mw.length > 0 && mw.every((w) => tw.includes(w)) && tw.every((w) => mw.includes(w) || SKILL_GENERIC.has(w));
}

/** What to type for `wanted`: itself, its aliases, then the shorter forms (a shorter search finds more). */
export function searchTerms(wanted: string): string[] {
  const out = [wanted];
  for (const [rx, alts] of MULTI_ALIASES) if (rx.test(wanted.trim())) out.push(...alts);
  out.push(...searchVariants(wanted));
  return [...new Set(out)].slice(0, 5);
}

/** Take one chip off: its delete charm, else the Delete key as Workday says ("press delete to clear value"). */
export async function removeChip(chip: HTMLElement): Promise<boolean> {
  const name = text(chip);
  const gone = () => !chip.isConnected || text(chip) !== name;
  const del = q('[data-automation-id="DELETE_charm"]', chip) ?? q('[aria-label*="remove" i], [aria-label*="delete" i]', chip);
  if (del) {
    await humanClick(del);
    await sleep(200);
  }
  for (const [k, code] of [["Delete", 46], ["Backspace", 8]] as const) {
    if (gone()) return true;
    chip.focus?.();
    for (const t of ["keydown", "keyup"]) {
      const e = new KeyboardEvent(t, { key: k, code: k, bubbles: true, cancelable: true });
      Object.defineProperty(e, "keyCode", { get: () => code });
      chip.dispatchEvent(e);
    }
    await sleep(200);
  }
  return gone();
}

/** Take off every chip `keep` rejects (a wrong school left from before). */
export async function keepOnly(target: HTMLElement, keep: (name: string) => boolean): Promise<void> {
  for (const chip of qa('[data-automation-id="selectedItem"]', target)) if (text(chip) && !keep(text(chip))) await removeChip(chip);
}

/** Remove chips added since `had` that are not what was asked for (`term`: the search typed). */
async function dropWrongPicks(target: HTMLElement, had: string[], wanted: string, term: string, min: number, accept?: (wanted: string, option: string) => boolean) {
  for (const it of qa('[data-automation-id="selectedItem"]', target).reverse()) {
    const t = text(it);
    if (!t || had.includes(t)) continue;
    if (accept ? accept(wanted, t) : similarity(wanted, t) >= min || (term && similarity(term, t) >= Math.max(min, 0.85))) continue;
    await removeChip(it);
  }
}

/**
 * Multiselect with search (source, skills, phone code, school, field of
 * study, ethnicity). Hierarchical prompts are walked one level at a time.
 * `path` names the option to take at each level of a folder-style list
 * ("Social Media" → "LinkedIn"); `fallbackFirst` takes the first row of the
 * last level when nothing matches; `noRetry` types `wanted` only; `accept` is a stricter test than
 * likeness for what counts as the one wanted.
 */
export async function multiselectPick(
  target: HTMLElement,
  wanted: string,
  opts: { min?: number; fallbackFirst?: boolean; path?: string[]; noRetry?: boolean; accept?: (wanted: string, option: string) => boolean } = {}
): Promise<boolean> {
  const min = opts.min ?? 0.6;
  const { accept } = opts;
  const only = (els: HTMLElement[], w: string) => (accept ? els.filter((e) => accept(w, text(e))) : els);
  if (multiselectSelected(target).some((s) => (accept ? accept(wanted, s) : similarity(wanted, s) >= 0.85))) return true;
  const input = q<HTMLInputElement>(sel("searchBox"), target) ?? q<HTMLInputElement>("input", target);
  if (!input) return false;
  const path = opts.path?.length ? opts.path : [wanted];
  const terms = opts.noRetry || opts.path ? [path[0]] : searchTerms(wanted);
  const had = multiselectSelected(target);
  const before = had.length;
  for (const term of terms) {
    await humanClick(input);
    // A folder-style list opens on a click; a search needs the text, then Enter (typing alone lists nothing).
    if (opts.path) setNativeValue(input, "");
    else {
      // Enter must reach Workday's handler with keyCode 13, which only the page's own world can send.
      setNativeValue(input, term);
      await sleep(150);
      const r = await bridgeCall(input, "search", term, 2000);
      if (!r?.ok) pressEnter(input);
    }
    await sleep(250);
    // Enter can select whatever row is highlighted (it picked "Accounting" for Field of Study).
    if (!opts.path && !opts.fallbackFirst) await dropWrongPicks(target, had, wanted, term, min, accept);
    for (let depth = 0; depth < 3; depth++) {
      let options = await settledOptions(depth ? 4000 : 6000, input);
      if (!options.length) break;
      // The Enter that ran the search may already have added it: a click now would take it off again.
      if (!opts.path && multiselectSelected(target).some((s) => !had.includes(s) && (accept ? accept(wanted, s) : similarity(wanted, s) >= 0.85))) {
        if (input.value) setNativeValue(input, "");
        blur(input);
        return true;
      }
      const want = opts.path ? path[Math.min(depth, path.length - 1)] : wanted;
      const find = (els: HTMLElement[]) =>
        bestMatch(only(els, want), want, accept ? 0 : min) ?? (term !== wanted ? bestMatch(only(els, wanted), term, Math.max(min, 0.85)) : null);
      let match = find(options);
      for (let k = 0; !match && k < 8; k++) {
        const more = await scrollOptions(input);
        if (!more) break;
        options = more;
        match = find(options);
      }
      if (!match && opts.fallbackFirst && (!opts.path || depth >= path.length - 1)) match = options[0];
      if (!match) break;
      const picked = text(match);
      if (ticked(match)) {
        blur(input);
        return true;
      }
      const row = match.closest('[role="option"], li') ?? match;
      const box = row.querySelector<HTMLInputElement>('input[type="checkbox"], input[type="radio"]');
      const added = () => multiselectSelected(target).some((s) => !had.includes(s));
      await humanClick(match);
      await sleep(250);
      // On live sites a choice is a row with a tick box before its text; where the text takes no click, the box does.
      if (box && !added() && !(await waitFor(added, 1000, 60).catch(() => false)) && box.isConnected && !ticked(match)) {
        await humanClick(box);
        await waitFor(added, 1000, 60).catch(() => false);
      }
      if (spinning()) await settledOptions(3000, input);
      if (!opts.path && !opts.fallbackFirst) await dropWrongPicks(target, had, picked, "", 0.85);
      // A folder that was an answer ("104 Job Board (Taiwan)" read as the "Job Board" folder): taken off again.
      else if (opts.path && !opts.fallbackFirst && depth < path.length - 1 && added()) {
        await dropWrongPicks(target, had, wanted, "", min, accept);
        break;
      }
      // A single-choice prompt (phone code) replaces its chip, so the count alone can't tell.
      if (multiselectSelected(target).length > before || multiselectSelected(target).some((x) => similarity(picked, x) >= 0.85)) {
        blur(input);
        return true;
      }
      // Non-leaf: Workday drilled into a sub-list; loop picks again.
    }
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(80);
  }
  // Leftover search text with no chip made Workday drop the whole entry on save.
  if (input.value) setNativeValue(input, "");
  blur(input);
  await sleep(80);
  return multiselectSelected(target).length > before || multiselectSelected(target).some((s) => (accept ? accept(wanted, s) : similarity(wanted, s) >= 0.6));
}

/**
 * Shorter searches for a value the tenant's list doesn't match as typed:
 * "Amazon Web Services (AWS)" → "AWS" / "Amazon Web Services", "Incident Management" → "Incident".
 */
export function searchVariants(value: string): string[] {
  const out = [value];
  const paren = value.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (paren) out.push(paren[2], paren[1]);
  const first = value.split(/[\s/,&-]+/).find((w) => w.length > 2);
  if (first && first !== value) out.push(first);
  return [...new Set(out.map((v) => v.trim()).filter(Boolean))];
}

function radios(target: HTMLElement): HTMLElement[] {
  return qa('input[type="radio"], [role="radio"]', target);
}

export function optionLabel(input: HTMLElement): string {
  if (input.id) {
    const l = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
    if (l) return text(l);
  }
  return text(input.closest("label")) || input.getAttribute("aria-label") || text(input.parentElement);
}

export function radioOptions(target: HTMLElement): string[] {
  return radios(target).map(optionLabel);
}

export function radioValue(target: HTMLElement): string {
  const r = radios(target).find((x) => (x as HTMLInputElement).checked || x.getAttribute("aria-checked") === "true");
  return r ? optionLabel(r) : "";
}

export async function selectRadio(target: HTMLElement, wanted: string): Promise<boolean> {
  const rs = radios(target);
  let best: HTMLElement | null = null;
  let score = 0;
  for (const r of rs) {
    const l = optionLabel(r);
    const s = wanted === "decline" ? (DECLINE_RX.test(l) ? 1 : 0) : similarity(wanted, l);
    if (s > score) {
      score = s;
      best = r;
    }
  }
  if (!best || score < 0.6) return false;
  if ((best as HTMLInputElement).checked) return true;
  await humanClick(best);
  await sleep(80);
  // A hidden radio under a styled circle: pressed directly, then by its label.
  const on = () => (best as HTMLInputElement).checked || best!.getAttribute("aria-checked") === "true";
  if (!on()) {
    best.click();
    await sleep(80);
  }
  if (!on() && best.id) {
    document.querySelector<HTMLElement>(`label[for="${CSS.escape(best.id)}"]`)?.click();
    await sleep(80);
  }
  return radioValue(target) === optionLabel(best);
}

export async function setCheckbox(target: HTMLElement, checked: boolean): Promise<boolean> {
  const box = target.matches('input[type="checkbox"], [role="checkbox"]') ? target : q('input[type="checkbox"], [role="checkbox"]', target);
  if (!box) return false;
  const isOn = () => (box as HTMLInputElement).checked || box.getAttribute("aria-checked") === "true";
  if (isOn() === checked) return true;
  // A box can drop the first click (the terms box after going back through the pages), or untick
  // itself on the redraw: each try waits for it to settle, and a tick counts only once it holds.
  const settled = async () => {
    for (let i = 0; i < 6 && isOn() !== checked; i++) await sleep(80);
    if (isOn() !== checked) return false;
    await sleep(200);
    return isOn() === checked;
  };
  for (const native of [false, true, false]) {
    if (native) box.click();
    else await humanClick(box);
    if (await settled()) return true;
  }
  return false;
}

/** Pick one checkbox in a group by label (e.g. disability status). */
export async function checkInGroup(target: HTMLElement, wanted: string): Promise<boolean> {
  const boxes = qa('input[type="checkbox"], [role="checkbox"]', target);
  const scored = boxes
    .map((b) => {
      const l = optionLabel(b);
      return { b, s: wanted === "decline" ? (DECLINE_RX.test(l) ? 1 : 0) : similarity(wanted, l) };
    })
    .sort((a, b) => b.s - a.s);
  if (!scored[0] || scored[0].s < 0.5) return false;
  return setCheckbox(scored[0].b, true);
}

export function checkboxGroupOptions(target: HTMLElement): string[] {
  return qa('input[type="checkbox"], [role="checkbox"]', target).map(optionLabel);
}

/* ---------------- dates ---------------- */

async function setSegment(seg: HTMLInputElement, value: string): Promise<boolean> {
  const clean = () => (seg.value || seg.getAttribute("aria-valuenow") || "").replace(/^0+/, "");
  const want = value.replace(/^0+/, "");
  if (clean() === want) return true;
  await humanClick(seg);
  // Workday's spinbuttons react to keystrokes; send each digit as keydown + input.
  for (const ch of value) {
    seg.dispatchEvent(new KeyboardEvent("keydown", { key: ch, code: `Digit${ch}`, bubbles: true }));
    seg.dispatchEvent(new InputEvent("beforeinput", { data: ch, inputType: "insertText", bubbles: true, cancelable: true }));
    seg.dispatchEvent(new KeyboardEvent("keyup", { key: ch, code: `Digit${ch}`, bubbles: true }));
    await sleep(30);
  }
  if (clean() !== want) setNativeValue(seg, value);
  await sleep(60);
  if (clean() !== want && trustedFallback) {
    seg.focus();
    await chrome.runtime.sendMessage({ type: "wd:trustedType", text: value });
    await sleep(80);
  }
  // Workday's date segments ignore synthetic digit keys and can silently revert a
  // natively-set value, but they do honour ArrowUp/ArrowDown. Nudge once so the
  // value goes through Workday's own handler, then step to the target if needed.
  const target = Number(want);
  if (Number.isFinite(target) && target > 0) {
    const arrow = (up: boolean) => {
      const k = up ? "ArrowUp" : "ArrowDown", kc = up ? 38 : 40;
      for (const t of ["keydown", "keyup"]) {
        const e = new KeyboardEvent(t, { key: k, code: k, bubbles: true, cancelable: true });
        Object.defineProperty(e, "keyCode", { get: () => kc });
        Object.defineProperty(e, "which", { get: () => kc });
        seg.dispatchEvent(e);
      }
    };
    seg.focus();
    if (clean() === want) {
      arrow(true);
      await sleep(15);
      arrow(false);
      await sleep(15);
    }
    if (!clean()) {
      arrow(true);
      await sleep(20);
    }
    for (let i = 0; i < 120 && clean() !== want; i++) {
      const cur = Number(clean() || 0);
      arrow(cur < target);
      await sleep(12);
    }
  }
  return clean() === want;
}

/** Fill a Workday date widget. `ym` is "YYYY-MM" or "YYYY-MM-DD" or "YYYY". */
export async function setDate(target: HTMLElement, ym: string): Promise<boolean> {
  const [y, m, d] = ym.split("-");
  const month = q<HTMLInputElement>(sel("dateMonth"), target);
  const day = q<HTMLInputElement>(sel("dateDay"), target);
  const year = q<HTMLInputElement>(sel("dateYear"), target);
  let ok = true;
  if (month && m) ok = (await setSegment(month, m)) && ok;
  if (day && d) ok = (await setSegment(day, d)) && ok;
  if (year && y) ok = (await setSegment(year, y)) && ok;
  if (!month && !year) {
    // Plain text date field fallback. A masked box (placeholder MM/YYYY) inserts the slash
    // itself, so typing "12/" gives "Invalid Date": digits only there, slashes elsewhere,
    // and the other form if Workday flags the first.
    const parts = [m, d, y].filter(Boolean);
    const input = target.matches("input") ? (target as HTMLInputElement) : q<HTMLInputElement>("input", target);
    const masked = !!input && /mm|yyyy|dd/i.test(input.placeholder || input.getAttribute("aria-placeholder") || "");
    if ((await setText(target, parts.join(masked ? "" : "/"))) && !invalidDate(target)) return true;
    return (await setText(target, parts.join(masked ? "/" : ""))) && !invalidDate(target);
  }
  if (year) blur(year);
  // What shows in the boxes isn't always in Workday's form model ("required" on Next, a date
  // that reverts): commit it through the field's own controller as well.
  if ((month || year) && y) {
    const r = await bridgeCall(target, "date", ym, 4000);
    if (r?.ok) {
      await sleep(80);
      if (!invalidDate(target)) return true;
    }
  }
  if (ok && invalidDate(target)) {
    // Retype the digits once (Workday's own advice: select all and type the digits again).
    if (month && m) {
      setNativeValue(month, "");
      ok = await setSegment(month, m);
    }
    if (year && y) {
      setNativeValue(year, "");
      ok = (await setSegment(year, y)) && ok;
      blur(year);
    }
    await sleep(80);
    ok = ok && !invalidDate(target);
  }
  return ok;
}

/** Workday flags a bad date under the field: "Invalid Date", "Ungültiges Datum"… */
function invalidDate(target: HTMLElement): boolean {
  const c = target.closest<HTMLElement>('[data-automation-id^="formField-"]') ?? target;
  return qa(sel("errorMessage"), c)
    .filter(isVisible)
    .some((e) => /invalid date|ungültiges datum|date non valide|date invalide|fecha no válida|fecha inválida|data non valida|data inválida|ongeldige datum|nieprawidłowa data/i.test(text(e)));
}

export function dateValue(target: HTMLElement): string {
  const y = q<HTMLInputElement>(sel("dateYear"), target)?.value ?? "";
  const m = q<HTMLInputElement>(sel("dateMonth"), target)?.value ?? "";
  return [y, m].filter(Boolean).join("-");
}

/* ---------------- files ---------------- */

export function uploadedFileNames(root: ParentNode = document): string[] {
  return qa(sel("fileUploaded"), root).filter(isVisible).map(text);
}

export async function uploadFile(target: HTMLElement, file: File): Promise<boolean> {
  const input = target.matches('input[type="file"]') ? (target as HTMLInputElement) : q<HTMLInputElement>('input[type="file"]', target);
  if (!input) return false;
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  const root = input.closest('[data-automation-id^="formField-"]')?.parentElement ?? document;
  const stem = file.name.replace(/\.[a-z]+$/i, "").slice(0, 12).toLowerCase();
  return !!(await waitFor(
    () => uploadedFileNames(root).some((n) => n.toLowerCase().includes(stem)) || uploadedFileNames().some((n) => n.toLowerCase().includes(stem)),
    20000,
    250
  ).catch(() => false));
}

/* ---------------- generic read ---------------- */

export function readValue(container: HTMLElement): string {
  switch (kindOf(container)) {
    case "text":
    case "textarea":
      return inputIn(container)?.value ?? "";
    case "dropdown":
      return dropdownValue(container);
    case "multiselect":
      return multiselectSelected(container).join(", ");
    case "radio":
      return radioValue(container);
    case "checkbox": {
      const b = q('input[type="checkbox"], [role="checkbox"]', container) ?? container;
      return (b as HTMLInputElement).checked || b.getAttribute("aria-checked") === "true" ? "true" : "";
    }
    case "checkboxGroup":
      return qa('input[type="checkbox"], [role="checkbox"]', container)
        .filter((b) => (b as HTMLInputElement).checked || b.getAttribute("aria-checked") === "true")
        .map(optionLabel)
        .join(", ");
    case "date":
      return dateValue(container);
    case "file":
      return uploadedFileNames(container.parentElement ?? container).join(", ");
    default:
      return "";
  }
}

/** Options a choice control offers (dropdown is opened briefly). */
export async function optionsOf(container: HTMLElement): Promise<string[]> {
  switch (kindOf(container)) {
    case "dropdown":
      return readDropdownOptions(container);
    case "radio":
      return radioOptions(container);
    case "checkboxGroup":
      return checkboxGroupOptions(container);
    case "checkbox":
      return ["true", "false"];
    default:
      return [];
  }
}

/** Write any control from a string answer. */
export async function writeValue(container: HTMLElement, answer: string): Promise<boolean> {
  switch (kindOf(container)) {
    case "text":
    case "textarea":
      return setText(container, answer);
    case "dropdown":
      return selectDropdown(container, answer);
    case "multiselect":
      return multiselectPick(container, answer);
    case "radio":
      return selectRadio(container, answer);
    case "checkbox":
      return setCheckbox(container, /^(true|yes|y|1|checked)$/i.test(answer.trim()));
    case "checkboxGroup":
      return checkInGroup(container, answer);
    case "date":
      return setDate(container, answer);
    default:
      throw new NeedsHuman(`Can't fill "${labelOf(container)}"`, labelOf(container));
  }
}
