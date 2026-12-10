import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../../i18n";
import {
  createSessionFolder,
  deleteSessionFolder,
  getSessionActivityTime,
  moveSessionToFolder,
  renameSessionFolder,
  SESSION_FOLDER_NAME_MAX_LENGTH,
  setSessionFolderCollapsed
} from "../../../api/agent/sessions";
import { formatContextUsageK } from "../panel/utils/llmStats";
import { formatRelativeTime } from "../panel/utils/relativeTime";
import { getKeywordColorIndex, groupSessionsByFolder } from "./groupSessions";
import {
  CheckIcon,
  CloseIcon,
  FolderIcon,
  FolderOutIcon,
  FolderPlusIcon,
  FolderRemoveIcon,
  MoveIcon,
  PencilIcon,
  TrashIcon
} from "../panel/components/AgentIcons";

const SESSION_DRAG_TYPE = "application/x-tabmanager-session";
const UNGROUPED_DROP = "__ungrouped__";
const AUTO_EXPAND_DELAY_MS = 600;
const MIN_HISTORY_HEIGHT = 120;
const HISTORY_BOTTOM_MARGIN = 8;

function folderNameError(error, name) {
  if (error === "empty") return tr("目录名称不能为空", "Folder name can't be empty");
  if (error === "duplicate") return tr(`已经有叫「${name}」的目录了`, `A folder named "${name}" already exists`);
  if (error === "missing") return tr("目录已被删除", "This folder was deleted");
  return "";
}

/**
 * Close a popup row on a pointer press outside it, or on Escape. Presses on its own
 * toggle buttons (`data-popup-toggle={kind}`) are left to their click handler.
 */
function useDismissOnOutside(open, ref, kind, onClose) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (e) => {
      if (!ref.current || ref.current.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest(`[data-popup-toggle="${kind}"]`)) return;
      onCloseRef.current();
    };
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, ref, kind]);
}

/** Icon-only button; the label shows as a tooltip on hover and is read by screen readers. */
function IconButton({ label, icon, variant = "", className = "", ...props }) {
  const classes = ["chat-history-icon-btn", variant ? `chat-history-icon-btn-${variant}` : "", className]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="button" className={classes} title={label} aria-label={label} {...props}>
      {icon}
    </button>
  );
}

/**
 * History dropdown: folders first (by name), then ungrouped sessions (newest first).
 * Sessions move between folders by drag and drop or through the ⇄ menu.
 */
export default function HistoryDropdown({
  sessions,
  folders,
  activeSessionId,
  deletingSessionIds,
  historyClock,
  isSessionAwaitingApproval,
  isSessionLoading,
  isSessionQueued,
  formatTime,
  hasContextUsage,
  onSwitchSession,
  onDeleteSession,
  onDeleteSessions,
  onFoldersChange,
  onRefresh
}) {
  const { groups, ungrouped } = useMemo(() => groupSessionsByFolder(sessions, folders), [sessions, folders]);
  // The folder holding the current session opens with the dropdown, without saving that.
  const [autoOpenFolderId, setAutoOpenFolderId] = useState(() => {
    const active = sessions.find(s => s.id === activeSessionId);
    return active?.folderId || "";
  });
  const [creating, setCreating] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createError, setCreateError] = useState("");
  const [pendingMoveSessionId, setPendingMoveSessionId] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState("");
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState("");
  const [moveMenuSessionId, setMoveMenuSessionId] = useState("");
  const [draggingSessionId, setDraggingSessionId] = useState("");
  const [dropTarget, setDropTarget] = useState("");
  const draggingRef = useRef("");
  const autoExpandRef = useRef({ folderId: "", timer: null });
  const dropdownRef = useRef(null);
  const scrollRef = useRef(null);
  const resizeDragRef = useRef(null);
  const [height, setHeight] = useState(null);
  const [availableHeight, setAvailableHeight] = useState(null);

  useLayoutEffect(() => {
    function measureAvailableHeight() {
      const top = dropdownRef.current.getBoundingClientRect().top;
      setAvailableHeight(Math.max(0, Math.floor(window.innerHeight - top - HISTORY_BOTTOM_MARGIN)));
    }
    measureAvailableHeight();
    window.addEventListener("resize", measureAvailableHeight);
    return () => window.removeEventListener("resize", measureAvailableHeight);
  }, []);

  function resizeHistory(nextHeight) {
    const limit = availableHeight ?? window.innerHeight;
    setHeight(Math.min(limit, Math.max(MIN_HISTORY_HEIGHT, Math.round(nextHeight))));
  }

  function startResize(event) {
    if (event.button !== 0 || resizeDragRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: dropdownRef.current.getBoundingClientRect().height
    };
  }

  function moveResize(event) {
    const drag = resizeDragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      resizeHistory(drag.startHeight + event.clientY - drag.startY);
    }
  }

  function endResize(event) {
    if (resizeDragRef.current?.pointerId === event.pointerId) resizeDragRef.current = null;
  }
  const busyRef = useRef(false);
  // Mirrors renamingFolderId so a blur fired after Escape can't save the draft.
  const renamingRef = useRef("");

  useEffect(() => () => clearTimeout(autoExpandRef.current.timer), []);

  const confirmDeleteRef = useRef(null);
  const moveMenuRef = useRef(null);
  useDismissOnOutside(!!confirmDeleteFolderId, confirmDeleteRef, "delete-folder", () => setConfirmDeleteFolderId(""));
  useDismissOnOutside(!!moveMenuSessionId, moveMenuRef, "move", () => setMoveMenuSessionId(""));

  const isFolderOpen = (folder) => !folder.collapsed || folder.id === autoOpenFolderId;
  const folderIds = useMemo(() => new Set(folders.map(f => f.id)), [folders]);
  const sessionFolderId = (session) => (session?.folderId && folderIds.has(session.folderId) ? session.folderId : "");

  async function runFolderAction(action) {
    if (busyRef.current) return null;
    busyRef.current = true;
    try {
      return await action();
    } finally {
      busyRef.current = false;
      await onRefresh();
    }
  }

  async function toggleFolder(folder) {
    const open = isFolderOpen(folder);
    if (folder.id === autoOpenFolderId) setAutoOpenFolderId("");
    const nextFolders = folders.map(f => (f.id === folder.id ? { ...f, collapsed: open } : f));
    onFoldersChange(nextFolders);
    onFoldersChange(await setSessionFolderCollapsed(folder.id, open));
  }

  async function expandFolder(folderId) {
    const folder = folders.find(f => f.id === folderId);
    if (!folder || !folder.collapsed) return;
    onFoldersChange(folders.map(f => (f.id === folderId ? { ...f, collapsed: false } : f)));
    onFoldersChange(await setSessionFolderCollapsed(folderId, false));
  }

  async function moveSession(sessionId, folderId) {
    setMoveMenuSessionId("");
    const session = sessions.find(s => s.id === sessionId);
    if (!session || sessionFolderId(session) === (folderId || "")) return;
    await runFolderAction(async () => {
      await moveSessionToFolder(sessionId, folderId || "");
      if (folderId) await expandFolder(folderId);
    });
  }

  function startCreate(sessionIdToMove = "") {
    setCreating(true);
    setCreateName("");
    setCreateError("");
    setPendingMoveSessionId(sessionIdToMove);
    setMoveMenuSessionId("");
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }

  function cancelCreate() {
    setCreating(false);
    setCreateError("");
    setPendingMoveSessionId("");
  }

  async function submitCreate() {
    const result = await runFolderAction(() => createSessionFolder(createName));
    if (!result) return;
    if (result.error) {
      setCreateError(folderNameError(result.error, createName.trim()));
      return;
    }
    if (pendingMoveSessionId) await runFolderAction(() => moveSessionToFolder(pendingMoveSessionId, result.folder.id));
    cancelCreate();
  }

  function startRename(folder) {
    renamingRef.current = folder.id;
    setRenamingFolderId(folder.id);
    setRenameDraft(folder.name);
    setRenameError("");
    setConfirmDeleteFolderId("");
  }

  function stopRename() {
    renamingRef.current = "";
    setRenamingFolderId("");
    setRenameError("");
  }

  async function submitRename() {
    const folderId = renamingRef.current;
    if (!folderId) return;
    const current = folders.find(f => f.id === folderId);
    if (current && current.name === renameDraft.trim()) {
      stopRename();
      return;
    }
    const result = await runFolderAction(() => renameSessionFolder(folderId, renameDraft));
    if (!result) return;
    if (result.error) {
      setRenameError(folderNameError(result.error, renameDraft.trim()));
      return;
    }
    stopRename();
  }

  /** Delete a folder; with `withSessions`, delete the sessions in it as well. */
  async function confirmDeleteFolder(folderId, { withSessions = false } = {}) {
    setConfirmDeleteFolderId("");
    if (withSessions) {
      const ids = sessions.filter(s => s.folderId === folderId).map(s => s.id);
      if (ids.length > 0) await onDeleteSessions(ids);
    }
    await runFolderAction(() => deleteSessionFolder(folderId));
  }

  // ---------- drag & drop ----------
  function resetDrag() {
    draggingRef.current = "";
    setDraggingSessionId("");
    setDropTarget("");
    clearTimeout(autoExpandRef.current.timer);
    autoExpandRef.current = { folderId: "", timer: null };
  }

  function handleDragStart(e, session) {
    draggingRef.current = session.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(SESSION_DRAG_TYPE, session.id);
    e.dataTransfer.setData("text/plain", session.title || session.id);
    setMoveMenuSessionId("");
    // Defer so the browser captures the drag image before the item dims.
    requestAnimationFrame(() => {
      if (draggingRef.current === session.id) setDraggingSessionId(session.id);
    });
  }

  function getDropZone(target) {
    const zone = target instanceof Element ? target.closest("[data-history-drop]") : null;
    return zone ? zone.getAttribute("data-history-drop") : "";
  }

  function handleDragOver(e) {
    const sessionId = draggingRef.current;
    if (!sessionId) return;
    const zone = getDropZone(e.target);
    const session = sessions.find(s => s.id === sessionId);
    const targetFolderId = zone === UNGROUPED_DROP ? "" : zone;
    if (!zone || !session || sessionFolderId(session) === targetFolderId) {
      if (dropTarget) setDropTarget("");
      clearTimeout(autoExpandRef.current.timer);
      autoExpandRef.current = { folderId: "", timer: null };
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropTarget !== zone) setDropTarget(zone);
    const overCollapsedHeader = zone !== UNGROUPED_DROP
      && e.target instanceof Element
      && e.target.closest(".chat-history-folder-head")
      && folders.some(f => f.id === zone && !isFolderOpen(f));
    if (!overCollapsedHeader) {
      clearTimeout(autoExpandRef.current.timer);
      autoExpandRef.current = { folderId: "", timer: null };
    } else if (autoExpandRef.current.folderId !== zone) {
      clearTimeout(autoExpandRef.current.timer);
      autoExpandRef.current = {
        folderId: zone,
        timer: setTimeout(() => { void expandFolder(zone); }, AUTO_EXPAND_DELAY_MS)
      };
    }
  }

  function handleDrop(e) {
    const sessionId = draggingRef.current;
    const zone = getDropZone(e.target);
    if (!sessionId || !zone) return;
    e.preventDefault();
    resetDrag();
    void moveSession(sessionId, zone === UNGROUPED_DROP ? "" : zone);
  }

  // ---------- render ----------
  function renderStatus(s) {
    if (s.id === activeSessionId) return null;
    return (
      <>
        {isSessionAwaitingApproval(s.id) && (
          <span className="chat-history-item-status chat-history-item-status-pending">● {tr("待确认", "Needs approval")}</span>
        )}
        {isSessionLoading(s.id) && (
          <span className="chat-history-item-status">● {tr("生成中", "Generating")}</span>
        )}
        {!isSessionLoading(s.id) && isSessionQueued(s.id) && (
          <span className="chat-history-item-status">● {tr("排队中", "Queued")}</span>
        )}
      </>
    );
  }

  function renderFolderStatus(items) {
    const others = items.filter(s => s.id !== activeSessionId);
    if (others.some(s => isSessionAwaitingApproval(s.id))) {
      return <span className="chat-history-item-status chat-history-item-status-pending" title={tr("目录里有待确认的会话", "A session in this folder needs approval")}>●</span>;
    }
    if (others.some(s => isSessionLoading(s.id))) {
      return <span className="chat-history-item-status" title={tr("目录里有生成中的会话", "A session in this folder is generating")}>●</span>;
    }
    if (others.some(s => isSessionQueued(s.id))) {
      return <span className="chat-history-item-status" title={tr("目录里有排队中的会话", "A session in this folder has queued messages")}>●</span>;
    }
    return null;
  }

  function renderMoveMenu(s) {
    const currentFolderId = sessionFolderId(s);
    return (
      <div ref={moveMenuRef} className="chat-history-move-menu" onClick={(e) => e.stopPropagation()}>
        <span className="chat-history-move-label">{tr("移动到", "Move to")}</span>
        {groups.map(({ folder }) => (
          <button
            key={folder.id}
            type="button"
            className={`chat-history-chip-btn${folder.id === currentFolderId ? " chat-history-chip-btn-current" : ""}`}
            aria-current={folder.id === currentFolderId ? "true" : undefined}
            disabled={folder.id === currentFolderId}
            onClick={() => void moveSession(s.id, folder.id)}
          >{folder.name}</button>
        ))}
        {currentFolderId && (
          <IconButton
            variant="boxed"
            label={tr("移出目录", "Remove from folder")}
            icon={<FolderOutIcon />}
            onClick={() => void moveSession(s.id, "")}
          />
        )}
        <IconButton
          variant="boxed"
          label={tr("新建目录并移入", "Move to a new folder")}
          icon={<FolderPlusIcon />}
          onClick={() => startCreate(s.id)}
        />
      </div>
    );
  }

  function renderSession(s) {
    const isDeleting = deletingSessionIds.has(s.id);
    const menuOpen = moveMenuSessionId === s.id;
    const className = [
      "chat-history-item",
      s.id === activeSessionId ? "chat-history-active" : "",
      draggingSessionId === s.id ? "chat-history-item-dragging" : "",
      menuOpen ? "chat-history-item-menu-open" : ""
    ].filter(Boolean).join(" ");
    return (
      <div key={s.id} className="chat-history-item-wrap">
        <div
          className={className}
          draggable={!isDeleting}
          onDragStart={(e) => handleDragStart(e, s)}
          onDragEnd={resetDrag}
          onClick={() => {
            if (!isDeleting) onSwitchSession(s.id);
          }}
        >
          <div className="chat-history-item-info">
            <div className="chat-history-item-head">
              <span className="chat-history-item-title">
                {s.title}
                {renderStatus(s)}
              </span>
              <span
                className="chat-history-item-updated"
                title={`${tr("最后更新：", "Last updated: ")}${new Date(getSessionActivityTime(s)).toLocaleString()}`}
              >
                {formatRelativeTime(getSessionActivityTime(s), historyClock)}
              </span>
            </div>
            {Array.isArray(s.keywords) && s.keywords.length > 0 && (
              <span className="chat-history-keywords">
                {s.keywords.slice(0, 3).map(keyword => (
                  <span
                    key={keyword}
                    className="chat-history-keyword-badge"
                    data-color={getKeywordColorIndex(keyword)}
                    title={keyword}
                  >{keyword}</span>
                ))}
              </span>
            )}
            <span className="chat-history-item-time">
              {tr("创建 ", "Created ")}{formatTime(s.startedAt || s.updatedAt)}
              {hasContextUsage(s.contextUsage) && (
                <>
                  {" · "}
                  {tr("上下文：", "Context: ")}{formatContextUsageK(s.contextUsage)}
                </>
              )}
            </span>
          </div>
          <div className="chat-history-item-actions">
            <button
              type="button"
              className="chat-history-item-move"
              data-popup-toggle="move"
              onClick={(e) => {
                e.stopPropagation();
                setMoveMenuSessionId(menuOpen ? "" : s.id);
              }}
              aria-label={`${tr("移动到目录", "Move to folder")} ${s.title || ""}`.trim()}
              aria-expanded={menuOpen}
              title={tr("移动到目录", "Move to folder")}
              disabled={isDeleting}
            ><MoveIcon size={13} /></button>
            <button
              type="button"
              className={`chat-history-item-delete${isDeleting ? " chat-history-item-delete-loading" : ""}`}
              onClick={(e) => onDeleteSession(s.id, e)}
              aria-label={`${isDeleting ? "正在删除会话" : "删除会话"} ${s.title || ""}`.trim()}
              title={isDeleting ? "删除中" : "删除"}
              disabled={isDeleting}
            >{isDeleting ? "删" : "✕"}</button>
          </div>
        </div>
        {menuOpen && renderMoveMenu(s)}
      </div>
    );
  }

  function renderFolder({ folder, sessions: items }) {
    const open = isFolderOpen(folder);
    const renaming = renamingFolderId === folder.id;
    const latest = items[0];
    return (
      <div key={folder.id} className={`chat-history-folder${open ? " chat-history-folder-open" : ""}`}>
        <div
          className={`chat-history-folder-head${dropTarget === folder.id ? " chat-history-drop-over" : ""}`}
          data-history-drop={folder.id}
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={() => { if (!renaming) void toggleFolder(folder); }}
          onKeyDown={(e) => {
            if (renaming || e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              void toggleFolder(folder);
            }
          }}
        >
          <span className="chat-history-folder-caret" aria-hidden="true">▶</span>
          <FolderIcon size={14} />
          {renaming ? (
            <input
              className="chat-history-folder-input"
              value={renameDraft}
              maxLength={SESSION_FOLDER_NAME_MAX_LENGTH}
              autoFocus
              onFocus={(e) => e.target.select()}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => { setRenameDraft(e.target.value); setRenameError(""); }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") void submitRename();
                if (e.key === "Escape") stopRename();
              }}
              onBlur={() => { void submitRename(); }}
              aria-label={tr("目录名称", "Folder name")}
            />
          ) : (
            <span className="chat-history-folder-name" title={folder.name}>{folder.name}</span>
          )}
          {!open && renderFolderStatus(items)}
          <span className="chat-history-folder-count">{items.length}</span>
          {latest && !renaming && (
            <span className="chat-history-item-updated">{formatRelativeTime(getSessionActivityTime(latest), historyClock)}</span>
          )}
          {!renaming && (
            <span className="chat-history-folder-actions">
              <IconButton
                label={tr(`重命名目录「${folder.name}」`, `Rename folder "${folder.name}"`)}
                icon={<PencilIcon size={13} />}
                onClick={(e) => { e.stopPropagation(); startRename(folder); }}
              />
              <IconButton
                variant="danger"
                label={tr(`删除目录「${folder.name}」`, `Delete folder "${folder.name}"`)}
                icon={<TrashIcon size={13} />}
                data-popup-toggle="delete-folder"
                onClick={(e) => { e.stopPropagation(); setConfirmDeleteFolderId(folder.id); }}
              />
            </span>
          )}
        </div>
        {renaming && renameError && <div className="chat-history-form-error">{renameError}</div>}
        {confirmDeleteFolderId === folder.id && (
          <div ref={confirmDeleteRef} className="chat-history-confirm" role="group" aria-label={tr("确认删除目录", "Confirm folder deletion")}>
            <span className="chat-history-confirm-text">
              {tr(`删除目录「${folder.name}」？`, `Delete folder "${folder.name}"?`)}
            </span>
            <IconButton
              variant="boxed"
              label={tr("取消", "Cancel")}
              icon={<CloseIcon />}
              onClick={() => setConfirmDeleteFolderId("")}
            />
            <IconButton
              variant="boxed"
              label={tr(
                `只删除目录，${items.length} 个会话移到未分组`,
                `Delete the folder only; its ${items.length} session(s) move to Ungrouped`
              )}
              icon={<FolderRemoveIcon />}
              onClick={() => void confirmDeleteFolder(folder.id)}
            />
            <IconButton
              variant="boxed-danger"
              label={tr(
                `删除目录和里面的 ${items.length} 个会话`,
                `Delete the folder and its ${items.length} session(s)`
              )}
              icon={<TrashIcon />}
              disabled={items.length === 0}
              onClick={() => void confirmDeleteFolder(folder.id, { withSessions: true })}
            />
          </div>
        )}
        {open && (
          <div
            className={`chat-history-folder-body${dropTarget === folder.id ? " chat-history-drop-over" : ""}`}
            data-history-drop={folder.id}
          >
            {items.length > 0
              ? items.map(renderSession)
              : <div className="chat-history-folder-empty">{tr("空目录，把会话拖进来", "Empty. Drag sessions here.")}</div>}
          </div>
        )}
      </div>
    );
  }

  const draggingSession = draggingSessionId ? sessions.find(s => s.id === draggingSessionId) : null;
  const ungroupedDroppable = !!(draggingSession && sessionFolderId(draggingSession));

  const content = (
    <>
      <div className="chat-history-toolbar">
        <span className="chat-history-toolbar-title">
          {tr("历史会话", "History")}
          <span className="chat-history-toolbar-count">{sessions.length}</span>
        </span>
        <IconButton
          variant="boxed"
          label={tr("新建目录", "New folder")}
          icon={<FolderPlusIcon />}
          aria-expanded={creating}
          onClick={() => (creating ? cancelCreate() : startCreate())}
        />
      </div>
      {creating && (
        <form
          className="chat-history-new-folder"
          onSubmit={(e) => { e.preventDefault(); void submitCreate(); }}
        >
          <div className="chat-history-new-folder-row">
            <input
              className="chat-history-folder-input"
              value={createName}
              maxLength={SESSION_FOLDER_NAME_MAX_LENGTH}
              autoFocus
              placeholder={tr("目录名称，回车创建", "Folder name, Enter to create")}
              aria-label={tr("目录名称", "Folder name")}
              onChange={(e) => { setCreateName(e.target.value); setCreateError(""); }}
              onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancelCreate(); } }}
            />
            <IconButton variant="boxed" label={tr("取消", "Cancel")} icon={<CloseIcon />} onClick={cancelCreate} />
            <IconButton variant="boxed" type="submit" label={tr("创建", "Create")} icon={<CheckIcon />} />
          </div>
          {createError && <span className="chat-history-form-error">{createError}</span>}
        </form>
      )}
      {sessions.length === 0 && groups.length === 0 && (
        <div className="chat-history-empty">暂无历史会话</div>
      )}
      {groups.map(renderFolder)}
      {groups.length > 0 ? (
        (ungrouped.length > 0 || ungroupedDroppable) && (
          <div
            className={`chat-history-ungrouped${dropTarget === UNGROUPED_DROP ? " chat-history-drop-over" : ""}`}
            data-history-drop={UNGROUPED_DROP}
          >
            <div className={`chat-history-section-label${ungroupedDroppable ? " chat-history-section-label-droppable" : ""}`}>
              <span>{tr("未分组", "Ungrouped")}</span>
              {ungroupedDroppable && <span className="chat-history-section-hint">{tr("拖到这里移出目录", "Drop here to remove from folder")}</span>}
            </div>
            {ungrouped.map(renderSession)}
          </div>
        )
      ) : ungrouped.map(renderSession)}
    </>
  );

  const resizeLabel = tr("调整历史列表高度", "Resize history list");
  return (
    <div
      ref={dropdownRef}
      className={`chat-history-dropdown${draggingSessionId ? " chat-history-dragging" : ""}`}
      style={{
        height: height ?? undefined,
        "--history-max-height": height === null ? undefined : `${height}px`,
        "--history-available-height": availableHeight === null ? undefined : `${availableHeight}px`
      }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div ref={scrollRef} className="chat-history-scroll">{content}</div>
      <button
        type="button"
        className="chat-history-resize"
        aria-label={resizeLabel}
        title={resizeLabel}
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onLostPointerCapture={endResize}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          resizeHistory(dropdownRef.current.getBoundingClientRect().height + (event.key === "ArrowDown" ? 24 : -24));
        }}
      />
    </div>
  );
}
