const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";
const WS_BASE = API_BASE.replace(/^http/, "ws");

export async function fetchSources() {
  const res = await fetch(`${API_BASE}/api/sources`);
  if (!res.ok) throw new Error("failed to fetch sources");
  return (await res.json()).sources;
}

export async function fetchRandom(bytes = 32) {
  const res = await fetch(`${API_BASE}/api/random?bytes=${bytes}`);
  if (!res.ok) throw new Error("failed to fetch random output");
  return res.json();
}

export async function verifyDrawPublic(id) {
  const res = await fetch(`${API_BASE}/api/v1/draws/${encodeURIComponent(id)}/verify`);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(body?.error || "verify_failed");
    err.status = res.status;
    throw err;
  }
  return body;
}

export async function fetchChainStatus() {
  const res = await fetch(`${API_BASE}/api/v1/chain/verify`);
  if (!res.ok) throw new Error("failed to fetch chain status");
  return res.json();
}

export async function startCheckout(email) {
  const res = await fetch(`${API_BASE}/api/v1/billing/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, ...body };
}

/** Connects to the live feed. Returns a cleanup function. */
export function connectLiveFeed({ onContribution, onSnapshot, onStatus }) {
  let ws;
  let closedByUs = false;
  let retryTimer;

  function connect() {
    ws = new WebSocket(`${WS_BASE}/ws`);
    ws.onopen = () => onStatus?.("connected");
    ws.onclose = () => {
      onStatus?.("disconnected");
      if (!closedByUs) retryTimer = setTimeout(connect, 2000);
    };
    ws.onerror = () => ws.close();
    ws.onmessage = (msg) => {
      try {
        const data = JSON.parse(msg.data);
        if (data.type === "contribution") onContribution?.(data.event);
        if (data.type === "snapshot") onSnapshot?.(data.sources);
      } catch {
        /* ignore malformed frame */
      }
    };
  }
  connect();

  return () => {
    closedByUs = true;
    clearTimeout(retryTimer);
    ws?.close();
  };
}
