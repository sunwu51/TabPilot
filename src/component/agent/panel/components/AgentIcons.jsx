/**
 * Hand-drawn icons for the assistant panel in the camel style: chunky rounded outlines in
 * the text color, filled with a soft accent (colors live in header.css as .tb-fill-*).
 */

// eslint-disable-next-line react/prop-types
function Icon({ children, size = 16, className = "" }) {
  return (
    <svg
      className={`agent-icon ${className}`.trim()}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function NewChatIcon() {
  return (
    <Icon className="chat-toolbar-svg">
      <path className="tb-fill-blue" d="M3.5 7A3.5 3.5 0 0 1 7 3.5h10A3.5 3.5 0 0 1 20.5 7v6a3.5 3.5 0 0 1-3.5 3.5h-6.5L6 20.5v-4.1A3.5 3.5 0 0 1 3.5 13z" />
      <path d="M12 7v6.5M8.75 10.25h6.5" />
    </Icon>
  );
}

export function SystemIcon() {
  return (
    <Icon className="chat-toolbar-svg">
      <path
        className="tb-fill-yellow"
        d="M19 9.59L21.4 10.3V13.7L19 14.41L18.65 15.24L19.85 17.45L17.45 19.85L15.24 18.65L14.41 19L13.7 21.4H10.3L9.59 19L8.76 18.65L6.55 19.85L4.15 17.45L5.35 15.24L5 14.41L2.6 13.7V10.3L5 9.59L5.35 8.76L4.15 6.55L6.55 4.15L8.76 5.35L9.59 5L10.3 2.6H13.7L14.41 5L15.24 5.35L17.45 4.15L19.85 6.55L18.65 8.76Z"
      />
      <circle className="tb-fill-surface" cx="12" cy="12" r="3.2" />
    </Icon>
  );
}

export function ClearIcon() {
  return (
    <Icon className="chat-toolbar-svg">
      <path className="tb-fill-red" d="M5.8 7.5l1.1 11.4a2 2 0 0 0 2 1.8h6.2a2 2 0 0 0 2-1.8l1.1-11.4z" />
      <path d="M10 11.5v5.5M14 11.5v5.5" />
      <path d="M3.8 7.5h16.4" />
      <path d="M9.3 7.5V5a1.3 1.3 0 0 1 1.3-1.3h2.8A1.3 1.3 0 0 1 14.7 5v2.5" />
    </Icon>
  );
}

export function ExportIcon() {
  return (
    <Icon className="chat-toolbar-svg">
      <rect className="tb-fill-green" x="3.5" y="12.5" width="17" height="8" rx="2.5" />
      <path className="tb-fill-surface" d="M10 3.5h4v6.2h3.2L12 15.5L6.8 9.7H10z" />
    </Icon>
  );
}

export function ScheduleIcon() {
  return (
    <Icon className="chat-toolbar-svg">
      <path d="M7 19.5l-1.6 1.6M17 19.5l1.6 1.6" />
      <circle className="tb-fill-purple" cx="12" cy="13" r="7.5" />
      <path className="tb-fill-purple" d="M3.2 8.2a3.6 3.6 0 0 1 5-5z" />
      <path className="tb-fill-purple" d="M20.8 8.2a3.6 3.6 0 0 0-5-5z" />
      <path d="M12 9.2V13l2.6 1.7" />
    </Icon>
  );
}

export function HistoryIcon() {
  return (
    <Icon className="chat-toolbar-svg">
      <circle className="tb-fill-orange" cx="12" cy="12" r="8.2" stroke="none" />
      <path d="M3.8 12a8.2 8.2 0 1 0 2.4-5.8L3.8 8.6" />
      <path d="M3.8 4v4.6h4.6" />
      <path d="M12 8v4.2l2.8 1.8" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function PencilIcon({ size = 13 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-yellow" d="M14.6 5.4l4 4L8.5 19.5 3.8 20.2l.7-4.7z" />
      <path className="tb-fill-red" d="M14.6 5.4l1.6-1.6a1.6 1.6 0 0 1 2.3 0l1.7 1.7a1.6 1.6 0 0 1 0 2.3l-1.6 1.6z" />
      <path d="M4.5 15.5l4 4" />
    </Icon>
  );
}

export function SkillsToolIcon() {
  return (
    <Icon size={15}>
      <path className="tb-fill-purple" d="m3.7 18.2 3.7 3.7L20 9.3l-3.7-3.7z" />
      <path d="m12.7 9.2 3.7 3.7M5 3v6M2 6h6M19 2v4m-2-2h4m-1 11v4m-2-2h4" />
    </Icon>
  );
}

export function McpToolIcon() {
  return (
    <Icon size={15}>
      <path d="M8 3v5m8-5v5M12 18.5V22" />
      <path className="tb-fill-blue" d="M5.5 8h13v4a6.5 6.5 0 0 1-13 0z" />
      <path d="M4 8h16" />
    </Icon>
  );
}

export function MicIcon() {
  return (
    <Icon size={15}>
      <rect className="tb-fill-red" x="8.25" y="2.5" width="7.5" height="12.5" rx="3.75" />
      <path d="M5.5 11v1a6.5 6.5 0 0 0 13 0v-1M12 18.5V22m-3 0h6" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function AttachIcon({ size = 15 }) {
  const clip = "M15.5 8.2l-6.6 6.6a1.7 1.7 0 0 0 2.4 2.4l7.1-7.1a3.6 3.6 0 0 0-5.1-5.1l-7.3 7.3a5.5 5.5 0 0 0 7.8 7.8l6.4-6.4";
  return (
    <Icon size={size}>
      <path d={clip} strokeWidth="3.7" />
      <path className="tb-stroke-green" d={clip} strokeWidth="1.6" />
    </Icon>
  );
}

export function AudioFileIcon() {
  return (
    <Icon size={15}>
      <rect className="tb-fill-purple" x="3" y="4.5" width="18" height="15" rx="3" />
      <path d="M6.5 11v2m3.7-4v6m3.6-8v10m3.7-6v2" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function ImageFileIcon({ size = 15 }) {
  return (
    <Icon size={size}>
      <rect className="tb-fill-blue" x="3" y="4.5" width="18" height="15" rx="3" stroke="none" />
      <path className="tb-fill-green" d="M3.6 18.4l5.6-6 4 4.2 2.6-2.7 5 4.7V19.5H3.6z" stroke="none" />
      <path d="M3.8 17.8l5.4-5.8 4 4.2 2.6-2.7 4.4 4.1" />
      <circle className="tb-fill-yellow" cx="15.6" cy="8.8" r="1.8" />
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function TextFileIcon({ size = 15 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-orange" d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path className="tb-fill-surface" d="M14 3v5h5" />
      <path d="M8.5 12.5h7M8.5 16h4.5" />
    </Icon>
  );
}

// ---------- history dropdown ----------

// eslint-disable-next-line react/prop-types
export function FolderIcon({ size = 14 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-orange" d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l2 2.2h8.7A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function FolderPlusIcon({ size = 15 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-orange" d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l2 2.2h8.7A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
      <path d="M12 10.5v6M9 13.5h6" />
    </Icon>
  );
}

/** Delete only the folder: its sessions stay. */
// eslint-disable-next-line react/prop-types
export function FolderRemoveIcon({ size = 15 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-orange" d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l2 2.2h8.7A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
      <path d="M9 13.5h6" />
    </Icon>
  );
}

/** Take a session out of its folder. */
// eslint-disable-next-line react/prop-types
export function FolderOutIcon({ size = 15 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-orange" d="M14 20H4.5A1.5 1.5 0 0 1 3 18.5v-12A1.5 1.5 0 0 1 4.5 5h4.3l2 2.2h8.7A1.5 1.5 0 0 1 21 8.7V12" />
      <path d="M16 17h6M19.5 14.5L22 17l-2.5 2.5" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function TrashIcon({ size = 14 }) {
  return (
    <Icon size={size}>
      <path className="tb-fill-red" d="M5.8 7.5l1.1 11.4a2 2 0 0 0 2 1.8h6.2a2 2 0 0 0 2-1.8l1.1-11.4z" />
      <path d="M10 11.5v5.5M14 11.5v5.5" />
      <path d="M3.8 7.5h16.4" />
      <path d="M9.3 7.5V5a1.3 1.3 0 0 1 1.3-1.3h2.8A1.3 1.3 0 0 1 14.7 5v2.5" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function MoveIcon({ size = 14 }) {
  return (
    <Icon size={size}>
      <path d="M4 8h15M15.5 4.5L19 8l-3.5 3.5" />
      <path d="M20 16H5M8.5 12.5L5 16l3.5 3.5" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function CloseIcon({ size = 14 }) {
  return (
    <Icon size={size}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  );
}

// eslint-disable-next-line react/prop-types
export function CheckIcon({ size = 14 }) {
  return (
    <Icon size={size}>
      <path d="M4.5 12.5l5 5L19.5 7" />
    </Icon>
  );
}
