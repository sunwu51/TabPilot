# Linux 沙盒首版

用 Node.js 24+ 安装依赖并执行 `npm run build`，然后在 Chrome / Edge 的扩展管理页加载 `dist/`。JS、Worker 和 WASM 内核随扩展打包；构建不下载或打包 `.erofs` 镜像。首次启动选中的系统时，扩展下载 Alpine（约 4 MB）或 Debian（约 78 MB），校验大小和 SHA-256 后缓存到 OPFS。镜像来自 `https://github.com/pithings/unkernel/releases/download/v0.3.0-261129-61519ce/{alpine,debian}.erofs`，校验值固定为同一 Release 的 `distros.json`。下载使用浏览器网络，独立于来宾的 Wisp 联网开关。

镜像缓存按 SDK 版本、系统和 SHA-256 区分，每次启动复查完整性；有效缓存可离线使用。缓存损坏会重新下载，下载失败或取消会删除未完成文件，点击重连即可重试。界面显示下载及校验进度；手动关机可取消下载。恢复出厂清空系统数据盘和 Skills，但保留只读镜像缓存，避免重复下载。

设置中的 **Linux 沙盒** 位于 **快捷入口** 下方，默认折叠。打开 Webshell，勾选启用并保存，首次开机后会出现终端。设置和 Webshell 均提供中英文文案。Agent 可以通过 `sandbox` 工具组执行命令、读文件、写文件，无需审批。文件路径属于来宾 Linux。三个工具均不向定时任务或外部 MCP 开放。

终端与 Agent 使用同一台单核 Linux 虚拟机。可选择 Alpine / Debian 和 128、256、512、1024、2048 MiB 内存（默认 Alpine / 256 MiB）；先关机，再修改并保存，下一次启动使用新规格。每种系统拥有独立的 2 GiB 数据盘，来回切换保留各自的文件、软件和 Skills；调整内存不更换磁盘，旧版 Alpine 数据继续使用原来的磁盘。恢复出厂会清空两套磁盘，包括 Skills。

只关闭终端页面不会停止已提交的命令；重新打开可连接同一个 shell，并查看宿主保留的最近 20 个任务。没有活动任务、终端、预览及文件传输时，闲置约 10 分钟后会同步并关机。已同步到 OPFS 的文件和软件会保留。

联网默认关闭。要使用 `apk`，先关机，启用网络，从下拉框选择 Mercury Workshop（`wss://wisp.mercurywork.shop/`）、Anura（`wss://anura.pro/`），或自定义 `wss://` Wisp 代理，或 `vless://` 链接（仅支持 `type=ws，或自定义 `wss://` Wisp 代理，再保存并开机。security=tls`，不支持 REALITY、flow、TCP 等浏览器无法实现的传输；VLESS 后端来自 unkernel-linux-react 0.2.0，构建时注入内核 worker；DNS 由服务端解析），再保存并开机。VLESS 链接中的 UUID 等同密码，以明文保存在本机 `chrome.storage.local`，不会同步。公开服务的可用性由其运营方决定；中继能看到连接目的地和未加密流量。

### 文件导出

在 Webshell 的「文件导出」展开文件浏览器，可输入绝对目录路径、进入文件夹或返回上级，选择一个普通文件下载。隐藏文件也会显示，文件夹和设备等特殊文件不能下载；文件夹请先在终端打包（例如 `zip -r archive.zip folder/`，如未安装 zip 需先安装）。浏览文件会唤醒已启用的沙盒。

下载通过 UI 与 offscreen 的直连 Port 分块传输，每块确认后继续，支持进度和取消，不受 Agent 读取文件的 1 MiB 限制。浏览器支持文件保存选择器时直接流式写入本机文件；否则收集为 Blob 后交给浏览器下载，大文件会占用相应内存。关闭页面、取消下载或手动关机会中止传输；流式写入失败会放弃本次文件写入。

Agent 的沙盒工具结果包含 `listeningPorts`（监听地址和对应的 `previewUrl`）及 `accessNote`，说明如何在安装扩展的浏览器中访问服务。

### 命令执行与后台任务（Job）

`sandbox_exec` 参考 Codex 的 exec_command / write_stdin 和 Claude Code 的后台 shell：调用不会一直阻塞。命令启动后最多等待 `yieldTimeMs`（默认 10 秒，`background:true` 时约 1.5 秒），把已产生的输出返回；没跑完的命令继续在沙盒里作为 Job 运行，结果带 `running:true` 和 `jobId`。随后用 `sandbox_job` 管理：

- `read`：等待新输出或退出（默认 5 秒），只返回尚未看过的增量输出，适合反复跟进 `apk add`、`npm install`、构建等耗时命令。
- `write`：向 `interactive:true` 启动的 Job 的 stdin 写入（如回答提示），可选 `eof` 关闭输入。
- `kill`：先 SIGTERM，仍未退出再 SIGKILL，必要时挂断进程组；`force:true` 直接 SIGKILL。
- `list`：列出所有 Job。

Job 有总时限 `timeoutMs`（默认 10 分钟，最长 1 小时），到期自动 SIGKILL。输出是合并后的 stdout + stderr，宿主为每个 Job 保留最近 1 MiB，每次调用最多返回约 30000 字符（保留开头和结尾），超长输出建议重定向到文件再读取。stdin 默认立即关闭，避免命令卡在等待输入上。同时最多运行 8 个 Job，保留最近 16 个；有运行中的 Job 时不会闲置关机，关机会终止所有 Job。关闭 UI 或页面不会取消 Job。`sandbox_job` 和 `sandbox_exec` 一样不向定时任务或外部 MCP 开放。

文件读写工具的超时仍为默认 60 秒（最长 600 秒），镜像获取另有 5 分钟预算，开机另有 120 秒预算，文件操作完成后同步磁盘。调用方外层超时包含镜像下载、开机和本次等待时间，不再包含命令的完整运行时间。

### HTTP / WebSocket 端口预览

Webshell 的「端口与服务」每 4 秒读取运行中沙盒的 `/proc/net/tcp` 和 `/proc/net/tcp6`，合并 IPv4 / IPv6 监听端口并显示地址。可以直接打开或复制预览链接，也可以折叠展开手动添加端口；手动保存的端口会保留。扫描不启动沙盒，也不重置闲置计时。SSH、数据库等 TCP 服务仅显示监听状态，预览用于 HTTP / WebSocket。

也可使用 `sandbox_exec` 返回的 `previewUrlTemplate`，把 `PORT` 替换为监听端口：`chrome-extension://<扩展 ID>/sandbox-preview.html#/8080/`。路径和查询参数直接写在端口后，例如 `#/8080/api/users?page=2` 转发为 `GET /api/users?page=2`，端口前缀不会进入服务器的 request URI。旧的 `?port=8080&path=/` 链接仍可打开并自动转为新格式。Agent 工具说明明确告知：来宾 `localhost` 不是用户机器的 `localhost`，必须给用户这个特殊地址。此地址只在安装了扩展的浏览器中有效。

扩展 Service Worker 将 HTTP 请求转交给 offscreen 中的 `vm.fetch`，WebSocket 使用 `vm.connect` 实现 RFC6455 握手和帧转发。Chrome 的扩展 Service Worker 无法控制无来源权限的沙盒文档，因此预览容器会装入静态资源，页面的 fetch、异步 XHR 和 WebSocket 通过 MessageChannel 转发。来宾内容始终运行在 manifest 声明的沙盒页面及不含 allow-same-origin 的 iframe 内，不能访问 `chrome.runtime`，也不能调用执行命令或读写文件接口。

预览页保持连接时不会闲置关机；关闭所有预览、终端且没有任务后才开始闲置关机。手动关机会关闭预览连接。每个 HTTP 请求在开机后限时 30 秒，请求/响应各最多 4 MiB；静态页面最多装入 128 个资源、合计 64 MiB。支持静态 ES 模块依赖及带字符串路径的动态 import、样式和图片；HTTP 响应采用缓冲方式，暂不支持 SSE/流式响应、Cookie 会话、同步 XHR、直接表单 POST 导航，以及运行时生成的脚本/资源地址和依赖 import.meta.url 的资源加载。普通 fetch/XHR 的 POST 和二进制请求可用。预览不是完整的浏览器网络栈替代品。

### Skills（沙盒方式）

Skills 不再通过 skill-bridge MCP 服务提供，而是直接放在沙盒的 `/root/.agents/skills/`（即 `~/.agents/skills/`）。每个技能是一个子目录，里面有 `SKILL.md`（递归查找，大小写不敏感，跳过 `node_modules` 和 `.git`，跟随符号链接，最多 100 个）。

- **安装**：在沙盒中安装 Node（Alpine：`apk add nodejs npm`；Debian：`apt-get install -y nodejs npm`），开启沙盒联网后执行 `npx skills add -g <来源>`，也可以让助手代为安装，或手动把文件放进该目录。
- **发现**：打开助手面板、点击 Skills 面板的“重新扫描”、以及沙盒已在运行时发送消息，都会扫描目录并解析每个 `SKILL.md` 头部的 YAML（name、description 及其他字段）。索引缓存在扩展存储中，所以生成系统提示词不需要唤醒沙盒；面板打开时若沙盒休眠会自动唤醒，启动很快，基本无感。
- **提示词**：只把已启用 skill 的 name / description 等头部信息放进系统提示词。
- **加载**：任务匹配时，助手调用 `skill_load({ path })` 读取完整 `SKILL.md`，返回内容和技能目录；脚本和资源文件用 `sandbox_exec`（cwd 为技能目录）、`sandbox_read_file` 使用。`skill_load` 与沙盒工具一样不向定时任务和外部 MCP 开放。
- **未启用沙盒**：Skills 面板提示先启用 Linux 沙盒；系统提示词不包含 skill，斜杠命令也不列出 skill。
- 旧版 skill-bridge 的索引会在升级后被忽略，需要的 skill 重新安装到沙盒里。恢复出厂会同时清空沙盒中的 skills，下次扫描索引随之清空。

### WebIDE 运行在沙盒中

WebIDE 项目一律运行在 Linux 沙盒里，由真正的 Vite 开发服务器提供预览（不再有浏览器内 esm.sh 编译的方式）。必须先在设置中启用沙盒：未启用时 `webide_project` 工具不会提供给助手，直接调用会返回错误。老项目不需要迁移：VFS 里的文件原样保留，打开时会按 VFS 全量同步到沙盒；项目元数据里旧的 `runtime` 字段会被忽略。

- **自动启动**：打开沙盒模式的项目时，host 页会检查沙盒（没启动就先启动），并结束上一次页面留下的开发服务器。然后把 VFS 中的全部文件同步进沙盒，再启动开发服务器。关闭 WebIDE 标签页时会结束服务器。
- **工具链**：第一次使用时会自动安装 Node.js（Alpine 用 `apk add nodejs npm`，Debian 用 `apt-get install -y nodejs npm`），并在 `/opt/tabpilot-webide/toolchain` 安装固定版本的 `vite@5.4.21`、`@vitejs/plugin-react@4.3.4` 和 `@vitejs/plugin-vue@5.2.1`（Vite 5.4 仍支持 Debian 自带的 Node 18）。这一步需要沙盒联网。装好后保存在持久磁盘上，所有项目共用；dev 脚本或工具链版本变化时会重新安装。
- **文件以 VFS 为准**：项目在沙盒中的位置是 `/root/webide/<项目 ID>/`。每次启动或点击“重新同步并重启”都会做一次完整同步：写回 VFS 中的所有文件，并删除 VFS 里已经不存在的托管文件（清单记录在 `.tabpilot-files.json`，`node_modules` 不受影响）。沙盒里的文件被误删或改坏后，重新打开项目或点一下重启就能恢复。编辑器保存后，只把有变化的文件同步过去，由 Vite 热更新；如果 `package.json` 变了，就重启服务器，依赖变化时先执行 `npm install`。data URL 形式的图片和字体会还原成二进制文件。`index.html` 里没有入口脚本时，会自动加上 `<script type="module" src="/<entry>">`。
- **项目配置**：项目自己的 `vite.config.*` 和 `public/` 目录都能正常使用。没有 vite.config 时，依赖里有 react 会自动启用 `@vitejs/plugin-react`，有 vue 会自动启用 `@vitejs/plugin-vue`（支持 `.vue` 单文件组件）。项目的 vite.config 可以直接 import `vite`、`@vitejs/plugin-react` 和 `@vitejs/plugin-vue`，它们会被链接到共用的工具链。服务器固定监听 `0.0.0.0`，端口由项目 ID 决定（5200–5899）；端口被占用时会自动换一个。
- **分享**：工具栏的“分享”在沙盒中对项目执行 `vite build`（`base: "./"`，资源内联为 data URL），把脚本和样式内联成单个 HTML，分块读回后生成 HtmlPlayground 公开快照链接。为了避免在模拟 CPU 上花几分钟打包 react-dom 这类依赖，`package.json` 的 `dependencies` 里的包不会打进文件，而是通过 import map 指向 `esm.sh`（react、react-dom、vue 保持同一份，其他包带 `?external=` 指向项目用到的这些框架），只打包项目自己的代码和包里的 CSS；因此分享出去的页面需要联网，`git:`、`file:` 等非版本号的依赖仍会被打包。分享前会先把最新的编辑同步进沙盒，不依赖开发服务器是否在运行；状态横幅会显示各步耗时。
- **预览**：预览不放在 WebIDE 页面里，而是通过面板中的“在新标签页打开预览”按钮打开 `sunwu51.github.io` 上的 pages-preview 地址。这个地址是普通来源，所以 localStorage、IndexedDB、Service Worker 和 Vite HMR 的 WebSocket 都能用。面板会显示服务器状态、预览地址和最近的输出日志。
- **限制**：沙盒的后台任务最长运行 1 小时。到时间后会自动重启服务器（最多 3 次），预览标签页需要刷新。服务器意外退出后不会自动重启，要手动点击“重新同步并重启”。安装依赖和运行 Vite 比较吃内存，建议把沙盒内存设为 1024 MiB 以上。

检查清单：运行 `uname -a`，从 Agent 写入和读回文件；关机并重启浏览器后再次读取；关闭 Webshell 后检查命令结果；在测试磁盘上确认恢复出厂后旧文件消失。发布前需要确认 Chrome Web Store 对来宾联网安装软件与 Agent 执行命令的政策适用性，以及内核和 Alpine 组件的许可及对应源码分发要求。构建产物包含 unkernel 的许可证、第三方声明及来源信息。
