import { memo } from "react";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import { parseStructuredJson } from "./toolDisplay";

hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);

function formatCode(value, isExecInput) {
  const parsed = parseStructuredJson(value);
  if (isExecInput && typeof parsed?.code === "string") {
    return { language: "javascript", source: parsed.code };
  }
  if (parsed !== null) {
    try {
      return { language: "json", source: JSON.stringify(parsed, null, 2) };
    } catch {
      // Non-serializable values fall back to plain text.
    }
  }
  return { language: "plaintext", source: String(value ?? "") };
}

// eslint-disable-next-line react/prop-types
const ToolCodeBlock = memo(function ToolCodeBlock({ value, isExecInput = false }) {
  const { language, source } = formatCode(value, isExecInput);
  return (
    <pre className="tool-result-content tool-code-content">
      {language === "plaintext" ? (
        <code className="hljs language-plaintext">{source}</code>
      ) : (
        <code
          className={`hljs language-${language}`}
          dangerouslySetInnerHTML={{ __html: hljs.highlight(source, { language }).value }}
        />
      )}
    </pre>
  );
});

export default ToolCodeBlock;
