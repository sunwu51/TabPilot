import { API_TYPES, normalizeApiType } from "./config";
import { buildLlmAuthHeaders } from "./modelProfiles";

export function providerLabel(baseUrl) {
  try {
    const { hostname, host } = new URL(baseUrl);
    if (!hostname.includes(".") || /^[\d.]+$/.test(hostname) || hostname.includes(":")) return host;
    const parts = hostname.split(".");
    const compound = /\.(com|co|org|net)\.[a-z]{2}$/.test(hostname);
    return parts.at(compound ? -3 : -2) || hostname;
  } catch {
    return "";
  }
}

export function sameConnection(a, b) {
  if (normalizeApiType(a.apiType) !== normalizeApiType(b.apiType)) return false;
  if (a.apiType === API_TYPES.OPENAI_SUBSCRIPTION) {
    return (a.credentialId || a.id) === (b.credentialId || b.id);
  }
  return a.baseUrl === b.baseUrl && a.apiKey === b.apiKey;
}

export function groupProviders(profiles) {
  const groups = [];
  for (const profile of profiles) {
    const subscription = profile.apiType === API_TYPES.OPENAI_SUBSCRIPTION;
    let group = groups.find(({ models }) => {
      const first = models[0];
      if (!sameConnection(first, profile)) return false;
      return subscription || first.providerId === profile.providerId;
    });
    if (!group) {
      const name = subscription ? "ChatGPT · " + (profile.email || profile.accountId || "Subscription")
        : profile.providerName || providerLabel(profile.baseUrl) || "API";
      group = { id: profile.providerId || "provider_" + profile.id, name, models: [], subscription };
      groups.push(group);
    }
    group.models.push(profile);
  }
  const counts = new Map();
  for (const group of groups) {
    const count = (counts.get(group.name) || 0) + 1;
    counts.set(group.name, count);
    group.label = count === 1 ? group.name : group.name + " · " + count;
  }
  return groups;
}

// Use the first profile ID for legacy groups so no secret becomes part of a UI key.
export function withProviderIds(profiles) {
  const byId = new Map();
  for (const group of groupProviders(profiles)) {
    for (const item of group.models) {
      byId.set(item.id, group.subscription ? item : { ...item, providerId: group.id, providerName: group.name });
    }
  }
  return profiles.map(item => byId.get(item.id));
}

export function modelsUrl(baseUrl) {
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol)) throw new TypeError("Invalid API URL");
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path ? path.replace(/\/(chat\/completions|responses|messages|models)$/i, "") + "/models" : "/v1/models";
  url.hash = "";
  return url;
}

export async function fetchModelIds(connection, signal) {
  const url = modelsUrl(connection.baseUrl);
  const anthropic = connection.apiType === API_TYPES.ANTHROPIC;
  const headers = anthropic
    ? { ...buildLlmAuthHeaders(connection, "x-api-key"), "anthropic-version": "2023-06-01" }
    : buildLlmAuthHeaders(connection);
  const ids = new Set();
  const cursors = new Set();
  let cursor;
  do {
    const response = await fetch(url.href, { headers, signal, redirect: "error", credentials: "omit" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const page = await response.json();
    const rows = Array.isArray(page) ? page : page?.data;
    if (!Array.isArray(rows)) throw new TypeError("Invalid model list");
    for (const row of rows) {
      const id = typeof row === "string" ? row : row?.id;
      if (typeof id === "string" && id.trim()) ids.add(id.trim());
    }
    cursor = page.has_more && page.last_id;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated model list cursor");
    if (cursor) {
      cursors.add(cursor);
      url.searchParams.set("after_id", cursor);
    }
  } while (cursor);
  return [...ids];
}
