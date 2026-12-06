/**
 * assets/wd-bridge.js — the Workday engine's hand inside the page (manifest "world": "MAIN").
 *
 * The engine runs in the extension's own world, where Workday's React widgets cannot be reached:
 * a date typed into the Month / Year boxes, or an option clicked in a list, can show on screen
 * and still be missing from Workday's own form model — "Invalid Date", a value that reverts, a
 * required field on Next. Here, in the page's world, the same widgets are set through React:
 *
 *   date     commit a date (YYYY / YYYY-MM / YYYY-MM-DD) to the field's form controller
 *   select   pick a dropdown option by its label, through the list's own change handler
 *   options  every option a dropdown holds (the popup only renders the rows in view)
 *   search   type into a multiselect's search box and press Enter as React reads it
 *
 * Asked by the engine through attributes (objects do not cross the two worlds): it writes
 * data-oh-wdb-req = {id, verb, value} on the element and fires "oh-wdb"; the answer comes back in
 * data-oh-wdb-res = {id, ok, options?, error?}. Anything not found answers ok:false and the
 * engine falls back to the way it always filled the field. (How Workday's widgets take values
 * here follows what LikeRemote's Workday support showed of them; this code is our own.)
 */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

(() => {
  const w = window as unknown as { __ohWdBridge?: boolean };
  if (w.__ohWdBridge) return;
  w.__ohWdBridge = true;
  // Tells the engine the bridge is here (otherwise it doesn't wait for answers).
  const mark = () => document.documentElement?.setAttribute("data-oh-wdb", "1");
  mark();
  if (!document.documentElement) document.addEventListener("readystatechange", mark, { once: true });

  const keyOf = (el: Element, prefix: string) => Object.keys(el).find((k) => k.startsWith(prefix));
  function fiberOf(el: Element | null): Any {
    if (!el) return null;
    const k = keyOf(el, "__reactFiber$") || keyOf(el, "__reactInternalInstance$");
    return k ? (el as Any)[k] : null;
  }
  function propsOf(el: Element | null): Any {
    if (!el) return null;
    const k = keyOf(el, "__reactProps$");
    return k ? (el as Any)[k] : null;
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const norm = (s: string) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

  function fakeEvent(type: string, target: Any, extra: Any = {}): Any {
    return {
      type, target, currentTarget: target, bubbles: true, cancelable: true, isTrusted: false, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, persist() {}, isPropagationStopped: () => false,
      isDefaultPrevented: () => false, nativeEvent: { type, ...extra }, ...extra,
    };
  }
  /** A native value write React's value tracker notices, then its own handlers. */
  function writeInput(el: HTMLInputElement, value: string) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    const tracker = (el as Any)._valueTracker;
    if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    const p = propsOf(el);
    try { p?.onInput?.(fakeEvent("input", el)); } catch { /* the page's own handler */ }
    try { p?.onChange?.(fakeEvent("change", el)); } catch { /* the page's own handler */ }
  }

  /* ---------------- date ---------------- */
  function controllerFor(container: Element): { ctrl: Any; id: string; precision: string; model: Any } | null {
    // From the innermost box up: the date widget (metadataId, precision), then its form controller.
    let f = fiberOf(container.querySelector('[data-automation-id$="dateSectionYear-input"]') || container.querySelector("input")) || fiberOf(container);
    let ctrl: Any = null, id = "", precision = "", model: Any = null;
    for (let i = 0; f && i < 45; i++, f = f.return) {
      const p = f.memoizedProps || {};
      if (!id && typeof p.metadataId === "string") id = p.metadataId;
      if (!precision && typeof p.precision === "string") precision = p.precision;
      if (!ctrl) {
        for (const c of [p.fieldController, p.formContext, f.stateNode, p.value]) {
          if (c && typeof c === "object" && typeof c.setValue === "function" && typeof c.clearFieldErrors === "function") {
            ctrl = c;
            if (c === p.value && c.value && typeof c.value === "object") model = c.value;
            break;
          }
        }
      }
      if (ctrl && id && precision) break;
    }
    if (!ctrl) return null;
    if (!id) {
      const fk = container.getAttribute("data-fkit-id") || container.id || "";
      id = fk.includes("--") ? fk.split("--").pop()! : fk;
    }
    return id ? { ctrl, id, precision, model } : null;
  }
  async function setDate(container: Element, value: string): Promise<Any> {
    const [y, m, d] = String(value).split("-");
    const seg = (s: string) => container.querySelector<HTMLInputElement>(`[data-automation-id$="${s}-input"]`);
    const month = seg("dateSectionMonth"), day = seg("dateSectionDay"), year = seg("dateSectionYear");
    const same = (el: HTMLInputElement, v: string) => el.value.replace(/^0+/, "") === v.replace(/^0+/, "");
    let wrote = false;
    if (month && m && !same(month, m)) { writeInput(month, String(+m)); wrote = true; }
    if (day && d && !same(day, d)) { writeInput(day, String(+d)); wrote = true; }
    if (year && y && !same(year, y)) { writeInput(year, y); wrote = true; }
    const last = year || month || day;
    if (last && wrote) {
      for (let n: Element | null = last; n; n = n.parentElement) {
        const p = propsOf(n);
        if (p?.onBlur) { try { p.onBlur(fakeEvent("blur", n, { relatedTarget: document.body })); } catch { /* page */ } break; }
      }
      last.dispatchEvent(new FocusEvent("blur"));
      last.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
    }
    const c = controllerFor(container);
    if (!c) return { ok: false, error: "no form controller" };
    const fmt = c.precision ? c.precision.toUpperCase() : (!month && year ? "YYYY" : day ? "YYYY-MM-DD" : "YYYY-MM");
    const v = fmt === "YYYY" ? y : fmt === "YYYY-MM" ? `${y}-${(m || "01").padStart(2, "0")}` : `${y}-${(m || "01").padStart(2, "0")}-${(d || "01").padStart(2, "0")}`;
    try { await c.ctrl.setValue({ id: c.id, value: v }); } catch (e) { return { ok: false, error: String(e) }; }
    for (let i = 0; c.model && i < 20 && c.model[c.id] !== v; i++) await sleep(100);
    try { c.ctrl.clearFieldErrors(c.id); } catch { /* nothing to clear */ }
    return { ok: !c.model || c.model[c.id] === v, value: v };
  }

  /* ---------------- dropdowns ---------------- */
  const labelOf = (o: Any) => (o && typeof o === "object") ? String(o.label ?? o.descriptor ?? o.name ?? o.text ?? o.value ?? "") : String(o ?? "");
  const keyOfOpt = (o: Any) => (o && typeof o === "object") ? (o.id ?? o.value ?? labelOf(o)) : o;
  const placeholder = (s: string) => /^(select one|select|--+|)$/i.test(norm(s));
  function optionsFiber(btn: Element): Any {
    let f = fiberOf(btn);
    for (let i = 0; f && i < 15; i++, f = f.return) {
      const o = f.memoizedProps?.options;
      if (Array.isArray(o) && o.length) return f;
    }
    return null;
  }
  /** The list's options as the page holds them (a list that loads on first open has none until
   *  then: the engine opens it itself and asks again). */
  function readOptions(btn: HTMLElement): Any[] {
    const f = optionsFiber(btn);
    const opts: Any[] = f ? f.memoizedProps.options : [];
    return opts.filter((o) => !placeholder(labelOf(o)));
  }
  async function select(btn: HTMLElement, wanted: string): Promise<Any> {
    const opts = readOptions(btn);
    const w0 = norm(wanted);
    const pick = opts.find((o) => norm(labelOf(o)) === w0) || opts.find((o) => norm(labelOf(o)).startsWith(w0)) ||
                 opts.find((o) => norm(labelOf(o)).includes(w0));
    if (!pick) return { ok: false, error: "no such option", options: opts.map(labelOf).slice(0, 200) };
    const label = labelOf(pick), key = keyOfOpt(pick);
    const shows = () => norm(btn.textContent || "") === norm(label);
    let f = fiberOf(btn);
    for (let i = 0; f && i < 15 && !shows(); i++, f = f.return) {
      const p = f.memoizedProps || {};
      if (typeof p.onChange === "function") {
        try { p.onChange({ target: { value: key, id: key, label }, currentTarget: { value: key } }); } catch { /* next one up */ }
        await sleep(60);
      }
      const sn = f.stateNode;
      if (!shows() && sn && typeof sn.updateStateFromValue === "function") {
        try { sn.updateStateFromValue(label); sn.fireChangeEvent?.(label); } catch { /* next one up */ }
        await sleep(60);
      }
      if (!shows() && typeof p.onOptionSelection === "function") {
        try { p.onOptionSelection(label); } catch { /* next one up */ }
        await sleep(60);
      }
    }
    await sleep(150);
    return { ok: shows(), label };
  }

  /* ---------------- multiselect search ---------------- */
  function search(input: HTMLInputElement, term: string): Any {
    writeInput(input, term);
    const p = propsOf(input) || {};
    const key = { key: "Enter", code: "Enter", keyCode: 13, which: 13, charCode: 13 };
    try { p.onKeyDown?.(fakeEvent("keydown", input, key)); } catch { /* page */ }
    try { p.onKeyUp?.(fakeEvent("keyup", input, key)); } catch { /* page */ }
    return { ok: !!(p.onChange || p.onKeyDown) };
  }

  document.addEventListener("oh-wdb", (ev) => {
    const el = ev.target as HTMLElement;
    let req: Any = null;
    try { req = JSON.parse(el.getAttribute("data-oh-wdb-req") || "null"); } catch { /* bad request */ }
    if (!req || !req.id) return;
    const answer = (res: Any) => el.setAttribute("data-oh-wdb-res", JSON.stringify({ id: req.id, ...res }));
    (async () => {
      try {
        if (req.verb === "date") answer(await setDate(el, String(req.value)));
        else if (req.verb === "select") answer(await select(el, String(req.value)));
        else if (req.verb === "options") { const o = readOptions(el).map(labelOf); answer({ ok: o.length > 0, options: o }); }
        else if (req.verb === "search") answer(search(el as HTMLInputElement, String(req.value)));
        else answer({ ok: false, error: "unknown verb" });
      } catch (e) {
        answer({ ok: false, error: String(e) });
      }
    })();
  }, true);
})();
