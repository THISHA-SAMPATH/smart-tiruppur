// Browser callers must route exclusively through same-origin Next.js API proxies.
// Server-only upstream URLs are configured exclusively via LEDGER_INTERNAL_URL,
// GROUNDWATER_INTERNAL_URL, and INFERENCE_INTERNAL_URL (never NEXT_PUBLIC_*).

export const LEDGER_PROXY_BASE = "/api/ledger";
export const GROUNDWATER_PROXY_BASE = "/api/groundwater";
export const PUBLIC_VERIFY_PROXY_BASE = "/api/public/verify";
export const INFERENCE_PROXY_BASE = "/api/inference";
