// 前端侧栏通信适配层（兼容 Firefox moz-extension: 与 Chrome/Edge chrome-extension:）
// - 真实扩展内严格只走 ./api.js 原生通信，绝不静默回退到演示假数据；
// - 仅普通网页本地预览（http/file）动态加载 ./mock_fixtures.js，正式扩展包无需打包假数据。

import * as realApi from "./api.js";

const PROTO = globalThis.location?.protocol ?? "";
export const IS_EXTENSION = PROTO === "moz-extension:" || PROTO === "chrome-extension:";

let mockPromise = null;
let mockInstance = null;
let previewScenarios = [];

async function ensureMock() {
  if (mockInstance) return mockInstance;
  if (!mockPromise) {
    mockPromise = import("./mock_fixtures.js").then((mod) => {
      previewScenarios = mod.SCENARIOS ?? [];
      mockInstance = new mod.MockWorkbenchBackend("pending");
      return mockInstance;
    });
  }
  return mockPromise;
}

export async function getPreviewScenarios() {
  if (IS_EXTENSION) return [];
  await ensureMock();
  return previewScenarios;
}

export function getPreviewScenario() {
  return mockInstance ? mockInstance.scenarioId : "pending";
}

export async function setPreviewScenario(scenarioId) {
  if (IS_EXTENSION) return;
  const mock = await ensureMock();
  mock.setScenario(scenarioId);
}

function normalizeDashboard(raw) {
  return {
    service: raw?.service ?? { state: "offline" },
    registry: raw?.registry ?? "unavailable",
    capabilities: raw?.capabilities ?? {},
    projects: Array.isArray(raw?.projects) ? raw.projects : [],
    plugins: Array.isArray(raw?.plugins) ? raw.plugins : [],
    enforcement: raw?.enforcement === "active" ? "active" : "not_installed",
    connections: Array.isArray(raw?.connections) ? raw.connections : [],
    policies: Array.isArray(raw?.policies) ? raw.policies : [],
    pendingCount: Number.isFinite(raw?.pendingCount) ? raw.pendingCount : 0,
    mode: raw?.mode ?? (IS_EXTENSION ? "local" : "preview"),
  };
}

export async function getDashboard() {
  if (!IS_EXTENSION) return normalizeDashboard(await (await ensureMock()).getDashboard());
  return normalizeDashboard(await realApi.getDashboard());
}

export async function revealPath(path, projectId = null) {
  if (!IS_EXTENSION) throw Object.assign(new Error("预览模式没有本机文件管理器。"), { code: "unavailable" });
  return realApi.revealPath(path, projectId);
}

export async function addWorkspace(path, name = "", makeDefault = false) {
  if (!IS_EXTENSION) return (await ensureMock()).addWorkspace(path, name, makeDefault);
  return realApi.addWorkspace(path, name, makeDefault);
}

export async function saveProjectPolicy(projectId, policy, revision) {
  if (!IS_EXTENSION) return (await ensureMock()).saveProjectPolicy(projectId, policy, revision);
  return realApi.saveProjectPolicy(projectId, policy, revision);
}

export async function listApprovals() {
  if (!IS_EXTENSION) return (await ensureMock()).listApprovals();
  const res = await realApi.listApprovals();
  return { items: Array.isArray(res?.items) ? res.items : [] };
}

export async function decideApproval(id, decision) {
  if (!IS_EXTENSION) return (await ensureMock()).decideApproval(id, decision);
  return realApi.decideApproval(id, decision);
}

export async function listActivity(cursor = null) {
  if (!IS_EXTENSION) return (await ensureMock()).listActivity(cursor);
  const res = await realApi.listActivity(cursor);
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    nextCursor: res?.nextCursor ?? null,
  };
}
