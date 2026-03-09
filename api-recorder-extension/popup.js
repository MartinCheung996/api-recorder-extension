let currentTabId = null;
let currentState = { enabled: false, count: 0 };

function byId(id) { return document.getElementById(id); }
function endpointKey(log) {
  try {
    const u = new URL(log.request.url, "http://x");
    return `${log.request.method} ${u.pathname}`;
  } catch (e) {
    return `${log.request.method} ${log.request.url}`;
  }
}
function inferType(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}
function walkSchema(value, prefix, bag) {
  const t = inferType(value);
  const key = prefix || "$";
  if (!bag[key]) bag[key] = new Set();
  bag[key].add(t);
  if (value && typeof value === "object") {
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 5)) walkSchema(item, `${key}[]`, bag);
      return;
    }
    for (const [k, v] of Object.entries(value)) walkSchema(v, key === "$" ? `$.${k}` : `${key}.${k}`, bag);
  }
}
function schemaSummary(logs) {
  const byApi = {};
  for (const log of logs) {
    const body = log?.response?.bodyJson;
    if (!body || typeof body !== "object") continue;
    const api = endpointKey(log);
    if (!byApi[api]) byApi[api] = {};
    walkSchema(body, "$", byApi[api]);
  }
  const out = {};
  for (const [api, fields] of Object.entries(byApi)) {
    out[api] = Object.fromEntries(Object.entries(fields).map(([path, types]) => [path, Array.from(types).sort().join("|")]));
  }
  return out;
}
function renderRecordState(state) {
  byId("recordState").textContent = `状态: ${state.enabled ? "录制中" : "未录制"}\n已记录: ${state.count} 条`;
  byId("toggleRecordBtn").textContent = state.enabled ? "停止录制" : "开始录制";
}
function renderSummary(logs) {
  const total = logs.length;
  const ok = logs.filter((x) => x.response?.ok).length;
  const err = total - ok;
  const uniqApi = new Set(logs.map(endpointKey)).size;
  byId("summary").textContent = `总调用数: ${total}\n成功: ${ok}\n失败: ${err}\n去重接口数: ${uniqApi}`;
}
function renderCalls(logs) {
  byId("calls").innerHTML = logs.slice(-80).reverse().map((l) => {
    const cls = l.response?.ok ? "ok" : "err";
    return `<div class="call"><div><strong>${l.request.method}</strong> ${l.request.url}</div><div class="${cls}">状态=${l.response.status} 耗时=${l.durationMs}ms 类型=${l.kind}</div></div>`;
  }).join("");
}
function renderSchema(logs) { byId("schemaView").textContent = JSON.stringify(schemaSummary(logs), null, 2); }

function pickReadableBody(data) { if (data == null) return null; if (typeof data === "object") return data; return String(data); }
function buildReadableReport(logs, tabUrl) {
  const schema = schemaSummary(logs);
  const byApi = {};
  logs.forEach((log, idx) => {
    const api = endpointKey(log);
    if (!byApi[api]) byApi[api] = [];
    byApi[api].push({
      序号: idx + 1, 时间: log.at, 类型: log.kind, 方法: log.request.method, 地址: log.request.url,
      状态: log.response?.status, 成功: !!log.response?.ok, 耗时毫秒: log.durationMs,
      点击上下文: log.clickContext || null, 请求头: log.request?.headers || null,
      请求体: pickReadableBody(log.request?.bodyJson ?? log.request?.bodyText),
      响应头: log.response?.headers || null,
      响应体: pickReadableBody(log.response?.bodyJson ?? log.response?.bodyText)
    });
  });
  const apiIndex = Object.keys(byApi).sort().map((api) => {
    const list = byApi[api];
    const okCount = list.filter((x) => x.成功).length;
    return { 接口: api, 调用次数: list.length, 成功次数: okCount, 失败次数: list.length - okCount,
      平均耗时毫秒: Math.round(list.reduce((s, x) => s + (x.耗时毫秒 || 0), 0) / Math.max(1, list.length)) };
  });
  return {
    元信息: { 导出时间: new Date().toISOString(), 页面地址: tabUrl || "", 总记录数: logs.length, 去重接口数: apiIndex.length },
    总览: { 成功数: logs.filter((x) => x.response?.ok).length, 失败数: logs.filter((x) => !x.response?.ok).length },
    接口索引: apiIndex,
    数据结构摘要: schema,
    按接口分组明细: byApi
  };
}
async function getActiveTab() { const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); return tabs[0]; }
async function loadState() {
  if (currentTabId == null) return;
  const res = await chrome.runtime.sendMessage({ type: "get-tab-state", tabId: currentTabId });
  currentState = res?.state || { enabled: false, count: 0 };
  renderRecordState(currentState);
}
async function loadData() {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  currentTabId = tab.id;
  byId("tabInfo").textContent = tab.url || "";
  await loadState();
  const res = await chrome.runtime.sendMessage({ type: "get-tab-logs", tabId: currentTabId });
  const logs = res?.logs || [];
  renderSummary(logs); renderCalls(logs); renderSchema(logs);
  return { logs, tabUrl: tab.url || "" };
}
byId("toggleRecordBtn").addEventListener("click", async () => {
  if (currentTabId == null) return;
  const targetEnabled = !currentState.enabled;
  const res = await chrome.runtime.sendMessage({ type: "set-tab-recording", tabId: currentTabId, enabled: targetEnabled });
  currentState = res?.state || { enabled: targetEnabled, count: currentState.count };
  renderRecordState(currentState);
});
byId("refreshBtn").addEventListener("click", loadData);
byId("clearBtn").addEventListener("click", async () => {
  if (currentTabId == null) return;
  await chrome.runtime.sendMessage({ type: "clear-tab-logs", tabId: currentTabId });
  await loadData();
});
byId("exportBtn").addEventListener("click", async () => {
  const tab = await getActiveTab(); if (!tab?.id) return;
  const res = await chrome.runtime.sendMessage({ type: "get-tab-logs", tabId: tab.id });
  const report = buildReadableReport(res?.logs || [], tab.url || "");
  const content = JSON.stringify(report, null, 2);
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `接口录制报告-${Date.now()}.json`; a.click(); URL.revokeObjectURL(url);
});
loadData();