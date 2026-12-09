import { getSessionActivityTime } from "../../../api/agent/sessions";

const folderNameCollator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

const HAN_START = /^\p{Script=Han}/u;

/**
 * Folder name order: names starting with Latin letters, digits or symbols come first (as
 * in plain string order), then Chinese names by pinyin. Digits compare by value ("项目2"
 * before "项目10"). The zh collator alone would put Han before Latin.
 */
export function compareFolderNames(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  const scriptOrder = Number(HAN_START.test(left)) - Number(HAN_START.test(right));
  return scriptOrder || folderNameCollator.compare(left, right);
}

const byActivityDesc = (a, b) => getSessionActivityTime(b) - getSessionActivityTime(a);

/**
 * Split the history list into folders (always first) and ungrouped sessions. Folders are
 * ordered by their newest session's activity time, newest first; an empty folder uses its
 * creation time, and ties fall back to the name. Sessions in each part are newest first.
 * A folderId that no longer matches a folder counts as ungrouped.
 * @param {Array<{id: string, folderId?: string}>} sessions
 * @param {Array<{id: string, name: string, createdAt?: number}>} folders
 * @returns {{groups: Array<{folder: object, sessions: Array}>, ungrouped: Array}}
 */
export function groupSessionsByFolder(sessions, folders) {
  const safeFolders = Array.isArray(folders) ? folders : [];
  const buckets = new Map(safeFolders.map(folder => [folder.id, []]));
  const ungrouped = [];
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const bucket = session?.folderId ? buckets.get(session.folderId) : null;
    if (bucket) bucket.push(session);
    else ungrouped.push(session);
  }
  const groups = safeFolders
    .map(folder => {
      const folderSessions = buckets.get(folder.id).sort(byActivityDesc);
      const activityTime = folderSessions.length > 0
        ? getSessionActivityTime(folderSessions[0])
        : Number(folder.createdAt) || 0;
      return { folder, sessions: folderSessions, activityTime };
    })
    .sort((a, b) => (b.activityTime - a.activityTime) || compareFolderNames(a.folder.name, b.folder.name));
  return { groups, ungrouped: ungrouped.sort(byActivityDesc) };
}

export const KEYWORD_COLOR_COUNT = 6;

/** Stable 1-based color slot for a keyword, so the same keyword looks the same everywhere. */
export function getKeywordColorIndex(keyword) {
  let hash = 0;
  for (const char of String(keyword || "").trim().toLocaleLowerCase()) {
    hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  }
  return (hash % KEYWORD_COLOR_COUNT) + 1;
}
