/**
 * The task card widget page (MCP Apps), under 20 KB, no network.
 *
 * Vendor contracts, read raw on 2026-12-11:
 * - https://developers.openai.com/plugins/build/chatgpt-ui.md : the tool links
 *   its UI with `_meta.ui.resourceUri` (alias `_meta["openai/outputTemplate"]`);
 *   the resource mime type is `text/html;profile=mcp-app`; the UI receives
 *   results through the `ui/notifications/tool-result` JSON-RPC message over
 *   `postMessage` (alias `window.openai.toolOutput`).
 * - https://modelcontextprotocol.io/extensions/apps/overview.md : the same
 *   `_meta.ui.resourceUri` and `ui/*` bridge. The handshake (`ui/initialize`
 *   request, then a `ui/notifications/initialized` notification; the host sends
 *   nothing before it) is from the spec file it links:
 *   modelcontextprotocol/ext-apps specification/2026-01-26/apps.mdx.
 *
 * Text goes in through `textContent` only, so task fields are never parsed as HTML.
 */
export const TASK_CARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Task</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,-apple-system,sans-serif}
body{margin:0;padding:12px}
.card{border:1px solid rgba(128,128,128,.35);border-radius:10px;padding:14px;max-width:520px}
.key{font-size:12px;opacity:.7;margin:0 0 4px}
.title{font-size:16px;font-weight:600;margin:0 0 10px;overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 12px;font-size:13px}
dt{opacity:.7}
dd{margin:0}
a{display:inline-block;font-size:13px;padding:5px 12px;border-radius:6px;border:1px solid currentColor;text-decoration:none;color:inherit}
.empty{opacity:.7;font-size:13px}
</style>
</head>
<body>
<div class="card" id="card"><p class="empty" id="empty">Waiting for the task...</p></div>
<script>
(function () {
  var card = document.getElementById("card");
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function render(t) {
    if (!t || typeof t !== "object" || !t.id) return;
    card.textContent = "";
    if (t.key) card.appendChild(el("p", "key", String(t.key)));
    card.appendChild(el("h1", "title", String(t.title)));
    var dl = el("dl");
    [["Status", t.status], ["Priority", t.priority], ["Assignee", t.assigneeName], ["Due", t.dueDate]].forEach(function (r) {
      if (!r[1]) return;
      dl.appendChild(el("dt", "", r[0]));
      dl.appendChild(el("dd", "", String(r[1])));
    });
    card.appendChild(dl);
    if (typeof t.url === "string" && /^https?:\\/\\//i.test(t.url)) {
      var a = el("a", "", "Open");
      a.href = t.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      card.appendChild(a);
    }
  }
  window.addEventListener("message", function (e) {
    var m = e.data;
    if (e.source !== window.parent) return;
    if (m && m.jsonrpc === "2.0" && m.id === 1 && !m.method) {
      window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} }, "*");
      return;
    }
    if (!m || m.jsonrpc !== "2.0" || m.method !== "ui/notifications/tool-result") return;
    var p = m.params || {};
    render(p.structuredContent || p.toolOutput);
  });
  if (window.openai && window.openai.toolOutput) render(window.openai.toolOutput);
  window.addEventListener("openai:set_globals", function () {
    if (window.openai) render(window.openai.toolOutput);
  });
  try {
    window.parent.postMessage({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: {
      appInfo: { name: "kaneo-task-card", version: "1.0.0" }, appCapabilities: {}, protocolVersion: "2026-01-26"
    } }, "*");
  } catch (err) {}
})();
</script>
</body>
</html>
`;
