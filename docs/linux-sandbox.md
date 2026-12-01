# Linux 沙盒首版

用 Node.js 24+ 安装依赖并执行 `npm run build`，然后在 Chrome / Edge 的扩展管理页加载 `dist/`。JS、Worker 和 WASM 内核随扩展打包；构建不下载或打包 `.erofs` 镜像。首次启动选中的系统时，扩展下载 Alpine（约 4 MB）或 Debian（约 78 MB），校验大小和 SHA-256 后缓存到 OPFS。镜像来自 `https://github.com/pithings/unkernel/releases/download/v0.3.0-261129-61519ce/{alpine,debian}.erofs`，校验值固定为同一 Release 的 `distros.json`。下载使用浏览器网络，独立于来宾的 Wisp 联网开关。

镜像缓存按 SDK 版本、系统和 SHA-256 区分，每次启动复查完整性；有效缓存可离线使用。缓存损坏会重新下载，下载失败或取消会删除未完成文件，点击重连即可重试。界面显示下载及校验进度；手动关机可取消下载。恢复出厂清空系统数据盘和 Skills，但保留只读镜像缓存，避免重复下载。

设置中的 **Linux 沙盒** 位于 **快捷入口** 下方，默认折叠。打开 Webshell，勾选启用并保存，首次开机后会出现终端。设置和 Webshell 均提供中英文文案。Agent 可以通过 `sandbox` 工具组执行命令、读文件、写文件，无需审批。文件路径属于来宾 Linux。三个工具均不向定时任务或外部 MCP 开放。

终端与 Agent 使用同一台单核 Linux 虚拟机。可选择 Alpine / Debian 和 128、256、512、1024、2048 MiB 内存（默认 Alpine / 256 MiB）；先关机，再修改并保存，下一次启动使用新规格。每种系统拥有独立的 2 GiB 数据盘，来回切换保留各自的文件、软件和 Skills；调整内存不更换磁盘，旧版 Alpine 数据继续使用原来的磁盘。恢复出厂会清空两套磁盘，包括 Skills。

只关闭终端页面不会停止已提交的命令；重新打开可连接同一个 shell，并查看宿主保留的最近 20 个任务。没有活动任务、终端、预览及文件传输时，闲置约 10 分钟后会同步并关机。已同步到 OPFS 的文件和软件会保留。

联网默认关闭。要使用 `apk`，先关机，启用网络，从下拉框选择 Mercury Workshop（`wss://wisp.mercurywork.shop/`）、Anura（`wss://anura.pro/`），或自定义 `wss://` Wisp 代理，再保存并开机。公开服务的可用性由其运营方决定；中继能看到连接目的地和未加密流量。

### 文件导出

在 Webshell 的「文件导出」展开文件浏览器，可输入绝对目录路径、进入文件夹或返回上级，选择一个普通文件下载。隐藏文件也会显示，文件夹和设备等特殊文件不能下载；文件夹请先在终端打包（例如 `zip -r archive.zip folder/`，如未安装 zip 需先安装）。浏览文件会唤醒已启用的沙盒。

下载通过 UI 与 offscreen 的直连 Port 分块传输，每块确认后继续，支持进度和取消，不受 Agent 读取文件的 1 MiB 限制。浏览器支持文件保存选择器时直接流式写入本机文件；否则收集为 Blob 后交给浏览器下载，大文件会占用相应内存。关闭页面、取消下载或手动关机会中止传输；流式写入失败会放弃本次文件写入。

Agent 的沙盒工具结果包含 `listeningPorts`（监听地址和对应的 `previewUrl`）及 `accessNote`，说明如何在安装扩展的浏览器中访问服务。

### 执行超时

普通内置工具的默认 10 秒超时不适用于沙盒工具。沙盒命令默认 60 秒，`timeoutMs` 最长 600000 毫秒；计时从启动来宾后的命令执行阶段开始。镜像获取另有 5 分钟预算，之后开机另有 120 秒预算，命令完成后还需同步磁盘。调用方轮询任务状态，外层超时预算包含镜像下载、开机、执行和收尾时间。命令超时会通过 AbortSignal 取消来宾进程，不只是停止等待结果。关闭 UI 不会取消任务。

### HTTP / WebSocket 端口预览

Webshell 的「端口与服务」每 4 秒读取运行中沙盒的 `/proc/net/tcp` 和 `/proc/net/tcp6`，合并 IPv4 / IPv6 监听端口并显示地址。可以直接打开或复制预览链接，也可以折叠展开手动添加端口；手动保存的端口会保留。扫描不启动沙盒，也不重置闲置计时。SSH、数据库等 TCP 服务仅显示监听状态，预览用于 HTTP / WebSocket。

也可使用 `sandbox_exec` 返回的 `previewUrlTemplate`，把 `PORT` 替换为监听端口：`chrome-extension://<扩展 ID>/sandbox-preview.html#/8080/`。路径和查询参数直接写在端口后，例如 `#/8080/api/users?page=2` 转发为 `GET /api/users?page=2`，端口前缀不会进入服务器的 request URI。旧的 `?port=8080&path=/` 链接仍可打开并自动转为新格式。Agent 工具说明明确告知：来宾 `localhost` 不是用户机器的 `localhost`，必须给用户这个特殊地址。此地址只在安装了扩展的浏览器中有效。

扩展 Service Worker 将 HTTP 请求转交给 offscreen 中的 `vm.fetch`，WebSocket 使用 `vm.connect` 实现 RFC6455 握手和帧转发。Chrome 的扩展 Service Worker 无法控制无来源权限的沙盒文档，因此预览容器会装入静态资源，页面的 fetch、异步 XHR 和 WebSocket 通过 MessageChannel 转发。来宾内容始终运行在 manifest 声明的沙盒页面及不含 allow-same-origin 的 iframe 内，不能访问 `chrome.runtime`，也不能调用执行命令或读写文件接口。

预览页保持连接时不会闲置关机；关闭所有预览、终端且没有任务后才开始闲置关机。手动关机会关闭预览连接。每个 HTTP 请求在开机后限时 30 秒，请求/响应各最多 4 MiB；静态页面最多装入 128 个资源、合计 64 MiB。支持静态 ES 模块依赖及带字符串路径的动态 import、样式和图片；HTTP 响应采用缓冲方式，暂不支持 SSE/流式响应、Cookie 会话、同步 XHR、直接表单 POST 导航，以及运行时生成的脚本/资源地址和依赖 import.meta.url 的资源加载。普通 fetch/XHR 的 POST 和二进制请求可用。预览不是完整的浏览器网络栈替代品。

### Skills 放进沙盒的可行性

可以将 `SKILL.md` 和脚本保存到持久目录（例如 `/root/.agents/skills/<name>/`），用沙盒文件工具读取说明，再用沙盒执行工具运行脚本，从而移除这部分工作对 skill-mcp-bridge 的依赖。文件读取和执行都会自动启动已关机的沙盒。应使用 `/root` 等持久目录，不能用重启后会清空的 `/tmp`。

现有的 10 分钟闲置处理是同步磁盘后关机，不是冻结进程快照：Skills 文件和安装的软件保留，运行中的服务、进程及内存状态不会恢复。下一版接入 Skills 时建议把名称、描述、路径和文件版本索引缓存在扩展存储中，发现 Skills 无需每次启动 VM，实际读取时再唤醒并校验索引。恢复出厂必须同时清理索引；界面现已明确提醒沙盒里的 Skills 也会被删除。本次没有迁移现有 Skills 的发现和调用链。

检查清单：运行 `uname -a`，从 Agent 写入和读回文件；关机并重启浏览器后再次读取；关闭 Webshell 后检查命令结果；在测试磁盘上确认恢复出厂后旧文件消失。发布前需要确认 Chrome Web Store 对来宾联网安装软件与 Agent 执行命令的政策适用性，以及内核和 Alpine 组件的许可及对应源码分发要求。构建产物包含 unkernel 的许可证、第三方声明及来源信息。
