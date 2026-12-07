/**
 * Hand-drawn toolbar icons in the camel style: chunky rounded outlines in the
 * text color, filled with a soft accent (colors live in header.css as .tb-fill-*).
 */

// eslint-disable-next-line react/prop-types
function Icon({ children }) {
  return (
    <svg
      className="chat-toolbar-svg"
      viewBox="0 0 24 24"
      width="16"
      height="16"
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
    <Icon>
      <path className="tb-fill-blue" d="M3.5 7A3.5 3.5 0 0 1 7 3.5h10A3.5 3.5 0 0 1 20.5 7v6a3.5 3.5 0 0 1-3.5 3.5h-6.5L6 20.5v-4.1A3.5 3.5 0 0 1 3.5 13z" />
      <path d="M12 7v6.5M8.75 10.25h6.5" />
    </Icon>
  );
}

export function SystemIcon() {
  return (
    <Icon>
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
    <Icon>
      <path className="tb-fill-red" d="M5.8 7.5l1.1 11.4a2 2 0 0 0 2 1.8h6.2a2 2 0 0 0 2-1.8l1.1-11.4z" />
      <path d="M10 11.5v5.5M14 11.5v5.5" />
      <path d="M3.8 7.5h16.4" />
      <path d="M9.3 7.5V5a1.3 1.3 0 0 1 1.3-1.3h2.8A1.3 1.3 0 0 1 14.7 5v2.5" />
    </Icon>
  );
}

export function ExportIcon() {
  return (
    <Icon>
      <rect className="tb-fill-green" x="3.5" y="12.5" width="17" height="8" rx="2.5" />
      <path className="tb-fill-surface" d="M10 3.5h4v6.2h3.2L12 15.5L6.8 9.7H10z" />
    </Icon>
  );
}

export function ScheduleIcon() {
  return (
    <Icon>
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
    <Icon>
      <circle className="tb-fill-orange" cx="12" cy="12" r="8.2" stroke="none" />
      <path d="M3.8 12a8.2 8.2 0 1 0 2.4-5.8L3.8 8.6" />
      <path d="M3.8 4v4.6h4.6" />
      <path d="M12 8v4.2l2.8 1.8" />
    </Icon>
  );
}
