(function () {
  if (window.__apiRecorderBridgeInstalled) return;
  window.__apiRecorderBridgeInstalled = true;

  let overlay = null;
  let overlayHeader = null;
  let overlayDetailBtn = null;
  let dragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.id = "__api_recorder_overlay_ext__";
    overlay.style.position = "fixed";
    overlay.style.right = "16px";
    overlay.style.bottom = "16px";
    overlay.style.zIndex = "2147483647";
    overlay.style.background = "rgba(17,24,39,.92)";
    overlay.style.color = "#fff";
    overlay.style.minWidth = "180px";
    overlay.style.borderRadius = "10px";
    overlay.style.fontSize = "12px";
    overlay.style.lineHeight = "1.5";
    overlay.style.fontFamily = "Segoe UI, PingFang SC, Microsoft YaHei, sans-serif";
    overlay.style.boxShadow = "0 8px 24px rgba(0,0,0,.28)";
    overlay.style.userSelect = "none";

    overlayHeader = document.createElement("div");
    overlayHeader.style.display = "flex";
    overlayHeader.style.alignItems = "center";
    overlayHeader.style.justifyContent = "space-between";
    overlayHeader.style.padding = "8px 10px";
    overlayHeader.style.cursor = "move";
    overlayHeader.style.borderBottom = "1px solid rgba(255,255,255,.12)";

    const title = document.createElement("span");
    title.textContent = "接口录制器";
    title.style.fontWeight = "600";

    overlayDetailBtn = document.createElement("button");
    overlayDetailBtn.textContent = "详情";
    overlayDetailBtn.style.background = "#2563eb";
    overlayDetailBtn.style.color = "#fff";
    overlayDetailBtn.style.border = "none";
    overlayDetailBtn.style.borderRadius = "6px";
    overlayDetailBtn.style.padding = "2px 8px";
    overlayDetailBtn.style.fontSize = "12px";
    overlayDetailBtn.style.cursor = "pointer";
    overlayDetailBtn.style.pointerEvents = "auto";
    overlayDetailBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        const res = await chrome.runtime.sendMessage({ type: "open-extension-popup" });
        if (!res?.ok) {
          overlayDetailBtn.textContent = "请点扩展图标";
          setTimeout(() => {
            overlayDetailBtn.textContent = "详情";
          }, 1500);
        }
      } catch (err) {
        overlayDetailBtn.textContent = "请点扩展图标";
        setTimeout(() => {
          overlayDetailBtn.textContent = "详情";
        }, 1500);
      }
    });

    overlayHeader.appendChild(title);
    overlayHeader.appendChild(overlayDetailBtn);

    const body = document.createElement("div");
    body.id = "__api_recorder_overlay_body__";
    body.style.padding = "8px 10px";
    body.style.whiteSpace = "pre-line";

    overlay.appendChild(overlayHeader);
    overlay.appendChild(body);
    (document.documentElement || document.body).appendChild(overlay);

    overlayHeader.addEventListener("mousedown", (e) => {
      dragging = true;
      const rect = overlay.getBoundingClientRect();
      dragOffsetX = e.clientX - rect.left;
      dragOffsetY = e.clientY - rect.top;
      overlay.style.right = "auto";
      overlay.style.bottom = "auto";
      overlay.style.left = rect.left + "px";
      overlay.style.top = rect.top + "px";
      e.preventDefault();
    });

    document.addEventListener("mousemove", (e) => {
      if (!dragging || !overlay) return;
      overlay.style.left = Math.max(0, e.clientX - dragOffsetX) + "px";
      overlay.style.top = Math.max(0, e.clientY - dragOffsetY) + "px";
    });

    document.addEventListener("mouseup", () => {
      dragging = false;
    });

    return overlay;
  }

  function renderState(state) {
    const enabled = !!state?.enabled;
    const count = Number(state?.count || 0);
    if (!enabled) {
      if (overlay) {
        overlay.style.display = "none";
      }
      return;
    }

    const box = ensureOverlay();
    box.style.display = "block";
    box.style.border = "1px solid #34d399";
    const body = document.getElementById("__api_recorder_overlay_body__");
    if (body) {
      body.textContent = `状态: 录制中\n已记录: ${count} 条\n点击【详情】打开插件弹窗`;
    }
  }

  // 页面主环境日志 -> 扩展后台
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__apiRecorderBridge !== true) return;
    if (data.type === "api-log" && data.payload) {
      try {
        chrome.runtime.sendMessage({ type: "api-log", payload: data.payload });
      } catch (e) {
        // ignore
      }
    }
  });

  // 后台状态 -> 浮窗和主环境
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "recording-state" || !msg.state) return;
    renderState(msg.state);
    window.postMessage(
      {
        __apiRecorderControl: true,
        type: "state-update",
        state: msg.state
      },
      "*"
    );
  });

  chrome.runtime
    .sendMessage({ type: "get-self-state" })
    .then((res) => {
      const st = res?.state || { enabled: false, count: 0 };
      renderState(st);
      window.postMessage(
        {
          __apiRecorderControl: true,
          type: "state-update",
          state: st
        },
        "*"
      );
    })
    .catch(() => {});
})();