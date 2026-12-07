import { describe, expect, it, vi } from "vitest";
import { buildMemoryContext, formatMemoryContextText, shouldHintMemorySave } from "./autoMemory";
import { appendMemoryContextText } from "../api/buildApiMessages";
import { buildPlainApiMessage } from "../api/_helpers";

const memory = (id, subject) => ({
  id,
  type: "preference",
  subject,
  summary: `${subject} summary`,
  content: `${subject} content`,
  score: 9
});

describe("shouldHintMemorySave", () => {
  it.each([
    "记住，我的博客地址是 example.com",
    "以后回答都用英文",
    "下次别再给我加表情了",
    "我习惯用 pnpm 而不是 npm",
    "不是这样，我说的是 tab 分组",
    "From now on, keep answers short",
    "I prefer TypeScript for scripts"
  ])("flags durable statements: %s", text => {
    expect(shouldHintMemorySave(text)).toBe(true);
  });

  it.each([
    "当前打开的页面是啥",
    "帮我把这几个 tab 分组",
    "What is the weather today?",
    ""
  ])("ignores ordinary requests: %s", text => {
    expect(shouldHintMemorySave(text)).toBe(false);
  });
});

describe("buildMemoryContext", () => {
  it("returns null when nothing is recalled and nothing should be saved", async () => {
    const search = vi.fn().mockResolvedValue({ memories: [] });
    expect(await buildMemoryContext({ role: "user", content: "打开 github" }, [], { search })).toBeNull();
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: "打开 github" }));
  });

  it("searches with the user's own text, not injected context", async () => {
    const search = vi.fn().mockResolvedValue({ memories: [] });
    await buildMemoryContext({ role: "user", content: "<injected>...</injected>\n讲解画笔", displayContent: "讲解画笔" }, [], { search });
    expect(search.mock.calls[0][0].query).toBe("讲解画笔");
  });

  it("skips memories already recalled earlier in the conversation", async () => {
    const search = vi.fn().mockResolvedValue({ memories: [memory("m1", "A"), memory("m2", "B")] });
    const previous = [{ role: "user", content: "x", memoryContext: { recalled: [{ id: "m1" }], saveHint: false } }];
    const context = await buildMemoryContext({ role: "user", content: "tell me about A and B" }, previous, { search });
    expect(context.recalled.map(item => item.id)).toEqual(["m2"]);
  });

  it("keeps the save hint even when recall fails", async () => {
    const search = vi.fn().mockRejectedValue(new Error("storage down"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await buildMemoryContext({ role: "user", content: "记住我喜欢简洁的回答" }, [], { search }))
      .toEqual({ recalled: [], saveHint: true });
  });
});

describe("memory context in API requests", () => {
  it("formats recalled memories and the save hint", () => {
    const text = formatMemoryContextText({ recalled: [memory("m1", "Blog")], saveHint: true });
    expect(text).toContain("(m1) [preference] Blog: Blog summary");
    expect(text).toContain("Blog content");
    expect(text).toContain("call memory_save");
  });

  it("appends the note to the user message and strips the raw field", () => {
    const [message] = appendMemoryContextText([
      { role: "user", content: "hi", memoryContext: { recalled: [memory("m1", "Blog")], saveHint: false } }
    ]);
    expect(message.content).toEqual([
      { type: "text", text: "hi" },
      { type: "text", text: expect.stringContaining("auto-recalled") }
    ]);
    expect(buildPlainApiMessage(message)).not.toHaveProperty("memoryContext");
  });

  it("leaves messages without memory context untouched", () => {
    const messages = [{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }];
    expect(appendMemoryContextText(messages)).toEqual(messages);
  });
});
