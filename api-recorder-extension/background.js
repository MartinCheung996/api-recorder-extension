const MAX_LOGS_PER_TAB = 2000;

function keyOfTabLogs(tabId) {
  return `api_logs_tab_${tabId}`;
}

function keyOfTabState(tabId) {
  return `api_state_tab_${tabId}`;
}

function storageGet(key, defaultValue) {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (res) => {
      if (res && Object.prototype.hasOwnProperty.call(res, key)) {
        resolve(res[key]);
      } else {
        resolve(defaultValue);
      }
    });
  });
}

function storageSet(key, value) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [key]: value }, () => resolve());
  });
}

function storageRemove(key) {
  return new Promise((resolve) => {
    chrome.storage.local.remove([key], () => resolve());
  });
}

async function getTabLogs(tabId) {
  return storageGet(keyOfTabLogs(tabId), []);
}

async function setTabLogs(tabId, logs) {
  await storageSet(keyOfTabLogs(tabId), logs);
}

async function getTabState(tabId) {
  return storageGet(keyOfTabState(tabId), { enabled: false, count: 0 });
}

async function setTabState(tabId, state) {
  await storageSet(keyOfTabState(tabId), state);
}

async function notifyTabState(tabId, state) {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: "recording-state",
      tabId,
      state
    });
  } catch (e) {
    // 页面未注入或标签不可用时忽略
  }
}

async function ensureMainWorldInjected(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["inpage.js"],
      world: "MAIN"
    });
  } catch (e) {
    // 页面不支持注入（如 chrome://）时忽略
  }
}

async function appendLog(tabId, payload) {
  const logs = await getTabLogs(tabId);
  logs.push(payload);
  if (logs.length > MAX_LOGS_PER_TAB) {
    logs.splice(0, logs.length - MAX_LOGS_PER_TAB);
  }
  await setTabLogs(tabId, logs);
  return logs.length;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const senderTabId = sender.tab?.id;

    if (msg?.type === "api-log" && typeof senderTabId === "number") {
      const state = await getTabState(senderTabId);
      if (!state.enabled) {
        sendResponse({ ok: true, skipped: true });
        return;
      }
      const count = await appendLog(senderTabId, msg.payload);
      const nextState = { enabled: true, count };
      await setTabState(senderTabId, nextState);
      await notifyTabState(senderTabId, nextState);
      sendResponse({ ok: true, count });
      return;
    }

    if (msg?.type === "get-tab-logs") {
      const tabId = msg.tabId;
      if (typeof tabId !== "number") {
        sendResponse({ logs: [] });
        return;
      }
      const logs = await getTabLogs(tabId);
      sendResponse({ logs });
      return;
    }

    if (msg?.type === "clear-tab-logs") {
      const tabId = msg.tabId;
      if (typeof tabId === "number") {
        await setTabLogs(tabId, []);
        const prev = await getTabState(tabId);
        const nextState = { enabled: !!prev.enabled, count: 0 };
        await setTabState(tabId, nextState);
        await notifyTabState(tabId, nextState);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "get-tab-state") {
      const tabId = msg.tabId;
      if (typeof tabId !== "number") {
        sendResponse({ state: { enabled: false, count: 0 } });
        return;
      }
      const state = await getTabState(tabId);
      sendResponse({ state });
      return;
    }

    if (msg?.type === "get-self-state") {
      if (typeof senderTabId !== "number") {
        sendResponse({ state: { enabled: false, count: 0 } });
        return;
      }
      const state = await getTabState(senderTabId);
      sendResponse({ state });
      return;
    }

    if (msg?.type === "set-tab-recording") {
      const tabId = msg.tabId;
      const enabled = !!msg.enabled;
      if (typeof tabId !== "number") {
        sendResponse({ ok: false, error: "invalid tabId" });
        return;
      }
      await ensureMainWorldInjected(tabId);
      const logs = await getTabLogs(tabId);
      const state = { enabled, count: logs.length };
      await setTabState(tabId, state);
      await notifyTabState(tabId, state);
      sendResponse({ ok: true, state });
      return;
    }

    if (msg?.type === "open-extension-popup") {
      try {
        const windowId = sender.tab?.windowId;
        if (typeof windowId === "number") {
          await chrome.action.openPopup({ windowId });
        } else {
          await chrome.action.openPopup();
        }
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
      return;
    }
  })().catch((e) => {
    sendResponse({ ok: false, error: String(e) });
  });

  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  storageRemove(keyOfTabLogs(tabId));
  storageRemove(keyOfTabState(tabId));
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== "complete") return;
  await ensureMainWorldInjected(tabId);
  const state = await getTabState(tabId);
  await notifyTabState(tabId, state);
});
