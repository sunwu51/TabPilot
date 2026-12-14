import { describe, expect, it } from "vitest";
import { buildWebIdeShareUrl } from "./webIdeShare";
import { inflateStringFromQueryParam } from "./playgroundCodec";

describe("WebIDE share links", () => {
  it("round-trips the complete document through the public Playground format", () => {
    const html = '<!doctype html><html><body><script>document.body.textContent = "你好 </scr" + "ipt> &";</script></body></html>';
    const url = new URL(buildWebIdeShareUrl(html));
    const params = new URLSearchParams(url.hash.slice(1));
    expect(url.origin + url.pathname).toBe("https://sunwu51.github.io/HtmlPlayground/");
    expect(params.get("expanded")).toBe("0");
    expect(inflateStringFromQueryParam(params.get("js"))).toBe("");
    const wrapper = new DOMParser().parseFromString(inflateStringFromQueryParam(params.get("html")), "text/html");
    expect(wrapper.querySelector("iframe").getAttribute("srcdoc")).toBe(html);
    expect(wrapper.querySelector("iframe").getAttribute("sandbox")).not.toContain("allow-same-origin");
  });
});
