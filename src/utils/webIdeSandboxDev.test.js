// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildShareImportMap, cdnDependencies, fileContent, inlineBuiltHtml, isCdnImport, syncProject, withEntryScript, withImportMap } from "./webIdeSandboxDev.mjs";

describe("withEntryScript", () => {
  it("adds the entry script before </body>", () => {
    expect(withEntryScript("<body><div id=\"root\"></div></body>", "src/main.jsx"))
      .toBe("<body><div id=\"root\"></div><script type=\"module\" src=\"/src/main.jsx\"></script>\n</body>");
  });

  it("keeps an existing entry script", () => {
    const html = "<body><script type=\"module\" src=\"./src/main.jsx\"></script></body>";
    expect(withEntryScript(html, "src/main.jsx")).toBe(html);
  });

  it("appends the script when there is no body tag", () => {
    expect(withEntryScript("<div></div>", "main.js")).toBe("<div></div>\n<script type=\"module\" src=\"/main.js\"></script>\n");
  });
});

describe("fileContent", () => {
  it("decodes data URL assets into bytes", () => {
    const bytes = fileContent("logo.png", "data:image/png;base64,AAEC");
    expect([...bytes]).toEqual([0, 1, 2]);
    expect(fileContent("logo.svg", "data:image/svg+xml,%3Csvg%2F%3E").toString()).toBe("<svg/>");
  });

  it("leaves source files alone", () => {
    expect(fileContent("notes.js", "data:text/plain,abc")).toBe("data:text/plain,abc");
  });
});

describe("syncProject", () => {
  let dir;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "webide-sync-"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const read = file => fs.readFile(path.join(dir, file), "utf8");
  const exists = file => fs.access(path.join(dir, file)).then(() => true, () => false);

  it("restores deleted and edited files on a full sync and drops files gone from the VFS", async () => {
    const files = { "index.html": "<body></body>", "src/main.js": "main", "src/old.js": "old" };
    await syncProject({ projectDir: dir, entry: "src/main.js", files, full: true });
    expect(await read("index.html")).toContain("src=\"/src/main.js\"");

    // Someone edits and deletes files inside the sandbox; node_modules is not ours.
    await fs.rm(path.join(dir, "src/main.js"));
    await fs.writeFile(path.join(dir, "index.html"), "broken");
    await fs.mkdir(path.join(dir, "node_modules"));

    const next = { "index.html": "<body></body>", "src/main.js": "main" };
    await syncProject({ projectDir: dir, entry: "src/main.js", files: next, full: true });
    expect(await read("src/main.js")).toBe("main");
    expect(await read("index.html")).toContain("src=\"/src/main.js\"");
    expect(await exists("src/old.js")).toBe(false);
    expect(await exists("node_modules")).toBe(true);
  });

  it("applies partial changes and removals", async () => {
    await syncProject({ projectDir: dir, files: { "a.js": "a", "b.js": "b" }, full: true });
    await syncProject({ projectDir: dir, files: { "a.js": "a2" }, removed: ["b.js"] });
    expect(await read("a.js")).toBe("a2");
    expect(await exists("b.js")).toBe(false);
    expect(JSON.parse(await read(".tabpilot-files.json"))).toEqual(["a.js"]);
  });

  it("refuses paths outside the project", async () => {
    await expect(syncProject({ projectDir: dir, files: { "../escape.js": "x" } })).rejects.toThrow("escapes");
  });
});

describe("inlineBuiltHtml", () => {
  it("inlines local scripts and stylesheets and leaves remote ones", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "webide-inline-"));
    try {
      await fs.mkdir(path.join(dir, "assets"));
      await fs.writeFile(path.join(dir, "assets/app.js"), 'document.title = "</script><b>";');
      await fs.writeFile(path.join(dir, "assets/app.css"), "body{color:red}");
      const html = [
        '<link rel="icon" href="./favicon.svg">',
        '<script type="module" crossorigin src="./assets/app.js"></script>',
        '<script src="https://cdn.example/lib.js"></script>',
        '<link rel="stylesheet" crossorigin href="./assets/app.css">'
      ].join("\n");
      const result = await inlineBuiltHtml(dir, html);
      expect(result).toContain('<script type="module">document.title = "<\\/script><b>";</script>');
      expect(result).toContain("<style>body{color:red}</style>");
      expect(result).toContain('<script src="https://cdn.example/lib.js"></script>');
      expect(result).toContain('<link rel="icon" href="./favicon.svg">');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("share dependencies from the CDN", () => {
  it("maps only installable dependencies and ignores git, file and invalid specs", () => {
    expect(cdnDependencies({
      dependencies: { react: "18.3.1", antd: "^5.20.0", local: "file:../x", repo: "github:a/b", "bad name": "1.0.0" },
      devDependencies: { vite: "5.0.0" }
    })).toEqual({ react: "18.3.1", antd: "^5.20.0" });
  });

  it("builds an import map that keeps one react copy", () => {
    const map = buildShareImportMap({ react: "18.3.1", "react-dom": "18.3.1", antd: "5.20.0" });
    expect(map["react"]).toBe("https://esm.sh/react@18.3.1");
    expect(map["react-dom/"]).toBe("https://esm.sh/react-dom@18.3.1/");
    expect(map["antd"]).toBe("https://esm.sh/antd@5.20.0?external=react,react-dom");
    expect(map["antd/"]).toBeUndefined();
  });

  it("keeps one vue copy for vue ecosystem packages", () => {
    const map = buildShareImportMap({ vue: "3.5.13", pinia: "2.2.6" });
    expect(map["vue"]).toBe("https://esm.sh/vue@3.5.13");
    expect(map["vue/"]).toBe("https://esm.sh/vue@3.5.13/");
    expect(map["pinia"]).toBe("https://esm.sh/pinia@2.2.6?external=vue");
  });

  it("maps deep imports when the project does not use react", () => {
    expect(buildShareImportMap({ dayjs: "1.11.10" })).toEqual({
      dayjs: "https://esm.sh/dayjs@1.11.10",
      "dayjs/": "https://esm.sh/dayjs@1.11.10/"
    });
  });

  it("treats package CSS as bundled and everything else as CDN", () => {
    const deps = { react: "18.3.1", antd: "5.20.0" };
    expect(isCdnImport("react", deps)).toBe(true);
    expect(isCdnImport("react-dom/client", { ...deps, "react-dom": "18.3.1" })).toBe(true);
    expect(isCdnImport("antd/dist/reset.css", deps)).toBe(false);
    expect(isCdnImport("./local.js", deps)).toBe(false);
    expect(isCdnImport("reactive-thing", deps)).toBe(false);
  });

  it("puts the import map first in the head", () => {
    const html = withImportMap("<html><head><title>t</title></head><body></body></html>", { react: "https://esm.sh/react@18.3.1" });
    expect(html.indexOf("importmap")).toBeLessThan(html.indexOf("<title>"));
    expect(html).toContain('"react":"https://esm.sh/react@18.3.1"');
    expect(withImportMap("<p>x</p>", {})).toBe("<p>x</p>");
  });
});
