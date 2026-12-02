// Gemini Bridge 页内嵌入式控制台（极简减法版 · Shadow DOM 隔离）
// 1. 输入框下方：极简单行条（品牌与状态点 + 项目/模式 + 仅出现时才显示的待确认徽章 + 记录 / 设置）
// 2. 输入框上方审批卡：标题与路径 + 一句话说明与默认收起的「查看改动」+ 一排「允许一次 / 允许全部 / 拒绝」
// 3. 设置卡片：每次打开默认只显示摘要（「审批 / 完全放开」+「自动跳过网页自带确认卡」开关 + 折叠的「更多设置」）；
//    开启「完全放开」或「自动跳过网页自带确认卡」均弹出统一的勾选确认框，打钩后才可点确认。

import { scanGeminiConsentCards } from "./consent_detector.js";
import {
  describePolicySummary,
  el,
  formatAction,
  formatInstallCommand,
  formatRemaining,
  formatTime,
  isHighRiskItem,
  isWindowsPlatform,
  sampleProjectPath,
} from "./renderers.js";

const TRI_OPTIONS = [
  { value: "allow", label: "允许" },
  { value: "ask", label: "询问" },
  { value: "deny", label: "禁止" },
];

const STATUS_META = {
  pending: { label: "待确认", tone: "cobalt" },
  running: { label: "执行中", tone: "cobalt" },
  succeeded: { label: "已完成", tone: "ok" },
  failed: { label: "失败", tone: "danger" },
  denied: { label: "已拒绝", tone: "danger" },
  cancelled: { label: "已取消", tone: "neutral" },
  interrupted: { label: "已中断", tone: "neutral" },
  expired: { label: "已过期", tone: "neutral" },
  stale: { label: "已失效", tone: "neutral" },
};

const RISK_PROMPT_LOCAL = "开启后 Gemini 可以完全自由地控制你的电脑 / 执行命令，不再询问。";
const RISK_PROMPT_CLOUD = "开启后 Gemini 可以完全自由地控制云端电脑 / 执行命令，不再询问。";
const RISK_CHECK_TEXT = "我已知悉并清楚可能造成危害";

const ICON_PATHS = {
  shield: [
    ["path", { d: "M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6l7-3Z" }],
    ["path", { d: "M9.2 12.2l1.9 1.9 3.8-4.1" }],
  ],
  bolt: [["path", { d: "M13 2L4.5 13.5h6L9.5 22 19.5 10.5h-6L13 2Z" }]],
  cloud: [
    ["path", { d: "M7.5 18.5h9.5a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 9.2 3.8 3.8 0 0 0 7.5 18.5Z" }],
  ],
  alert: [
    ["path", { d: "M12 3.5L21 19.5H3L12 3.5Z" }],
    ["path", { d: "M12 10v4.2" }],
    ["circle", { cx: "12", cy: "16.8", r: "0.75", fill: "currentColor", stroke: "none" }],
  ],
  clock: [
    ["circle", { cx: "12", cy: "12", r: "8.5" }],
    ["path", { d: "M12 7.5V12l3 2" }],
  ],
  sliders: [
    ["path", { d: "M4 7h10M18 7h2M4 17h4M12 17h8" }],
    ["circle", { cx: "16", cy: "7", r: "2" }],
    ["circle", { cx: "10", cy: "17", r: "2" }],
  ],
  close: [["path", { d: "M6.5 6.5l11 11M17.5 6.5l-11 11" }]],
  minus: [["path", { d: "M6 12h12" }]],
  chevLeft: [["path", { d: "M14.5 6.5L9 12l5.5 5.5" }]],
  chevRight: [["path", { d: "M9.5 6.5L15 12l-5.5 5.5" }]],
  edit: [
    ["path", { d: "M12 20h8" }],
    ["path", { d: "M16.5 4.5a2.1 2.1 0 0 1 3 3L8.5 18.5l-4 1 1-4 11-11Z" }],
  ],
  trash: [
    ["path", { d: "M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2" }],
    ["path", { d: "M7 7l.8 11.5a1.5 1.5 0 0 0 1.5 1.5h5.4a1.5 1.5 0 0 0 1.5-1.5L17 7" }],
  ],
  terminal: [
    ["rect", { x: "3.5", y: "5", width: "17", height: "14", rx: "2.5" }],
    ["path", { d: "M7.5 10l2.8 2.5-2.8 2.5M12.5 15h4" }],
  ],
  power: [
    ["path", { d: "M12 3.5v7.5" }],
    ["path", { d: "M7.2 6.8a7 7 0 1 0 9.6 0" }],
  ],
  spark: [
    [
      "path",
      {
        d: "M12 2.5C12.7 7.8 16.2 11.3 21.5 12C16.2 12.7 12.7 16.2 12 21.5C11.3 16.2 7.8 12.7 2.5 12C7.8 11.3 11.3 7.8 12 2.5Z",
        fill: "currentColor",
        stroke: "none",
      },
    ],
  ],
  plus: [["path", { d: "M12 5v14M5 12h14" }]],
  folder: [
    ["path", { d: "M3.5 7.5a2 2 0 0 1 2-2h4.2l1.8 2H18.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9Z" }],
  ],
};

function svgIcon(name, size = 14, extraClass = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.85");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (extraClass) svg.setAttribute("class", extraClass);
  for (const [tag, attrs] of ICON_PATHS[name] ?? []) {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
  }
  return svg;
}

function actionIconName(action) {
  if (!action) return "terminal";
  if (action === "delete" || action === "delete_file") return "trash";
  if (action === "power" || action === "shutdown_pc" || action === "suspend_pc") return "power";
  if (action === "write" || action === "write_file" || action === "apply_patch") return "edit";
  return "terminal";
}

const OVERLAY_CSS = `
:host {
  all: initial;
  display: block;
  width: 100%;
  font: 13px/1.5 "Google Sans", "Inter", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}

@keyframes gb-enter {
  from {
    opacity: 0;
    transform: translateY(5px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes gb-spin {
  to { transform: rotate(360deg); }
}

@keyframes gb-orbit {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

.gb-root {
  --bg: #17191f;
  --bg-grad: linear-gradient(180deg, rgba(28, 30, 38, 0.96) 0%, rgba(20, 22, 27, 0.98) 100%);
  --bg-deep: #101217;
  --bg-elev: #22252e;
  --bg-hover: #2b2f3a;
  --border: rgba(255, 255, 255, 0.075);
  --border-strong: rgba(255, 255, 255, 0.145);
  --inner-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.065);
  --ink: #f1f3f8;
  --ink-sec: #b9c0ce;
  --ink-muted: #7f8798;
  --cobalt: #3b71f3;
  --cobalt-grad: linear-gradient(180deg, #4b80ff 0%, #3164e3 100%);
  --cobalt-hover: linear-gradient(180deg, #5a8bff 0%, #3d70f0 100%);
  --cobalt-soft: rgba(75, 128, 255, 0.14);
  --cobalt-soft-grad: linear-gradient(155deg, rgba(75, 128, 255, 0.19) 0%, rgba(51, 103, 232, 0.08) 100%);
  --cobalt-ink: #a4c6ff;
  --ok: #6fd8a0;
  --ok-soft: rgba(111, 216, 160, 0.14);
  --warn: #f5c96e;
  --warn-soft: rgba(245, 201, 110, 0.14);
  --auto: #e6b76c;
  --auto-ink: #f3d299;
  --auto-soft: rgba(230, 183, 108, 0.12);
  --auto-border: rgba(230, 183, 108, 0.30);
  --auto-glow: rgba(230, 183, 108, 0.24);
  --danger: #f48c84;
  --danger-soft: rgba(244, 140, 132, 0.13);
  --danger-soft-grad: linear-gradient(155deg, rgba(238, 96, 86, 0.19) 0%, rgba(217, 48, 37, 0.08) 100%);
  --danger-solid: linear-gradient(180deg, #e5493f 0%, #c92d23 100%);
  --code-accent: #f4cd78;
  --diff-add-bg: rgba(111, 216, 160, 0.11);
  --diff-add-ink: #82e3af;
  --diff-del-bg: rgba(244, 140, 132, 0.12);
  --diff-del-ink: #f89f97;
  --diff-hunk-bg: rgba(138, 180, 248, 0.1);
  --diff-hunk-ink: #a4c6ff;
  --shadow: 0 18px 44px -12px rgba(0, 0, 0, 0.62), 0 2px 8px rgba(0, 0, 0, 0.28);
  --shadow-bar: 0 6px 20px -8px rgba(0, 0, 0, 0.45);
  --mono: "JetBrains Mono", "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  color: var(--ink);
  width: 100%;
  box-sizing: border-box;
}

.gb-root[data-theme="light"] {
  --bg: #ffffff;
  --bg-grad: linear-gradient(180deg, #ffffff 0%, #f9fafd 100%);
  --bg-deep: #f3f6fb;
  --bg-elev: #ebf0f8;
  --bg-hover: #e1e8f3;
  --border: rgba(15, 23, 42, 0.085);
  --border-strong: rgba(15, 23, 42, 0.16);
  --inner-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.9);
  --ink: #11141c;
  --ink-sec: #485060;
  --ink-muted: #727b8e;
  --cobalt: #3367e8;
  --cobalt-grad: linear-gradient(180deg, #4276f5 0%, #2a5cd9 100%);
  --cobalt-hover: linear-gradient(180deg, #4f81fa 0%, #3466e5 100%);
  --cobalt-soft: rgba(51, 103, 232, 0.1);
  --cobalt-soft-grad: linear-gradient(155deg, rgba(51, 103, 232, 0.12) 0%, rgba(51, 103, 232, 0.04) 100%);
  --cobalt-ink: #1f4ec7;
  --ok: #1d7a4a;
  --ok-soft: rgba(29, 122, 74, 0.11);
  --warn: #9f5900;
  --warn-soft: rgba(217, 130, 14, 0.13);
  --auto: #9c6a18;
  --auto-ink: #7d530e;
  --auto-soft: rgba(168, 114, 24, 0.10);
  --auto-border: rgba(168, 114, 24, 0.28);
  --auto-glow: rgba(168, 114, 24, 0.18);
  --danger: #c6352e;
  --danger-soft: rgba(198, 53, 46, 0.1);
  --danger-soft-grad: linear-gradient(155deg, rgba(217, 48, 37, 0.12) 0%, rgba(217, 48, 37, 0.04) 100%);
  --danger-solid: linear-gradient(180deg, #df3f35 0%, #c1281e 100%);
  --code-accent: #8f4f00;
  --diff-add-bg: rgba(29, 122, 74, 0.1);
  --diff-add-ink: #17603b;
  --diff-del-bg: rgba(198, 53, 46, 0.1);
  --diff-del-ink: #a5241e;
  --diff-hunk-bg: rgba(51, 103, 232, 0.08);
  --diff-hunk-ink: #2758d4;
  --shadow: 0 14px 36px -10px rgba(15, 23, 42, 0.15), 0 2px 8px rgba(15, 23, 42, 0.06);
  --shadow-bar: 0 4px 14px -6px rgba(15, 23, 42, 0.1);
}

*, *::before, *::after { box-sizing: border-box; }
button, select, input { font: inherit; color: inherit; }
button { cursor: pointer; }
button:disabled { cursor: not-allowed; opacity: 0.42; }
:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }

.gb-stack {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.gb-stack > * {
  pointer-events: auto;
}

/* ========================================================
 * 1. 精致待审批卡（钴蓝 / 珊瑚红流光旋转光晕 + 丝滑边框）
 * ======================================================== */
.gb-approval {
  --orbit-dur: 5.6s;
  --orbit-grad: conic-gradient(
    from 0deg,
    rgba(62, 118, 255, 0.14) 0deg,
    rgba(62, 118, 255, 0.16) 195deg,
    rgba(59, 113, 243, 0.56) 248deg,
    rgba(104, 162, 255, 0.88) 286deg,
    rgba(168, 208, 255, 0.98) 312deg,
    rgba(68, 126, 255, 0.62) 338deg,
    rgba(62, 118, 255, 0.14) 360deg
  );
  position: relative;
  isolation: isolate;
  border-radius: 18px;
  padding: 1.5px;
  box-shadow: var(--shadow);
}

.gb-approval[data-animate="true"] {
  animation: gb-enter 160ms cubic-bezier(0.2, 0.85, 0.25, 1);
}

.gb-approval[data-status="running"] {
  --orbit-dur: 3.4s;
}

.gb-approval[data-risk="high"] {
  --orbit-grad: conic-gradient(
    from 0deg,
    rgba(235, 92, 82, 0.14) 0deg,
    rgba(235, 92, 82, 0.16) 195deg,
    rgba(229, 73, 63, 0.58) 248deg,
    rgba(244, 128, 118, 0.88) 286deg,
    rgba(255, 184, 176, 0.96) 312deg,
    rgba(235, 92, 82, 0.62) 338deg,
    rgba(235, 92, 82, 0.14) 360deg
  );
}

.gb-approval-halo,
.gb-approval-ring {
  position: absolute;
  pointer-events: none;
  overflow: hidden;
}

.gb-approval-halo {
  inset: -2px;
  border-radius: 20px;
  filter: blur(10px);
  opacity: 0.48;
  z-index: -2;
}

.gb-root[data-theme="light"] .gb-approval-halo {
  opacity: 0.34;
}

.gb-approval-ring {
  inset: 0;
  border-radius: 18px;
  z-index: -1;
}

.gb-approval-orbit {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 150%;
  min-width: 960px;
  min-height: 960px;
  aspect-ratio: 1;
  background: var(--orbit-grad);
  transform: translate(-50%, -50%) rotate(0deg);
  animation: gb-orbit var(--orbit-dur) linear infinite;
  will-change: transform;
}

.gb-approval-body {
  position: relative;
  border-radius: 16.5px;
  background: var(--bg);
  padding: 13px 15px;
}

@media (prefers-reduced-motion: reduce) {
  .gb-approval-orbit {
    animation: none;
    background: color-mix(in srgb, var(--cobalt) 42%, transparent);
  }
  .gb-approval[data-risk="high"] .gb-approval-orbit {
    background: color-mix(in srgb, var(--danger) 46%, transparent);
  }
}

.gb-apr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 9px;
}

.gb-apr-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.gb-icon-badge {
  width: 24px;
  height: 24px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: var(--cobalt-soft);
  color: var(--cobalt-ink);
}
.gb-icon-badge[data-tone="auto"] { background: var(--auto-soft); color: var(--auto-ink); }
.gb-icon-badge[data-tone="danger"] { background: var(--danger-soft); color: var(--danger); }
.gb-icon-badge[data-tone="neutral"] { background: var(--bg-elev); color: var(--ink-sec); }

.gb-apr-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 560;
  letter-spacing: -0.01em;
  color: var(--ink);
  min-width: 0;
}

.gb-apr-right {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: none;
}

.gb-pager {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 4px;
  border-radius: 999px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  margin-right: 2px;
}

.gb-pager-num {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-sec);
  padding: 0 2px;
}

.gb-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-muted);
  transition: background-color 0.14s ease, color 0.14s ease;
}
.gb-mini-btn:hover:not(:disabled) { background: var(--bg-elev); color: var(--ink); }

.gb-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 560;
  background: var(--bg-elev);
  color: var(--ink-sec);
  white-space: nowrap;
}
.gb-chip[data-tone="cobalt"] { background: var(--cobalt-soft); color: var(--cobalt-ink); }
.gb-chip[data-tone="ok"] { background: var(--ok-soft); color: var(--ok); }
.gb-chip[data-tone="warn"] { background: var(--warn-soft); color: var(--warn); }
.gb-chip[data-tone="auto"] { background: var(--auto-soft); color: var(--auto-ink); }
.gb-chip[data-tone="danger"] { background: var(--danger-soft); color: var(--danger); }

.gb-chip-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}

.gb-cmd-box {
  position: relative;
  background: var(--bg-deep);
  border: 1px solid var(--border);
  border-left: 2.5px solid color-mix(in srgb, var(--cobalt) 70%, transparent);
  border-radius: 11px;
  padding: 8px 12px;
  margin-bottom: 10px;
}
.gb-approval[data-risk="high"] .gb-cmd-box {
  border-left-color: color-mix(in srgb, var(--danger) 75%, transparent);
}

.gb-cmd-path {
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 500;
  color: var(--code-accent);
  overflow-wrap: anywhere;
  line-height: 1.45;
}

.gb-cmd-code {
  display: flex;
  align-items: baseline;
  gap: 7px;
  font-family: var(--mono);
  font-size: 12.5px;
  font-weight: 520;
  color: var(--ink);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  line-height: 1.5;
}
.gb-cmd-prompt {
  color: var(--cobalt-ink);
  font-weight: 650;
  user-select: none;
  flex: none;
}
.gb-approval[data-risk="high"] .gb-cmd-prompt {
  color: var(--danger);
}
.gb-cmd-cwd {
  margin-top: 4px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.gb-cmd-impact {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ink-sec);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.gb-diff-box {
  margin-bottom: 10px;
  border-radius: 11px;
  overflow: hidden;
  background: var(--bg-deep);
  border: 1px solid var(--border);
}

.gb-diff-pre {
  margin: 0;
  padding: 7px 0;
  max-height: 164px;
  overflow: auto;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.5;
  tab-size: 2;
  scrollbar-width: thin;
}

.gb-diff-line { display: block; padding: 0 11px; white-space: pre; }
.gb-diff-line[data-kind="add"] { background: var(--diff-add-bg); color: var(--diff-add-ink); }
.gb-diff-line[data-kind="del"] { background: var(--diff-del-bg); color: var(--diff-del-ink); }
.gb-diff-line[data-kind="hunk"] { background: var(--diff-hunk-bg); color: var(--diff-hunk-ink); }

.gb-apr-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.gb-apr-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.gb-apr-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-left: auto;
}

.gb-chev {
  transition: transform 0.16s ease;
  flex: none;
}
.gb-chev[data-open="true"] { transform: rotate(90deg); }

.gb-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.02);
  color: var(--ink-sec);
  font-size: 11.5px;
  font-weight: 500;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.gb-link-btn:hover { background: var(--bg-elev); border-color: var(--border-strong); color: var(--ink); }

.gb-btn-primary,
.gb-btn-tonal,
.gb-btn-danger,
.gb-btn-danger-solid,
.gb-btn-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  border-radius: 999px;
  font-size: 12.5px;
  line-height: 1;
  transition: transform 0.1s ease, filter 0.15s ease, background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
.gb-btn-primary:active:not(:disabled),
.gb-btn-tonal:active:not(:disabled),
.gb-btn-danger:active:not(:disabled),
.gb-btn-danger-solid:active:not(:disabled) {
  transform: scale(0.975);
}

.gb-btn-primary {
  padding: 0 16px;
  border: 0;
  background: var(--cobalt-grad);
  color: #ffffff;
  font-weight: 580;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 4px 12px -4px rgba(51, 103, 232, 0.55);
}
.gb-btn-primary:hover:not(:disabled) {
  background: var(--cobalt-hover);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 6px 16px -4px rgba(51, 103, 232, 0.65);
}

.gb-btn-tonal {
  padding: 0 14px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  color: var(--ink);
  font-weight: 520;
}
.gb-btn-tonal:hover:not(:disabled) { background: var(--bg-hover); border-color: rgba(255, 255, 255, 0.22); }

/* 极简分裂放行按钮：左半直接放行，右半小箭头切换「允许同类」↔「允许所有命令」 */
.gb-split-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.gb-split-btn {
  display: inline-flex;
  align-items: stretch;
  height: 30px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  overflow: hidden;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.gb-split-btn:hover {
  border-color: rgba(255, 255, 255, 0.24);
}
.gb-root[data-theme="light"] .gb-split-btn:hover {
  border-color: rgba(18, 22, 31, 0.24);
}
.gb-split-main,
.gb-split-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 12.5px;
  line-height: 1;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.gb-split-main {
  padding: 0 10px 0 13px;
  font-weight: 520;
  white-space: nowrap;
}
.gb-split-caret {
  width: 26px;
  padding: 0 2px 0 0;
  border-left: 1px solid var(--border);
  color: var(--ink-sec);
}
.gb-split-main:hover:not(:disabled),
.gb-split-caret:hover:not(:disabled),
.gb-split-caret[aria-expanded="true"] {
  background: var(--bg-hover);
  color: var(--ink);
}
.gb-split-caret svg {
  transition: transform 0.16s ease;
  transform: rotate(90deg);
}
.gb-split-caret[aria-expanded="true"] svg {
  transform: rotate(-90deg);
}
.gb-split-menu {
  position: absolute;
  bottom: calc(100% + 7px);
  right: 0;
  min-width: 204px;
  padding: 5px;
  border-radius: 13px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.44), 0 0 0 1px rgba(255, 255, 255, 0.04);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 40;
  animation: gb-enter 0.14s ease both;
}
.gb-root[data-theme="light"] .gb-split-menu {
  box-shadow: 0 12px 28px rgba(18, 22, 31, 0.16);
}
.gb-split-opt {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ink);
  text-align: left;
  transition: background-color 0.12s ease;
}
.gb-split-opt:hover {
  background: var(--bg-elev);
}
.gb-split-opt[aria-checked="true"] {
  background: var(--cobalt-soft);
}
.gb-split-opt-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.gb-split-opt-title {
  font-size: 12px;
  font-weight: 560;
  color: var(--ink);
}
.gb-split-opt[aria-checked="true"] .gb-split-opt-title {
  color: var(--cobalt-ink);
}
.gb-split-opt-hint {
  font-size: 10.5px;
  color: var(--ink-muted);
  line-height: 1.35;
}
.gb-split-check {
  font-size: 11px;
  color: var(--cobalt-ink);
  font-weight: 650;
  padding-top: 1px;
  flex: none;
}

/* 设置抽屉内已放行同类命令前缀小标签 */
.gb-prefix-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  padding: 2px 0 6px;
}
.gb-prefix-label {
  font-size: 11px;
  color: var(--ink-muted);
}
.gb-prefix-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px 2px 8px;
  border-radius: 999px;
  background: var(--cobalt-soft);
  color: var(--cobalt-ink);
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.3;
}
.gb-prefix-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  font-size: 12px;
  line-height: 1;
  opacity: 0.72;
}
.gb-prefix-del:hover:not(:disabled) {
  opacity: 1;
  background: rgba(255, 255, 255, 0.14);
}

.gb-btn-danger {
  padding: 0 14px;
  border: 1px solid color-mix(in srgb, var(--danger) 24%, transparent);
  background: var(--danger-soft);
  color: var(--danger);
  font-weight: 560;
}
.gb-btn-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 22%, transparent);
  border-color: color-mix(in srgb, var(--danger) 42%, transparent);
}

.gb-btn-danger-solid {
  padding: 0 18px;
  border: 0;
  background: var(--danger-solid);
  color: #ffffff;
  font-weight: 580;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 4px 14px -4px rgba(217, 48, 37, 0.55);
}
.gb-btn-danger-solid:hover:not(:disabled) { filter: brightness(1.08); }
.gb-btn-danger-solid:disabled { box-shadow: none; }

.gb-btn-ghost {
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
}
.gb-btn-ghost:hover:not(:disabled) { background: var(--bg-elev); color: var(--ink); }

.gb-running-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 4px;
  color: var(--ink-sec);
  font-size: 12.5px;
  font-weight: 500;
}

.gb-spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1.75px solid var(--border-strong);
  border-top-color: var(--ink);
  animation: gb-spin 0.78s linear infinite;
  flex: none;
}

@media (prefers-reduced-motion: reduce) {
  .gb-spinner { animation: none; }
}

/* ========================================================
 * 2. 轻量弹出抽屉（权限设置 / 最近记录）+ 统一勾选确认框
 * ======================================================== */
.gb-drawer {
  background: var(--bg);
  border: 1px solid var(--border-strong);
  border-radius: 18px;
  box-shadow:
    0 0 26px -8px rgba(75, 128, 255, 0.18),
    var(--shadow);
  overflow: visible;
  display: flex;
  flex-direction: column;
  max-height: var(--gb-top-max-h, 468px);
  animation: gb-enter 160ms cubic-bezier(0.2, 0.85, 0.25, 1);
}

.gb-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px 10px 15px;
  border-bottom: 1px solid var(--border);
}

.gb-drawer-title {
  font-size: 13px;
  font-weight: 580;
  letter-spacing: -0.01em;
  color: var(--ink);
  display: flex;
  align-items: center;
  gap: 8px;
}

.gb-drawer-body {
  padding: 14px 15px;
  overflow: auto;
  scrollbar-width: thin;
}

.gb-select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.gb-proj-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  color: var(--ink);
  font-size: 11.5px;
  font-weight: 560;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}
.gb-proj-trigger:hover { background: var(--bg-hover); }
.gb-proj-trigger[data-accent="cobalt"] {
  background: var(--cobalt-soft);
  border-color: color-mix(in srgb, var(--cobalt) 42%, var(--border));
  color: var(--cobalt-ink);
}
.gb-proj-trigger[data-accent="cobalt"]:hover {
  background: color-mix(in srgb, var(--cobalt) 22%, transparent);
}

.gb-proj-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 176px;
  max-width: 260px;
  padding: 4px;
  border-radius: 12px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: var(--inner-highlight), var(--shadow);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: gb-enter 120ms cubic-bezier(0.2, 0.85, 0.25, 1);
}

.gb-proj-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-sec);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.gb-proj-item:hover { background: var(--bg-elev); color: var(--ink); }
.gb-proj-item[aria-selected="true"] {
  background: var(--cobalt-soft);
  color: var(--cobalt-ink);
  font-weight: 580;
}
.gb-proj-item-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}
.gb-proj-item-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gb-proj-default {
  flex: none;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  font-size: 10px;
  font-weight: 550;
  color: var(--ink-muted);
}
.gb-proj-sep {
  height: 1px;
  margin: 3px 6px;
  background: var(--border);
}
.gb-proj-add {
  color: var(--cobalt-ink);
  font-weight: 560;
  justify-content: flex-start;
  gap: 6px;
}
.gb-proj-add:hover {
  background: var(--cobalt-soft);
  color: var(--cobalt-ink);
}

.gb-select {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  color: var(--ink);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
}
.gb-select option { background: var(--bg); color: var(--ink); }

.gb-mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}
@media (max-width: 520px) {
  .gb-mode-grid { grid-template-columns: 1fr; }
}

.gb-mode-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 12px 13px;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--bg-deep);
  text-align: left;
  transition: border-color 0.16s ease, background-color 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
}
.gb-mode-card:hover:not(:disabled) {
  background: var(--bg-elev);
  border-color: var(--border-strong);
  transform: translateY(-1px);
}
.gb-mode-card[aria-checked="true"] {
  background: var(--cobalt-soft);
  border-color: color-mix(in srgb, var(--cobalt) 52%, transparent);
  box-shadow: 0 0 18px -6px rgba(59, 113, 243, 0.34);
}
.gb-mode-card[data-auto="true"][aria-checked="true"] {
  background: var(--auto-soft);
  border-color: color-mix(in srgb, var(--auto) 48%, transparent);
  box-shadow: 0 0 18px -6px var(--auto-glow);
}
.gb-mode-card[data-danger="true"][aria-checked="true"] {
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--danger) 50%, transparent);
  box-shadow: 0 0 18px -6px rgba(229, 73, 63, 0.32);
}

.gb-mode-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}

.gb-mode-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 580;
  color: var(--ink);
}
.gb-mode-desc {
  font-size: 11.5px;
  color: var(--ink-muted);
  line-height: 1.48;
}
.gb-mode-card[aria-checked="true"] .gb-mode-desc { color: var(--ink-sec); }

.gb-custom-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 10px;
  border-radius: 11px;
  background: var(--bg-deep);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  color: var(--ink-sec);
  line-height: 1.45;
}
.gb-custom-summary[data-elevated="true"] {
  background: var(--auto-soft);
  border-color: var(--auto-border);
  color: var(--auto-ink);
}

/* 摘要区单行开关：自动跳过网页自带确认卡 */
.gb-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 13px;
  margin-bottom: 10px;
  border-radius: 13px;
  background: var(--bg-deep);
  border: 1px solid var(--border);
  transition: border-color 0.15s ease;
}
.gb-switch-row[data-on="true"] {
  border-color: color-mix(in srgb, var(--cobalt) 36%, var(--border));
}

.gb-switch-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.gb-switch-info { min-width: 0; }
.gb-switch-title { font-size: 12.5px; font-weight: 540; color: var(--ink); }
.gb-switch-sub { font-size: 11px; color: var(--ink-muted); line-height: 1.4; }

.gb-toggle-pill {
  position: relative;
  width: 40px;
  height: 22px;
  flex: none;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  padding: 0;
  transition: background-color 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
}
.gb-toggle-pill::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--ink-muted);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.18s ease;
}
.gb-toggle-pill[aria-checked="true"] {
  background: var(--cobalt-grad);
  border-color: transparent;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--cobalt) 18%, transparent);
}
.gb-toggle-pill[aria-checked="true"]::after {
  transform: translateX(18px);
  background: #ffffff;
}

/* 统一风险勾选确认盒（精致暗黑自定义复选框 + 均匀柔红光晕，未勾选不可点确认） */
.gb-risk-confirm {
  background: var(--bg-deep);
  border: 1px solid color-mix(in srgb, var(--danger) 44%, var(--border));
  border-radius: 14px;
  padding: 15px 16px;
  box-shadow: 0 0 22px -6px rgba(229, 73, 63, 0.24);
  display: flex;
  flex-direction: column;
  gap: 12px;
  animation: gb-enter 150ms cubic-bezier(0.2, 0.85, 0.25, 1);
}

.gb-risk-head {
  display: flex;
  align-items: center;
  gap: 9px;
}

.gb-risk-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--danger);
}

.gb-risk-msg {
  margin: 0;
  font-size: 13px;
  color: var(--ink);
  line-height: 1.58;
}

.gb-risk-check {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 11px;
  background: var(--bg);
  border: 1px solid var(--border);
  font-size: 12.5px;
  color: var(--ink-sec);
  cursor: pointer;
  user-select: none;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}
.gb-risk-check:hover {
  border-color: var(--border-strong);
  color: var(--ink);
}
.gb-risk-check[data-checked="true"] {
  border-color: color-mix(in srgb, var(--danger) 48%, transparent);
  background: color-mix(in srgb, var(--danger) 8%, var(--bg));
  color: var(--ink);
}

.gb-risk-check input[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  width: 17px;
  height: 17px;
  margin: 0;
  flex: none;
  border-radius: 5px;
  border: 1.5px solid var(--border-strong);
  background: var(--bg-deep);
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}
.gb-risk-check:hover input[type="checkbox"] {
  border-color: color-mix(in srgb, var(--danger) 65%, var(--border-strong));
}
.gb-risk-check input[type="checkbox"]:checked {
  border-color: #df3f35;
  background: #df3f35;
  box-shadow: 0 0 0 3px rgba(223, 63, 53, 0.2);
}
.gb-risk-check input[type="checkbox"]:checked::after {
  content: "";
  position: absolute;
  left: 5px;
  top: 2px;
  width: 4.5px;
  height: 8.5px;
  border: solid #ffffff;
  border-width: 0 2px 2px 0;
  transform: rotate(42deg);
}

.gb-risk-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* 添加工作区表单 & 空状态卡片 */
.gb-empty-box {
  background: var(--bg-deep);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 18px 16px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.gb-empty-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
}
.gb-empty-sub {
  margin: 0 0 4px;
  font-size: 12px;
  color: var(--ink-muted);
  line-height: 1.55;
}

.gb-ws-box {
  background: var(--bg-deep);
  border: 1px solid color-mix(in srgb, var(--cobalt) 36%, var(--border));
  border-radius: 14px;
  padding: 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 11px;
  animation: gb-enter 150ms cubic-bezier(0.2, 0.85, 0.25, 1);
}
.gb-ws-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.gb-ws-head-main {
  display: flex;
  align-items: center;
  gap: 9px;
}
.gb-ws-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--ink);
}
.gb-ws-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--ink-muted);
  line-height: 1.48;
}
.gb-ws-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gb-ws-label {
  font-size: 11.5px;
  font-weight: 560;
  color: var(--ink-sec);
}
.gb-ws-input {
  width: 100%;
  box-sizing: border-box;
  height: 34px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--ink);
  font: 12.5px/1.4 var(--mono);
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.gb-ws-input::placeholder {
  color: var(--ink-muted);
  font-family: inherit;
}
.gb-ws-input:focus {
  border-color: var(--cobalt);
  box-shadow: 0 0 0 3px var(--cobalt-soft);
}
.gb-ws-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.gb-ws-check {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 11px;
  border-radius: 10px;
  background: var(--bg);
  border: 1px solid var(--border);
  font-size: 12px;
  color: var(--ink-sec);
  cursor: pointer;
  user-select: none;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}
.gb-ws-check:hover {
  border-color: var(--border-strong);
  color: var(--ink);
}
.gb-ws-check[data-checked="true"] {
  border-color: color-mix(in srgb, var(--cobalt) 46%, transparent);
  background: color-mix(in srgb, var(--cobalt) 8%, var(--bg));
  color: var(--ink);
}
.gb-ws-check input[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  width: 16px;
  height: 16px;
  margin: 0;
  flex: none;
  border-radius: 5px;
  border: 1.5px solid var(--border-strong);
  background: var(--bg-deep);
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}
.gb-ws-check input[type="checkbox"]:checked {
  border-color: var(--cobalt);
  background: var(--cobalt);
  box-shadow: 0 0 0 3px var(--cobalt-soft);
}
.gb-ws-check input[type="checkbox"]:checked::after {
  content: "";
  position: absolute;
  left: 4.5px;
  top: 1.5px;
  width: 4px;
  height: 8px;
  border: solid #ffffff;
  border-width: 0 2px 2px 0;
  transform: rotate(42deg);
}
.gb-ws-error {
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--danger-soft);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  color: var(--danger);
  font-size: 12px;
  line-height: 1.48;
}
.gb-ws-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.gb-more-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px 4px 4px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  transition: color 0.14s ease, background-color 0.14s ease;
}
.gb-more-toggle:hover { color: var(--ink); background: var(--bg-elev); }

.gb-advanced-wrap {
  margin-top: 10px;
  padding-top: 11px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.gb-perm-cols {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 620px) {
  .gb-perm-cols { grid-template-columns: 1fr; }
}

.gb-box {
  background: var(--bg-deep);
  border: 1px solid var(--border);
  border-radius: 13px;
  padding: 11px 13px;
}
.gb-box-danger { border-color: color-mix(in srgb, var(--danger) 30%, var(--border)); }

.gb-box-title {
  margin: 0 0 8px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-muted);
}
.gb-box-danger .gb-box-title { color: var(--danger); }

.gb-prow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 0;
}
.gb-prow + .gb-prow { border-top: 1px solid var(--border); }
.gb-prow-info { min-width: 0; }
.gb-prow-name { font-size: 12.5px; font-weight: 520; color: var(--ink); }
.gb-prow-sub { font-size: 11px; color: var(--ink-muted); line-height: 1.35; }
.gb-prow-sub.warn { color: var(--danger); }

.gb-tri {
  display: inline-grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: var(--bg);
  border: 1px solid var(--border);
  flex: none;
}

.gb-tri-btn {
  padding: 3px 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-muted);
  font-size: 11px;
  font-weight: 500;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.gb-tri-btn:hover:not(:disabled) { color: var(--ink); }
.gb-tri-btn[aria-checked="true"][data-v="allow"] { background: var(--ok-soft); color: var(--ok); font-weight: 600; }
.gb-tri-btn[aria-checked="true"][data-v="ask"] { background: var(--cobalt-soft); color: var(--cobalt-ink); font-weight: 600; }
.gb-tri-btn[aria-checked="true"][data-v="deny"] { background: var(--danger-soft); color: var(--danger); font-weight: 600; }

.gb-perm-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.gb-list-row {
  background: var(--bg-deep);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
  margin-bottom: 8px;
}
.gb-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 3px;
}
.gb-log-details { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
.gb-log-details summary { cursor: pointer; font-size: 11.5px; color: var(--cobalt-ink); }
.gb-log-pre {
  margin: 6px 0 0;
  padding: 7px 9px;
  border-radius: 9px;
  background: var(--bg);
  border: 1px solid var(--border);
  font-family: var(--mono);
  font-size: 11px;
  max-height: 130px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.gb-empty {
  text-align: center;
  padding: 20px 12px;
  color: var(--ink-muted);
  font-size: 12.5px;
}

/* ========================================================
 * 3. 输入框下方精致浮岛单行控制条 + 同款旋转流光光晕（调用 MCP 时亮起）
 * ======================================================== */
.gb-bar-shell {
  --bar-orbit-dur: 3.4s;
  --bar-orbit-grad: conic-gradient(
    from 0deg,
    rgba(62, 118, 255, 0.14) 0deg,
    rgba(62, 118, 255, 0.16) 195deg,
    rgba(59, 113, 243, 0.56) 248deg,
    rgba(104, 162, 255, 0.88) 286deg,
    rgba(168, 208, 255, 0.98) 312deg,
    rgba(68, 126, 255, 0.62) 338deg,
    rgba(62, 118, 255, 0.14) 360deg
  );
  position: relative;
  isolation: isolate;
  width: 100%;
  border-radius: 999px;
  padding: 1.5px;
}

.gb-bar-shell[data-call-mode="pending"] {
  --bar-orbit-dur: 5.6s;
}

.gb-bar-shell[data-risk="high"] {
  --bar-orbit-grad: conic-gradient(
    from 0deg,
    rgba(235, 92, 82, 0.14) 0deg,
    rgba(235, 92, 82, 0.16) 195deg,
    rgba(229, 73, 63, 0.58) 248deg,
    rgba(244, 128, 118, 0.88) 286deg,
    rgba(255, 184, 176, 0.96) 312deg,
    rgba(235, 92, 82, 0.62) 338deg,
    rgba(235, 92, 82, 0.14) 360deg
  );
}

.gb-bar-halo,
.gb-bar-ring {
  --glow-op: 1;
  position: absolute;
  pointer-events: none;
  overflow: hidden;
  border-radius: 999px;
  opacity: var(--glow-op);
}

.gb-bar-halo {
  --glow-op: 0.54;
  inset: -2px;
  filter: blur(10px);
  z-index: -2;
}

.gb-root[data-theme="light"] .gb-bar-halo {
  --glow-op: 0.36;
}

.gb-bar-ring {
  inset: 0;
  z-index: -1;
}

.gb-bar-shell[data-glow="on"] .gb-bar-halo,
.gb-bar-shell[data-glow="on"] .gb-bar-ring {
  animation: gb-bar-glow-in 340ms ease-out both;
}

.gb-bar-shell[data-glow="fading"] .gb-bar-halo,
.gb-bar-shell[data-glow="fading"] .gb-bar-ring {
  animation: gb-bar-glow-out 1100ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

/* 上方弹出卡片时，下方灵动岛/控制条光晕暂停旋转，转为柔和对称的静止光环 */
.gb-bar-shell[data-glow-paused="true"] .gb-bar-orbit {
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  aspect-ratio: auto;
  transform: none;
  animation: none;
  background: linear-gradient(
    90deg,
    rgba(62, 118, 255, 0.24) 0%,
    rgba(104, 162, 255, 0.68) 32%,
    rgba(168, 208, 255, 0.84) 50%,
    rgba(104, 162, 255, 0.68) 68%,
    rgba(62, 118, 255, 0.24) 100%
  );
}
.gb-bar-shell[data-glow-paused="true"][data-risk="high"] .gb-bar-orbit {
  background: linear-gradient(
    90deg,
    rgba(235, 92, 82, 0.24) 0%,
    rgba(244, 128, 118, 0.68) 32%,
    rgba(255, 184, 176, 0.84) 50%,
    rgba(244, 128, 118, 0.68) 68%,
    rgba(235, 92, 82, 0.24) 100%
  );
}
.gb-bar-shell[data-glow-paused="true"] .gb-bar-halo {
  --glow-op: 0.34;
}
.gb-bar-shell[data-glow-paused="true"] .gb-bar-live-dot {
  animation: none;
}
.gb-root[data-theme="light"] .gb-bar-shell[data-glow-paused="true"] .gb-bar-halo {
  --glow-op: 0.22;
}

.gb-bar-orbit {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 150%;
  min-width: 960px;
  min-height: 960px;
  aspect-ratio: 1;
  background: var(--bar-orbit-grad);
  transform: translate(-50%, -50%) rotate(0deg);
  animation: gb-orbit var(--bar-orbit-dur) linear infinite;
  will-change: transform;
}

@keyframes gb-bar-glow-in {
  from { opacity: 0; }
  to { opacity: var(--glow-op, 1); }
}

@keyframes gb-bar-glow-out {
  from { opacity: var(--glow-op, 1); }
  to { opacity: 0; }
}

@keyframes gb-bar-border-return {
  from { border-color: transparent; }
  to { border-color: var(--border-strong); }
}

@keyframes gb-bar-island-border-return {
  from { border-color: transparent; }
  to { border-color: rgba(255, 255, 255, 0.13); }
}

@keyframes gb-live-pulse {
  0% { box-shadow: 0 0 0 0 rgba(104, 162, 255, 0.65); }
  70% { box-shadow: 0 0 0 5px rgba(104, 162, 255, 0); }
  100% { box-shadow: 0 0 0 0 rgba(104, 162, 255, 0); }
}

@media (prefers-reduced-motion: reduce) {
  .gb-bar-orbit {
    animation: none;
    background: color-mix(in srgb, var(--cobalt) 44%, transparent);
  }
  .gb-bar-shell[data-risk="high"] .gb-bar-orbit {
    background: color-mix(in srgb, var(--danger) 48%, transparent);
  }
}

.gb-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px 5px 13px;
  border-radius: 999px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 0 18px -8px rgba(75, 128, 255, 0.16), var(--shadow-bar);
  font-size: 11.5px;
  color: var(--ink-sec);
  white-space: nowrap;
  overflow: hidden;
  transition: background-color 260ms ease, border-color 720ms ease, box-shadow 780ms ease, padding 260ms ease;
}

/* 旋转光晕亮起时隐藏静态描边，让 1.5px 流动光环无缝充当机身发光边框；熄灭淡出期间柔和接回原边框 */
.gb-bar-shell[data-glow="on"] .gb-bar {
  border-color: transparent;
  box-shadow: none;
}

.gb-bar-shell[data-glow="on"] .gb-bar[data-island="true"] {
  border-color: transparent;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

.gb-bar-shell[data-glow="fading"] .gb-bar {
  animation: gb-bar-border-return 980ms ease both;
}

.gb-bar-shell[data-glow="fading"] .gb-bar[data-island="true"] {
  animation: gb-bar-island-border-return 980ms ease both;
}

.gb-bar-live {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--cobalt-soft);
  border: 1px solid color-mix(in srgb, var(--cobalt) 30%, transparent);
  color: var(--cobalt-ink);
  font-size: 11px;
  font-weight: 560;
  white-space: nowrap;
  max-width: 196px;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: gb-enter 160ms cubic-bezier(0.2, 0.85, 0.25, 1);
}

.gb-bar-live[data-risk="high"] {
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--danger) 34%, transparent);
  color: var(--danger);
}

.gb-bar-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: var(--cobalt);
  animation: gb-live-pulse 1.5s ease-out infinite;
}

.gb-bar-live[data-risk="high"] .gb-bar-live-dot {
  background: var(--danger);
}

.gb-stop-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--danger) 36%, transparent);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 11px;
  font-weight: 580;
  white-space: nowrap;
  flex: none;
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
  animation: gb-enter 160ms cubic-bezier(0.2, 0.85, 0.25, 1);
}
.gb-stop-pill:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 24%, transparent);
  border-color: color-mix(in srgb, var(--danger) 54%, transparent);
}
.gb-stop-pill:active:not(:disabled) { transform: scale(0.96); }
.gb-stop-pill:disabled { opacity: 0.6; cursor: default; }
.gb-stop-sq {
  width: 6.5px;
  height: 6.5px;
  border-radius: 1.5px;
  background: currentColor;
  flex: none;
}

/* 顶部灵动岛形态（首页停泊）：同节点单结构，紧凑态与展开态通过外框宽 + 内部抽屉区双向对称过渡 */
.gb-bar[data-island="true"] {
  justify-content: flex-start;
  background: #090a0e;
  border-color: rgba(255, 255, 255, 0.13);
  padding: 5px 10px 5px 14px;
  gap: 0;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 14px 36px -10px rgba(0, 0, 0, 0.82),
    0 0 24px -10px rgba(75, 128, 255, 0.28);
}

.gb-root[data-theme="light"] .gb-bar[data-island="true"] {
  background: #ffffff;
  border-color: rgba(15, 23, 42, 0.13);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.95),
    0 12px 30px -10px rgba(15, 23, 42, 0.2),
    0 0 18px -10px rgba(51, 103, 232, 0.2);
}

.gb-bar[data-island="true"] .gb-brand-pill {
  gap: 7px;
  margin-right: 0;
  font-size: 12px;
  line-height: 20px;
  flex: none;
}
.gb-bar[data-island="true"] .gb-brand-pill img,
.gb-bar[data-island="true"] .gb-brand-pill svg {
  width: 15px;
  height: 15px;
  flex: none;
}

/* 顶部灵动岛右侧抽屉区：展开时向外滑出显露，收回时留在 DOM 内向内滑回并淡出，绝不瞬间消失 */
.gb-bar[data-island="true"] .gb-island-extra {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  white-space: nowrap;
  padding-left: 7px;
  opacity: 1;
  transform: translateX(0);
  visibility: visible;
  transition:
    opacity 220ms ease 45ms,
    transform 340ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0ms linear 0ms;
}

/* 顶部灵动岛默认收拢态：左右严格对称（左 14px + 图标与名称 + 右 14px），悬停/点击/有活动时双向抽屉展开/收回 */
.gb-bar[data-island="true"][data-island-compact="true"] {
  padding: 5px 14px;
  cursor: pointer;
}
.gb-bar[data-island="true"][data-island-compact="true"]:hover {
  background: #101219;
  border-color: rgba(255, 255, 255, 0.2);
}
.gb-root[data-theme="light"] .gb-bar[data-island="true"][data-island-compact="true"]:hover {
  background: #f8fafd;
  border-color: rgba(15, 23, 42, 0.2);
}
.gb-bar[data-island="true"][data-island-compact="true"] .gb-island-extra {
  opacity: 0;
  transform: translateX(-10px);
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 210ms ease 25ms,
    transform 300ms cubic-bezier(0.32, 0.94, 0.54, 1),
    visibility 0ms linear 250ms;
}
.gb-bar[data-island="true"] .gb-bar-btn-text-cap {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 返程飞回顶部灵动岛前半程：平滑淡出右侧扩展抽屉，随后自然切回居中紧凑小药丸 */
.gb-bar[data-shuttle-returning="true"] .gb-island-extra,
.gb-bar[data-shuttle-returning="true"] .gb-bar-right,
.gb-bar[data-shuttle-returning="true"] .gb-island-sep,
.gb-bar[data-shuttle-returning="true"] .gb-dot {
  opacity: 0;
  transform: translateX(-8px);
  transition: opacity 150ms ease, transform 200ms ease;
  pointer-events: none;
}

.gb-bar-left, .gb-bar-right {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: nowrap;
  flex: none;
}

.gb-island-sep {
  display: none;
  width: 1px;
  height: 14px;
  background: var(--border-strong);
  flex: none;
}

.gb-bar[data-island="true"] .gb-island-sep {
  display: inline-block;
}

.gb-brand-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 560;
  letter-spacing: -0.01em;
  color: var(--ink);
  margin-right: 2px;
}

.gb-bar-sep {
  width: 1px;
  height: 12px;
  background: var(--border-strong);
  margin: 0 2px;
  flex: none;
}

.gb-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ink-muted);
  flex: none;
}
.gb-dot[data-s="ready"] {
  background: var(--ok);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 20%, transparent);
}
.gb-dot[data-s="calling"] {
  background: var(--cobalt);
  animation: gb-live-pulse 1.5s ease-out infinite;
}
.gb-dot[data-s="calling-paused"] {
  background: var(--cobalt);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--cobalt) 22%, transparent);
}
.gb-dot[data-s="calling-high"] {
  background: var(--danger);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 24%, transparent);
}
.gb-dot[data-s="offline"] { background: var(--warn); }
.gb-dot[data-s="error"] { background: var(--danger); }

.gb-bar-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-muted);
  font-size: 11.5px;
  font-weight: 520;
  white-space: nowrap;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.gb-bar-btn:hover { background: var(--bg-elev); color: var(--ink); }
.gb-bar-btn[data-active="true"] {
  background: var(--bg-elev);
  border-color: var(--border-strong);
  color: var(--ink);
}
.gb-bar-btn[data-tone="cobalt"] {
  background: var(--cobalt-soft);
  border-color: color-mix(in srgb, var(--cobalt) 26%, transparent);
  color: var(--cobalt-ink);
  font-weight: 580;
}
.gb-bar-btn[data-tone="cobalt"]:hover {
  background: color-mix(in srgb, var(--cobalt) 24%, transparent);
}
.gb-bar-btn[data-tone="warn"] {
  background: var(--warn-soft);
  border-color: color-mix(in srgb, var(--warn) 26%, transparent);
  color: var(--warn);
  font-weight: 560;
}
.gb-bar-btn[data-tone="auto"] {
  background: var(--auto-soft);
  border-color: var(--auto-border);
  color: var(--auto-ink);
  font-weight: 560;
}
.gb-bar-btn[data-tone="auto"]:hover {
  background: color-mix(in srgb, var(--auto) 20%, transparent);
  border-color: color-mix(in srgb, var(--auto) 44%, transparent);
}
.gb-bar-btn[data-tone="danger"] {
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--danger) 28%, transparent);
  color: var(--danger);
  font-weight: 560;
}

.gb-toast {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  padding: 7px 13px;
  border-radius: 999px;
  background: var(--bg-elev);
  border: 1px solid var(--border-strong);
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  box-shadow: var(--inner-highlight), var(--shadow);
  animation: gb-enter 150ms cubic-bezier(0.2, 0.85, 0.25, 1);
}
.gb-toast[data-tone="error"] {
  background: var(--danger-solid);
  border-color: transparent;
  color: #ffffff;
}

/* ========================================================
 * 4. 首次未安装 / 服务离线 3 步新手引导卡片
 * ======================================================== */
.gb-setup {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.gb-setup-intro {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-sec);
  line-height: 1.55;
}

.gb-setup-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.gb-setup-step {
  background: var(--bg-deep);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 9px 11px;
}

.gb-setup-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.gb-setup-num {
  width: 19px;
  height: 19px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--cobalt-soft);
  color: var(--cobalt-ink);
  font-size: 11px;
  font-weight: 600;
  flex: none;
}

.gb-setup-title {
  font-size: 12.5px;
  font-weight: 560;
  color: var(--ink);
}

.gb-setup-cmd-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--bg);
  border: 1px solid var(--border);
}

.gb-setup-cmd {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--code-accent);
  overflow-wrap: anywhere;
  line-height: 1.4;
}

.gb-copy-btn {
  flex: none;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  color: var(--ink);
  font-size: 11px;
  font-weight: 540;
}
.gb-copy-btn:hover { background: var(--bg-hover); }

.gb-setup-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
`;

function sanitizeCommandPrefixes(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function supportsCommandPolicy(dash, rawPolicy = null) {
  return Boolean(
    dash?.capabilities?.command ||
      (rawPolicy && typeof rawPolicy === "object" && Object.prototype.hasOwnProperty.call(rawPolicy, "command"))
  );
}

function defaultPolicy(connectionId, project, installedPlugins = [], withCommand = false) {
  const tasks = {};
  for (const t of project?.tasks ?? []) tasks[t] = "deny";
  const plugins = {};
  for (const pl of installedPlugins) {
    if (pl?.permissionKey) plugins[pl.permissionKey] = "deny";
  }
  const base = {
    connectionId,
    read: "deny",
    write: "deny",
    delete: "deny",
    push: "deny",
    power: "deny",
    tasks,
    plugins,
  };
  if (withCommand) {
    base.command = "deny";
    base.commandAllowPrefixes = [];
  }
  return base;
}

function normalizePolicy(raw, connectionId, project, installedPlugins = [], withCommand = false) {
  const includeCommand = withCommand || Boolean(raw && Object.prototype.hasOwnProperty.call(raw, "command"));
  const base = defaultPolicy(connectionId, project, installedPlugins, includeCommand);
  if (!raw) return base;
  const pick = (v) => (v === "allow" || v === "ask" || v === "deny" ? v : "deny");
  const allowed = new Set(project?.tasks ?? []);
  const tasks = { ...base.tasks };
  if (raw.tasks && typeof raw.tasks === "object") {
    for (const [k, v] of Object.entries(raw.tasks)) {
      if (allowed.has(k)) tasks[k] = pick(v);
    }
  }
  const allowedPlugins = new Set(installedPlugins.map((pl) => pl?.permissionKey).filter(Boolean));
  const plugins = { ...base.plugins };
  if (raw.plugins && typeof raw.plugins === "object") {
    for (const [k, v] of Object.entries(raw.plugins)) {
      if (allowedPlugins.has(k)) plugins[k] = pick(v);
    }
  }
  const normalized = {
    connectionId: raw.connectionId || connectionId,
    read: pick(raw.read),
    write: pick(raw.write),
    delete: pick(raw.delete),
    push: pick(raw.push),
    power: pick(raw.power),
    tasks,
    plugins,
  };
  if (includeCommand) {
    normalized.command = pick(raw.command);
    normalized.commandAllowPrefixes = sanitizeCommandPrefixes(raw.commandAllowPrefixes);
  }
  return normalized;
}

// 审批模式：读取放行，其余均需确认
// 完全放开（自动放行）：全部核心、命令行、任务与已装插件权限均 allow（并同步联动自动跳过网页自带确认小卡）
function buildPresetPolicy(mode, connectionId, project, installedPlugins = [], withCommand = false) {
  const val = mode === "auto" ? "allow" : "ask";
  const tasks = {};
  for (const t of project?.tasks ?? []) tasks[t] = val;
  const plugins = {};
  for (const pl of installedPlugins) {
    if (pl?.permissionKey) plugins[pl.permissionKey] = val;
  }
  const policy = {
    connectionId,
    read: "allow",
    write: val,
    delete: val,
    push: val,
    power: val,
    tasks,
    plugins,
  };
  if (withCommand) {
    policy.command = val;
    policy.commandAllowPrefixes = [];
  }
  return policy;
}

function summarizeDiff(diffText) {
  const lines = diffText.split("\n");
  let add = 0;
  let del = 0;
  for (const l of lines) {
    if (l.startsWith("+") && !l.startsWith("+++")) add += 1;
    else if (l.startsWith("-") && !l.startsWith("---")) del += 1;
  }
  return { total: lines.length, add, del };
}

function isEditableElement(node) {
  if (!node || !(node instanceof HTMLElement)) return false;
  const tag = node.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (node.isContentEditable) return true;
  return false;
}

function isVisibleRect(rect, minW = 24, minH = 16) {
  return Boolean(
    rect &&
      rect.width >= minW &&
      rect.height >= minH &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight &&
      rect.right > 0 &&
      rect.left < window.innerWidth
  );
}

function buttonCleanText(node) {
  if (!node) return "";
  const raw = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
  if (raw) return raw;
  return (node.getAttribute?.("aria-label") || "").trim();
}

function findComposerPill(rootDoc) {
  const explicit = rootDoc.querySelector("[data-gemini-bridge-composer]");
  if (explicit) return { pill: explicit, explicit: true };

  // 优先直接命中 Gemini 输入胶囊主体；会话页若短暂并存多个视图（如首页退出中+缓存旧会话进入），优先选最靠底部的可见输入框
  const preferLowest = !/^\/(?:u\/\d+\/)?(?:app\/?)?$/.test(location.pathname || "/");
  const maxW = Math.min(window.innerWidth * 0.94, 1000);
  for (const sel of ["input-area-v2", ".text-input-field"]) {
    let best = null;
    let bestBottom = -Infinity;
    for (const found of rootDoc.querySelectorAll(sel)) {
      const rect = found.getBoundingClientRect();
      if (isVisibleRect(rect, 220, 34) && rect.width <= maxW) {
        if (!preferLowest) return { pill: found, explicit: false };
        if (rect.bottom > bestBottom) {
          bestBottom = rect.bottom;
          best = found;
        }
      }
    }
    if (best) return { pill: best, explicit: false };
  }

  // 兜底：从真实可编辑输入框往上找最紧凑的输入胶囊外框（止于 input-container 之前）
  const boxes = [...rootDoc.querySelectorAll('rich-textarea, [contenteditable="true"][role="textbox"], textarea')];
  for (const box of boxes) {
    const aria = (box.getAttribute("aria-label") || "").toLowerCase();
    if (aria.includes("搜索") || aria.includes("search")) continue;
    const r = box.getBoundingClientRect();
    if (!isVisibleRect(r, 150, 20)) continue;
    let best = box;
    let cur = box.parentElement;
    for (let depth = 0; depth < 6 && cur && cur !== rootDoc.body; depth++) {
      const tag = cur.tagName.toLowerCase();
      if (tag === "input-container" || cur.classList?.contains("input-area-container")) break;
      const cr = cur.getBoundingClientRect();
      if (cr.width > Math.min(window.innerWidth * 0.92, 980) || cr.height > 260) break;
      if (cr.width >= 220 && cr.height >= 34) best = cur;
      cur = cur.parentElement;
    }
    return { pill: best, explicit: false };
  }
  return null;
}

function findModesInfo(rootDoc, pillRect) {
  const explicit = rootDoc.querySelector("[data-gemini-bridge-modes]");
  if (explicit) {
    const btns = [...explicit.querySelectorAll("button")].filter((b) => !b.hasAttribute("data-gb-bridge-mode-btn"));
    const refBtn = btns.find((b) => /^(task|任务)$/i.test(buttonCleanText(b))) || btns[btns.length - 1] || null;
    return { container: explicit, insertAfter: refBtn, refBtn };
  }

  const candidates = [...rootDoc.querySelectorAll('button, [role="tab"], [role="button"], [role="radio"]')];
  const chatBtns = [];
  const taskBtns = [];
  for (const b of candidates) {
    if (b.hasAttribute("data-gb-bridge-mode-btn")) continue;
    const rect = b.getBoundingClientRect();
    if (!isVisibleRect(rect, 24, 18)) continue;
    if (pillRect && (rect.top < pillRect.bottom - 16 || rect.top > pillRect.bottom + 180)) continue;
    const text = buttonCleanText(b);
    const aria = (b.getAttribute("aria-label") || "").trim();
    if (/^(chat|对话)$/i.test(text) || /^(chat|对话)$/i.test(aria)) chatBtns.push({ el: b, rect });
    else if (/^(task|任务)$/i.test(text) || /^(task|任务)$/i.test(aria)) taskBtns.push({ el: b, rect });
  }

  for (const c of chatBtns) {
    for (const t of taskBtns) {
      if (Math.abs(c.rect.top - t.rect.top) > 28) continue;
      if (Math.abs(c.rect.left - t.rect.left) > 320) continue;
      // 向上查找包含两者的最小公共祖先（兼容 Angular 给每个按钮包 wrapper 的场景）
      const ancestors = [];
      let p = c.el.parentElement;
      for (let i = 0; i < 4 && p && p !== rootDoc.body; i++) {
        ancestors.push(p);
        p = p.parentElement;
      }
      let cur = t.el;
      while (cur && cur !== rootDoc.body) {
        if (ancestors.includes(cur.parentElement)) {
          return { container: cur.parentElement, insertAfter: cur, refBtn: t.el };
        }
        cur = cur.parentElement;
      }
    }
  }
  return null;
}

function detectPageTheme(doc) {
  const bg = getComputedStyle(doc.body || doc.documentElement).backgroundColor || "";
  const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return null;
  const lum = 0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3]);
  return lum > 160 ? "light" : "dark";
}

const SHUTTLE_Z = 2147483000;

function computeSafeZIndex(doc) {
  const overlay = doc.querySelector(".cdk-overlay-container");
  if (overlay) {
    const z = parseInt(getComputedStyle(overlay).zIndex, 10);
    if (Number.isFinite(z) && z > 20) {
      return Math.max(10, z - 8);
    }
  }
  return 992;
}

const DOCK_HANDOFF_KEY = "gemini_bridge_dock_handoff_v1";

function saveDockHandoff(rect, isHome) {
  if (!rect || !Number.isFinite(rect.top) || !Number.isFinite(rect.width) || rect.width < 110) return;
  try {
    sessionStorage.setItem(
      DOCK_HANDOFF_KEY,
      JSON.stringify({
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        isHome: Boolean(isHome),
        ts: Date.now(),
      })
    );
  } catch {}
}

function consumeDockHandoff(currentIsHome) {
  try {
    const raw = sessionStorage.getItem(DOCK_HANDOFF_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(DOCK_HANDOFF_KEY);
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return null;
    if (Date.now() - Number(saved.ts || 0) > 2500) return null;
    if (Boolean(saved.isHome) === Boolean(currentIsHome)) return null;
    if (!Number.isFinite(saved.left) || !Number.isFinite(saved.top) || !Number.isFinite(saved.width)) return null;
    if (saved.width < 110) return null;
    return { left: saved.left, top: saved.top, width: saved.width, isHome: Boolean(saved.isHome) };
  } catch {
    return null;
  }
}

function isHomeUrlPath(pathname = location.pathname || "/") {
  return /^\/(?:u\/\d+\/)?(?:app\/?)?$/.test(pathname);
}

function hasVisibleChatTurn(doc) {
  const turns = doc.querySelectorAll("user-query, model-response");
  if (!turns || turns.length === 0) return false;
  for (const node of turns) {
    if (!node.isConnected) continue;
    const cs = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
    if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) continue;
    if (typeof node.getBoundingClientRect === "function") {
      const r = node.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) return true;
      if (!cs) return true;
      continue;
    }
    return true;
  }
  return false;
}

function isHomePage(doc, modes) {
  if (!isHomeUrlPath(location.pathname || "/")) return false;
  if (modes) return true;
  return !hasVisibleChatTurn(doc);
}

function estimateMainCenterX(doc, vw) {
  for (const sel of ["bard-sidenav", "side-navigation-v2", "mat-sidenav"]) {
    const nav = doc.querySelector(sel);
    if (!nav) continue;
    const r = nav.getBoundingClientRect();
    if (r.width >= 48 && r.width < vw * 0.45 && r.left <= 8 && r.right > 40) {
      return (r.right + vw) / 2;
    }
  }
  return vw / 2;
}

function findChatScroller(doc) {
  for (const sel of [
    'infinite-scroller[data-test-id="chat-history-container"]',
    "infinite-scroller.chat-history",
    "chat-window-content infinite-scroller",
  ]) {
    const found = doc.querySelector(sel);
    if (found && found.clientHeight >= 160) return found;
  }
  const root = doc.querySelector("chat-window, main") || doc.body;
  let best = null;
  let bestArea = 0;
  for (const node of root.querySelectorAll("infinite-scroller, [class*='chat-history'], [class*='scroll']")) {
    const r = node.getBoundingClientRect();
    if (r.width < 320 || r.height < 180) continue;
    const oy = getComputedStyle(node).overflowY;
    if (oy !== "auto" && oy !== "scroll") continue;
    const area = r.width * r.height;
    if (area > bestArea) {
      bestArea = area;
      best = node;
    }
  }
  return best;
}

function findHomeHeadingEl(doc, pillRect) {
  if (!pillRect) return null;
  const headings = doc.querySelectorAll('h1, [role="heading"]');
  let best = null;
  let bestTop = Infinity;
  for (const h of headings) {
    const r = h.getBoundingClientRect();
    if (!isVisibleRect(r, 80, 20)) continue;
    // 欢迎标题位于输入胶囊上方 8~240px 内，且水平与输入胶囊重叠
    if (r.bottom > pillRect.top + 8 || r.top < Math.max(40, pillRect.top - 240)) continue;
    if (r.right < pillRect.left || r.left > pillRect.right) continue;
    if (r.top < bestTop) {
      bestTop = r.top;
      best = h;
    }
  }
  return best;
}

export function mountGeminiBridgeOverlay({ transport, theme = "dark", shadowMode = "closed" }) {
  const state = {
    theme,
    dashboard: null,
    transportError: null,
    approvals: [],
    activities: [],
    activityNextCursor: null,
    loading: false,
    loadingMoreActivity: false,

    approvalIndex: 0,
    lastAnimatedApprovalId: null,
    cardMinimized: false,
    webConsentIndex: 0,
    webCardMinimized: false,
    lastAnimatedWebFp: null,
    diffExpandedIds: new Set(),
    decidingIds: new Set(),
    stoppingCallIds: new Set(),
    allowChoiceById: new Map(), // approvalId -> selected decision (e.g. "allow_similar" | "allow_all")
    allowMenuItemId: null, // 当前展开分裂放行菜单的审批 id

    drawerTab: null, // null | "settings" | "records"
    moreSettingsOpen: false, // 每次打开设置卡片强制回到 false（默认只显示摘要）
    projectMenuOpen: false,
    islandExpanded: false, // 首页顶部灵动岛默认收拢，悬停/点击时展开

    // 风险勾选确认框状态：{ kind: "auto_all" | "skip_web", checked: boolean } | null
    riskConfirm: null,

    // 添加工作区表单状态：{ path: string, name: string, makeDefault: boolean, submitting: boolean, error: string } | null
    workspaceAddForm: null,

    selectedConnectionId: "",
    selectedProjectId: "",
    policyDraft: null,
    policyBaseline: null,
    policyRevision: 0,
    policyDirty: false,
    policySaveState: "idle",
    policySaveMessage: "",
    policySaveCode: null,

    expandedLogIds: new Set(),

    // 是否自动跳过网页自带确认小卡
    skipWebConsent: false,
    detectedConsentCards: [],
    handledCardEls: new WeakSet(),
    revealedCardEls: new WeakSet(), // 用户主动点「显示原卡」时临时解除隐藏
    handledFingerprints: new Map(), // fingerprint -> timestamp（短冷却防框架重绘连点，不永久拉黑后续新卡片）
    // MCP 调用实时侦测状态（后端审批执行 + 单查询 activeCalls/lastToolCall + 网页工具调用 DOM）
    activitySeeded: false,
    seenActivityIds: new Set(),
    lastToolCallSeeded: false,
    seenToolCallIds: new Set(),
    recentMcpCall: null, // { action, risk, until }
    domMcpCalling: false,
    glowActiveSince: 0,
    lastGlowMeta: null, // { mode, risk }
    glowFade: null, // { mode, risk, startedAt }
    toast: null,
  };

  let unsubSkipStorage = null;
  if (typeof transport.getSkipWebConsent === "function") {
    Promise.resolve(transport.getSkipWebConsent())
      .then((enabled) => {
        if (destroyed) return;
        const nextVal = Boolean(enabled);
        if (nextVal !== state.skipWebConsent) {
          state.skipWebConsent = nextVal;
          if (nextVal) state.handledFingerprints.clear();
          renderTop();
          scanWebConsent();
        }
      })
      .catch(() => {});
  } else if (transport.mode !== "extension") {
    try {
      state.skipWebConsent = localStorage.getItem("gemini_bridge_skip_web_consent") === "1";
    } catch {}
  }
  if (typeof transport.onSkipWebConsentChange === "function") {
    unsubSkipStorage = transport.onSkipWebConsentChange((nextVal) => {
      if (destroyed) return;
      const enabled = Boolean(nextVal);
      if (enabled === state.skipWebConsent) return;
      state.skipWebConsent = enabled;
      if (enabled) state.handledFingerprints.clear();
      renderTop();
      renderBottom();
      scanWebConsent();
    });
  }

  // 注入轻量接管隐藏样式：被正上方流光卡片接管的原卡直接不占位置，点击瞬间离屏实体盒确保事件生效
  let hijackStyle = document.getElementById("gemini-bridge-hijack-style");
  if (!hijackStyle) {
    hijackStyle = document.createElement("style");
    hijackStyle.id = "gemini-bridge-hijack-style";
    hijackStyle.textContent =
      '[data-gb-hijacked="1"]{display:none !important;}' +
      '[data-gb-hijacked="clicking"]{position:fixed !important;left:-9999px !important;top:-9999px !important;opacity:0 !important;pointer-events:none !important;}' +
      '[data-gb-chat-scroller="1"]::after{content:"";display:block;width:100%;height:var(--gb-chat-clearance,0px);flex:0 0 auto;pointer-events:none;}';
    (document.head || document.documentElement).append(hijackStyle);
  }

  const topHost = document.createElement("div");
  topHost.setAttribute("data-gemini-bridge-host", "top");
  const bottomHost = document.createElement("div");
  bottomHost.setAttribute("data-gemini-bridge-host", "bottom");

  const topShadow = topHost.attachShadow({ mode: shadowMode });
  const bottomShadow = bottomHost.attachShadow({ mode: shadowMode });

  const topStyle = document.createElement("style");
  topStyle.textContent = OVERLAY_CSS;
  const bottomStyle = document.createElement("style");
  bottomStyle.textContent = OVERLAY_CSS;

  const topRoot = el("div", { class: "gb-root", "data-theme": state.theme });
  const bottomRoot = el("div", { class: "gb-root", "data-theme": state.theme });

  topShadow.append(topStyle, topRoot);
  bottomShadow.append(bottomStyle, bottomRoot);

  let toastTimer = null;
  let pollTimer = null;
  let liveTimer = null;
  let countdownTimer = null;
  let recentCallTimer = null;
  let glowFadeTimer = null;
  let islandHoverTimer = null;
  let islandHovered = false;
  let destroyed = false;

  function applyIslandCompactInPlace(compact) {
    const curBar = bottomRoot.querySelector(".gb-bar");
    const extraEl = curBar?.querySelector(".gb-island-extra");
    if (!curBar || !extraEl || curBar.getAttribute("data-island") !== "true") return false;
    curBar.setAttribute("data-island-compact", String(compact));
    curBar.setAttribute("aria-expanded", String(!compact));
    curBar.setAttribute("aria-label", compact ? "展开 Gemini Bridge 控制台" : "Gemini Bridge 控制台");
    if (compact) {
      curBar.setAttribute("role", "button");
      curBar.setAttribute("tabindex", "0");
    } else {
      curBar.removeAttribute("role");
      curBar.removeAttribute("tabindex");
    }
    extraEl.setAttribute("aria-hidden", String(compact));
    return true;
  }

  function setIslandExpanded(nextExpanded) {
    const val = Boolean(nextExpanded);
    if (state.islandExpanded === val) return;
    state.islandExpanded = val;
    const islandMode = !cachedFound?.explicit && lastIsHomeMode;
    if (islandMode && !shuttleState.active && !hasUrgentIslandActivityNow()) {
      if (applyIslandCompactInPlace(!val)) {
        syncAnchors(false);
        return;
      }
    }
    renderBottom();
  }

  const onIslandMouseEnter = () => {
    islandHovered = true;
    if (destroyed || !lastIsHomeMode || cachedFound?.explicit || shuttleState.active) return;
    clearTimeout(islandHoverTimer);
    islandHoverTimer = setTimeout(() => {
      if (destroyed || !lastIsHomeMode || state.islandExpanded) return;
      setIslandExpanded(true);
    }, 80);
  };
  const onIslandMouseLeave = () => {
    islandHovered = false;
    clearTimeout(islandHoverTimer);
    if (destroyed || !state.islandExpanded) return;
    islandHoverTimer = setTimeout(() => {
      if (destroyed || islandHovered || !state.islandExpanded) return;
      setIslandExpanded(false);
    }, 340);
  };
  bottomRoot.addEventListener("mouseenter", onIslandMouseEnter);
  bottomRoot.addEventListener("mouseleave", onIslandMouseLeave);

  function showToast(text, tone = "info") {
    state.toast = { text, tone };
    renderTop();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = null;
      renderTop();
    }, 3000);
  }

  function setTheme(nextTheme) {
    state.theme = nextTheme;
    topRoot.setAttribute("data-theme", nextTheme);
    bottomRoot.setAttribute("data-theme", nextTheme);
  }

  function setSkipWebConsent(enabled) {
    state.skipWebConsent = Boolean(enabled);
    if (state.skipWebConsent) state.handledFingerprints.clear();
    if (typeof transport.setSkipWebConsent === "function") {
      Promise.resolve(transport.setSkipWebConsent(state.skipWebConsent)).catch(() => {});
    } else if (transport.mode !== "extension") {
      try {
        localStorage.setItem("gemini_bridge_skip_web_consent", state.skipWebConsent ? "1" : "0");
      } catch {}
    }
    scanWebConsent();
  }

  function closeDrawerWithSmoothIsland() {
    state.drawerTab = null;
    state.moreSettingsOpen = false;
    state.projectMenuOpen = false;
    state.riskConfirm = null;
    state.workspaceAddForm = null;
    const shouldSmoothCollapse = Boolean(
      lastIsHomeMode && !islandHovered && !state.islandExpanded && !cachedFound?.explicit && !shuttleState.active
    );
    if (shouldSmoothCollapse) {
      state.islandExpanded = true;
      renderAll();
      requestAnimationFrame(() => {
        if (!destroyed && !islandHovered && !state.drawerTab) setIslandExpanded(false);
      });
      return;
    }
    renderAll();
  }

  function openOrToggleDrawer(tab) {
    if (state.drawerTab === tab) {
      closeDrawerWithSmoothIsland();
      return;
    }
    state.drawerTab = tab;
    // 每次打开设置卡片一律默认显示摘要！
    state.moreSettingsOpen = false;
    state.projectMenuOpen = false;
    state.riskConfirm = null;
    state.workspaceAddForm = null;
    if (tab === "records") {
      refreshAll(false, true);
    }
    renderAll();
  }

  function canAddWorkspace(dash = state.dashboard) {
    return Boolean(dash?.capabilities?.workspaceAdd) && typeof transport.addWorkspace === "function";
  }

  function openWorkspaceAddForm() {
    const dash = state.dashboard;
    if (!canAddWorkspace(dash)) return;
    state.drawerTab = "settings";
    state.projectMenuOpen = false;
    state.riskConfirm = null;
    state.workspaceAddForm = {
      path: "",
      name: "",
      makeDefault: (dash?.projects?.length ?? 0) === 0,
      submitting: false,
      error: "",
    };
    renderAll();
  }

  async function submitWorkspaceAdd() {
    const form = state.workspaceAddForm;
    if (!form || form.submitting) return;
    if (typeof transport.addWorkspace !== "function") {
      form.error = "当前扩展环境暂不支持添加工作区。";
      renderTop();
      return;
    }
    const rawPath = String(form.path ?? "").trim();
    const rawName = String(form.name ?? "").trim();
    const makeDefault = Boolean(form.makeDefault);
    if (!rawPath) {
      form.error = "请填写本机已有目录的绝对路径。";
      renderTop();
      return;
    }
    form.submitting = true;
    form.error = "";
    renderTop();
    try {
      const added = await transport.addWorkspace(rawPath, rawName, makeDefault);
      if (destroyed) return;
      const nextId = typeof added?.id === "string" && added.id ? added.id : "";
      if (nextId) state.selectedProjectId = nextId;
      state.workspaceAddForm = null;
      state.projectMenuOpen = false;
      state.riskConfirm = null;
      await refreshAll(true, false);
      if (destroyed) return;
      if (nextId && state.dashboard?.projects?.some((p) => p.id === nextId)) {
        state.selectedProjectId = nextId;
        syncPolicySelection(true);
        renderAll();
      }
      showToast(
        added?.isDefault
          ? `工作区「${nextId || rawPath}」已就绪并设为默认`
          : `工作区「${nextId || rawPath}」已添加并选中`
      );
    } catch (err) {
      if (destroyed) return;
      if (state.workspaceAddForm) {
        state.workspaceAddForm.submitting = false;
        state.workspaceAddForm.error = err?.message || "添加工作区失败，请检查目录路径后重试。";
        renderTop();
      }
    }
  }

  let observedPill = null;
  let paddedContainer = null;
  let paddedOrigBottom = "";
  let topPadContainer = null;
  let topPadOrig = "";
  let topPadBasePx = 0;
  let cachedScroller = null;
  let lastChatClearance = 0;
  let lastIsHomeMode = isHomePage(document, null);
  let lastPathname = location.pathname || "/";
  let lastStableRect = null;
  const shuttleState = {
    active: false,
    targetIsHome: lastIsHomeMode,
    rafId: 0,
    cx: 0,
    y: 0,
    w: 0,
    startY: 0,
    vcx: 0,
    vy: 0,
    vwVel: 0,
    dirY: 1,
    minSafeW: 220,
    passedTarget: false,
    compactSwitched: false,
    lastTs: 0,
    elapsedMs: 0,
    holdFrames: 0,
  };
  let hasInitialAnchor = false;
  let handoffChecked = false;
  let bottomBaseStyled = false;
  let lastSavedHandoffSig = "";
  let trackRaf = 0;
  let trackUntil = 0;
  let routeWatchTimer = null;

  // 节点与样式缓存：避免动画期间每帧全页 querySelectorAll 与 getComputedStyle 导致主线程掉帧
  let cachedFound = null;
  let cachedModes = null;
  let cachedHeadingEl = null;
  let cachedBaseZ = 992;
  let lastDomScanAt = 0;
  let lastModesScanAt = 0;
  let lastMetaScanAt = 0;
  let lastSilentSig = "";

  const pillResizeObserver =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          syncAnchors(false);
        })
      : null;

  const topResizeObserver =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          syncChatBottomClearance();
        })
      : null;
  topResizeObserver?.observe(topHost);

  function restorePaddedContainer() {
    if (!paddedContainer) return;
    paddedContainer.style.paddingBottom = paddedOrigBottom;
    paddedContainer.removeAttribute("data-gb-padded");
    paddedContainer = null;
    paddedOrigBottom = "";
  }

  function restoreChatClearance() {
    if (topPadContainer) {
      topPadContainer.style.paddingTop = topPadOrig;
      topPadContainer = null;
      topPadOrig = "";
      topPadBasePx = 0;
    }
    if (cachedScroller) {
      cachedScroller.removeAttribute("data-gb-chat-scroller");
      cachedScroller.style.removeProperty("--gb-chat-clearance");
    }
    lastChatClearance = 0;
  }

  function syncChatBottomClearance() {
    // 仅会话页（非本地预览页、非首页）需要给聊天滚动区腾出卡片高度留白，避免最新回答藏在卡片后面
    if (cachedFound?.explicit || lastIsHomeMode || !cachedFound?.pill?.isConnected) {
      if (lastChatClearance !== 0 || topPadContainer) restoreChatClearance();
      return;
    }

    const topRect = topHost.getBoundingClientRect();
    const topH = Math.ceil(topRect.height);
    const desired = topH > 4 ? topH + 22 : 0;

    if (!cachedScroller || !cachedScroller.isConnected) {
      cachedScroller = findChatScroller(document);
    }
    const scroller = cachedScroller;

    if (desired === 0) {
      if (lastChatClearance !== 0 || topPadContainer) restoreChatClearance();
      return;
    }

    if (
      desired === lastChatClearance &&
      (topPadContainer?.isConnected || scroller?.getAttribute("data-gb-chat-scroller") === "1")
    ) {
      return;
    }

    const prevClearance = lastChatClearance;
    const wasNearBottom = Boolean(
      scroller &&
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= Math.max(150, prevClearance + 48)
    );

    const pill = cachedFound.pill;
    const inputWrap = pill.closest("input-container") || pill.closest(".input-area-container");
    let usedPaddingTop = false;

    // 方案 1：优先给流内底部输入容器加 padding-top，直接把聊天滚动区物理底边抬到审批卡上方
    if (inputWrap && inputWrap.isConnected) {
      const pos = getComputedStyle(inputWrap).position;
      if (pos !== "absolute" && pos !== "fixed") {
        const pillTopBefore = pill.getBoundingClientRect().top;
        if (topPadContainer !== inputWrap) {
          if (topPadContainer) topPadContainer.style.paddingTop = topPadOrig;
          topPadContainer = inputWrap;
          topPadOrig = inputWrap.style.paddingTop || "";
          topPadBasePx = parseFloat(getComputedStyle(inputWrap).paddingTop) || 0;
        }
        inputWrap.style.paddingTop = `${Math.round(topPadBasePx + desired)}px`;

        const pillTopAfter = pill.getBoundingClientRect().top;
        const scrollerBottomAfter = scroller ? scroller.getBoundingClientRect().bottom : 0;
        const topHostTop = topHost.getBoundingClientRect().top;
        const pushedPill = Math.abs(pillTopAfter - pillTopBefore) > 6;
        const stillOverlaps = Boolean(scroller && scrollerBottomAfter > topHostTop + 14);

        if (!pushedPill && !stillOverlaps) {
          usedPaddingTop = true;
          if (scroller) {
            scroller.removeAttribute("data-gb-chat-scroller");
            scroller.style.removeProperty("--gb-chat-clearance");
          }
        } else {
          // 若页面改为绝对定位叠层或挤动输入框，立刻还原并切到方案 2
          inputWrap.style.paddingTop = topPadOrig;
          topPadContainer = null;
          topPadOrig = "";
          topPadBasePx = 0;
        }
      }
    }

    // 方案 2（通用兜底）：通过聊天滚动容器 ::after 末尾占位撑开滚动底部，绝不漏挡最新回答
    if (!usedPaddingTop && scroller) {
      scroller.setAttribute("data-gb-chat-scroller", "1");
      scroller.style.setProperty("--gb-chat-clearance", `${desired}px`);
    }

    lastChatClearance = desired;

    // 若用户原本正在看最底部最新回答，卡片弹出或变高时自动顺滑把回答顶出卡片上方
    if (scroller && wasNearBottom && desired > prevClearance) {
      scroller.scrollTop += desired - prevClearance;
    }
  }

  // 清理旧版本在首页「对话 / 任务」旁挂载的独立 Bridge 按钮，保持首页原有居中对称排版
  for (const staleBtn of document.querySelectorAll("[data-gb-bridge-mode-btn]")) {
    staleBtn.remove();
  }

  function hasUrgentIslandActivityNow() {
    const mcpSignal = getActiveMcpSignal();
    const active = activeApprovals();
    return Boolean(
      mcpSignal.active ||
        active.length > 0 ||
        state.detectedConsentCards.length > 0 ||
        state.drawerTab
    );
  }

  function persistDockState(rect, isHome, force = false) {
    if (!rect || cachedFound?.explicit) return;
    const sig = `${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.width)}:${isHome ? 1 : 0}`;
    if (!force && sig === lastSavedHandoffSig) return;
    lastSavedHandoffSig = sig;
    saveDockHandoff(rect, isHome);
  }

  function applyBottomRestStyle({
    left,
    top,
    width,
    zIndex,
    opacity = 1,
    pointerEvents = "auto",
    withTransition = false,
  }) {
    if (!bottomBaseStyled) {
      bottomHost.style.cssText =
        "position:fixed;left:0;top:0;margin:0;box-sizing:border-box;transform-origin:50% 50%;will-change:transform,width;";
      bottomBaseStyled = true;
    }
    const shrinking = Boolean(lastStableRect && width < lastStableRect.width - 4);
    const nextTransition = withTransition
      ? shrinking
        ? "transform 320ms cubic-bezier(0.22,1,0.36,1), width 320ms cubic-bezier(0.22,1,0.36,1), opacity 180ms ease"
        : "transform 360ms cubic-bezier(0.32,1.24,0.62,1), width 360ms cubic-bezier(0.32,1.24,0.62,1), opacity 180ms ease"
      : "none";
    const nextTransform = `translate3d(${left}px,${top}px,0)`;
    const nextWidth = `${width}px`;
    const nextZ = String(zIndex);
    const nextOpacity = String(opacity);
    if (bottomHost.style.transition !== nextTransition) bottomHost.style.transition = nextTransition;
    if (bottomHost.style.transform !== nextTransform) bottomHost.style.transform = nextTransform;
    if (bottomHost.style.width !== nextWidth) bottomHost.style.width = nextWidth;
    if (bottomHost.style.zIndex !== nextZ) bottomHost.style.zIndex = nextZ;
    if (bottomHost.style.opacity !== nextOpacity) bottomHost.style.opacity = nextOpacity;
    if (bottomHost.style.pointerEvents !== pointerEvents) bottomHost.style.pointerEvents = pointerEvents;
  }

  function measureIslandWidth(maxWidth, forceCompact = false) {
    const bar = bottomRoot.querySelector(".gb-bar");
    const domCompact = bar?.getAttribute("data-island-compact") === "true";
    const isCompact = forceCompact || domCompact;
    const brandEl = bar?.querySelector(".gb-brand-pill");
    const extraEl = bar?.querySelector(".gb-island-extra");
    let natural = isCompact ? 142 : 344;
    if (brandEl && extraEl) {
      // 首页顶部灵动岛统一单结构：严格按品牌宽与右侧抽屉宽精准计算，紧凑态左右 14px+1px 完全对称
      const bw = brandEl.scrollWidth || brandEl.getBoundingClientRect().width;
      const ew = extraEl.scrollWidth || extraEl.getBoundingClientRect().width;
      if (bw > 20) {
        if (isCompact) {
          natural = Math.ceil(bw + 30);
        } else {
          natural = ew > 4 ? Math.ceil(bw + ew + 28) : Math.ceil(bw + 30);
        }
      }
    } else {
      const leftEl = bar?.querySelector(".gb-bar-left");
      const rightEl = bar?.querySelector(".gb-bar-right");
      if (leftEl) {
        const lw = leftEl.scrollWidth || leftEl.getBoundingClientRect().width;
        const rw = rightEl ? rightEl.scrollWidth || rightEl.getBoundingClientRect().width : 0;
        if (lw > 20) {
          natural = rw > 8 ? Math.ceil(lw + rw + 48) : Math.ceil(lw + 32);
        }
      }
    }
    const minW = isCompact ? Math.min(126, maxWidth) : Math.min(200, maxWidth);
    return Math.round(Math.min(Math.max(natural, minW), maxWidth));
  }

  function cancelShuttle() {
    if (shuttleState.rafId) {
      cancelAnimationFrame(shuttleState.rafId);
      shuttleState.rafId = 0;
    }
    shuttleState.active = false;
  }

  function snapshotBottomRect() {
    const r = bottomHost.getBoundingClientRect();
    if (r.width >= 120 && r.height >= 20 && r.bottom > -20 && r.top < window.innerHeight + 20) {
      return { left: r.left, top: r.top, width: r.width };
    }
    return lastStableRect ? { ...lastStableRect } : null;
  }

  function resolveLiveTarget(targetIsHome) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let found = cachedFound;
    const pillRectNow = found?.pill?.isConnected ? found.pill.getBoundingClientRect() : null;
    if (
      !found?.pill?.isConnected ||
      !isVisibleRect(pillRectNow, 120, 24) ||
      (!targetIsHome && pillRectNow.bottom < vh * 0.78)
    ) {
      const fresh = findComposerPill(document);
      if (fresh) {
        found = fresh;
        cachedFound = fresh;
      }
    }

    if (targetIsHome) {
      if (paddedContainer) restorePaddedContainer();
      let centerX = estimateMainCenterX(document, vw);
      let maxW = Math.min(680, vw - 28);
      if (found?.pill) {
        const pr = found.pill.getBoundingClientRect();
        if (isVisibleRect(pr, 120, 24)) {
          maxW = Math.round(Math.min(Math.max(pr.width, 300), vw - 24));
          const pLeft = Math.round(Math.max(12, Math.min(pr.left, vw - maxW - 12)));
          centerX = pLeft + maxW / 2;
        }
      }
      const wantCompact = !state.islandExpanded && !hasUrgentIslandActivityNow();
      const barWidth = measureIslandWidth(maxW, wantCompact);
      const barLeft = Math.round(Math.max(12, Math.min(centerX - barWidth / 2, vw - barWidth - 12)));
      return { cx: barLeft + barWidth / 2, top: 14, width: barWidth, pillSettled: true };
    }

    if (found?.pill) {
      const pill = found.pill;
      let pillRect = pill.getBoundingClientRect();
      if (isVisibleRect(pillRect, 120, 24)) {
        const atBottom = pillRect.bottom >= vh * 0.78;
        if (atBottom) {
          const inputWrap = pill.closest("input-container") || pill.closest(".input-area-container");
          if (inputWrap && vh - pillRect.bottom < 46) {
            if (paddedContainer !== inputWrap || inputWrap.style.paddingBottom !== "48px") {
              if (paddedContainer !== inputWrap) {
                restorePaddedContainer();
                paddedContainer = inputWrap;
                paddedOrigBottom = inputWrap.style.paddingBottom || "";
                inputWrap.setAttribute("data-gb-padded", "1");
              }
              inputWrap.style.paddingBottom = "48px";
              pillRect = pill.getBoundingClientRect();
            }
          }
        }
        const pillWidth = Math.round(Math.min(Math.max(pillRect.width, 300), vw - 24));
        const pillLeft = Math.round(Math.max(12, Math.min(pillRect.left, vw - pillWidth - 12)));
        // 输入框未彻底落底前先直奔视口底边，绝不把屏幕中段/输入框上方误当终点；落底后精确锁在输入框下沿 +6px
        const bottomTop = atBottom
          ? Math.round(Math.min(pillRect.bottom + 6, vh - 42))
          : Math.round(Math.max(60, vh - 44));
        return {
          cx: pillLeft + pillWidth / 2,
          top: bottomTop,
          width: pillWidth,
          pillSettled: atBottom,
        };
      }
    }

    const centerX = estimateMainCenterX(document, vw);
    const barWidth = Math.round(Math.min(720, vw - 28));
    const barLeft = Math.round(Math.max(12, Math.min(centerX - barWidth / 2, vw - barWidth - 12)));
    return {
      cx: barLeft + barWidth / 2,
      top: Math.round(Math.max(60, vh - 44)),
      width: barWidth,
      pillSettled: false,
    };
  }

  function startIslandShuttle(targetIsHome) {
    const fromRect = shuttleState.active
      ? { left: shuttleState.cx - shuttleState.w / 2, top: shuttleState.y, width: shuttleState.w }
      : lastStableRect || snapshotBottomRect();

    const wasActive = shuttleState.active;
    if (shuttleState.rafId) {
      cancelAnimationFrame(shuttleState.rafId);
      shuttleState.rafId = 0;
    }
    if (!fromRect) {
      shuttleState.active = false;
      return;
    }

    clearTimeout(islandHoverTimer);
    if (targetIsHome) state.islandExpanded = false;

    const barEl = bottomRoot.querySelector(".gb-bar");
    if (barEl) {
      // 保留起始形态 1 帧避免闪跳，起飞后切为目标形态随飞行平滑变色
      barEl.setAttribute("data-island", String(!targetIsHome));
    }

    shuttleState.active = true;
    shuttleState.targetIsHome = targetIsHome;
    shuttleState.cx = fromRect.left + fromRect.width / 2;
    shuttleState.y = fromRect.top;
    shuttleState.w = fromRect.width;
    shuttleState.startY = fromRect.top;
    shuttleState.compactSwitched = false;
    if (!wasActive) {
      shuttleState.vcx = 0;
      shuttleState.vy = 0;
      shuttleState.vwVel = 0;
    }
    shuttleState.dirY = targetIsHome ? -1 : 1;
    shuttleState.passedTarget = false;
    shuttleState.lastTs = 0;
    shuttleState.elapsedMs = 0;
    // 新会话 -> 旧会话跨过 1 帧让已缓存旧会话先完成大批量排版，保证飞行全程可见且不被主线程尖峰吞掉
    shuttleState.holdFrames = wasActive ? 0 : 1;

    // 切为逐帧实时弹簧控制（关闭 CSS transition 避免打架），飞行全程维持最顶层绝不被任何页面图层遮挡
    bottomBaseStyled = false;
    const startLeft = Math.round(shuttleState.cx - shuttleState.w / 2);
    const startTop = Math.round(shuttleState.y);
    const startWidth = Math.round(shuttleState.w);
    bottomHost.style.cssText =
      `position:fixed;left:0;top:0;margin:0;box-sizing:border-box;opacity:1;` +
      `transform-origin:50% 50%;will-change:transform,width;transition:none;z-index:${SHUTTLE_Z};`;
    bottomHost.style.width = `${startWidth}px`;
    bottomHost.style.transform = `translate3d(${startLeft}px,${startTop}px,0)`;

    // 去程保持畅快的展开过冲弹性；返程使用略高阻尼平滑收束，避免宽度收窄撞死限幅截平
    const kPos = targetIsHome ? 225 : 240;
    const cPos = targetIsHome ? 21.0 : 20.0;
    const kW = targetIsHome ? 210 : 220;
    const cW = targetIsHome ? 24.5 : 16.5;

    const step = (ts) => {
      shuttleState.rafId = 0;
      if (!shuttleState.active) return;

      if (shuttleState.holdFrames > 0) {
        shuttleState.holdFrames -= 1;
        shuttleState.lastTs = ts;
        shuttleState.rafId = requestAnimationFrame(step);
        return;
      }

      const target = resolveLiveTarget(shuttleState.targetIsHome);
      const curBar = bottomRoot.querySelector(".gb-bar");
      if (!shuttleState.targetIsHome) {
        if (curBar && curBar.getAttribute("data-island") !== "false") {
          renderBottom(true);
        }
      } else {
        // 返程前半程先切深色灵动岛材质并柔和淡出右侧按钮；飞过中段宽度缩窄时再切为对称紧凑小药丸
        if (curBar && curBar.getAttribute("data-island") !== "true") {
          renderBottom(true);
        } else if (!shuttleState.compactSwitched) {
          const spanY = Math.max(1, Math.abs(shuttleState.startY - target.top));
          const progY = Math.max(0, Math.min(1, Math.abs(shuttleState.startY - shuttleState.y) / spanY));
          if (progY >= 0.56 || shuttleState.w <= Math.max(target.width + 130, 270) || shuttleState.elapsedMs >= 160) {
            shuttleState.compactSwitched = true;
            curBar?.removeAttribute("data-shuttle-returning");
            if (!applyIslandCompactInPlace(true)) {
              renderBottom(true);
            }
          }
        }
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rawDt = shuttleState.lastTs ? (ts - shuttleState.lastTs) / 1000 : 1 / 60;
      shuttleState.lastTs = ts;
      // dt 限幅 <= 25ms：即使遇到已缓存会话 300ms 排版卡顿也不会跳过动画，且 60Hz/144Hz 手感完全一致
      const dt = Math.max(0.002, Math.min(0.025, rawDt));
      shuttleState.elapsedMs += dt * 1000;

      const minSafeW = shuttleState.targetIsHome
        ? Math.max(118, Math.min(fromRect.width, target.width) - 10)
        : Math.max(124, Math.min(fromRect.width, target.width) - 4);

      // 2 子步半隐式欧拉弹簧积分
      const h = dt / 2;
      for (let s = 0; s < 2; s++) {
        shuttleState.vy += (kPos * (target.top - shuttleState.y) - cPos * shuttleState.vy) * h;
        shuttleState.y += shuttleState.vy * h;

        shuttleState.vcx += (kPos * (target.cx - shuttleState.cx) - cPos * shuttleState.vcx) * h;
        shuttleState.cx += shuttleState.vcx * h;

        shuttleState.vwVel += (kW * (target.width - shuttleState.w) - cW * shuttleState.vwVel) * h;
        shuttleState.w += shuttleState.vwVel * h;
      }

      // 仅对“越过终点后的过冲”做软垫限幅：上飞不超顶边，下潜停在输入框下方软弹绝不撞进输入框
      if (shuttleState.dirY > 0) {
        const capY = Math.min(vh - 34, target.top + 11);
        if (shuttleState.y > capY) {
          shuttleState.y = capY;
          if (shuttleState.vy > 0) shuttleState.vy *= -0.05;
        }
        if (shuttleState.y >= target.top) shuttleState.passedTarget = true;
      } else {
        const capY = Math.max(4, target.top - 10);
        if (shuttleState.y < capY) {
          shuttleState.y = capY;
          if (shuttleState.vy < 0) shuttleState.vy *= -0.05;
        }
        if (shuttleState.y <= target.top) shuttleState.passedTarget = true;
      }

      const renderW = Math.max(minSafeW, Math.min(vw - 16, shuttleState.w));
      const renderX = Math.max(8, Math.min(vw - renderW - 8, shuttleState.cx - renderW / 2));
      const renderY = Math.max(4, Math.min(vh - 34, shuttleState.y));

      // 苹果灵动岛果冻形变：高速飞行纵向拉伸 + 撞停过冲横向轻压 + 回正
      const speedRatio = Math.min(1, Math.abs(shuttleState.vy) / 3000);
      const signedOver = shuttleState.passedTarget
        ? Math.max(-1, Math.min(1, ((shuttleState.y - target.top) * shuttleState.dirY) / 10))
        : 0;
      const sx = 1 - 0.052 * speedRatio + 0.058 * signedOver;
      const sy = 1 + 0.095 * speedRatio - 0.095 * signedOver;

      bottomHost.style.width = `${renderW.toFixed(1)}px`;
      bottomHost.style.transform = `translate3d(${renderX.toFixed(1)}px,${renderY.toFixed(1)}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`;

      const settled =
        target.pillSettled &&
        Math.abs(target.top - shuttleState.y) < 0.4 &&
        Math.abs(target.cx - shuttleState.cx) < 0.5 &&
        Math.abs(target.width - shuttleState.w) < 0.6 &&
        Math.abs(shuttleState.vy) < 4.5 &&
        Math.abs(shuttleState.vcx) < 4.5 &&
        Math.abs(shuttleState.vwVel) < 4.5;

      if (settled || shuttleState.elapsedMs > 1500) {
        shuttleState.active = false;
        shuttleState.compactSwitched = true;
        renderBottom(true);
        const finalTarget = resolveLiveTarget(shuttleState.targetIsHome);
        const finalLeft = Math.round(
          Math.max(12, Math.min(finalTarget.cx - finalTarget.width / 2, vw - finalTarget.width - 12))
        );
        lastStableRect = { left: finalLeft, top: finalTarget.top, width: finalTarget.width };
        persistDockState(lastStableRect, shuttleState.targetIsHome, true);
        // 落地后立刻降回安全层级（仍低于原生 @/+ 弹窗层）并锁定精确位置
        syncAnchors(false);
        return;
      }

      shuttleState.rafId = requestAnimationFrame(step);
    };

    shuttleState.rafId = requestAnimationFrame(step);
  }

  function syncAnchors(forceRescan = false) {
    const now = performance.now();
    const curPath = location.pathname || "/";
    const pathChanged = curPath !== lastPathname;
    if (pathChanged) {
      lastPathname = curPath;
      forceRescan = true;
    }

    // 低频同步主题与弹窗层 z-index（至多 1.5 秒查一次，绝不在 rAF 中反复调 getComputedStyle）
    if (forceRescan || now - lastMetaScanAt > 1500) {
      lastMetaScanAt = now;
      if (transport.mode === "extension") {
        const detected = detectPageTheme(document);
        if (detected && detected !== state.theme) {
          setTheme(detected);
        }
      }
      cachedBaseZ = computeSafeZIndex(document);
    }

    // 优先复用已缓存的输入胶囊节点；路由切换或节点卸载时立刻重扫
    const pillStale = !cachedFound?.pill || !cachedFound.pill.isConnected;
    const needDomScan = pathChanged || pillStale || (forceRescan && now - lastDomScanAt > 350);
    if (needDomScan) {
      lastDomScanAt = now;
      cachedFound = findComposerPill(document);
    }
    let found = cachedFound;

    // 1) 本地预览页：保持原有流内插入
    if (found?.explicit && found.pill.parentElement) {
      cancelShuttle();
      restorePaddedContainer();
      bottomBaseStyled = false;
      const composer = found.pill;
      if (topHost.parentElement !== composer.parentElement || topHost.nextSibling !== composer) {
        topHost.style.cssText = "width:100%;margin:0 auto 10px;position:relative;z-index:20;";
        composer.parentElement.insertBefore(topHost, composer);
      }
      if (bottomHost.parentElement !== composer.parentElement || composer.nextSibling !== bottomHost) {
        bottomHost.style.cssText = "width:100%;margin:8px auto 0;position:relative;z-index:20;";
        composer.parentElement.insertBefore(bottomHost, composer.nextSibling);
      }
      topRoot.style.removeProperty("--gb-top-max-h");
      if (needDomScan || !cachedModes?.container?.isConnected) {
        cachedModes = findModesInfo(document, null);
      }
      return;
    }

    // 2) 真实 Gemini 网页：挂载到 document.body，静止时严控 z-index 低于原生弹窗，穿梭时临时置顶并用弹性弹簧飞行
    if (topHost.parentElement !== document.body) document.body.append(topHost);
    if (bottomHost.parentElement !== document.body) document.body.append(bottomHost);
    const baseZ = cachedBaseZ;
    const topZ = baseZ + 4;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 若旧输入胶囊短暂隐藏或已卸载，立刻重扫；若暂无可见胶囊，不提前 return，直接落入无 pill 分支避免漏掉返程路由翻转
    let pillRect = null;
    if (found?.pill) {
      pillRect = found.pill.getBoundingClientRect();
      if (!isVisibleRect(pillRect, 120, 24)) {
        const fresh = findComposerPill(document);
        if (fresh?.pill && fresh.pill !== found.pill) {
          cachedFound = fresh;
          found = fresh;
          pillRect = fresh.pill.getBoundingClientRect();
        } else if (!fresh?.pill) {
          cachedFound = null;
          found = null;
          pillRect = null;
        } else {
          return;
        }
      }
    }

    if (found?.pill && pillRect) {
      const pill = found.pill;
      if (pillResizeObserver && observedPill !== pill) {
        if (observedPill) pillResizeObserver.unobserve(observedPill);
        pillResizeObserver.observe(pill);
        observedPill = pill;
      }

      const modeRefNode = cachedModes?.refBtn || cachedModes?.container;
      const modesInvalid =
        cachedModes &&
        (!cachedModes.container?.isConnected ||
          (cachedModes.refBtn && !cachedModes.refBtn.isConnected) ||
          !isVisibleRect(modeRefNode.getBoundingClientRect(), 20, 16));
      const homePathNow = isHomeUrlPath(curPath);
      const needModesRescan =
        needDomScan || modesInvalid || (homePathNow && !cachedModes && now - lastModesScanAt > 90);
      if (needModesRescan) {
        lastModesScanAt = now;
        cachedModes = findModesInfo(document, pillRect);
        cachedHeadingEl = cachedModes ? findHomeHeadingEl(document, pillRect) : null;
      }
      const modes = cachedModes;
      const isHomeMode = isHomePage(document, modes);
      const modeFlipped = hasInitialAnchor && isHomeMode !== lastIsHomeMode;
      lastIsHomeMode = isHomeMode;

      // 会话页（非首页）且输入框贴近视口底边时，给输入外框补足底部呼吸间距
      if (!isHomeMode) {
        const inputWrap = pill.closest("input-container") || pill.closest(".input-area-container");
        if (inputWrap && vh - pillRect.bottom < 46) {
          if (paddedContainer !== inputWrap || inputWrap.style.paddingBottom !== "48px") {
            if (paddedContainer !== inputWrap) {
              restorePaddedContainer();
              paddedContainer = inputWrap;
              paddedOrigBottom = inputWrap.style.paddingBottom || "";
              inputWrap.setAttribute("data-gb-padded", "1");
            }
            inputWrap.style.paddingBottom = "48px";
            pillRect = pill.getBoundingClientRect();
          }
        }
      } else if (paddedContainer) {
        restorePaddedContainer();
        pillRect = pill.getBoundingClientRect();
      }

      const pillWidth = Math.round(Math.min(Math.max(pillRect.width, 300), vw - 24));
      const pillLeft = Math.round(Math.max(12, Math.min(pillRect.left, vw - pillWidth - 12)));
      const centerX = pillLeft + pillWidth / 2;

      let barWidth;
      let barLeft;
      let bottomTop;
      let nextTopCss;
      let maxDrawerH;

      if (isHomeMode) {
        // 首页灵动岛态：紧凑胶囊停泊在主内容区顶部正中（top: 14px），抽屉紧贴灵动岛正下方展开
        const drawerTop = 60;
        const drawerWidth = Math.round(Math.min(Math.max(pillWidth, 520), vw - 28));
        const drawerLeft = Math.round(Math.max(12, Math.min(centerX - drawerWidth / 2, vw - drawerWidth - 12)));
        maxDrawerH = Math.max(200, Math.min(480, Math.floor(vh - drawerTop - 22)));
        nextTopCss =
          `position:fixed;left:${drawerLeft}px;top:${drawerTop}px;width:${drawerWidth}px;` +
          `z-index:${topZ};margin:0;box-sizing:border-box;pointer-events:none;`;
      } else {
        // 会话工作台态：审批卡与抽屉贴在输入框正上方
        const topBottom = Math.round(Math.min(Math.max(58, vh - pillRect.top + 10), Math.max(58, vh - 190)));
        maxDrawerH = Math.max(160, Math.min(480, Math.floor(vh - topBottom - 16)));
        nextTopCss =
          `position:fixed;left:${pillLeft}px;bottom:${topBottom}px;width:${pillWidth}px;` +
          `z-index:${topZ};margin:0;box-sizing:border-box;pointer-events:none;`;
      }

      if (topHost.style.cssText !== nextTopCss) topHost.style.cssText = nextTopCss;
      if (topRoot.style.getPropertyValue("--gb-top-max-h") !== `${maxDrawerH}px`) {
        topRoot.style.setProperty("--gb-top-max-h", `${maxDrawerH}px`);
      }

      // 跨文档跳转/整页重载接力：若刚从另一形态跳转回来，首次挂载即续播平滑穿梭动画
      if (!handoffChecked && !hasInitialAnchor) {
        handoffChecked = true;
        const handoff = consumeDockHandoff(isHomeMode);
        if (handoff) {
          lastStableRect = { left: handoff.left, top: handoff.top, width: handoff.width };
          hasInitialAnchor = true;
          startIslandShuttle(isHomeMode);
          syncChatBottomClearance();
          return;
        }
      }

      if (modeFlipped) {
        startIslandShuttle(isHomeMode);
      } else if (!shuttleState.active) {
        const barEl = bottomRoot.querySelector(".gb-bar");
        if (barEl && barEl.getAttribute("data-island") !== String(isHomeMode)) {
          renderBottom(true);
        }
        if (isHomeMode) {
          barWidth = measureIslandWidth(pillWidth);
          barLeft = Math.round(Math.max(12, Math.min(centerX - barWidth / 2, vw - barWidth - 12)));
          bottomTop = 14;
        } else {
          barWidth = pillWidth;
          barLeft = pillLeft;
          const atBottom = pillRect.bottom >= vh * 0.78;
          bottomTop = atBottom
            ? Math.round(Math.min(pillRect.bottom + 6, vh - 42))
            : Math.round(Math.max(60, vh - 44));
        }
        applyBottomRestStyle({
          left: barLeft,
          top: bottomTop,
          width: barWidth,
          zIndex: baseZ,
          opacity: 1,
          pointerEvents: "auto",
          withTransition: hasInitialAnchor,
        });
        lastStableRect = { left: barLeft, top: bottomTop, width: barWidth };
        persistDockState(lastStableRect, isHomeMode);
      }

      if (!hasInitialAnchor) {
        requestAnimationFrame(() => {
          hasInitialAnchor = true;
        });
      }
      syncChatBottomClearance();
    } else {
      restorePaddedContainer();
      restoreChatClearance();
      const homeUrl = isHomePage(document, null);
      const modeFlipped = hasInitialAnchor && homeUrl !== lastIsHomeMode;
      lastIsHomeMode = homeUrl;
      const centerX = estimateMainCenterX(document, vw);

      if (homeUrl) {
        const drawerWidth = Math.round(Math.min(680, vw - 28));
        const drawerLeft = Math.round(Math.max(12, Math.min(centerX - drawerWidth / 2, vw - drawerWidth - 12)));
        topHost.style.cssText =
          `position:fixed;left:${drawerLeft}px;top:60px;width:${drawerWidth}px;z-index:${topZ};pointer-events:none;`;
        topRoot.style.setProperty("--gb-top-max-h", `${Math.max(200, Math.min(480, vh - 82))}px`);
      } else {
        const barWidth = Math.round(Math.min(720, vw - 28));
        const barLeft = Math.round(Math.max(12, Math.min(centerX - barWidth / 2, vw - barWidth - 12)));
        topHost.style.cssText =
          `position:fixed;left:${barLeft}px;bottom:58px;width:${barWidth}px;z-index:${topZ};pointer-events:none;`;
        topRoot.style.setProperty("--gb-top-max-h", "468px");
      }

      if (!handoffChecked && !hasInitialAnchor && homeUrl) {
        handoffChecked = true;
        const handoff = consumeDockHandoff(true);
        if (handoff) {
          lastStableRect = { left: handoff.left, top: handoff.top, width: handoff.width };
          hasInitialAnchor = true;
          startIslandShuttle(true);
          return;
        }
      }

      if (modeFlipped) {
        startIslandShuttle(homeUrl);
      } else if (!shuttleState.active) {
        const barEl = bottomRoot.querySelector(".gb-bar");
        if (barEl && barEl.getAttribute("data-island") !== String(homeUrl)) {
          renderBottom(true);
        }
        if (homeUrl) {
          // 首页刚刷新且输入胶囊尚未挂载时：直接一步就位顶部灵动岛，彻底消除闪底再跳上
          const barWidth = measureIslandWidth(Math.min(680, vw - 28));
          const barLeft = Math.round(Math.max(12, Math.min(centerX - barWidth / 2, vw - barWidth - 12)));
          applyBottomRestStyle({
            left: barLeft,
            top: 14,
            width: barWidth,
            zIndex: baseZ,
            opacity: 1,
            pointerEvents: "auto",
            withTransition: hasInitialAnchor,
          });
          lastStableRect = { left: barLeft, top: 14, width: barWidth };
          persistDockState(lastStableRect, true);
          if (!hasInitialAnchor) {
            requestAnimationFrame(() => {
              hasInitialAnchor = true;
            });
          }
        } else {
          // 旧对话页刷新初始几十毫秒：先隐身等输入框落位，避免首帧底部乱闪
          const barWidth = Math.round(Math.min(720, vw - 28));
          const barLeft = Math.round(Math.max(12, Math.min(centerX - barWidth / 2, vw - barWidth - 12)));
          const bottomTop = Math.round(Math.max(60, vh - 46));
          applyBottomRestStyle({
            left: barLeft,
            top: bottomTop,
            width: barWidth,
            zIndex: baseZ,
            opacity: hasInitialAnchor ? 1 : 0,
            pointerEvents: hasInitialAnchor ? "auto" : "none",
            withTransition: hasInitialAnchor,
          });
          if (hasInitialAnchor) {
            lastStableRect = { left: barLeft, top: bottomTop, width: barWidth };
            persistDockState(lastStableRect, false);
          }
        }
      }
    }
  }

  function scheduleTrack(durationMs = 320, rescanFirst = false) {
    if (rescanFirst) syncAnchors(true);
    const endAt = performance.now() + durationMs;
    if (endAt > trackUntil) trackUntil = endAt;
    if (trackRaf) return;
    const tick = () => {
      syncAnchors(false);
      if (performance.now() < trackUntil) {
        trackRaf = requestAnimationFrame(tick);
      } else {
        trackRaf = 0;
      }
    };
    trackRaf = requestAnimationFrame(tick);
  }

  function syncPolicySelection(forceReset = false) {
    const dash = state.dashboard;
    if (!dash) return;
    if (dash.connections.length === 0) {
      state.selectedConnectionId = dash.enforcement === "active" ? "" : "preview";
    } else if (!dash.connections.some((c) => c.id === state.selectedConnectionId)) {
      state.selectedConnectionId = dash.connections[0].id;
    }
    if (dash.projects.length === 0) {
      state.selectedProjectId = "";
      state.policyDraft = null;
      state.policyBaseline = null;
      state.policyRevision = 0;
      state.policyDirty = false;
      return;
    }
    if (!dash.projects.some((p) => p.id === state.selectedProjectId)) {
      const def = dash.projects.find((p) => p.isDefault) ?? dash.projects[0];
      state.selectedProjectId = def.id;
    }
    const project = dash.projects.find((p) => p.id === state.selectedProjectId);
    const installedPlugins = Array.isArray(dash.plugins) ? dash.plugins : [];
    const matched = dash.policies.find(
      (entry) =>
        entry.projectId === state.selectedProjectId &&
        entry.policy?.connectionId === state.selectedConnectionId
    );
    const withCommand = supportsCommandPolicy(dash, matched?.policy);
    const serverPolicy = normalizePolicy(
      matched?.policy,
      state.selectedConnectionId,
      project,
      installedPlugins,
      withCommand
    );
    const serverRevision = matched?.revision ?? 0;
    if (forceReset || !state.policyDirty || !state.policyDraft) {
      state.policyBaseline = JSON.stringify(serverPolicy);
      state.policyDraft = JSON.parse(state.policyBaseline);
      state.policyRevision = serverRevision;
      state.policyDirty = false;
      if (state.policySaveState === "error") {
        state.policySaveState = "idle";
        state.policySaveMessage = "";
        state.policySaveCode = null;
      }
    }
  }

  function activeApprovals() {
    return state.approvals.filter((a) => a.status === "pending" || a.status === "running");
  }

  async function submitDecision(item, decision) {
    if (!item || state.decidingIds.has(item.id)) return;
    state.allowMenuItemId = null;
    state.decidingIds.add(item.id);
    renderTop();
    try {
      const updated = await transport.decideApproval(item.id, decision);
      const idx = state.approvals.findIndex((x) => x.id === item.id);
      if (idx >= 0 && updated) state.approvals[idx] = updated;

      await refreshAll(decision === "allow_all" || decision === "allow_similar", true);
      ensureRunningPoll();
    } catch (error) {
      if (error?.code === "already_decided" || error?.code === "revision_conflict") {
        showToast(error?.message || "状态已更新，正在刷新", "error");
        await refreshAll(false, true);
      } else {
        showToast(error?.message || "操作失败", "error");
      }
    } finally {
      state.decidingIds.delete(item.id);
      renderAll();
    }
  }

  async function submitStopCall(callId) {
    if (!callId || state.stoppingCallIds.has(callId) || typeof transport.stopCall !== "function") return;
    state.stoppingCallIds.add(callId);
    renderAll();
    try {
      await transport.stopCall(callId);
      showToast("已在本机停止正在运行的命令");
      await refreshAll(false, true);
    } catch (error) {
      if (error?.code === "not_found" || error?.code === "already_finished") {
        await refreshAll(false, true);
      } else {
        showToast(error?.message || "停止命令失败", "error");
      }
    } finally {
      state.stoppingCallIds.delete(callId);
      renderAll();
    }
  }

  async function savePolicyObject(policyObj, successLabel) {
    if (!policyObj || !state.selectedProjectId) return false;
    state.policySaveState = "saving";
    state.policySaveMessage = "";
    state.policySaveCode = null;
    renderAll();
    try {
      const saved = await transport.saveProjectPolicy(
        state.selectedProjectId,
        policyObj,
        state.policyRevision
      );
      state.policyRevision = saved?.revision ?? state.policyRevision + 1;
      state.policyBaseline = JSON.stringify(saved?.policy ?? policyObj);
      state.policyDraft = JSON.parse(state.policyBaseline);
      state.policyDirty = false;
      state.policySaveState = "saved";
      await refreshAll(true, true);
      state.policySaveState = "saved";
      return true;
    } catch (error) {
      state.policySaveState = "error";
      state.policySaveCode = error?.code ?? null;
      state.policySaveMessage =
        error?.code === "revision_conflict"
          ? "权限已被更新，请刷新后再试。"
          : `保存失败：${error?.message || "未知错误"}`;
      showToast(state.policySaveMessage, "error");
      return false;
    } finally {
      renderAll();
    }
  }

  async function applyApproveMode() {
    const dash = state.dashboard;
    if (!dash || !state.selectedProjectId) return;
    const project = dash.projects.find((p) => p.id === state.selectedProjectId);
    const installedPlugins = Array.isArray(dash.plugins) ? dash.plugins : [];
    const withCommand = supportsCommandPolicy(dash, state.policyDraft);
    const nextPolicy = buildPresetPolicy("approve", state.selectedConnectionId, project, installedPlugins, withCommand);
    state.policyDraft = nextPolicy;
    state.policyDirty = JSON.stringify(nextPolicy) !== state.policyBaseline;
    if (dash.enforcement !== "active") {
      setSkipWebConsent(false);
      renderAll();
      return;
    }
    const ok = await savePolicyObject(nextPolicy, "已切回「审批」模式");
    if (ok) {
      setSkipWebConsent(false);
      renderAll();
    }
  }

  async function executeRiskConfirm() {
    const req = state.riskConfirm;
    if (!req || !req.checked) return;
    state.riskConfirm = null;

    if (req.kind === "skip_web") {
      setSkipWebConsent(true);
      renderAll();
      return;
    }

    if (req.kind === "auto_all") {
      const dash = state.dashboard;
      if (!dash || !state.selectedProjectId) return;
      const project = dash.projects.find((p) => p.id === state.selectedProjectId);
      const installedPlugins = Array.isArray(dash.plugins) ? dash.plugins : [];
      const withCommand = supportsCommandPolicy(dash, state.policyDraft);
      const nextPolicy = buildPresetPolicy("auto", state.selectedConnectionId, project, installedPlugins, withCommand);
      state.policyDraft = nextPolicy;
      state.policyDirty = JSON.stringify(nextPolicy) !== state.policyBaseline;
      if (dash.enforcement !== "active") {
        // 预览态同步开启自动跳过网页自带小卡片
        setSkipWebConsent(true);
        renderAll();
        return;
      }
      const ok = await savePolicyObject(nextPolicy);
      if (ok) {
        // 完全放开保存成功后同步开启自动跳过网页自带小卡片
        setSkipWebConsent(true);
        renderAll();
      }
    }
  }

  function renderDiffBlock(diffText) {
    const pre = el("pre", { class: "gb-diff-pre", tabindex: "0" });
    for (const line of diffText.split("\n")) {
      let kind = "ctx";
      if (line.startsWith("@@")) kind = "hunk";
      else if (line.startsWith("+") && !line.startsWith("+++")) kind = "add";
      else if (line.startsWith("-") && !line.startsWith("---")) kind = "del";
      pre.append(el("span", { class: "gb-diff-line", "data-kind": kind, text: line }));
    }
    return el("div", { class: "gb-diff-box" }, [pre]);
  }

  function renderApprovalCard() {
    const queue = activeApprovals();
    if (queue.length === 0 || state.cardMinimized) {
      state.lastAnimatedApprovalId = null;
      return null;
    }
    if (state.approvalIndex >= queue.length) state.approvalIndex = 0;
    const item = queue[state.approvalIndex];
    const busy = state.decidingIds.has(item.id);
    const highRisk = isHighRiskItem(item);
    const actionTitle = formatAction(item.action, item.actionLabel);
    const shouldAnimateEnter = state.lastAnimatedApprovalId !== item.id;
    state.lastAnimatedApprovalId = item.id;

    // 墙钟同步负 animation-delay，确保定时刷新重绘时钴蓝旋转光晕丝滑连续不跳帧
    const durMs = item.status === "running" ? 3400 : 5600;
    const delayStr = `-${((performance.now() % durMs) / 1000).toFixed(3)}s`;
    const haloOrbit = el("div", { class: "gb-approval-orbit" });
    haloOrbit.style.animationDelay = delayStr;
    const ringOrbit = el("div", { class: "gb-approval-orbit" });
    ringOrbit.style.animationDelay = delayStr;

    const inner = el("div", { class: "gb-approval-body" });
    const card = el(
      "section",
      {
        class: "gb-approval",
        "data-risk": highRisk ? "high" : "normal",
        "data-status": item.status,
        "data-animate": String(shouldAnimateEnter),
        role: "region",
        "aria-label": `待审批：${actionTitle}`,
      },
      [
        el("div", { class: "gb-approval-halo", "aria-hidden": "true" }, [haloOrbit]),
        el("div", { class: "gb-approval-ring", "aria-hidden": "true" }, [ringOrbit]),
        inner,
      ]
    );

    const headRight = el("div", { class: "gb-apr-right" });
    const remainSec = Math.ceil((Date.parse(item.expiresAt) - Date.now()) / 1000);
    if (item.status === "pending" && Number.isFinite(remainSec) && remainSec <= 60) {
      headRight.append(
        el("span", {
          class: "gb-chip",
          "data-tone": "warn",
          "data-countdown-for": item.id,
          "data-expires-at": item.expiresAt,
          text: formatRemaining(item.expiresAt),
        })
      );
    }

    if (queue.length > 1) {
      const prevBtn = el("button", { type: "button", class: "gb-mini-btn", title: "上一条", "aria-label": "上一条" }, [
        svgIcon("chevLeft", 13),
      ]);
      prevBtn.addEventListener("click", () => {
        state.approvalIndex = (state.approvalIndex - 1 + queue.length) % queue.length;
        renderTop();
      });
      const nextBtn = el("button", { type: "button", class: "gb-mini-btn", title: "下一条", "aria-label": "下一条" }, [
        svgIcon("chevRight", 13),
      ]);
      nextBtn.addEventListener("click", () => {
        state.approvalIndex = (state.approvalIndex + 1) % queue.length;
        renderTop();
      });
      headRight.append(
        el("div", { class: "gb-pager" }, [
          prevBtn,
          el("span", { class: "gb-pager-num", text: `${state.approvalIndex + 1}/${queue.length}` }),
          nextBtn,
        ])
      );
    }

    const collapseBtn = el("button", { type: "button", class: "gb-mini-btn", title: "收起", "aria-label": "收起" }, [
      svgIcon("minus", 14),
    ]);
    collapseBtn.addEventListener("click", () => {
      state.cardMinimized = true;
      renderAll();
    });
    headRight.append(collapseBtn);

    const isRunning = item.status === "running";
    inner.append(
      el("div", { class: "gb-apr-head" }, [
        el("div", { class: "gb-apr-title-wrap" }, [
          el("span", { class: "gb-icon-badge", "data-tone": highRisk ? "danger" : "cobalt" }, [
            svgIcon(actionIconName(item.action), 13),
          ]),
          el("h3", {
            class: "gb-apr-title",
            text: isRunning ? `正在执行 ${actionTitle}` : `是否允许 ${actionTitle}？`,
          }),
        ]),
        headRight,
      ])
    );

    const cmdBox = el("div", { class: "gb-cmd-box" });
    if (typeof item.command === "string" && item.command.trim()) {
      cmdBox.append(
        el("div", { class: "gb-cmd-code" }, [
          el("span", { class: "gb-cmd-prompt", text: "$", "aria-hidden": "true" }),
          el("span", { text: item.command }),
        ])
      );
      if (item.cwd) {
        cmdBox.append(el("div", { class: "gb-cmd-cwd", text: `目录：${item.cwd}` }));
      }
    } else {
      const targetLine = Array.isArray(item.targets) && item.targets.length > 0 ? item.targets.join("  ·  ") : item.action;
      cmdBox.append(el("div", { class: "gb-cmd-path", text: targetLine }));
    }
    if (item.impact) cmdBox.append(el("p", { class: "gb-cmd-impact", text: item.impact }));
    inner.append(cmdBox);

    const diffOpen = Boolean(item.diff) && state.diffExpandedIds.has(item.id);
    if (diffOpen) inner.append(renderDiffBlock(item.diff));

    const leftFoot = el("div", { class: "gb-apr-left" });
    if (item.diff) {
      const stat = summarizeDiff(item.diff);
      const chev = svgIcon("chevRight", 12, "gb-chev");
      chev.setAttribute("data-open", String(diffOpen));
      const diffBtn = el(
        "button",
        {
          type: "button",
          class: "gb-link-btn",
          "aria-expanded": String(diffOpen),
        },
        [
          el("span", { text: diffOpen ? "收起改动" : `查看改动 (+${stat.add}/-${stat.del})` }),
          chev,
        ]
      );
      diffBtn.addEventListener("click", () => {
        if (diffOpen) state.diffExpandedIds.delete(item.id);
        else state.diffExpandedIds.add(item.id);
        renderTop();
      });
      leftFoot.append(diffBtn);
    }

    if (isRunning) {
      const stoppableActive = (state.dashboard?.activeCalls ?? []).find((c) => c?.stoppable && c.approvalId === item.id);
      const runningControls = [
        el("div", { class: "gb-running-inline", role: "status", "aria-live": "polite" }, [
          el("span", { class: "gb-spinner", "aria-hidden": "true" }),
          el("span", { text: "执行中" }),
        ]),
      ];
      if (stoppableActive && typeof transport.stopCall === "function") {
        const stopping = state.stoppingCallIds.has(stoppableActive.id);
        const stopBtn = el(
          "button",
          {
            type: "button",
            class: "gb-btn-danger",
            disabled: stopping,
            title: "直接在本机终止当前正在执行的命令",
            text: stopping ? "停止中…" : "停止",
          }
        );
        stopBtn.addEventListener("click", () => submitStopCall(stoppableActive.id));
        runningControls.push(stopBtn);
      }
      inner.append(
        el("div", { class: "gb-apr-foot" }, [
          leftFoot,
          el("div", { class: "gb-apr-actions" }, runningControls),
        ])
      );
      return card;
    }

    const allowOnceBtn = el("button", {
      type: "button",
      class: "gb-btn-primary",
      disabled: busy,
      text: busy ? "处理中…" : "允许一次",
    });
    allowOnceBtn.addEventListener("click", () => submitDecision(item, "allow_once"));

    const rawAllowOpts = Array.isArray(item.allowOptions)
      ? item.allowOptions.filter((o) => o && typeof o.decision === "string" && typeof o.label === "string")
      : [];

    let allowMultiControl;
    if (rawAllowOpts.length >= 2) {
      const savedChoice = state.allowChoiceById.get(item.id);
      const selectedOpt = rawAllowOpts.find((o) => o.decision === savedChoice) || rawAllowOpts[0];
      const menuOpen = state.allowMenuItemId === item.id;

      const splitMain = el("button", {
        type: "button",
        class: "gb-split-main",
        disabled: busy,
        title: selectedOpt.hint || selectedOpt.label,
        "data-decision": selectedOpt.decision,
        text: selectedOpt.label,
      });
      splitMain.addEventListener("click", () => submitDecision(item, selectedOpt.decision));

      const splitCaret = el(
        "button",
        {
          type: "button",
          class: "gb-split-caret",
          disabled: busy,
          title: "切换放行范围（同类命令 / 所有命令）",
          "aria-label": "切换放行范围",
          "aria-haspopup": "menu",
          "aria-expanded": String(menuOpen),
        },
        [svgIcon("chevRight", 11)]
      );
      splitCaret.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.allowMenuItemId = menuOpen ? null : item.id;
        renderTop();
      });

      const splitWrap = el("div", { class: "gb-split-wrap" }, [
        el("div", { class: "gb-split-btn" }, [splitMain, splitCaret]),
      ]);

      if (menuOpen) {
        const menu = el("div", { class: "gb-split-menu", role: "menu", "aria-label": "放行范围" });
        for (const opt of rawAllowOpts) {
          const picked = opt.decision === selectedOpt.decision;
          const optBtn = el(
            "button",
            {
              type: "button",
              class: "gb-split-opt",
              role: "menuitemradio",
              "aria-checked": String(picked),
              "data-decision": opt.decision,
            },
            [
              el("span", { class: "gb-split-opt-body" }, [
                el("span", { class: "gb-split-opt-title", text: opt.label }),
                opt.hint ? el("span", { class: "gb-split-opt-hint", text: opt.hint }) : null,
              ]),
              picked ? el("span", { class: "gb-split-check", text: "✓", "aria-hidden": "true" }) : null,
            ]
          );
          optBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            state.allowChoiceById.set(item.id, opt.decision);
            state.allowMenuItemId = null;
            renderTop();
          });
          menu.append(optBtn);
        }
        splitWrap.append(menu);
      }
      allowMultiControl = splitWrap;
    } else if (rawAllowOpts.length === 1) {
      const onlyOpt = rawAllowOpts[0];
      allowMultiControl = el("button", {
        type: "button",
        class: "gb-btn-tonal",
        disabled: busy,
        title: onlyOpt.hint || onlyOpt.label,
        text: onlyOpt.label,
      });
      allowMultiControl.addEventListener("click", () => submitDecision(item, onlyOpt.decision));
    } else {
      allowMultiControl = el("button", {
        type: "button",
        class: "gb-btn-tonal",
        disabled: busy,
        title: "批准本次，并将该项目同类操作设为自动允许（高危项仍需单独确认）",
        text: "允许全部",
      });
      allowMultiControl.addEventListener("click", () => submitDecision(item, "allow_all"));
    }

    const denyBtn = el("button", {
      type: "button",
      class: "gb-btn-danger",
      disabled: busy,
      text: "拒绝",
    });
    denyBtn.addEventListener("click", () => submitDecision(item, "deny"));

    inner.append(
      el("div", { class: "gb-apr-foot" }, [
        leftFoot,
        el("div", { class: "gb-apr-actions" }, [allowOnceBtn, allowMultiControl, denyBtn]),
      ])
    );

    return card;
  }

  function renderTri(value, disabled, onPick) {
    const grp = el("div", { class: "gb-tri", role: "radiogroup" });
    for (const o of TRI_OPTIONS) {
      const b = el("button", {
        type: "button",
        class: "gb-tri-btn",
        role: "radio",
        "aria-checked": String(value === o.value),
        "data-v": o.value,
        disabled,
        text: o.label,
      });
      b.addEventListener("click", () => {
        if (!disabled && value !== o.value) onPick(o.value);
      });
      grp.append(b);
    }
    return grp;
  }

  function renderRiskConfirmBox() {
    const req = state.riskConfirm;
    const isLocalAll = req.kind === "auto_all";
    const box = el("div", { class: "gb-risk-confirm", role: "alertdialog", "aria-label": "高风险确认" });
    box.append(
      el("div", { class: "gb-risk-head" }, [
        el("span", { class: "gb-icon-badge", "data-tone": "danger" }, [svgIcon("alert", 14)]),
        el("h4", {
          class: "gb-risk-title",
          text: isLocalAll ? "确认开启「完全放开」？" : "确认开启「自动跳过网页自带确认卡」？",
        }),
      ]),
      el("p", {
        class: "gb-risk-msg",
        text: isLocalAll ? RISK_PROMPT_LOCAL : RISK_PROMPT_CLOUD,
      })
    );

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(req.checked);

    const checkLabel = el(
      "label",
      { class: "gb-risk-check", "data-checked": String(Boolean(req.checked)) },
      [checkbox, el("span", { text: RISK_CHECK_TEXT })]
    );

    const cancelBtn = el("button", { type: "button", class: "gb-btn-ghost", text: "取消" });
    cancelBtn.addEventListener("click", () => {
      state.riskConfirm = null;
      renderTop();
    });

    const confirmBtn = el("button", {
      type: "button",
      class: "gb-btn-danger-solid",
      disabled: !req.checked,
      text: "确认",
    });
    confirmBtn.addEventListener("click", () => executeRiskConfirm());

    checkbox.addEventListener("change", () => {
      req.checked = checkbox.checked;
      checkLabel.setAttribute("data-checked", String(req.checked));
      confirmBtn.disabled = !req.checked;
    });

    box.append(checkLabel, el("div", { class: "gb-risk-foot" }, [cancelBtn, confirmBtn]));
    return box;
  }

  function renderWorkspaceAddBox() {
    const formState = state.workspaceAddForm;
    const win = isWindowsPlatform();
    const form = el("form", {
      class: "gb-ws-box",
      role: "dialog",
      "aria-label": "添加工作区",
      novalidate: "novalidate",
    });

    form.append(
      el("div", { class: "gb-ws-head" }, [
        el("div", { class: "gb-ws-head-main" }, [
          el("span", { class: "gb-icon-badge", "data-tone": "cobalt" }, [svgIcon("folder", 14)]),
          el("h4", { class: "gb-ws-title", text: "添加工作区" }),
        ]),
      ]),
      el("p", {
        class: "gb-ws-hint",
        text: "登记本机已有目录后即可在灵动岛切换和配置权限；新工作区默认不自动授予新权限。",
      })
    );

    const pathInput = document.createElement("input");
    pathInput.type = "text";
    pathInput.className = "gb-ws-input";
    pathInput.name = "workspace-path";
    pathInput.setAttribute("data-field", "workspace-path");
    pathInput.setAttribute("autocomplete", "off");
    pathInput.setAttribute("spellcheck", "false");
    pathInput.placeholder = sampleProjectPath(win);
    pathInput.value = formState.path || "";
    pathInput.disabled = Boolean(formState.submitting);

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "gb-ws-input";
    nameInput.name = "workspace-name";
    nameInput.setAttribute("data-field", "workspace-name");
    nameInput.setAttribute("autocomplete", "off");
    nameInput.setAttribute("spellcheck", "false");
    nameInput.placeholder = "留空按目录名自动命名";
    nameInput.value = formState.name || "";
    nameInput.disabled = Boolean(formState.submitting);

    const defCheckbox = document.createElement("input");
    defCheckbox.type = "checkbox";
    defCheckbox.setAttribute("data-field", "workspace-default");
    defCheckbox.checked = Boolean(formState.makeDefault);
    defCheckbox.disabled = Boolean(formState.submitting);

    const defLabel = el(
      "label",
      { class: "gb-ws-check", "data-checked": String(Boolean(formState.makeDefault)) },
      [defCheckbox, el("span", { text: "设为默认工作区（若同目录已存在则切换为默认）" })]
    );

    const cancelBtn = el("button", {
      type: "button",
      class: "gb-btn-ghost",
      disabled: Boolean(formState.submitting),
      text: "取消",
    });
    cancelBtn.addEventListener("click", () => {
      if (state.workspaceAddForm?.submitting) return;
      state.workspaceAddForm = null;
      renderAll();
    });

    const submitBtn = el("button", {
      type: "submit",
      class: "gb-btn-primary",
      "data-action": "submit-workspace-add",
      disabled: Boolean(formState.submitting) || !String(formState.path || "").trim(),
      text: formState.submitting ? "添加中…" : "添加工作区",
    });

    const handleFieldKeyDown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        if (!state.workspaceAddForm?.submitting) {
          state.workspaceAddForm = null;
          renderAll();
        }
      } else if (ev.key === "Enter" && !ev.isComposing) {
        ev.stopPropagation();
      }
    };

    pathInput.addEventListener("input", () => {
      formState.path = pathInput.value;
      submitBtn.disabled = Boolean(formState.submitting) || !String(formState.path || "").trim();
    });
    pathInput.addEventListener("keydown", handleFieldKeyDown);

    nameInput.addEventListener("input", () => {
      formState.name = nameInput.value;
    });
    nameInput.addEventListener("keydown", handleFieldKeyDown);

    defCheckbox.addEventListener("change", () => {
      formState.makeDefault = defCheckbox.checked;
      defLabel.setAttribute("data-checked", String(formState.makeDefault));
    });

    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      submitWorkspaceAdd();
    });

    form.append(
      el("label", { class: "gb-ws-field" }, [
        el("span", { class: "gb-ws-label", text: "本机目录绝对路径 *" }),
        pathInput,
      ]),
      el("label", { class: "gb-ws-field" }, [
        el("span", { class: "gb-ws-label", text: "工作区名称（可选）" }),
        nameInput,
      ]),
      defLabel
    );

    if (formState.error) {
      form.append(el("div", { class: "gb-ws-error", role: "alert", text: formState.error }));
    }

    form.append(el("div", { class: "gb-ws-foot" }, [cancelBtn, submitBtn]));
    return form;
  }

  function renderSetupGuideContent() {
    const dash = state.dashboard;
    const svcReady = !state.transportError && dash?.service?.state === "ready";
    const needsPair = svcReady && dash?.enforcement === "active" && (dash?.connections?.length ?? 0) === 0;
    const isOfflineOnly = !state.transportError && !svcReady;
    const isChromium = transport.browserKind === "chromium";
    const extId = transport.extensionId || "";
    const win = isWindowsPlatform();
    const step1Cmd = formatInstallCommand({ isWindows: win, extId: isChromium ? extId : "" });
    const sampleProj = sampleProjectPath(win);

    let steps;
    let introText;
    let statusHint;

    if (needsPair) {
      const origin = dash?.service?.origin || "";
      const hasPublicOrigin = /^https:\/\//i.test(origin);
      introText = hasPublicOrigin
        ? "本机服务已在线，还差最后一步：将 MCP 地址填入 Gemini 网页并在终端确认配对即可生效。"
        : "本机服务当前以纯本地模式运行（未配置公网 HTTPS 地址，OAuth 授权元数据仍指向本机）。请先停掉当前 serve 进程，再二选一用公网地址重启后再到 Gemini 网页贴入 /mcp 链接。";
      statusHint = hasPublicOrigin
        ? "状态：本机服务在线，等待首次连接配对"
        : "状态：纯本地服务在线（需配置公网 HTTPS 地址才能配对）";
      steps = hasPublicOrigin
        ? [
            {
              num: "1",
              title: "复制本机 MCP 地址并粘贴到 Gemini 网页的 MCP 连接设置",
              cmd: `${origin.replace(/\/$/, "")}/mcp`,
            },
            {
              num: "2",
              title: "按浏览器提示在终端确认配对码，完成后点下方重新检测",
              cmd: "gemini-bridge approve <浏览器显示的配对码>",
            },
          ]
        : [
            {
              num: "1",
              title: "方式 A（推荐免费隧道）：先停掉当前 serve，再启动隧道获取公网 /mcp",
              cmd: "gemini-bridge tunnel",
            },
            {
              num: "2",
              title: "方式 B（自带 HTTPS 反代）：先停掉当前 serve，指定公网域名重启后再填 /mcp",
              cmd: "gemini-bridge serve --origin https://<你的公网域名>",
            },
            {
              num: "3",
              title: "按浏览器提示在终端确认配对码，完成后点下方重新检测",
              cmd: "gemini-bridge approve <浏览器显示的配对码>",
            },
          ];
    } else if (isOfflineOnly) {
      introText =
        "浏览器已识别本机通信助手，但本机服务尚未运行。在终端启动后点击下方「重新检测」即可开始使用。";
      statusHint = "状态：本机服务未响应";
      steps = [
        { num: "1", title: "一键启动本机服务与免费 HTTPS 隧道（推荐）", cmd: "gemini-bridge tunnel" },
        { num: "2", title: "或仅启动纯本机服务（自带 HTTPS 反代时使用）", cmd: "gemini-bridge serve" },
      ];
    } else {
      introText =
        "浏览器插件已就绪！按下面 3 步在电脑终端装好本机服务，即可在 Gemini 网页内实时审批与管控项目权限。";
      statusHint = state.transportError || "状态：未检测到本机助手";
      steps = [
        { num: "1", title: "安装本机服务并注册当前浏览器通信助手", cmd: step1Cmd },
        { num: "2", title: "登记允许 Gemini 访问的项目目录", cmd: `gemini-bridge add ${sampleProj}` },
        { num: "3", title: "同时启动本机服务与免费 HTTPS 隧道，贴入 Gemini", cmd: "gemini-bridge tunnel" },
      ];
    }

    const wrap = el("div", { class: "gb-setup" }, [
      el("p", {
        class: "gb-setup-intro",
        text: introText,
      }),
    ]);

    const list = el("div", { class: "gb-setup-list" });
    for (const s of steps) {
      const copyBtn = el("button", { type: "button", class: "gb-copy-btn", text: "复制" });
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(s.cmd);
          copyBtn.textContent = "已复制";
          setTimeout(() => {
            copyBtn.textContent = "复制";
          }, 1600);
        } catch {
          showToast("请手动选中复制命令", "error");
        }
      });
      list.append(
        el("div", { class: "gb-setup-step" }, [
          el("div", { class: "gb-setup-head" }, [
            el("span", { class: "gb-setup-num", text: s.num }),
            el("span", { class: "gb-setup-title", text: s.title }),
          ]),
          el("div", { class: "gb-setup-cmd-row" }, [
            el("code", { class: "gb-setup-cmd", text: s.cmd }),
            copyBtn,
          ]),
        ])
      );
    }
    wrap.append(list);

    const retryBtn = el("button", {
      type: "button",
      class: "gb-btn-primary",
      disabled: state.loading,
      text: state.loading ? "检测中…" : "重新检测连接",
    });
    retryBtn.addEventListener("click", () => refreshAll(true, false));

    wrap.append(
      el("div", { class: "gb-setup-foot" }, [
        el("span", {
          style: "font-size:11.5px;color:var(--ink-muted);",
          text: statusHint,
        }),
        retryBtn,
      ])
    );
    return wrap;
  }

  function renderDrawer() {
    if (!state.drawerTab) return null;
    const svcReady = !state.transportError && state.dashboard?.service?.state === "ready";
    const needsPair =
      svcReady &&
      state.dashboard?.enforcement === "active" &&
      (state.dashboard?.connections?.length ?? 0) === 0;
    // 若原先打开着安装/配对引导抽屉，重新检测后已在线且已配对，则自动无缝切到权限设置
    if (state.drawerTab === "setup" && svcReady && !needsPair) {
      state.drawerTab = "settings";
    }
    const isSetup = state.drawerTab === "setup";
    const isSettings = state.drawerTab === "settings";
    const drawerTitle = isSetup ? (needsPair ? "配对 Gemini 网页" : "连接本机服务") : isSettings ? "权限设置" : "最近记录";
    const drawer = el("section", {
      class: "gb-drawer",
      role: "dialog",
      "aria-label": drawerTitle,
    });

    const dash = state.dashboard;
    const titleWrap = el("div", { class: "gb-drawer-title" }, [
      svgIcon(isSetup ? "terminal" : isSettings ? "sliders" : "clock", 14),
      el("span", { text: drawerTitle }),
    ]);

    const allowWorkspaceAdd = canAddWorkspace(dash);
    const hasInteractiveProjectMenu = Boolean(
      isSettings &&
        dash &&
        dash.service?.state === "ready" &&
        (dash.projects.length > 1 || (dash.projects.length === 1 && allowWorkspaceAdd))
    );

    if (hasInteractiveProjectMenu) {
      const chev = svgIcon("chevRight", 11, "gb-chev");
      chev.setAttribute("data-open", String(state.projectMenuOpen));
      const trigger = el(
        "button",
        {
          type: "button",
          class: "gb-proj-trigger",
          "aria-haspopup": "listbox",
          "aria-expanded": String(state.projectMenuOpen),
          "aria-label": allowWorkspaceAdd ? "切换或添加工作区" : "切换项目",
        },
        [el("span", { text: state.selectedProjectId || dash.projects[0]?.id || "" }), chev]
      );
      trigger.addEventListener("click", () => {
        state.projectMenuOpen = !state.projectMenuOpen;
        renderTop();
      });

      const wrap = el("div", { class: "gb-select-wrap" }, [trigger]);
      if (state.projectMenuOpen) {
        const menu = el("div", { class: "gb-proj-menu", role: "listbox", "aria-label": "选择工作区" });
        for (const p of dash.projects) {
          const selected = p.id === state.selectedProjectId;
          const item = el(
            "button",
            {
              type: "button",
              class: "gb-proj-item",
              role: "option",
              "aria-selected": String(selected),
              title: p.path || p.id,
            },
            [
              el("span", { class: "gb-proj-item-main" }, [
                el("span", { class: "gb-proj-item-name", text: p.id }),
                p.isDefault ? el("span", { class: "gb-proj-default", text: "默认" }) : null,
              ]),
              selected ? el("span", { class: "gb-chip-dot" }) : null,
            ]
          );
          item.addEventListener("click", () => {
            state.selectedProjectId = p.id;
            state.projectMenuOpen = false;
            state.riskConfirm = null;
            state.workspaceAddForm = null;
            syncPolicySelection(true);
            renderAll();
          });
          menu.append(item);
        }
        if (allowWorkspaceAdd) {
          menu.append(el("div", { class: "gb-proj-sep", role: "separator" }));
          const addItem = el(
            "button",
            {
              type: "button",
              class: "gb-proj-item gb-proj-add",
              "data-action": "open-workspace-add",
            },
            [el("span", { text: "＋ 添加工作区" })]
          );
          addItem.addEventListener("click", () => openWorkspaceAddForm());
          menu.append(addItem);
        }
        wrap.append(menu);
      }
      titleWrap.append(wrap);
    } else if (isSettings && dash && dash.service?.state === "ready" && dash.projects.length === 0 && allowWorkspaceAdd && !state.workspaceAddForm) {
      const addTrigger = el(
        "button",
        {
          type: "button",
          class: "gb-proj-trigger",
          "data-accent": "cobalt",
          "data-action": "open-workspace-add",
          "aria-label": "添加工作区",
        },
        [el("span", { text: "＋ 添加工作区" })]
      );
      addTrigger.addEventListener("click", () => openWorkspaceAddForm());
      titleWrap.append(addTrigger);
    } else if (isSettings && state.selectedProjectId) {
      titleWrap.append(el("span", { class: "gb-chip", text: state.selectedProjectId }));
    }

    const closeBtn = el("button", { type: "button", class: "gb-mini-btn", title: "关闭 (Esc)", "aria-label": "关闭" }, [
      svgIcon("close", 14),
    ]);
    closeBtn.addEventListener("click", () => {
      closeDrawerWithSmoothIsland();
    });

    drawer.append(el("div", { class: "gb-drawer-head" }, [titleWrap, closeBtn]));
    const body = el("div", { class: "gb-drawer-body" });

    if (isSetup || state.transportError) {
      body.append(renderSetupGuideContent());
    } else if (!dash) {
      body.append(el("div", { class: "gb-empty", text: "读取中…" }));
    } else if (isSettings) {
      const notInstalled = dash.enforcement !== "active";
      if (dash.service?.state !== "ready") {
        body.append(renderSetupGuideContent());
      } else if (state.workspaceAddForm) {
        body.append(renderWorkspaceAddBox());
      } else if (dash.projects.length === 0) {
        if (allowWorkspaceAdd) {
          const addBtn = el(
            "button",
            {
              type: "button",
              class: "gb-btn-primary",
              "data-action": "open-workspace-add",
            },
            [el("span", { text: "＋ 添加工作区" })]
          );
          addBtn.addEventListener("click", () => openWorkspaceAddForm());
          body.append(
            el("div", { class: "gb-empty-box" }, [
              el("div", { class: "gb-empty-title", text: "还没有配置工作区" }),
              el("p", {
                class: "gb-empty-sub",
                text: "添加一个本机已有目录即可开始切换与配置权限；新工作区默认不会自动授予新权限。",
              }),
              addBtn,
            ])
          );
        } else {
          body.append(el("div", { class: "gb-empty", text: `还没有登记项目，请先运行 gemini-bridge add ${sampleProjectPath()}。` }));
        }
      } else if (!notInstalled && dash.connections.length === 0) {
        body.append(renderSetupGuideContent());
      } else if (state.riskConfirm) {
        // 统一的风险勾选确认页（打钩后才可点确认）
        body.append(renderRiskConfirmBox());
      } else {
        const project = dash.projects.find((p) => p.id === state.selectedProjectId) ?? dash.projects[0];
        const installedPlugins = Array.isArray(dash.plugins) ? dash.plugins : [];
        const draft = state.policyDraft;
        const saving = state.policySaveState === "saving";
        const effectivePolicy = state.policyBaseline || draft;
        const summary = describePolicySummary(effectivePolicy, project, installedPlugins);
        const simpleMode = summary.mode;

        // 1. 默认摘要：审批 / 自动放行（完全放开）二选一
        const approveCard = el(
          "button",
          {
            type: "button",
            class: "gb-mode-card",
            role: "radio",
            "aria-checked": String(simpleMode === "approve"),
            disabled: saving,
          },
          [
            el("span", { class: "gb-mode-head" }, [
              el("span", { class: "gb-mode-title" }, [
                el("span", { class: "gb-icon-badge", "data-tone": simpleMode === "approve" ? "cobalt" : "neutral" }, [
                  svgIcon("shield", 13),
                ]),
                "审批",
              ]),
              simpleMode === "approve"
                ? el("span", { class: "gb-chip", "data-tone": "cobalt", text: "已启用" })
                : null,
            ]),
            el("span", {
              class: "gb-mode-desc",
              text: "读取自动放行；修改、任务与高危操作先弹卡片由你确认。",
            }),
          ]
        );
        approveCard.addEventListener("click", () => applyApproveMode());

        const autoCard = el(
          "button",
          {
            type: "button",
            class: "gb-mode-card",
            role: "radio",
            "aria-checked": String(simpleMode === "auto"),
            "data-auto": "true",
            disabled: saving,
          },
          [
            el("span", { class: "gb-mode-head" }, [
              el("span", { class: "gb-mode-title" }, [
                el("span", { class: "gb-icon-badge", "data-tone": simpleMode === "auto" ? "auto" : "neutral" }, [
                  svgIcon("bolt", 13),
                ]),
                "自动放行（完全放开）",
              ]),
              simpleMode === "auto"
                ? el("span", { class: "gb-chip", "data-tone": "auto", text: "已启用" })
                : null,
            ]),
            el("span", {
              class: "gb-mode-desc",
              text: "全部本机权限与网页自带确认卡均自动放行，不再询问。",
            }),
          ]
        );
        autoCard.addEventListener("click", () => {
          if (simpleMode === "auto" && state.skipWebConsent) return;
          state.riskConfirm = { kind: "auto_all", checked: false };
          renderTop();
        });

        body.append(
          el("div", { class: "gb-mode-grid", role: "radiogroup", "aria-label": "权限模式" }, [
            approveCard,
            autoCard,
          ])
        );

        if (simpleMode === "custom") {
          const summaryText = summary.detail
            ? `当前已生效：${summary.label}（${summary.detail}）`
            : `当前已生效：${summary.label}`;
          body.append(
            el("div", {
              class: "gb-custom-summary",
              "data-elevated": String(Boolean(summary.elevated)),
              text: state.policyDirty ? `${summaryText} · 下方有未保存改动` : summaryText,
            })
          );
        }

        // 2. 摘要区开关：允许单独开启/关闭「自动跳过网页自带确认卡」（开启同样弹统一勾选确认框）
        const skipToggle = el("button", {
          type: "button",
          class: "gb-toggle-pill",
          role: "switch",
          "aria-checked": String(state.skipWebConsent),
          "aria-label": "自动跳过网页自带确认卡",
        });
        skipToggle.addEventListener("click", () => {
          if (state.skipWebConsent) {
            setSkipWebConsent(false);
            renderAll();
          } else {
            state.riskConfirm = { kind: "skip_web", checked: false };
            renderTop();
          }
        });

        body.append(
          el("div", { class: "gb-switch-row", "data-on": String(state.skipWebConsent) }, [
            el("div", { class: "gb-switch-left" }, [
              el("span", { class: "gb-icon-badge", "data-tone": state.skipWebConsent ? "cobalt" : "neutral" }, [
                svgIcon("cloud", 13),
              ]),
              el("div", { class: "gb-switch-info" }, [
                el("div", { class: "gb-switch-title", text: "自动跳过网页自带的权限小卡片" }),
                el("div", {
                  class: "gb-switch-sub",
                  text: "开启后自动跳过 Gemini 网页自带的云端确认弹窗",
                }),
              ]),
            ]),
            skipToggle,
          ])
        );

        if (state.policySaveState === "error") {
          const errRow = el(
            "div",
            { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;" },
            [el("span", { style: "font-size:12px;color:var(--danger);", text: state.policySaveMessage })]
          );
          if (state.policySaveCode === "revision_conflict") {
            const reloadBtn = el("button", { type: "button", class: "gb-btn-ghost", text: "刷新最新配置" });
            reloadBtn.addEventListener("click", () => refreshAll(true, false));
            errRow.append(reloadBtn);
          }
          body.append(errRow);
        }

        // 3. 全部细粒度控制默认收起在「更多设置」
        const moreChev = svgIcon("chevRight", 12, "gb-chev");
        moreChev.setAttribute("data-open", String(state.moreSettingsOpen));
        const moreBtn = el(
          "button",
          {
            type: "button",
            class: "gb-more-toggle",
            "aria-expanded": String(state.moreSettingsOpen),
          },
          [
            moreChev,
            el("span", { text: state.moreSettingsOpen ? "收起更多设置" : "更多设置" }),
          ]
        );
        moreBtn.addEventListener("click", () => {
          state.moreSettingsOpen = !state.moreSettingsOpen;
          renderTop();
        });
        body.append(moreBtn);

        if (state.moreSettingsOpen) {
          const adv = el("div", { class: "gb-advanced-wrap" });

          if (dash.connections.length > 1) {
            const connSel = el("select", { class: "gb-select", "aria-label": "连接身份" });
            for (const c of dash.connections) {
              const opt = el("option", { value: c.id, text: c.label || c.id });
              if (c.id === state.selectedConnectionId) opt.selected = true;
              connSel.append(opt);
            }
            connSel.addEventListener("change", () => {
              state.selectedConnectionId = connSel.value;
              syncPolicySelection(true);
              renderAll();
            });
            adv.append(el("div", {}, [el("span", { class: "gb-select-wrap" }, [connSel])]));
          }

          const setField = (k, v) => {
            draft[k] = v;
            state.policyDirty = JSON.stringify(draft) !== state.policyBaseline;
            state.policySaveState = "idle";
            renderTop();
          };
          const setTask = (taskName, v) => {
            draft.tasks = { ...(draft.tasks ?? {}), [taskName]: v };
            state.policyDirty = JSON.stringify(draft) !== state.policyBaseline;
            state.policySaveState = "idle";
            renderTop();
          };
          const setPlugin = (permKey, v) => {
            draft.plugins = { ...(draft.plugins ?? {}), [permKey]: v };
            state.policyDirty = JSON.stringify(draft) !== state.policyBaseline;
            state.policySaveState = "idle";
            renderTop();
          };
          const makeRow = (name, sub, value, onPick, warn = false) =>
            el("div", { class: "gb-prow" }, [
              el("div", { class: "gb-prow-info" }, [
                el("div", { class: "gb-prow-name", text: name }),
                sub ? el("div", { class: warn ? "gb-prow-sub warn" : "gb-prow-sub", text: sub }) : null,
              ]),
              renderTri(value, saving, onPick),
            ]);

          const hasCommandCap = supportsCommandPolicy(dash, draft);
          const removeCmdPrefix = (prefix) => {
            draft.commandAllowPrefixes = sanitizeCommandPrefixes(
              (draft.commandAllowPrefixes ?? []).filter((p) => p !== prefix)
            );
            state.policyDirty = JSON.stringify(draft) !== state.policyBaseline;
            state.policySaveState = "idle";
            renderTop();
          };
          const leftRows = [
            el("h4", { class: "gb-box-title", text: `细分权限与预设任务 · ${project.path}` }),
            makeRow("读取文件", "查看代码与搜索", draft.read, (v) => setField("read", v)),
            makeRow("修改文件", "补丁与写入（不含删除）", draft.write, (v) => setField("write", v)),
          ];
          if (hasCommandCap) {
            leftRows.push(
              makeRow(
                "运行命令行",
                "以当前系统账号权限执行终端命令（可触及项目外路径）",
                draft.command ?? "deny",
                (v) => setField("command", v),
                draft.command === "allow"
              )
            );
            const prefixes = sanitizeCommandPrefixes(draft.commandAllowPrefixes);
            if (prefixes.length > 0 && draft.command === "ask") {
              leftRows.push(
                el("div", { class: "gb-prefix-bar", "aria-label": "已放行的同类命令" }, [
                  el("span", { class: "gb-prefix-label", text: "已放行同类：" }),
                  ...prefixes.map((prefix) => {
                    const delBtn = el("button", {
                      type: "button",
                      class: "gb-prefix-del",
                      disabled: saving,
                      title: `撤销始终允许 ${prefix}`,
                      "aria-label": `撤销始终允许 ${prefix}`,
                      text: "×",
                    });
                    delBtn.addEventListener("click", () => removeCmdPrefix(prefix));
                    return el("span", { class: "gb-prefix-chip" }, [el("span", { text: prefix }), delBtn]);
                  }),
                ])
              );
            }
          }
          for (const t of project.tasks) {
            leftRows.push(makeRow(`任务 · ${t}`, "", draft.tasks?.[t] ?? "deny", (v) => setTask(t, v)));
          }
          const leftBox = el("div", { class: "gb-box" }, leftRows);

          const rightBox = el("div", { class: "gb-box gb-box-danger" }, [
            el("h4", { class: "gb-box-title", text: "高危操作 · 独立管控" }),
            makeRow("删除文件", "移入回收站仍独立授权", draft.delete, (v) => setField("delete", v)),
            makeRow("Git 推送", "向远端推送提交", draft.push, (v) => setField("push", v)),
            makeRow("电源控制", "影响整台电脑", draft.power, (v) => setField("power", v), true),
          ]);

          adv.append(el("div", { class: "gb-perm-cols" }, [leftBox, rightBox]));

          // 仅当后端加载了可选插件（如 Godot 扩展包）时才动态渲染插件权限分组
          if (installedPlugins.length > 0) {
            const pluginBox = el("div", { class: "gb-box" }, [
              el("h4", { class: "gb-box-title", text: `已安装可选插件 · ${installedPlugins.length}` }),
              ...installedPlugins.map((pl) =>
                makeRow(
                  pl.name || pl.id,
                  pl.description || `插件权限组：${pl.permissionKey}`,
                  draft.plugins?.[pl.permissionKey] ?? "deny",
                  (v) => setPlugin(pl.permissionKey, v),
                  pl.risk === "high"
                )
              ),
            ]);
            adv.append(pluginBox);
          }

          const footActions = el("div", { class: "gb-apr-actions" });
          if (state.policyDirty && !saving) {
            const resetBtn = el("button", { type: "button", class: "gb-btn-ghost", text: "还原" });
            resetBtn.addEventListener("click", () => {
              state.policyDraft = JSON.parse(state.policyBaseline);
              state.policyDirty = false;
              renderTop();
            });
            footActions.append(resetBtn);
          }
          const saveBtn = el("button", {
            type: "button",
            class: "gb-btn-primary",
            disabled: notInstalled || saving || !state.policyDirty,
            text: notInstalled ? "后端未接入" : saving ? "保存中…" : "保存细分设置",
          });
          saveBtn.addEventListener("click", () => savePolicyObject(state.policyDraft));
          footActions.append(saveBtn);

          adv.append(
            el("div", { class: "gb-perm-foot" }, [
              el("span", {
                style: "font-size:11.5px;color:var(--ink-muted);",
                text: notInstalled
                  ? "后端未接入权限拦截（仅预览）"
                  : state.policyDirty
                    ? "有未保存改动"
                    : `版本 v${state.policyRevision}`,
              }),
              footActions,
            ])
          );
          body.append(adv);
        }
      }
    } else {
      if (state.activities.length === 0) {
        body.append(el("div", { class: "gb-empty", text: "暂无操作记录。" }));
      } else {
        for (const a of state.activities) {
          const meta = STATUS_META[a.status] ?? { label: a.status, tone: "neutral" };
          const row = el("div", { class: "gb-list-row" }, [
            el("div", { class: "gb-list-head" }, [
              el("strong", { text: formatAction(a.action, a.actionLabel) }),
              el("span", { class: "gb-chip", "data-tone": meta.tone, text: meta.label }),
            ]),
            el("div", {
              style: "font-size:11.5px;color:var(--ink-muted);margin-bottom:3px;",
              text: `${a.projectId || ""} · ${formatTime(a.createdAt)}`.replace(/^ · /, ""),
            }),
            el("div", { style: "font-size:12.5px;color:var(--ink-sec);", text: a.summary || "" }),
          ]);
          if (a.log) {
            const det = el("details", { class: "gb-log-details", open: state.expandedLogIds.has(a.id) }, [
              el("summary", { text: "查看日志" }),
              el("pre", { class: "gb-log-pre", text: a.log }),
            ]);
            det.addEventListener("toggle", () => {
              if (det.open) state.expandedLogIds.add(a.id);
              else state.expandedLogIds.delete(a.id);
            });
            row.append(det);
          }
          body.append(row);
        }
        if (state.activityNextCursor) {
          const moreBtn = el("button", {
            type: "button",
            class: "gb-btn-ghost",
            disabled: state.loadingMoreActivity,
            text: state.loadingMoreActivity ? "加载中…" : "加载更早记录",
          });
          moreBtn.addEventListener("click", async () => {
            state.loadingMoreActivity = true;
            renderTop();
            try {
              const res = await transport.listActivity(state.activityNextCursor);
              const seen = new Set(state.activities.map((x) => x.id));
              for (const x of res.items ?? []) {
                if (!seen.has(x.id)) state.activities.push(x);
              }
              state.activityNextCursor = res.nextCursor ?? null;
            } catch (err) {
              showToast(err?.message || "加载失败", "error");
            } finally {
              state.loadingMoreActivity = false;
              renderTop();
            }
          });
          body.append(el("div", { style: "text-align:center;margin-top:4px;" }, [moreBtn]));
        }
      }
    }

    drawer.append(body);
    return drawer;
  }

  function syncHijackedCards(cards) {
    const shouldHide = new Set();
    for (const c of cards) {
      const hostEl = c.hideEl || c.cardEl;
      if (hostEl && hostEl.isConnected && !state.revealedCardEls.has(hostEl)) {
        shouldHide.add(hostEl);
      }
    }
    for (const elNode of document.querySelectorAll('[data-gb-hijacked="1"]')) {
      if (!shouldHide.has(elNode)) {
        elNode.removeAttribute("data-gb-hijacked");
      }
    }
    for (const hostEl of shouldHide) {
      if (hostEl.getAttribute("data-gb-hijacked") !== "1" && hostEl.getAttribute("data-gb-hijacked") !== "clicking") {
        hostEl.setAttribute("data-gb-hijacked", "1");
      }
    }
  }

  function safeClickHiddenCardButton(card, targetBtn) {
    const hostEl = card.hideEl || card.cardEl;
    const wasHidden = Boolean(hostEl && hostEl.getAttribute("data-gb-hijacked") === "1");
    if (hostEl) {
      hostEl.setAttribute("data-gb-hijacked", "clicking");
    }
    targetBtn.click();
    if (hostEl) {
      setTimeout(() => {
        if (hostEl.getAttribute("data-gb-hijacked") === "clicking") {
          hostEl.removeAttribute("data-gb-hijacked");
          if (wasHidden) scanWebConsent();
        }
      }, 360);
    }
  }

  function actOnWebConsentCard(card, kind) {
    if (!card) return;
    const targetBtn =
      kind === "once"
        ? card.buttons.onceEl || card.buttons.unspecifiedEl
        : kind === "persistent"
          ? card.buttons.persistentEl
          : card.buttons.denyEl;
    if (!targetBtn || !targetBtn.isConnected) {
      scanWebConsent();
      return;
    }
    const hostEl = card.hideEl || card.cardEl;
    state.handledCardEls.add(card.cardEl);
    if (hostEl) state.handledCardEls.add(hostEl);
    state.handledFingerprints.set(card.fingerprint, Date.now());
    state.detectedConsentCards = state.detectedConsentCards.filter(
      (c) => c.cardEl !== card.cardEl && (c.hideEl || c.cardEl) !== hostEl
    );
    safeClickHiddenCardButton(card, targetBtn);
    syncHijackedCards(state.detectedConsentCards);
    renderTop();
    renderBottom();
    // 网页卡放行后，后端可能会在 0.5~1.3 秒内生成需要本机确认的二次审批卡，主动快刷衔接
    if (kind === "once" || kind === "persistent") {
      setTimeout(() => refreshAll(false, true), 450);
      setTimeout(() => refreshAll(false, true), 1300);
    }
  }

  function renderWebConsentCard() {
    const queue = state.detectedConsentCards;
    if (queue.length === 0 || state.webCardMinimized) {
      state.lastAnimatedWebFp = null;
      return null;
    }
    if (state.webConsentIndex >= queue.length) state.webConsentIndex = 0;
    const cardData = queue[state.webConsentIndex];
    const highRisk = Boolean(cardData.risky);
    const shouldAnimateEnter = state.lastAnimatedWebFp !== cardData.fingerprint;
    state.lastAnimatedWebFp = cardData.fingerprint;

    const durMs = 5600;
    const delayStr = `-${((performance.now() % durMs) / 1000).toFixed(3)}s`;
    const haloOrbit = el("div", { class: "gb-approval-orbit" });
    haloOrbit.style.animationDelay = delayStr;
    const ringOrbit = el("div", { class: "gb-approval-orbit" });
    ringOrbit.style.animationDelay = delayStr;

    const inner = el("div", { class: "gb-approval-body" });
    const card = el(
      "section",
      {
        class: "gb-approval",
        "data-risk": highRisk ? "high" : "normal",
        "data-status": "pending",
        "data-animate": String(shouldAnimateEnter),
        role: "region",
        "aria-label": `网页确认：${cardData.title}`,
      },
      [
        el("div", { class: "gb-approval-halo", "aria-hidden": "true" }, [haloOrbit]),
        el("div", { class: "gb-approval-ring", "aria-hidden": "true" }, [ringOrbit]),
        inner,
      ]
    );

    const headRight = el("div", { class: "gb-apr-right" }, [
      el("span", { class: "gb-chip", "data-tone": highRisk ? "danger" : "warn", text: "网页确认" }),
    ]);

    if (queue.length > 1) {
      const prevBtn = el("button", { type: "button", class: "gb-mini-btn", title: "上一条", "aria-label": "上一条" }, [
        svgIcon("chevLeft", 13),
      ]);
      prevBtn.addEventListener("click", () => {
        state.webConsentIndex = (state.webConsentIndex - 1 + queue.length) % queue.length;
        renderTop();
      });
      const nextBtn = el("button", { type: "button", class: "gb-mini-btn", title: "下一条", "aria-label": "下一条" }, [
        svgIcon("chevRight", 13),
      ]);
      nextBtn.addEventListener("click", () => {
        state.webConsentIndex = (state.webConsentIndex + 1) % queue.length;
        renderTop();
      });
      headRight.append(
        el("div", { class: "gb-pager" }, [
          prevBtn,
          el("span", { class: "gb-pager-num", text: `${state.webConsentIndex + 1}/${queue.length}` }),
          nextBtn,
        ])
      );
    }

    const collapseBtn = el("button", { type: "button", class: "gb-mini-btn", title: "收起", "aria-label": "收起" }, [
      svgIcon("minus", 14),
    ]);
    collapseBtn.addEventListener("click", () => {
      state.webCardMinimized = true;
      renderTop();
      renderBottom();
    });
    headRight.append(collapseBtn);

    inner.append(
      el("div", { class: "gb-apr-head" }, [
        el("div", { class: "gb-apr-title-wrap" }, [
          el("span", { class: "gb-icon-badge", "data-tone": highRisk ? "danger" : "cobalt" }, [
            svgIcon(highRisk ? "alert" : "cloud", 13),
          ]),
          el("h3", { class: "gb-apr-title", text: cardData.title }),
        ]),
        headRight,
      ])
    );

    const cmdBox = el("div", { class: "gb-cmd-box" });
    if (cardData.source) {
      cmdBox.append(el("div", { class: "gb-cmd-path", text: cardData.source }));
    }
    const subText =
      cardData.detailText ||
      "放行后由本机服务按规则执行或发起二次审批。";
    cmdBox.append(el("p", { class: "gb-cmd-impact", text: subText }));
    inner.append(cmdBox);

    const hostEl = cardData.hideEl || cardData.cardEl;
    const isRevealed = Boolean(hostEl && state.revealedCardEls.has(hostEl));
    const leftFoot = el("div", { class: "gb-apr-left" });
    const locateBtn = el("button", {
      type: "button",
      class: "gb-link-btn",
      text: isRevealed ? "隐藏原卡" : "显示原卡",
    });
    locateBtn.addEventListener("click", () => {
      if (!hostEl) return;
      if (state.revealedCardEls.has(hostEl)) {
        state.revealedCardEls.delete(hostEl);
        syncHijackedCards(state.detectedConsentCards);
      } else {
        state.revealedCardEls.add(hostEl);
        syncHijackedCards(state.detectedConsentCards);
        hostEl.scrollIntoView?.({ behavior: "smooth", block: "center" });
      }
      renderTop();
    });
    leftFoot.append(locateBtn);

    const actions = el("div", { class: "gb-apr-actions" });
    if (cardData.buttons.onceEl || cardData.buttons.unspecifiedEl) {
      const onceBtn = el("button", {
        type: "button",
        class: "gb-btn-primary",
        text: cardData.buttons.onceEl ? "允许一次" : "允许",
      });
      onceBtn.addEventListener("click", () => actOnWebConsentCard(cardData, "once"));
      actions.append(onceBtn);
    }
    if (cardData.buttons.persistentEl) {
      const persistBtn = el("button", {
        type: "button",
        class: "gb-btn-tonal",
        text: "始终允许",
      });
      persistBtn.addEventListener("click", () => actOnWebConsentCard(cardData, "persistent"));
      actions.append(persistBtn);
    }
    if (cardData.buttons.denyEl) {
      const denyBtn = el("button", {
        type: "button",
        class: "gb-btn-danger",
        text: "拒绝",
      });
      denyBtn.addEventListener("click", () => actOnWebConsentCard(cardData, "deny"));
      actions.append(denyBtn);
    }

    inner.append(el("div", { class: "gb-apr-foot" }, [leftFoot, actions]));
    return card;
  }

  function renderTop() {
    const stack = el("div", { class: "gb-stack" });
    if (state.toast) {
      stack.append(el("div", { class: "gb-toast", "data-tone": state.toast.tone, text: state.toast.text }));
    }
    const drawerNode = renderDrawer();
    if (drawerNode) stack.append(drawerNode);
    const approvalNode = renderApprovalCard();
    if (approvalNode) {
      stack.append(approvalNode);
    } else {
      const webNode = renderWebConsentCard();
      if (webNode) stack.append(webNode);
    }
    topRoot.replaceChildren(stack);
    syncChatBottomClearance();
  }

  function triggerRecentMcpGlow(action, risk = "normal", durationMs = 4800) {
    state.recentMcpCall = { action, risk, until: Date.now() + durationMs };
    clearTimeout(recentCallTimer);
    recentCallTimer = setTimeout(() => {
      if (state.recentMcpCall && Date.now() >= state.recentMcpCall.until) {
        state.recentMcpCall = null;
        renderBottom();
      }
    }, durationMs + 60);
  }

  function isGeminiGenerating(doc) {
    for (const sel of [
      'button[aria-label*="Stop" i]',
      'button[aria-label*="停止"]',
      'model-response[aria-busy="true"]',
    ]) {
      const node = doc.querySelector(sel);
      if (node && isVisibleRect(node.getBoundingClientRect(), 8, 8)) return true;
    }
    return false;
  }

  function scanDomMcpActivity() {
    if (transport.mode !== "extension") return false;
    const generating = isGeminiGenerating(document);
    let calling = false;
    if (generating) {
      const responses = document.querySelectorAll("model-response");
      const lastResp = responses[responses.length - 1];
      if (lastResp) {
        const keywords = ["gemini bridge"];
        for (const conn of state.dashboard?.connections ?? []) {
          const lbl = (conn?.label || "").trim().toLowerCase();
          if (lbl.length >= 3 && !keywords.includes(lbl)) keywords.push(lbl);
        }
        const spinners = lastResp.querySelectorAll(
          'remy-tool-call, [class*="tool-call"], [class*="extension-call"], mat-progress-spinner, mat-progress-bar, [role="progressbar"]'
        );
        for (const sp of spinners) {
          if (topHost.contains(sp) || bottomHost.contains(sp)) continue;
          const r = sp.getBoundingClientRect();
          if (!isVisibleRect(r, 8, 8)) continue;
          if (sp.tagName.toLowerCase().startsWith("remy-")) {
            calling = true;
            break;
          }
          let cur = sp;
          for (let d = 0; d < 4 && cur && cur !== lastResp; d++) {
            const txt = (cur.textContent || "").trim().toLowerCase();
            if (txt.length > 0 && txt.length <= 280 && keywords.some((k) => txt.includes(k))) {
              calling = true;
              break;
            }
            cur = cur.parentElement;
          }
          if (calling) break;
        }
      }
    }
    if (calling !== state.domMcpCalling) {
      state.domMcpCalling = calling;
      renderBottom();
    }
    return generating || calling;
  }

  function getActiveMcpSignal() {
    const dash = state.dashboard;
    // 1) 后端若直接上报正在进行中的调用列表（向前兼容）
    if (Array.isArray(dash?.activeCalls) && dash.activeCalls.length > 0) {
      const stoppable = dash.activeCalls.find((c) => c && c.stoppable && c.id);
      const first = stoppable || dash.activeCalls[0];
      const act = first?.action || first?.tool || "";
      return {
        active: true,
        mode: "running",
        risk: isHighRiskItem({ action: act, risk: first?.risk }) ? "high" : "normal",
        label: act ? `调用中 · ${formatAction(act)}` : "调用 MCP 中",
        stopCallId: stoppable ? stoppable.id : null,
      };
    }

    // 2) 本机审批队列中正在执行
    const runningApp = state.approvals.find((a) => a.status === "running");
    if (runningApp) {
      return {
        active: true,
        mode: "running",
        risk: isHighRiskItem(runningApp) ? "high" : "normal",
        label: `执行中 · ${formatAction(runningApp.action)}`,
      };
    }

    // 3) 网页 DOM 检测到当前回答正在调我方 MCP 工具
    if (state.domMcpCalling) {
      return {
        active: true,
        mode: "running",
        risk: "normal",
        label: "调用 MCP 中",
      };
    }

    // 4) 待确认的本机审批或网页确认卡（与上方确认卡片同步转速和相位）
    const pendingApp = state.approvals.find((a) => a.status === "pending");
    if (pendingApp) {
      return {
        active: true,
        mode: "pending",
        risk: isHighRiskItem(pendingApp) ? "high" : "normal",
        label: null,
      };
    }
    if (state.detectedConsentCards.length > 0) {
      const hasRisky = state.detectedConsentCards.some((c) => c.risky);
      return {
        active: true,
        mode: "pending",
        risk: hasRisky ? "high" : "normal",
        label: null,
      };
    }

    // 5) 自动放行的近期 MCP 调用余韵脉冲（4.8 秒）或后台运行中任务
    if (state.recentMcpCall && Date.now() < state.recentMcpCall.until) {
      return {
        active: true,
        mode: "running",
        risk: state.recentMcpCall.risk || "normal",
        label: `刚调用 · ${formatAction(state.recentMcpCall.action)}`,
      };
    }
    const latestAct = state.activities[0];
    if (latestAct && latestAct.status === "running") {
      const ageMs = latestAct.createdAt ? Date.now() - Date.parse(latestAct.createdAt) : 0;
      if (!Number.isFinite(ageMs) || ageMs < 5 * 60 * 1000) {
        return {
          active: true,
          mode: "running",
          risk: isHighRiskItem(latestAct) ? "high" : "normal",
          label: `运行中 · ${formatAction(latestAct.action)}`,
        };
      }
    }

    return { active: false, mode: "idle", risk: "normal", label: null };
  }

  function renderBottom(skipSync = false) {
    const dash = state.dashboard;
    const svcState = state.transportError
      ? "error"
      : !dash
        ? "loading"
        : dash.service?.state === "ready"
          ? "ready"
          : "offline";

    const active = activeApprovals();
    const mcpSignal = getActiveMcpSignal();
    const hasPoppedCard = Boolean(
      state.drawerTab ||
        (active.length > 0 && !state.cardMinimized) ||
        (state.detectedConsentCards.length > 0 && !state.webCardMinimized)
    );
    const dotState =
      svcState === "ready" && mcpSignal.active
        ? mcpSignal.risk === "high"
          ? "calling-high"
          : hasPoppedCard
            ? "calling-paused"
            : "calling"
        : svcState;

    const islandMode = !cachedFound?.explicit && lastIsHomeMode;
    const visualIsland = shuttleState.active && shuttleState.holdFrames > 0 ? !shuttleState.targetIsHome : islandMode;
    const hasUrgentIslandActivity = Boolean(
      mcpSignal.active ||
        active.length > 0 ||
        state.detectedConsentCards.length > 0 ||
        state.drawerTab
    );
    const isShuttleReturning = Boolean(
      shuttleState.active &&
        shuttleState.targetIsHome &&
        shuttleState.holdFrames === 0 &&
        !shuttleState.compactSwitched &&
        !state.islandExpanded &&
        !hasUrgentIslandActivity
    );
    const islandCompact = Boolean(
      visualIsland && !isShuttleReturning && !state.islandExpanded && !hasUrgentIslandActivity
    );
    const brandIcon = transport.iconUrl
      ? el("img", { src: transport.iconUrl, alt: "", width: visualIsland ? "15" : "14", height: visualIsland ? "15" : "14" })
      : svgIcon("spark", visualIsland ? 14 : 13);

    const statusDotEl = el("span", { class: "gb-dot", "data-s": dotState });
    const statusTextEl =
      svcState === "offline"
        ? el("span", { style: "color:var(--warn);font-weight:450;", text: "离线" })
        : svcState === "error"
          ? el("span", { style: "color:var(--danger);font-weight:450;", text: "未连接" })
          : null;

    const midExtras = [];
    if (mcpSignal.active && mcpSignal.label) {
      midExtras.push(
        el("span", { class: "gb-bar-live", "data-risk": mcpSignal.risk, title: mcpSignal.label }, [
          el("span", { class: "gb-bar-live-dot", "aria-hidden": "true" }),
          el("span", { text: mcpSignal.label }),
        ])
      );
      if (mcpSignal.stopCallId && typeof transport.stopCall === "function") {
        const stopping = state.stoppingCallIds.has(mcpSignal.stopCallId);
        const stopBtn = el(
          "button",
          {
            type: "button",
            class: "gb-stop-pill",
            disabled: stopping,
            "data-call-id": mcpSignal.stopCallId,
            title: "直接在本机停止当前正在执行的命令",
            "aria-label": "停止当前本机命令",
          },
          [
            el("span", { class: "gb-stop-sq", "aria-hidden": "true" }),
            el("span", { text: stopping ? "停止中…" : "停止" }),
          ]
        );
        stopBtn.addEventListener("click", () => submitStopCall(mcpSignal.stopCallId));
        midExtras.push(stopBtn);
      }
    }

    const needsPair =
      svcState === "ready" &&
      dash?.enforcement === "active" &&
      (dash?.connections?.length ?? 0) === 0;

    if (svcState === "error" || svcState === "offline" || needsPair) {
      const guideBtn = el(
        "button",
        {
          type: "button",
          class: "gb-bar-btn",
          "data-tone": "cobalt",
          "data-active": String(state.drawerTab === "setup"),
        },
        [svgIcon("terminal", 12), el("span", { text: needsPair ? "配对 Gemini" : "连接本机" })]
      );
      guideBtn.addEventListener("click", () => openOrToggleDrawer("setup"));
      midExtras.push(el("span", { class: "gb-bar-sep", "aria-hidden": "true" }), guideBtn);
    }

    if (active.length > 0) {
      const pendingBtn = el("button", {
        type: "button",
        class: "gb-bar-btn",
        "data-tone": "cobalt",
        text: `${active.length} 待确认`,
      });
      pendingBtn.addEventListener("click", () => {
        state.cardMinimized = !state.cardMinimized;
        renderAll();
      });
      midExtras.push(pendingBtn);
    }

    if (state.detectedConsentCards.length > 0) {
      const count = state.detectedConsentCards.length;
      const consentChip = el("button", {
        type: "button",
        class: "gb-bar-btn",
        "data-tone": "warn",
        text: count > 1 ? `网页确认 ${count}` : "网页确认",
      });
      consentChip.addEventListener("click", () => {
        if (state.drawerTab) {
          state.drawerTab = null;
          state.webCardMinimized = false;
        } else {
          state.webCardMinimized = !state.webCardMinimized;
        }
        renderTop();
        renderBottom();
      });
      midExtras.push(consentChip);
    }

    const right = el("div", { class: "gb-bar-right" });
    if (svcState === "ready" && !needsPair) {
      const recordsBtn = el(
        "button",
        {
          type: "button",
          class: "gb-bar-btn",
          "data-active": String(state.drawerTab === "records"),
        },
        [svgIcon("clock", 13), el("span", { text: "记录" })]
      );
      recordsBtn.addEventListener("click", () => openOrToggleDrawer("records"));
      right.append(recordsBtn);

      // 唯一的权限与项目设置入口：按已保存生效策略展示真实模式与例外
      let settingsLabel = "设置";
      let settingsTone = null;
      let settingsTitle = "打开权限设置";
      if (state.selectedProjectId && dash) {
        const proj = dash.projects.find((p) => p.id === state.selectedProjectId);
        const summary = describePolicySummary(state.policyBaseline || state.policyDraft, proj, dash.plugins ?? []);
        settingsLabel = `${state.selectedProjectId} · ${summary.barLabel}`;
        if (summary.mode === "auto" || summary.elevated) settingsTone = "auto";
        if (summary.detail) settingsTitle = `${state.selectedProjectId} · ${summary.detail}`;
      } else if (dash && dash.projects.length === 0 && canAddWorkspace(dash)) {
        settingsLabel = "＋ 添加工作区";
        settingsTitle = "打开设置添加第一个工作区";
      }
      const settingsBtn = el(
        "button",
        {
          type: "button",
          class: "gb-bar-btn",
          "data-active": String(state.drawerTab === "settings"),
          "data-tone": settingsTone,
          title: settingsTitle,
        },
        [svgIcon("sliders", 13), el("span", { class: "gb-bar-btn-text-cap", text: settingsLabel })]
      );
      settingsBtn.addEventListener("click", () => openOrToggleDrawer("settings"));
      right.append(settingsBtn);
    }

    let barNode;
    if (visualIsland) {
      const brandTitle =
        svcState === "offline"
          ? "Gemini Bridge（本机离线，悬停或点击展开）"
          : svcState === "error"
            ? "Gemini Bridge（未连接，悬停或点击展开）"
            : "Gemini Bridge（悬停或点击展开）";
      const brandPill = el("span", { class: "gb-brand-pill", title: brandTitle }, [
        brandIcon,
        el("span", { text: "Gemini Bridge" }),
      ]);
      const extraChildren = [statusDotEl, statusTextEl, ...midExtras];
      if (right.children.length > 0) {
        extraChildren.push(el("span", { class: "gb-island-sep", "aria-hidden": "true" }), right);
      }
      const islandExtra = el(
        "div",
        {
          class: "gb-island-extra",
          "aria-hidden": String(islandCompact),
        },
        extraChildren
      );
      barNode = el(
        "div",
        {
          class: "gb-bar",
          role: islandCompact ? "button" : null,
          tabindex: islandCompact ? "0" : null,
          "aria-label": islandCompact ? "展开 Gemini Bridge 控制台" : "Gemini Bridge 控制台",
          "aria-expanded": String(!islandCompact),
          "data-island": "true",
          "data-island-compact": String(islandCompact),
          "data-shuttle-returning": isShuttleReturning ? "true" : null,
        },
        [brandPill, islandExtra]
      );
      barNode.addEventListener("click", (ev) => {
        if (barNode.getAttribute("data-island-compact") !== "true") return;
        ev.stopPropagation();
        clearTimeout(islandHoverTimer);
        setIslandExpanded(true);
      });
      barNode.addEventListener("keydown", (ev) => {
        if (barNode.getAttribute("data-island-compact") !== "true") return;
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          ev.stopPropagation();
          clearTimeout(islandHoverTimer);
          setIslandExpanded(true);
        }
      });
    } else {
      const left = el("div", { class: "gb-bar-left" }, [
        el("span", { class: "gb-brand-pill", title: "Gemini Bridge 本机服务状态" }, [
          brandIcon,
          el("span", { text: "Gemini Bridge" }),
          statusDotEl,
          statusTextEl,
        ]),
        ...midExtras,
      ]);
      const barChildren =
        right.children.length > 0
          ? [left, el("span", { class: "gb-island-sep", "aria-hidden": "true" }), right]
          : [left];
      barNode = el(
        "div",
        {
          class: "gb-bar",
          "data-island": "false",
          "data-island-compact": "false",
        },
        barChildren
      );
    }

    // 光晕三态生命周期：on（柔和点亮） -> fading（1.1s 边旋转边柔和黯淡） -> off（卸载图层零开销）
    let glowPhase = "off";
    let glowMode = "idle";
    let glowRisk = "normal";
    let glowFadeDelay = "0s";
    const nowPerf = performance.now();

    if (mcpSignal.active) {
      if (!state.glowActiveSince) state.glowActiveSince = nowPerf;
      if (state.glowFade) {
        state.glowFade = null;
        clearTimeout(glowFadeTimer);
        glowFadeTimer = null;
      }
      state.lastGlowMeta = { mode: mcpSignal.mode, risk: mcpSignal.risk };
      glowPhase = "on";
      glowMode = mcpSignal.mode;
      glowRisk = mcpSignal.risk;
      const inElapsed = Math.min(340, Math.max(0, nowPerf - state.glowActiveSince));
      glowFadeDelay = `-${(inElapsed / 1000).toFixed(3)}s`;
    } else {
      if (state.glowActiveSince && state.lastGlowMeta) {
        state.glowActiveSince = 0;
        state.glowFade = {
          mode: state.lastGlowMeta.mode,
          risk: state.lastGlowMeta.risk,
          startedAt: nowPerf,
        };
        clearTimeout(glowFadeTimer);
        glowFadeTimer = setTimeout(() => {
          state.glowFade = null;
          state.lastGlowMeta = null;
          glowFadeTimer = null;
          renderBottom();
        }, 1140);
      }
      if (state.glowFade) {
        const fadeElapsed = Math.max(0, nowPerf - state.glowFade.startedAt);
        if (fadeElapsed < 1120) {
          glowPhase = "fading";
          glowMode = state.glowFade.mode;
          glowRisk = state.glowFade.risk;
          glowFadeDelay = `-${(fadeElapsed / 1000).toFixed(3)}s`;
        } else {
          state.glowFade = null;
          state.lastGlowMeta = null;
        }
      }
    }

    const shellChildren = [];
    if (glowPhase !== "off") {
      // 与权限确认卡片共用完全一致的相位同步公式，点亮与黯淡淡出全程不断档
      const durMs = glowMode === "pending" ? 5600 : 3400;
      const orbitDelay = `-${((nowPerf % durMs) / 1000).toFixed(3)}s`;
      const haloOrbit = el("div", { class: "gb-bar-orbit" });
      haloOrbit.style.animationDelay = orbitDelay;
      const ringOrbit = el("div", { class: "gb-bar-orbit" });
      ringOrbit.style.animationDelay = orbitDelay;
      const haloWrap = el("div", { class: "gb-bar-halo", "aria-hidden": "true" }, [haloOrbit]);
      haloWrap.style.animationDelay = glowFadeDelay;
      const ringWrap = el("div", { class: "gb-bar-ring", "aria-hidden": "true" }, [ringOrbit]);
      ringWrap.style.animationDelay = glowFadeDelay;
      if (glowPhase === "fading") {
        barNode.style.animationDelay = glowFadeDelay;
      }
      shellChildren.push(haloWrap, ringWrap);
    }
    shellChildren.push(barNode);

    const shell = el(
      "div",
      {
        class: "gb-bar-shell",
        "data-calling": String(mcpSignal.active),
        "data-glow": glowPhase,
        "data-glow-paused": String(hasPoppedCard),
        "data-call-mode": glowMode,
        "data-risk": glowRisk,
      },
      shellChildren
    );

    bottomRoot.replaceChildren(shell);
    if (!skipSync && islandMode && !shuttleState.active) {
      syncAnchors(false);
    }
  }

  function renderAll() {
    syncAnchors();
    renderTop();
    renderBottom();
  }

  function scanWebConsent() {
    const cards = scanGeminiConsentCards(document, topHost).filter((c) => !bottomHost.contains(c.cardEl));

    // 当用户已通过勾选确认开启「自动跳过网页确认卡」（含「完全放开」联动开启）时自动跳过网页小卡
    const dash = state.dashboard;
    const proj = dash?.projects?.find((p) => p.id === state.selectedProjectId);
    const fullAuto =
      describePolicySummary(state.policyBaseline || state.policyDraft, proj, dash?.plugins ?? []).mode === "auto";
    const now = Date.now();
    const COOLDOWN_MS = 500;
    const remaining = [];
    const prevSig = state.detectedConsentCards.map((c) => c.fingerprint).join("|");
    const prevCount = state.detectedConsentCards.length;
    for (const card of cards) {
      const hostEl = card.hideEl || card.cardEl;
      if (state.handledCardEls.has(card.cardEl) || (hostEl && state.handledCardEls.has(hostEl))) continue;
      const lastHandledAt = state.handledFingerprints.get(card.fingerprint) ?? 0;
      const recentlyHandled = now - lastHandledAt < COOLDOWN_MS;
      if (state.skipWebConsent && !recentlyHandled) {
        const targetBtn =
          card.buttons.onceEl || card.buttons.unspecifiedEl || (fullAuto ? card.buttons.persistentEl : null);
        if (targetBtn) {
          state.handledCardEls.add(card.cardEl);
          if (hostEl) state.handledCardEls.add(hostEl);
          state.handledFingerprints.set(card.fingerprint, now);
          safeClickHiddenCardButton(card, targetBtn);
          continue;
        }
      }
      remaining.push(card);
    }
    const nextSig = remaining.map((c) => c.fingerprint).join("|");
    state.detectedConsentCards = remaining;
    syncHijackedCards(remaining);
    if (remaining.length > prevCount) state.webCardMinimized = false;
    if (nextSig !== prevSig) {
      renderTop();
      renderBottom();
    }
  }

  function ensureRunningPoll() {
    const hasRunning = state.approvals.some((a) => a.status === "running");
    if (hasRunning && !pollTimer) {
      pollTimer = setInterval(async () => {
        await refreshAll(false, true);
        if (!state.approvals.some((a) => a.status === "running")) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      }, 1200);
    } else if (!hasRunning && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function refreshAll(resetDraft = false, silent = false) {
    if (state.loading && silent) return;
    state.loading = true;
    try {
      const dash = await transport.getDashboard();
      state.dashboard = dash;
      state.transportError = null;

      const hasDashSummary =
        Object.prototype.hasOwnProperty.call(dash ?? {}, "lastToolCall") ||
        Array.isArray(dash?.activeCalls);
      const needApprovals =
        !silent ||
        (dash?.pendingCount ?? 0) > 0 ||
        state.approvals.some((a) => a.status === "pending" || a.status === "running");
      const needActivity = !silent || state.drawerTab === "records" || !hasDashSummary;

      const [appRes, actRes] = await Promise.all([
        needApprovals ? transport.listApprovals().catch(() => ({ items: [] })) : Promise.resolve(null),
        needActivity ? transport.listActivity(null).catch(() => ({ items: [], nextCursor: null })) : Promise.resolve(null),
      ]);
      const prevPending = activeApprovals().length;
      if (appRes) {
        state.approvals = appRes.items ?? [];
      } else if ((dash?.pendingCount ?? 0) === 0) {
        state.approvals = [];
      }
      if (activeApprovals().length > prevPending) state.cardMinimized = false;

      if (hasDashSummary) {
        const lt = dash?.lastToolCall;
        if (!state.lastToolCallSeeded) {
          if (lt?.id) state.seenToolCallIds.add(lt.id);
          state.lastToolCallSeeded = true;
        } else if (lt?.id && !state.seenToolCallIds.has(lt.id)) {
          state.seenToolCallIds.add(lt.id);
          if (lt.action !== "policy.save" && lt.action !== "policy_save") {
            const ageMs = lt.createdAt ? Date.now() - Date.parse(lt.createdAt) : 0;
            if (!Number.isFinite(ageMs) || ageMs < 20000) {
              const callRisk =
                lt.status === "denied" || lt.status === "failed" || isHighRiskItem(lt)
                  ? "high"
                  : "normal";
              triggerRecentMcpGlow(lt.action, callRisk, 5600);
            }
          }
        }
      }

      if (actRes) {
        const freshActs = actRes.items ?? [];
        if (!state.activitySeeded) {
          for (const x of freshActs) state.seenActivityIds.add(x.id);
          state.activitySeeded = true;
        } else {
          let newestFresh = null;
          for (const x of freshActs) {
            if (!state.seenActivityIds.has(x.id)) {
              state.seenActivityIds.add(x.id);
              if (!newestFresh) newestFresh = x;
            }
          }
          // 若后端尚未提供 lastToolCall，则用 activity 增量兜底点亮光晕
          if (!hasDashSummary && newestFresh && newestFresh.action !== "policy.save" && newestFresh.action !== "policy_save") {
            const ageMs = newestFresh.createdAt ? Date.now() - Date.parse(newestFresh.createdAt) : 0;
            if (!Number.isFinite(ageMs) || ageMs < 20000) {
              const callRisk =
                newestFresh.status === "denied" || newestFresh.status === "failed" || isHighRiskItem(newestFresh)
                  ? "high"
                  : "normal";
              triggerRecentMcpGlow(newestFresh.action, callRisk, 5600);
            }
          }
        }
        if (silent && state.activities.length > freshActs.length && state.drawerTab === "records") {
          const seen = new Set(freshActs.map((x) => x.id));
          state.activities = [...freshActs, ...state.activities.filter((x) => !seen.has(x.id))];
        } else {
          state.activities = freshActs;
          state.activityNextCursor = actRes.nextCursor ?? null;
        }
      }
      if (destroyed) return;
      syncPolicySelection(resetDraft);
      ensureRunningPoll();
    } catch (error) {
      if (destroyed) return;
      state.transportError = error?.message || "未连接到本机服务";
      state.dashboard = null;
      state.approvals = [];
      state.activities = [];
      state.activityNextCursor = null;
    } finally {
      state.loading = false;
      if (destroyed) return;
      const nextSig = JSON.stringify({
        err: state.transportError,
        st: state.dashboard?.service?.state,
        enf: state.dashboard?.enforcement,
        proj: state.selectedProjectId,
        projs: (state.dashboard?.projects ?? []).map((p) => `${p.id}:${p.isDefault ? 1 : 0}`),
        wsAdd: Boolean(state.dashboard?.capabilities?.workspaceAdd),
        rev: state.policyRevision,
        conns: state.dashboard?.connections?.length ?? 0,
        activeCalls: (state.dashboard?.activeCalls ?? []).map((c) => c?.id || c?.action || c?.tool),
        lastTool: state.dashboard?.lastToolCall
          ? `${state.dashboard.lastToolCall.id}:${state.dashboard.lastToolCall.status}`
          : null,
        apps: state.approvals.map((a) => `${a.id}:${a.status}`),
        acts: state.activities.slice(0, 8).map((a) => `${a.id}:${a.status}`),
      });
      if (!silent || nextSig !== lastSilentSig) {
        lastSilentSig = nextSig;
        if (silent && state.workspaceAddForm) {
          renderBottom();
        } else {
          renderAll();
        }
      }
    }
  }

  const onKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      // 发送首条消息启动会话时，跟随输入框下滑动画贴身过渡
      scheduleTrack(620, true);
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const path = event.composedPath?.() ?? [event.target];
    if (path.some(isEditableElement)) return;
    if (event.key === "Escape") {
      if (state.allowMenuItemId) {
        state.allowMenuItemId = null;
        renderTop();
      } else if (state.projectMenuOpen) {
        state.projectMenuOpen = false;
        renderTop();
      } else if (state.workspaceAddForm) {
        if (!state.workspaceAddForm.submitting) {
          state.workspaceAddForm = null;
          renderAll();
        }
      } else if (state.riskConfirm) {
        state.riskConfirm = null;
        renderTop();
      } else if (state.drawerTab) {
        closeDrawerWithSmoothIsland();
      } else if (state.islandExpanded) {
        clearTimeout(islandHoverTimer);
        setIslandExpanded(false);
      }
    }
  };
  document.addEventListener("keydown", onKeyDown);

  const onResize = () => scheduleTrack(200, true);
  const onPopState = () => scheduleTrack(640, true);
  const onPageShow = () => scheduleTrack(640, true);
  const onPageHide = () => {
    const rect = shuttleState.active
      ? { left: shuttleState.cx - shuttleState.w / 2, top: shuttleState.y, width: shuttleState.w }
      : lastStableRect || snapshotBottomRect();
    persistDockState(rect, lastIsHomeMode, true);
  };
  const onTransitionEnd = () => syncAnchors(false);
  const onPageClick = (event) => {
    const target = event.target;
    if (
      target === topHost ||
      target === bottomHost ||
      topHost.contains(target) ||
      bottomHost.contains(target)
    ) {
      return;
    }
    // 提前刷新停泊坐标接力（防止点击 <a> 发起新对话触发跨文档重载时丢掉起飞位置）
    onPageHide();
    if (state.allowMenuItemId || state.projectMenuOpen) {
      state.allowMenuItemId = null;
      state.projectMenuOpen = false;
      renderTop();
    }
    if (state.islandExpanded && !state.drawerTab) {
      clearTimeout(islandHoverTimer);
      setIslandExpanded(false);
    }
    scheduleTrack(620, true);
  };
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("popstate", onPopState);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("beforeunload", onPageHide);
  document.addEventListener("transitionend", onTransitionEnd, true);
  document.addEventListener("click", onPageClick, true);

  routeWatchTimer = setInterval(() => {
    if (destroyed) return;
    if ((location.pathname || "/") !== lastPathname) {
      scheduleTrack(620, true);
    }
  }, 220);

  let mutateTimer = null;
  const observer = new MutationObserver((records) => {
    let external = false;
    let instantConsent = false;
    for (const rec of records) {
      const t = rec.target;
      if (!t) continue;
      if (t === topHost || t === bottomHost || topHost.contains(t) || bottomHost.contains(t)) continue;
      if (t instanceof Element && t.hasAttribute("data-gb-bridge-mode-btn")) continue;
      external = true;
      for (const added of rec.addedNodes) {
        if (!(added instanceof Element)) continue;
        if (
          added.matches?.("remy-confirmation-card-v2, remy-confirmation-card, [data-preview-consent-card]") ||
          added.querySelector?.("remy-confirmation-card-v2, remy-confirmation-card, [data-preview-consent-card]")
        ) {
          instantConsent = true;
        }
      }
    }
    if (!external) return;
    // 路由切换（新对话 <-> 旧对话）0ms 立即启动穿梭跟踪，不被流式打字防抖推迟
    if ((location.pathname || "/") !== lastPathname) {
      scheduleTrack(560, true);
    }
    // 发现网页确认卡刚挂载时 0ms 同步隐藏接管，彻底消除首帧闪烁
    if (instantConsent) {
      scanWebConsent();
    }
    clearTimeout(mutateTimer);
    // 流式输出文字等高频 DOM 变化时仅做防抖单次轻量检查，不再每帧触发 rAF 扫描
    mutateTimer = setTimeout(() => {
      syncAnchors(true);
      scanWebConsent();
      scanDomMcpActivity();
    }, 260);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  countdownTimer = setInterval(() => {
    for (const node of topShadow.querySelectorAll("[data-countdown-for]")) {
      const exp = node.getAttribute("data-expires-at");
      if (exp) node.textContent = formatRemaining(exp);
    }
  }, 1000);

  if (transport.mode === "extension") {
    const scheduleLivePoll = () => {
      if (destroyed) return;
      const busy =
        scanDomMcpActivity() ||
        (state.dashboard?.activeCalls?.length ?? 0) > 0 ||
        state.approvals.some((a) => a.status === "running");
      const delay = busy ? 850 : 3000;
      liveTimer = setTimeout(async () => {
        if (destroyed) return;
        if (!document.hidden && !state.loading && state.decidingIds.size === 0 && state.policySaveState !== "saving") {
          await refreshAll(false, true);
        }
        scheduleLivePoll();
      }, delay);
    };
    scheduleLivePoll();
  }

  renderBottom();
  syncAnchors();
  scheduleTrack(600);
  refreshAll(true, false);
  scanWebConsent();

  return {
    refresh: (reset = false) => refreshAll(reset, false),
    setTheme,
    openDrawer: (tab) => {
      state.drawerTab = tab;
      state.moreSettingsOpen = false;
      state.riskConfirm = null;
      renderAll();
    },
    rescanConsent: () => scanWebConsent(),
    destroy: () => {
      destroyed = true;
      unsubSkipStorage?.();
      bottomRoot.removeEventListener("mouseenter", onIslandMouseEnter);
      bottomRoot.removeEventListener("mouseleave", onIslandMouseLeave);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      document.removeEventListener("transitionend", onTransitionEnd, true);
      document.removeEventListener("click", onPageClick, true);
      observer.disconnect();
      pillResizeObserver?.disconnect();
      topResizeObserver?.disconnect();
      if (trackRaf) cancelAnimationFrame(trackRaf);
      cancelShuttle();
      restorePaddedContainer();
      restoreChatClearance();
      for (const elNode of document.querySelectorAll("[data-gb-hijacked]")) {
        elNode.removeAttribute("data-gb-hijacked");
      }
      hijackStyle?.remove();
      clearInterval(pollTimer);
      clearInterval(routeWatchTimer);
      clearTimeout(liveTimer);
      clearTimeout(recentCallTimer);
      clearTimeout(glowFadeTimer);
      clearTimeout(islandHoverTimer);
      clearInterval(countdownTimer);
      topHost.remove();
      bottomHost.remove();
    },
  };
}
