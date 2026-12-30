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
  const color = { running: "#7fb0ff", paused: "#e08a0b", review: "#7fb0ff", done: "#4cd694", error: "#ff8790", idle: "#8a95a6", filled: "#4cd694" }[run.status];
  const last = run.log[run.log.length - 1]?.msg ?? "";
  root.innerHTML = `
    <style>
      .box{font:400 12.5px/1.45 Lexend,Inter,system-ui,sans-serif;background:#171b22;color:#e8ecf3;border:1px solid #2a313d;border-radius:14px;padding:12px 14px;width:310px;box-shadow:0 12px 32px rgba(0,0,0,.48)}
      .top{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600}
      .dot{flex:none;width:8px;height:8px;border-radius:50%;background:${color}}
      .msg{margin-top:4px;color:#98a4b5;max-height:72px;overflow:auto}
      .row{display:flex;gap:8px;margin-top:10px}
      .row:empty{display:none}
      button{font:inherit;font-weight:500;flex:1;height:32px;background:#171b22;color:#e8ecf3;border:1px solid #3b4453;border-radius:10px;padding:0 10px;cursor:pointer}
      button:hover{background:#1f2530;border-color:#56627a}
      button:focus-visible{outline:0;box-shadow:0 0 0 3px rgba(96,150,255,.4)}
      button.primary{background:#2563eb;color:#fff;border-color:#2563eb}
      button.primary:hover{background:#3b76f0;border-color:#3b76f0}
      .x{flex:none;width:26px;height:26px;padding:0;border:0;color:#98a4b5}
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
