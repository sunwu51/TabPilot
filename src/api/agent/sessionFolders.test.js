import { describe, expect, it } from "vitest";
import {
  createSessionFolder,
  deleteSessionFolder,
  listSessionFolders,
  moveSessionToFolder,
  renameSessionFolder,
  SESSION_FOLDERS_KEY,
  setSessionFolderCollapsed,
  validateSessionFolderName
} from "./sessions";
import { getChromeStorageSnapshot, resetChromeMock } from "../../../test/setup";

describe("session folders", () => {
  it("creates folders and rejects empty or duplicate names", async () => {
    resetChromeMock({ sessions_index: [] });

    const created = await createSessionFolder("  工作  ");
    const duplicate = await createSessionFolder("工作");
    const duplicateCase = await createSessionFolder("ai");
    await createSessionFolder("AI");
    const duplicateCase2 = await createSessionFolder("ai");
    const empty = await createSessionFolder("   ");

    expect(created).toMatchObject({ error: "", folder: { name: "工作", collapsed: false } });
    expect(duplicate.error).toBe("duplicate");
    expect(duplicateCase.error).toBe("");
    expect(duplicateCase2.error).toBe("duplicate");
    expect(empty.error).toBe("empty");
    expect((await listSessionFolders()).map(f => f.name)).toEqual(["工作", "ai"]);
  });

  it("validates names against other folders only when renaming", () => {
    const folders = [{ id: "a", name: "工作" }, { id: "b", name: "调研" }];
    expect(validateSessionFolderName("工作", folders, "a").error).toBe("");
    expect(validateSessionFolderName("调研", folders, "a").error).toBe("duplicate");
  });

  it("renames, collapses and moves sessions in and out of folders", async () => {
    resetChromeMock({ sessions_index: [{ id: "s1", title: "A", updatedAt: 1 }] });
    const { folder } = await createSessionFolder("工作");

    expect((await renameSessionFolder(folder.id, "项目")).folder.name).toBe("项目");
    expect((await setSessionFolderCollapsed(folder.id, true))[0].collapsed).toBe(true);

    expect(await moveSessionToFolder("s1", folder.id)).toBe(true);
    expect(getChromeStorageSnapshot().sessions_index[0].folderId).toBe(folder.id);
    expect(await moveSessionToFolder("s1", "missing")).toBe(false);
    expect(getChromeStorageSnapshot().sessions_index[0].folderId).toBe(folder.id);

    expect(await moveSessionToFolder("s1", "")).toBe(true);
    expect(getChromeStorageSnapshot().sessions_index[0]).not.toHaveProperty("folderId");
  });

  it("deletes a folder and keeps its sessions as ungrouped", async () => {
    resetChromeMock({
      sessions_index: [
        { id: "s1", title: "A", updatedAt: 1, folderId: "f1" },
        { id: "s2", title: "B", updatedAt: 1, folderId: "f2" }
      ],
      [SESSION_FOLDERS_KEY]: [{ id: "f1", name: "一" }, { id: "f2", name: "二" }]
    });

    await deleteSessionFolder("f1");

    const snapshot = getChromeStorageSnapshot();
    expect(snapshot[SESSION_FOLDERS_KEY].map(f => f.id)).toEqual(["f2"]);
    expect(snapshot.sessions_index.map(s => s.id)).toEqual(["s1", "s2"]);
    expect(snapshot.sessions_index[0]).not.toHaveProperty("folderId");
    expect(snapshot.sessions_index[1].folderId).toBe("f2");
  });
});
