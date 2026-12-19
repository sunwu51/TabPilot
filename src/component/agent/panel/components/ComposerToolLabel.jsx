/* eslint-disable react/prop-types */
export default function ComposerToolLabel({ name, count }) {
  if (count == null) return <span className="chat-tool-trigger-name">{name}</span>;
  return (
    <>
      <span className="chat-tool-trigger-name">{name}</span>
      <span className="chat-tool-trigger-count" aria-hidden="true"> ({count})</span>
      <span className="chat-tool-trigger-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>
    </>
  );
}
