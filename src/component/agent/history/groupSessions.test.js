import { describe, expect, it } from "vitest";
import { getKeywordColorIndex, groupSessionsByFolder, KEYWORD_COLOR_COUNT } from "./groupSessions";

describe("groupSessionsByFolder", () => {
  const folders = [
    { id: "f10", name: "项目10" },
    { id: "fj", name: "技术调研" },
    { id: "fai", name: "AI 工具" },
    { id: "f2", name: "项目2" },
    { id: "fg", name: "工作" }
  ];

  it("sorts folders by their newest session, empty folders by creation time", () => {
    const sessions = [
      { id: "a", folderId: "fg", lastActiveAt: 100 },
      { id: "b", folderId: "fg", lastActiveAt: 900 },
      { id: "c", folderId: "fai", lastActiveAt: 500 },
      { id: "d", folderId: "f2", updatedAt: 700 }
    ];
    const withCreated = folders.map(f => ({ ...f, createdAt: f.id === "fj" ? 800 : 10 }));
    const { groups } = groupSessionsByFolder(sessions, withCreated);
    expect(groups.map(g => g.folder.id)).toEqual(["fg", "fj", "f2", "fai", "f10"]);
  });

  it("breaks ties by name: latin first, Chinese by pinyin, numbers by value", () => {
    const { groups } = groupSessionsByFolder([], folders);
    expect(groups.map(g => g.folder.name)).toEqual(["AI 工具", "工作", "技术调研", "项目2", "项目10"]);
  });

  it("orders sessions newest first inside folders and in the ungrouped list", () => {
    const sessions = [
      { id: "a", folderId: "fg", lastActiveAt: 100 },
      { id: "b", folderId: "fg", lastActiveAt: 300 },
      { id: "c", lastActiveAt: 50 },
      { id: "d", lastActiveAt: 400 },
      { id: "e", folderId: "deleted", lastActiveAt: 200 }
    ];
    const { groups, ungrouped } = groupSessionsByFolder(sessions, folders);
    expect(groups.find(g => g.folder.id === "fg").sessions.map(s => s.id)).toEqual(["b", "a"]);
    expect(ungrouped.map(s => s.id)).toEqual(["d", "e", "c"]);
  });
});

describe("getKeywordColorIndex", () => {
  it("is stable for the same keyword and stays in range", () => {
    expect(getKeywordColorIndex("Apple Pay")).toBe(getKeywordColorIndex("Apple Pay"));
    expect(getKeywordColorIndex(" apple pay ")).toBe(getKeywordColorIndex("Apple Pay"));
    for (const keyword of ["Pi登录", "vite", "白屏", "中国大陆", "", "x"]) {
      const index = getKeywordColorIndex(keyword);
      expect(index).toBeGreaterThanOrEqual(1);
      expect(index).toBeLessThanOrEqual(KEYWORD_COLOR_COUNT);
    }
  });
});
