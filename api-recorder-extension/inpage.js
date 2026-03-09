(function () {
  if (window.__apiRecorderMainInstalled) return;
  window.__apiRecorderMainInstalled = true;

  const MAX_TEXT = 20000;
  let lastClick = null;

  function nowIso() { return new Date().toISOString(); }
  function safeString(v) {
    try { return typeof v === "string" ? v : JSON.stringify(v); }
    catch (e) { return String(v); }
  }
  function truncate(text) {
    if (!text || text.length <= MAX_TEXT) return text || "";
    return text.slice(0, MAX_TEXT) + "...<truncated>";
  }
  function sanitize(value) {
    if (value === null || value === undefined) return value;
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.map((v) => sanitize(v));
    if (typeof value === "object") {
      const out = {};
      for (const k in value) out[k] = sanitize(value[k]);
      return out;
    }
    return String(value);
  }
  function maybeParseJson(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) { return null; }
  }
  function normalizeHeaders(headersLike) {
    if (!headersLike) return null;
    try {
      if (headersLike instanceof Headers) return Object.fromEntries(headersLike.entries());
      if (Array.isArray(headersLike)) return Object.fromEntries(headersLike);
      if (typeof headersLike === "object") return headersLike;
    } catch (e) {}
    return null;
  }
  function buildClickContext() {
    return lastClick ? { text: lastClick.text, selector: lastClick.selector, at: lastClick.at } : null;
  }

  function emit(payload) {
    window.postMessage({ __apiRecorderBridge: true, type: "api-log", payload }, "*");
  }

  document.addEventListener("click", function (evt) {
    const el = evt.target && evt.target.closest("button,a,[role='button'],.btn,.el-button,.ant-btn");
    if (!el) return;
    const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 200);
    if (!text) return;
    lastClick = { text, selector: el.tagName.toLowerCase() + (el.id ? ("#" + el.id) : ""), at: nowIso() };
  }, true);

  const rawFetch = window.fetch;
  window.fetch = async function (input, init) {
    init = init || {};
    const startAt = performance.now();
    const requestAt = nowIso();
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const method = String(init.method || (input && input.method) || "GET").toUpperCase();
    const reqHeaders = normalizeHeaders(init.headers || (input && input.headers));
    const reqBodyRaw = init.body ? safeString(init.body) : null;

    try {
      const resp = await rawFetch.apply(this, arguments);
      const cloned = resp.clone();
      const respText = await cloned.text().catch(() => "");
      emit({
        kind: "fetch",
        at: requestAt,
        pageUrl: location.href,
        clickContext: buildClickContext(),
        request: {
          method,
          url,
          headers: sanitize(reqHeaders),
          bodyText: truncate(reqBodyRaw || ""),
          bodyJson: sanitize(maybeParseJson(reqBodyRaw || ""))
        },
        response: {
          status: resp.status,
          ok: resp.ok,
          headers: sanitize(Object.fromEntries(resp.headers.entries())),
          bodyText: truncate(respText || ""),
          bodyJson: sanitize(maybeParseJson(respText || ""))
        },
        durationMs: Math.round(performance.now() - startAt)
      });
      return resp;
    } catch (err) {
      emit({
        kind: "fetch",
        at: requestAt,
        pageUrl: location.href,
        clickContext: buildClickContext(),
        request: {
          method,
          url,
          headers: sanitize(reqHeaders),
          bodyText: truncate(reqBodyRaw || ""),
          bodyJson: sanitize(maybeParseJson(reqBodyRaw || ""))
        },
        response: { status: "ERROR", ok: false, error: String(err) },
        durationMs: Math.round(performance.now() - startAt)
      });
      throw err;
    }
  };

  const rawOpen = XMLHttpRequest.prototype.open;
  const rawSend = XMLHttpRequest.prototype.send;
  const rawSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__apiRecorder = {
      method: String(method || "GET").toUpperCase(),
      url: String(url || ""),
      startedAtMs: 0,
      startedAtIso: "",
      requestHeaders: {}
    };
    return rawOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (key, value) {
    if (this.__apiRecorder) this.__apiRecorder.requestHeaders[key] = value;
    return rawSetRequestHeader.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const rec = this.__apiRecorder || {
      method: "GET",
      url: "",
      startedAtMs: 0,
      startedAtIso: nowIso(),
      requestHeaders: {}
    };
    rec.startedAtMs = performance.now();
    rec.startedAtIso = nowIso();
    rec.requestBody = body == null ? "" : safeString(body);

    this.addEventListener("loadend", () => {
      const respText = typeof this.responseText === "string" ? this.responseText : "";
      emit({
        kind: "xhr",
        at: rec.startedAtIso,
        pageUrl: location.href,
        clickContext: buildClickContext(),
        request: {
          method: rec.method,
          url: rec.url,
          headers: sanitize(rec.requestHeaders),
          bodyText: truncate(rec.requestBody || ""),
          bodyJson: sanitize(maybeParseJson(rec.requestBody || ""))
        },
        response: {
          status: this.status,
          ok: this.status >= 200 && this.status < 400,
          headers: this.getAllResponseHeaders() || "",
          bodyText: truncate(respText || ""),
          bodyJson: sanitize(maybeParseJson(respText || ""))
        },
        durationMs: Math.round(performance.now() - rec.startedAtMs)
      });
    });
    return rawSend.apply(this, arguments);
  };
})();