import { deflateStringToQueryParam } from "./playgroundCodec";

export const PUBLIC_WEB_IDE_PREVIEW_URL = "https://sunwu51.github.io/HtmlPlayground/";

export function buildWebIdeShareUrl(previewHtml) {
  // HtmlPlayground places the html field inside its own document. A nested srcdoc
  // preserves the project's document/head order without changing the public app.
  const escapeAttribute = text => String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<iframe title="Shared WebIDE project" sandbox="allow-scripts allow-forms allow-modals allow-popups" style="position:fixed;inset:0;width:100%;height:100%;border:0" srcdoc="${escapeAttribute(previewHtml)}"></iframe>`;
  const url = new URL(PUBLIC_WEB_IDE_PREVIEW_URL);
  url.hash = new URLSearchParams({
    html: deflateStringToQueryParam(html),
    css: deflateStringToQueryParam("html,body{margin:0;height:100%;overflow:hidden}"),
    js: deflateStringToQueryParam(""),
    expanded: "0"
  }).toString();
  return url.toString();
}
