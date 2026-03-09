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
    for (const [k, v] of Object.entries(value)) {
      walkSchema(v, key === "$" ? `$.${k}` : `${key}.${k}`, bag);
    }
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
  const output = {};
  for (const [api, fields] of Object.entries(byApi)) {
    output[api] = Object.fromEntries(
      Object.entries(fields).map(([path, types]) => [path, Array.from(types).sort().join("|")])
    );
  }
  return output;
}

function pickReadableBody(data) {
  if (data == null) return null;
  if (typeof data === "object") return data;
  return String(data);
}

function buildReadableReport(logs, tabUrl) {
  const schema = schemaSummary(logs);
  const byApi = {};
  logs.forEach((log, idx) => {
    const api = endpointKey(log);
    if (!byApi[api]) byApi[api] = [];
    byApi[api].push({
      序号: idx + 1,
      时间: log.at,
      类型: log.kind,
      方法: log.request.method,
      地址: log.request.url,
      状态: log.response?.status,
      成功: !!log.response?.ok,
      耗时毫秒: log.durationMs,
      点击上下文: log.clickContext || null,
      请求头: log.request?.headers || null,
      请求体: pickReadableBody(log.request?.bodyJson ?? log.request?.bodyText),
      响应头: log.response?.headers || null,
      响应体: pickReadableBody(log.response?.bodyJson ?? log.response?.bodyText)
    });
  });

  const apiIndex = Object.keys(byApi).sort().map((api) => {
    const list = byApi[api];
    const okCount = list.filter((x) => x.成功).length;
    return {
      接口: api,
      调用次数: list.length,
      成功次数: okCount,
      失败次数: list.length - okCount,
      平均耗时毫秒: Math.round(list.reduce((s, x) => s + (x.耗时毫秒 || 0), 0) / Math.max(1, list.length))
    };
  });

  return {
    元信息: {
      导出时间: new Date().toISOString(),
      页面地址: tabUrl || "",
      总记录数: logs.length,
      去重接口数: apiIndex.length
    },
    总览: {
      成功数: logs.filter((x) => x.response?.ok).length,
      失败数: logs.filter((x) => !x.response?.ok).length
    },
    接口索引: apiIndex,
    数据结构摘要: schema,
    按接口分组明细: byApi
  };
}

function render(logs) {
  const total = logs.length;
  const ok = logs.filter((x) => x.response?.ok).length;
  const err = total - ok;
  const uniqApi = new Set(logs.map(endpointKey)).size;
  byId("summary").textContent =
    `总调用数: ${total}\n` +
    `成功: ${ok}\n` +
    `失败: ${err}\n` +
    `去重接口数: ${uniqApi}`;

  byId("schemaView").textContent = JSON.stringify(schemaSummary(logs), null, 2);

  const latest = logs.slice(-120).reverse();
  byId("calls").innerHTML = latest.map((l) => {
    const cls = l.response?.ok ? "ok" : "err";
    return `<div class="call">
      <div><strong>${l.request.method}</strong> ${l.request.url}</div>
      <div class="${cls}">状态=${l.response.status} 耗时=${l.durationMs}ms 类型=${l.kind}</div>
    </div>`;
  }).join("");
}

async function load() {
  const params = new URLSearchParams(location.search);
  const tabId = Number(params.get("tabId") || "0");
  if (!tabId) {
    byId("summary").textContent = "缺少 tabId 参数";
    return;
  }
  byId("tabInfo").textContent = `来源标签页: ${tabId}`;
  const res = await chrome.runtime.sendMessage({ type: "get-tab-logs", tabId });
  const logs = res?.logs || [];
  render(logs);

  byId("exportBtn").onclick = () => {
    const report = buildReadableReport(logs, "");
    const content = JSON.stringify(report, null, 2);
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `接口录制报告-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
}

byId("refreshBtn").addEventListener("click", load);
load();