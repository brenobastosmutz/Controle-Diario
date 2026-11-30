(() => {
  const API = "https://controle-diario-api.onrender.com";
  const KEY_SLOT = "controle_diario_sync_key";
  const stores = [
    { key: "controle-diario-v1", namespace: "daily", kind: "object", empty: {} },
    { key: "controle-emprestimos-v1", namespace: "loans", kind: "array", empty: [] },
    { key: "controle-dividas-terceiros-v1", namespace: "debts", kind: "array", empty: [] }
  ];
  const originalSet = Storage.prototype.setItem;
  let ready = false;
  let timer = null;
  let badge;

  function status(message, error = false) {
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "cloudSyncStatus";
      badge.style.cssText = "position:sticky;top:8px;z-index:9999;margin:0 auto 12px;padding:9px 12px;border:1px solid #315b40;border-radius:10px;background:#102219;color:#a8f0bf;font:12px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;text-align:center;max-width:560px";
      document.querySelector("main")?.prepend(badge);
    }
    badge.textContent = message;
    badge.style.borderColor = error ? "#754141" : "#315b40";
    badge.style.background = error ? "#2a1515" : "#102219";
    badge.style.color = error ? "#ffb0b0" : "#a8f0bf";
  }

  function parseLocal(item) {
    try {
      const raw = localStorage.getItem(item.key);
      return raw === null ? item.empty : JSON.parse(raw);
    } catch (_) {
      return item.empty;
    }
  }

  function merge(item, remote, local) {
    if (item.namespace === "loans") {
      const normalize = value => Array.isArray(value) ? { Breno: value, Roberto: [] } :
        (value && typeof value === "object" ? value : { Breno: [], Roberto: [] });
      const r = normalize(remote), l = normalize(local), result = {};
      for (const profile of new Set([...Object.keys(r), ...Object.keys(l), "Breno", "Roberto"])) {
        const map = new Map();
        for (const row of [...(Array.isArray(r[profile]) ? r[profile] : []), ...(Array.isArray(l[profile]) ? l[profile] : [])]) {
          const id = row && row.id != null ? String(row.id) : JSON.stringify(row);
          map.set(id, row);
        }
        result[profile] = [...map.values()];
      }
      return result;
    }
    if (item.kind === "object") return { ...(remote || {}), ...(local || {}) };
    const map = new Map();
    for (const row of [...(Array.isArray(remote) ? remote : []), ...(Array.isArray(local) ? local : [])]) {
      const id = row && row.id != null ? String(row.id) : JSON.stringify(row);
      map.set(id, row);
    }
    return [...map.values()];
  }

  async function request(path, method, body, key) {
    const response = await fetch(API + path, {
      method,
      headers: { "Content-Type": "application/json", "X-Sync-Key": key },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  }

  function scheduleUpload(item, key) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await request("/api/history/" + item.namespace, "PUT", parseLocal(item), key);
        status("Histórico sincronizado com a nuvem");
      } catch (_) {
        status("Sem conexão com a nuvem — dados continuam neste aparelho", true);
      }
    }, 700);
  }

  async function start() {
    const savedKey = localStorage.getItem(KEY_SLOT) || sessionStorage.getItem(KEY_SLOT);
    const key = savedKey || window.prompt("Digite sua chave privada para sincronizar o histórico com o Render:");
    if (!key) {
      status("Sincronização não ativada — dados continuam neste aparelho", true);
      return;
    }
    localStorage.setItem(KEY_SLOT, key.trim());\n    sessionStorage.removeItem(KEY_SLOT);
    status("Conectando e conferindo seu histórico...");
    try {
      let changed = false;
      for (const item of stores) {
        const local = parseLocal(item);
        const result = await request("/api/history/" + item.namespace, "GET", undefined, key.trim());
        const combined = result.data == null ? local : merge(item, result.data, local);
        const combinedText = JSON.stringify(combined);
        const localText = JSON.stringify(local);
        if (combinedText !== localText) {
          originalSet.call(localStorage, item.key, combinedText);
          changed = true;
        }
        if (result.data == null || JSON.stringify(result.data) !== combinedText) {
          await request("/api/history/" + item.namespace, "PUT", combined, key.trim());
        }
      }
      ready = true;
      if (changed && !sessionStorage.getItem("cd_sync_reloaded")) {
        sessionStorage.setItem("cd_sync_reloaded", "1");
        location.reload();
        return;
      }
      sessionStorage.removeItem("cd_sync_reloaded");
      status("Histórico sincronizado com o Render");
    } catch (error) {
      sessionStorage.removeItem(KEY_SLOT);
      status("Falha na sincronização. Os registros locais foram preservados.", true);
    }
  }

  Storage.prototype.setItem = function (key, value) {
    originalSet.call(this, key, value);
    if (this === localStorage && ready) {
      const item = stores.find(entry => entry.key === key);
      if (item) scheduleUpload(item, localStorage.getItem(KEY_SLOT));
    }
  };

  start();
})();