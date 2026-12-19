/* eslint-disable react/prop-types */
import { McpToolIcon, SkillsToolIcon } from "./AgentIcons";

export default function ComposerToolLabel({ name, count }) {
  return (
    <span className="chat-tool-trigger-content" aria-hidden="true">
      {name === "Skills" ? <SkillsToolIcon /> : <McpToolIcon />}
      {count != null && <span className="chat-tool-trigger-number">{count > 99 ? "99+" : count}</span>}
    </span>
  );
}
