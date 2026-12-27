/**
 * Small in-page status pill (shadow DOM, so Workday's CSS can't touch it):
 * current page, pause reason, Resume / Stop.
 */
import type { RunState } from "./types.js";

let host: HTMLElement | null = null;
let root: ShadowRoot | null = null;
let handlers: { resume: () => void; stop: () => void } = { resume: () => {}, stop: () => {} };
let hideTimer: number | undefined; // [oh] one pending auto-hide at a time

export function setOverlayHandlers(h: typeof handlers) {
  handlers = h;
}

function removeOverlay() {
  host?.remove();
  host = null;
  root = null;
}

const LABELS: Record<string, string> = {
  running: "Filling…",
  paused: "Needs you",
  review: "Ready to submit",
  done: "Submitted",
  error: "Error",
  idle: "Stopped",
  filled: "Page filled, please check", // [oh]
};

export function renderOverlay(run: RunState) {
  if (!document.body) return;
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = undefined; } // [oh] a newer state replaces the old one's hide
  if (!host) {
    host = document.createElement("div");
    host.id = "wd-autopilot-overlay";
    host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483646;";
    root = host.attachShadow({ mode: "closed" });
    document.body.appendChild(host);
  }
  if (!root) return;
  const color = { running: "#2563eb", paused: "#e08a0b", review: "#2563eb", done: "#0b7a4b", error: "#c02a37", idle: "#8a95a6", filled: "#0b7a4b" }[run.status];
  const last = run.log[run.log.length - 1]?.msg ?? "";
  root.innerHTML = `
    <style>
      .box{font:400 12.5px/1.45 Lexend,Inter,system-ui,sans-serif;background:#fff;color:#1b2433;border:1px solid #e3e8ef;border-radius:14px;padding:12px 14px;width:310px;box-shadow:0 12px 32px rgba(27,36,51,.18)}
      .top{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600}
      .dot{flex:none;width:8px;height:8px;border-radius:50%;background:${color}}
      .msg{margin-top:4px;color:#5f6b7e;max-height:72px;overflow:auto}
      .row{display:flex;gap:8px;margin-top:10px}
      .row:empty{display:none}
      button{font:inherit;font-weight:500;flex:1;height:32px;background:#fff;color:#1b2433;border:1px solid #cbd3df;border-radius:10px;padding:0 10px;cursor:pointer}
      button:hover{background:#f7f9fc;border-color:#aab5c5}
      button:focus-visible{outline:0;box-shadow:0 0 0 3px rgba(37,99,235,.22)}
      button.primary{background:#2563eb;color:#fff;border-color:#2563eb}
      button.primary:hover{background:#1d4ed8;border-color:#1d4ed8}
      .x{flex:none;width:26px;height:26px;padding:0;border:0;color:#5f6b7e}
    </style>
    <div class="box" role="status" aria-live="polite">
      <div class="top"><span class="dot"></span>Workday · ${LABELS[run.status] ?? run.status}<span style="flex:1"></span><button class="x" data-a="hide" aria-label="Hide">✕</button></div>
      <div class="msg"></div>
      <div class="row">${run.status === "paused" || run.status === "error" ? '<button class="primary" data-a="resume">Resume</button>' : ""}${run.status === "running" ? '<button data-a="stop">Stop</button>' : ""}</div>
    </div>`;
  const msg = root.querySelector(".msg") as HTMLElement;
  msg.textContent = run.pauseReason || last;
  root.querySelectorAll("button[data-a]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = (b as HTMLElement).dataset.a;
      if (a === "hide") removeOverlay();
      if (a === "resume") handlers.resume();
      if (a === "stop") handlers.stop();
    })
  );
  if (run.status === "idle" || run.status === "filled") hideTimer = window.setTimeout(removeOverlay, 4000);
}
