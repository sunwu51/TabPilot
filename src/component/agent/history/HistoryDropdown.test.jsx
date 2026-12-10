import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { listSessionFolders, listSessions, SESSION_FOLDERS_KEY } from "../../../api/agent/sessions";
import { getChromeStorageSnapshot, resetChromeMock } from "../../../../test/setup";
import HistoryDropdown from "./HistoryDropdown";

const no = () => false;

function Harness({ activeSessionId = "s3", onDeleteSessions = async () => {} }) {
  const [sessions, setSessions] = useState(() => getChromeStorageSnapshot().sessions_index);
  const [folders, setFolders] = useState(() => getChromeStorageSnapshot()[SESSION_FOLDERS_KEY]);
  return (
    <HistoryDropdown
      sessions={sessions}
      folders={folders}
      activeSessionId={activeSessionId}
      deletingSessionIds={new Set()}
      historyClock={10_000}
      isSessionAwaitingApproval={(id) => id === "s2"}
      isSessionLoading={no}
      isSessionQueued={no}
      formatTime={() => "12/9 10:00"}
      hasContextUsage={no}
      onSwitchSession={() => {}}
      onDeleteSession={() => {}}
      onDeleteSessions={onDeleteSessions}
      onFoldersChange={setFolders}
      onRefresh={async () => {
        setSessions(await listSessions());
        setFolders(await listSessionFolders());
      }}
    />
  );
}

function seed() {
  resetChromeMock({
    sessions_index: [
      { id: "s1", title: "工作会话", lastActiveAt: 3000, folderId: "fw", keywords: ["vite"] },
      { id: "s2", title: "调研会话", lastActiveAt: 2000, folderId: "fr" },
      { id: "s3", title: "散会话", lastActiveAt: 1000 }
    ],
    [SESSION_FOLDERS_KEY]: [
      { id: "fw", name: "工作", collapsed: false },
      { id: "fr", name: "AI 调研", collapsed: true }
    ]
  });
}

const titles = () => Array.from(document.querySelectorAll(".chat-history-folder-name, .chat-history-item-title"))
  .map(node => node.firstChild?.textContent || node.textContent);

describe("HistoryDropdown", () => {
  it("resizes from the bottom handle and caps the height at the viewport edge", () => {
    seed();
    render(<Harness />);
    const handle = screen.getByRole("button", { name: "调整历史列表高度" });
    const dropdown = handle.closest(".chat-history-dropdown");
    const capture = vi.fn();
    Object.defineProperty(handle, "setPointerCapture", { value: capture });
    vi.spyOn(dropdown, "getBoundingClientRect").mockReturnValue({ top: 70, height: 420 });
    fireEvent(window, new Event("resize"));

    expect(dropdown.style.height).toBe("");
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 490 });
    expect(capture).toHaveBeenCalledWith(1);
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 590 });
    expect(dropdown.style.height).toBe("520px");
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: window.innerHeight + 100 });
    expect(dropdown.style.height).toBe(`${window.innerHeight - 78}px`);
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 70 });
    expect(dropdown.style.height).toBe("120px");
    fireEvent.pointerUp(handle, { pointerId: 1 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 590 });
    expect(dropdown.style.height).toBe("120px");

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(dropdown.style.height).toBe("444px");
  });

  it("shows folders first by latest activity, hides collapsed contents and flags their status", () => {
    seed();
    render(<Harness />);

    expect(titles()).toEqual(["工作", "工作会话", "AI 调研", "散会话"]);
    const collapsedHead = screen.getByText("AI 调研").closest(".chat-history-folder-head");
    expect(collapsedHead.querySelector(".chat-history-item-status-pending")).not.toBeNull();
    expect(document.querySelector(".chat-history-keyword-badge").getAttribute("data-color")).toMatch(/^[1-6]$/);
  });

  it("opens the folder of the current session without saving it as expanded", () => {
    seed();
    render(<Harness activeSessionId="s2" />);

    expect(screen.getByText("调研会话")).toBeTruthy();
    expect(getChromeStorageSnapshot()[SESSION_FOLDERS_KEY][1].collapsed).toBe(true);
  });

  it("toggles a folder and saves the collapsed state", async () => {
    seed();
    render(<Harness />);

    fireEvent.click(screen.getByText("工作"));

    await waitFor(() => expect(getChromeStorageSnapshot()[SESSION_FOLDERS_KEY][0].collapsed).toBe(true));
    expect(screen.queryByText("工作会话")).toBeNull();
  });

  it("moves a session into a folder from the move menu", async () => {
    seed();
    render(<Harness />);

    fireEvent.click(screen.getByLabelText("移动到目录 散会话"));
    fireEvent.click(screen.getByRole("button", { name: "工作" }));

    await waitFor(() => expect(getChromeStorageSnapshot().sessions_index[2].folderId).toBe("fw"));
    expect(screen.queryByText("未分组")).toBeNull();
  });

  it("creates a folder and shows an error for a duplicate name", async () => {
    seed();
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
    const input = screen.getByPlaceholderText("目录名称，回车创建");
    fireEvent.change(input, { target: { value: "工作" } });
    fireEvent.submit(input.closest("form"));
    expect(await screen.findByText("已经有叫「工作」的目录了")).toBeTruthy();

    fireEvent.change(input, { target: { value: "生活" } });
    fireEvent.submit(input.closest("form"));
    await waitFor(() => expect(getChromeStorageSnapshot()[SESSION_FOLDERS_KEY].map(f => f.name)).toContain("生活"));
  });

  it("deletes a folder only, keeping its sessions as ungrouped", async () => {
    seed();
    const onDeleteSessions = vi.fn(async () => {});
    render(<Harness onDeleteSessions={onDeleteSessions} />);

    fireEvent.click(screen.getByRole("button", { name: "删除目录「工作」" }));
    fireEvent.click(screen.getByRole("button", { name: "只删除目录，1 个会话移到未分组" }));

    await waitFor(() => expect(getChromeStorageSnapshot()[SESSION_FOLDERS_KEY].map(f => f.id)).toEqual(["fr"]));
    expect(onDeleteSessions).not.toHaveBeenCalled();
    expect(getChromeStorageSnapshot().sessions_index[0]).not.toHaveProperty("folderId");
  });

  it("deletes a folder together with its sessions", async () => {
    seed();
    const onDeleteSessions = vi.fn(async () => {});
    render(<Harness onDeleteSessions={onDeleteSessions} />);

    fireEvent.click(screen.getByRole("button", { name: "删除目录「AI 调研」" }));
    fireEvent.click(screen.getByRole("button", { name: "删除目录和里面的 1 个会话" }));

    await waitFor(() => expect(getChromeStorageSnapshot()[SESSION_FOLDERS_KEY].map(f => f.id)).toEqual(["fw"]));
    expect(onDeleteSessions).toHaveBeenCalledWith(["s2"]);
  });

  it("hides the delete confirmation and move menu on an outside click or Escape", () => {
    seed();
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "删除目录「工作」" }));
    expect(screen.getByRole("group", { name: "确认删除目录" })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("group", { name: "确认删除目录" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "删除目录「工作」" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "确认删除目录" })).toBeNull();

    const moveButton = screen.getByLabelText("移动到目录 散会话");
    fireEvent.click(moveButton);
    expect(document.querySelector(".chat-history-move-menu")).not.toBeNull();
    fireEvent.mouseDown(moveButton);
    fireEvent.click(moveButton);
    expect(document.querySelector(".chat-history-move-menu")).toBeNull();
    fireEvent.click(moveButton);
    fireEvent.mouseDown(screen.getByText("工作会话"));
    expect(document.querySelector(".chat-history-move-menu")).toBeNull();
  });
});
