import ComposerToolLabel from "./panel/components/ComposerToolLabel";
/* global chrome */
/* eslint-disable react/prop-types */
import { Button, Checkbox, Dialog } from "@sunwu51/camel-ui";
import { useLocalizedDom, tr } from "../../i18n";
import { SANDBOX_SKILLS_DIR } from "../../api/sandbox/shared";

const INSTALL_NODE = "apk add nodejs npm   # Alpine\napt-get update && apt-get install -y nodejs npm   # Debian";

function openSandbox() {
  void chrome.tabs.create({ url: chrome.runtime.getURL("webshell.html") });
}

export default function SkillsConfig({
  agentSkills,
  loading,
  sandboxEnabled,
  onSkillEnabledChange,
  onLoad
}) {
  const rootRef = useLocalizedDom();
  const count = agentSkills.skills.length;
  const label = `Skills${sandboxEnabled && count > 0 ? ` (${count})` : ""}`;

  return (
    <Dialog trigger={
      <Button variant="neutral" className="!text-xs !whitespace-nowrap chat-tool-trigger" aria-label={label} title={label}>
        <ComposerToolLabel name="Skills" count={sandboxEnabled && count > 0 ? count : null} />
      </Button>
    }>
      <div
        ref={rootRef}
        style={{
          width: "min(720px, calc(100vw - 32px))",
          maxWidth: "100%",
          maxHeight: "70vh",
          overflowY: "auto",
          overflowX: "hidden",
          paddingRight: "4px",
          boxSizing: "border-box"
        }}
      >
        <div className="text-sm font-bold text-gray-500 mb-2">Skills</div>

        {!sandboxEnabled ? (
          <div className="rounded border border-dashed border-gray-300 p-3">
            <div className="text-xs text-gray-600 mb-2">
              {tr(
                "Skills 现在通过 Linux 沙盒安装和运行。请先开启沙盒环境：在 Linux 沙盒页面勾选“启用 Linux 沙盒”并保存。",
                "Skills are now installed and run inside the Linux sandbox. Enable the sandbox first: tick “Enable Linux sandbox” on the Linux sandbox page and save."
              )}
            </div>
            <Button className="!text-xs !p-0 !px-3 !min-h-8" onPress={openSandbox}>
              {tr("打开 Linux 沙盒设置", "Open Linux sandbox settings")}
            </Button>
          </div>
        ) : (
          <>
            <div className="text-xs text-gray-600 mb-2">
              {tr("默认安装路径：", "Default install path: ")}
              <code className="bg-gray-100 rounded px-1 break-all">{SANDBOX_SKILLS_DIR}/</code>
              {tr(
                "（沙盒内的 ~/.agents/skills/）。每个子目录包含一个 SKILL.md，助手只把头部的名称和描述放进系统提示词，用到时才读取完整文件。",
                " (~/.agents/skills/ inside the sandbox). Each subdirectory holds a SKILL.md; only its name and description go into the system prompt, and the full file is read when needed."
              )}
            </div>
            <div className="text-xs text-gray-600 mb-2">
              {tr(
                "建议在沙盒中安装 Node，然后用 npx 安装技能（需要先在沙盒设置里允许联网）：",
                "Install Node in the sandbox, then add skills with npx (allow network access in the sandbox settings first):"
              )}
            </div>
            <pre className="text-xs bg-gray-100 rounded p-2 mb-2 whitespace-pre-wrap break-all">{INSTALL_NODE}{"\n"}npx skills add -g owner/repo</pre>
            <div className="text-xs text-gray-500 mb-3">
              {tr(
                "也可以直接让助手帮你安装，或在 Linux 沙盒终端里手动执行。",
                "You can also ask the assistant to install a skill, or run the commands yourself in the sandbox terminal."
              )}
            </div>

            <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
              <div className="text-xs text-gray-400">
                {agentSkills.loadedAt
                  ? tr(`已发现 ${count} 个 skills`, `${count} skills found`)
                  : tr("尚未扫描沙盒中的 skills", "Sandbox skills have not been scanned yet")}
              </div>
              <div className="flex gap-2">
                <Button className="!text-xs !p-0 !px-3 !min-h-8" onPress={openSandbox}>
                  {tr("打开沙盒", "Open sandbox")}
                </Button>
                <Button className="!text-xs !p-0 !px-3 !min-h-8" isDisabled={loading} onPress={onLoad}>
                  {loading ? "Loading..." : tr("重新扫描", "Rescan")}
                </Button>
              </div>
            </div>

            {count > 10 && (
              <div className="text-xs text-amber-700 mb-3">
                {tr(`当前已发现 ${count} 个 skill，建议将 skill 数量控制在 10 个以内。`, `${count} skills found. Keep the number of skills within 10.`)}
              </div>
            )}

            {count === 0 ? (
              <div className="text-xs text-gray-400 border border-dashed border-gray-200 rounded p-3">
                {tr("沙盒里还没有 skill", "No skills in the sandbox yet")}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {agentSkills.skills.map(skill => (
                  <div key={skill.path} className="rounded border border-gray-100 p-2 min-w-0 overflow-hidden">
                    <div
                      className="text-xs font-medium break-all"
                      style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                    >
                      {skill.name || "Unnamed Skill"}
                    </div>
                    <div className="text-xs text-gray-400 mt-1 break-all">{skill.file}</div>
                    <div className="text-xs text-gray-500 mt-1 break-all whitespace-normal">
                      {skill.description || tr("无描述", "No description")}
                    </div>
                    <div className="mt-2">
                      <Checkbox
                        isSelected={skill.enabled !== false}
                        onChange={(checked) => onSkillEnabledChange(skill.path, checked)}
                      >
                        <span className="text-xs text-gray-600">{tr("启用 skill", "Enable skill")}</span>
                      </Checkbox>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
