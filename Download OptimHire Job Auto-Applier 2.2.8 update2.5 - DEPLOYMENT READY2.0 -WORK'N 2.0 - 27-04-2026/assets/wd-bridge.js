/* wd-bridge.js — built from workday-engine/src/bridge (npm run build). Do not edit here. */
(() => {
  // src/bridge/wd-bridge.ts
  (() => {
    const w = window;
    if (w.__ohWdBridge) return;
    w.__ohWdBridge = true;
    const mark = () => document.documentElement?.setAttribute("data-oh-wdb", "1");
    mark();
    if (!document.documentElement) document.addEventListener("readystatechange", mark, { once: true });
    const keyOf = (el, prefix) => Object.keys(el).find((k) => k.startsWith(prefix));
    function fiberOf(el) {
      if (!el) return null;
      const k = keyOf(el, "__reactFiber$") || keyOf(el, "__reactInternalInstance$");
      return k ? el[k] : null;
    }
    function propsOf(el) {
      if (!el) return null;
      const k = keyOf(el, "__reactProps$");
      return k ? el[k] : null;
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const norm = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    function fakeEvent(type, target, extra = {}) {
      return {
        type,
        target,
        currentTarget: target,
        bubbles: true,
        cancelable: true,
        isTrusted: false,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
        },
        persist() {
        },
        isPropagationStopped: () => false,
        isDefaultPrevented: () => false,
        nativeEvent: { type, ...extra },
        ...extra
      };
    }
    function writeInput(el, value) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
      const tracker = el._valueTracker;
      if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      const p = propsOf(el);
      try {
        p?.onInput?.(fakeEvent("input", el));
      } catch {
      }
      try {
        p?.onChange?.(fakeEvent("change", el));
      } catch {
      }
    }
    function controllerFor(container) {
      let f = fiberOf(container.querySelector('[data-automation-id$="dateSectionYear-input"]') || container.querySelector("input")) || fiberOf(container);
      let ctrl = null, id = "", precision = "", model = null;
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
        id = fk.includes("--") ? fk.split("--").pop() : fk;
      }
      return id ? { ctrl, id, precision, model } : null;
    }
    async function setDate(container, value) {
      const [y, m, d] = String(value).split("-");
      const seg = (s) => container.querySelector(`[data-automation-id$="${s}-input"]`);
      const month = seg("dateSectionMonth"), day = seg("dateSectionDay"), year = seg("dateSectionYear");
      const same = (el, v2) => el.value.replace(/^0+/, "") === v2.replace(/^0+/, "");
      let wrote = false;
      if (month && m && !same(month, m)) {
        writeInput(month, String(+m));
        wrote = true;
      }
      if (day && d && !same(day, d)) {
        writeInput(day, String(+d));
        wrote = true;
      }
      if (year && y && !same(year, y)) {
        writeInput(year, y);
        wrote = true;
      }
      const last = year || month || day;
      if (last && wrote) {
        for (let n = last; n; n = n.parentElement) {
          const p = propsOf(n);
          if (p?.onBlur) {
            try {
              p.onBlur(fakeEvent("blur", n, { relatedTarget: document.body }));
            } catch {
            }
            break;
          }
        }
        last.dispatchEvent(new FocusEvent("blur"));
        last.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
      }
      const c = controllerFor(container);
      if (!c) return { ok: false, error: "no form controller" };
      const fmt = c.precision ? c.precision.toUpperCase() : !month && year ? "YYYY" : day ? "YYYY-MM-DD" : "YYYY-MM";
      const v = fmt === "YYYY" ? y : fmt === "YYYY-MM" ? `${y}-${(m || "01").padStart(2, "0")}` : `${y}-${(m || "01").padStart(2, "0")}-${(d || "01").padStart(2, "0")}`;
      try {
        await c.ctrl.setValue({ id: c.id, value: v });
      } catch (e) {
        return { ok: false, error: String(e) };
      }
      for (let i = 0; c.model && i < 20 && c.model[c.id] !== v; i++) await sleep(100);
      try {
        c.ctrl.clearFieldErrors(c.id);
      } catch {
      }
      return { ok: !c.model || c.model[c.id] === v, value: v };
    }
    const labelOf = (o) => o && typeof o === "object" ? String(o.label ?? o.descriptor ?? o.name ?? o.text ?? o.value ?? "") : String(o ?? "");
    const keyOfOpt = (o) => o && typeof o === "object" ? o.id ?? o.value ?? labelOf(o) : o;
    const placeholder = (s) => /^(select one|select|--+|)$/i.test(norm(s));
    function optionsFiber(btn) {
      let f = fiberOf(btn);
      for (let i = 0; f && i < 15; i++, f = f.return) {
        const o = f.memoizedProps?.options;
        if (Array.isArray(o) && o.length) return f;
      }
      return null;
    }
    function readOptions(btn) {
      const f = optionsFiber(btn);
      const opts = f ? f.memoizedProps.options : [];
      return opts.filter((o) => !placeholder(labelOf(o)));
    }
    async function select(btn, wanted) {
      const opts = readOptions(btn);
      const w0 = norm(wanted);
      const pick = opts.find((o) => norm(labelOf(o)) === w0) || opts.find((o) => norm(labelOf(o)).startsWith(w0)) || opts.find((o) => norm(labelOf(o)).includes(w0));
      if (!pick) return { ok: false, error: "no such option", options: opts.map(labelOf).slice(0, 200) };
      const label = labelOf(pick), key = keyOfOpt(pick);
      const shows = () => norm(btn.textContent || "") === norm(label);
      let f = fiberOf(btn);
      for (let i = 0; f && i < 15 && !shows(); i++, f = f.return) {
        const p = f.memoizedProps || {};
        if (typeof p.onChange === "function") {
          try {
            p.onChange({ target: { value: key, id: key, label }, currentTarget: { value: key } });
          } catch {
          }
          await sleep(60);
        }
        const sn = f.stateNode;
        if (!shows() && sn && typeof sn.updateStateFromValue === "function") {
          try {
            sn.updateStateFromValue(label);
            sn.fireChangeEvent?.(label);
          } catch {
          }
          await sleep(60);
        }
        if (!shows() && typeof p.onOptionSelection === "function") {
          try {
            p.onOptionSelection(label);
          } catch {
          }
          await sleep(60);
        }
      }
      await sleep(150);
      return { ok: shows(), label };
    }
    function search(input, term) {
      writeInput(input, term);
      const p = propsOf(input) || {};
      const key = { key: "Enter", code: "Enter", keyCode: 13, which: 13, charCode: 13 };
      try {
        p.onKeyDown?.(fakeEvent("keydown", input, key));
      } catch {
      }
      try {
        p.onKeyUp?.(fakeEvent("keyup", input, key));
      } catch {
      }
      return { ok: !!(p.onChange || p.onKeyDown) };
    }
    document.addEventListener("oh-wdb", (ev) => {
      const el = ev.target;
      let req = null;
      try {
        req = JSON.parse(el.getAttribute("data-oh-wdb-req") || "null");
      } catch {
      }
      if (!req || !req.id) return;
      const answer = (res) => el.setAttribute("data-oh-wdb-res", JSON.stringify({ id: req.id, ...res }));
      (async () => {
        try {
          if (req.verb === "date") answer(await setDate(el, String(req.value)));
          else if (req.verb === "select") answer(await select(el, String(req.value)));
          else if (req.verb === "options") {
            const o = readOptions(el).map(labelOf);
            answer({ ok: o.length > 0, options: o });
          } else if (req.verb === "search") answer(search(el, String(req.value)));
          else answer({ ok: false, error: "unknown verb" });
        } catch (e) {
          answer({ ok: false, error: String(e) });
        }
      })();
    }, true);
  })();
})();
