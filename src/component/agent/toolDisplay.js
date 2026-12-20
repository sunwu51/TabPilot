export function parseStructuredJson(value, depth = 0) {
  if (isStructuredJson(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!looksLikeJsonText(trimmed)) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "string" && depth < 2 && looksLikeJsonText(parsed.trim())) {
      return parseStructuredJson(parsed, depth + 1);
    }
    return isStructuredJson(parsed) ? parsed : null;
  } catch (_e) {
    return null;
  }
}

function isStructuredJson(value) {
  return Array.isArray(value) || (value !== null && typeof value === "object");
}

function looksLikeJsonText(value) {
  if (!value) return false;
  const first = value[0];
  const last = value[value.length - 1];
  return (first === "{" && last === "}") || (first === "[" && last === "]") || first === "\"";
}
