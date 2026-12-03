// `vless://` share links -> the spec of the "vless" net backend (ported from unkernel-linux-react 0.2.0).
// Browsers can only speak VLESS over WebSocket: `type=ws` with `security=tls` (wss://) or `security=none` (ws://).

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** True for strings that look like a vless:// link (does not validate it). */
export function isVlessLink(s) {
  return typeof s === "string" && /^vless:\/\//i.test(s.trim());
}

/**
 * Parse a `vless://uuid@host:port?type=ws&security=tls&path=...&host=...&sni=...#name` link.
 * Throws an Error explaining why when the link cannot work from a browser.
 */
export function parseVlessLink(link) {
  const raw = link.trim();
  if (!isVlessLink(raw)) throw new Error("not a vless:// link");
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("malformed vless:// link");
  }
  const q = u.searchParams;
  const get = k => (q.get(k) ?? "").trim();
  const warnings = [];

  const uuid = decodeURIComponent(u.username);
  if (!UUID_RE.test(uuid)) throw new Error("vless link: the user part must be a standard UUID");

  const type = (get("type") || "tcp").toLowerCase();
  const security = (get("security") || "none").toLowerCase();
  const flow = get("flow");
  const encryption = get("encryption") || "none";

  if (security === "reality") {
    throw new Error("vless link uses REALITY, which needs raw TCP and a custom TLS handshake; browsers cannot do either. Add a `type=ws` + TLS inbound on the server and use that link.");
  }
  if (type !== "ws") {
    throw new Error(`vless link transport is "${type}"; a browser can only use type=ws (WebSocket).`);
  }
  if (flow) throw new Error(`vless link sets flow=${flow}; flows such as xtls-rprx-vision need raw TCP. Use a ws inbound with an empty flow.`);
  if (encryption !== "none") throw new Error(`vless link sets encryption=${encryption}; only encryption=none is supported.`);
  if (security !== "tls" && security !== "none") throw new Error(`vless link security "${security}" is not supported (use tls or none).`);

  const address = u.hostname;
  if (!address) throw new Error("vless link has no server address");
  const hostParam = get("host");
  const sni = get("sni");
  // A browser's WebSocket uses the URL's host for DNS, the Host header and TLS SNI alike,
  // so a link that "connects to an IP, presents a domain" can only be followed by the domain.
  const host = hostParam || sni || address;
  if (host !== address) warnings.push(`connecting to ${host} instead of ${address}: a browser cannot send a Host/SNI that differs from the address it connects to`);
  if (sni && hostParam && sni !== hostParam) warnings.push(`sni=${sni} ignored: the browser uses ${hostParam} for both Host and SNI`);
  if (get("allowInsecure") === "1" || get("insecure") === "1") warnings.push("allowInsecure is ignored: the browser requires a valid TLS certificate");
  if (get("fp")) warnings.push(`fp=${get("fp")} ignored: the browser's own TLS fingerprint is used`);

  const scheme = security === "tls" ? "wss" : "ws";
  const port = u.port || (security === "tls" ? "443" : "80");
  let path = get("path") || "/";
  if (!path.startsWith("/")) path = "/" + path;
  const hostPart = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const defaultPort = (scheme === "wss" && port === "443") || (scheme === "ws" && port === "80");
  const url = `${scheme}://${hostPart}${defaultPort ? "" : ":" + port}${path}`;

  const name = u.hash ? decodeURIComponent(u.hash.slice(1)) : undefined;
  return { url, uuid, name, warnings };
}
