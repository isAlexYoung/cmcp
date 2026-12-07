<div align="center">

<img src="../app/assets/cmcp-icon-1024.png" alt="CMCP 图标" width="128" height="128" />

# CMCP

### 让云电脑上的 Claude 使用这台电脑的文件、命令和桌面

**用一个卡片式桌面应用管理所有云电脑：连接互相独立，断线自动恢复，登录省心。**

[![Version](https://img.shields.io/github/v/release/isAlexYoung/cmcp?color=blue&label=version)](https://github.com/isAlexYoung/cmcp/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Ubuntu%2022.04-lightgrey.svg)](https://github.com/isAlexYoung/cmcp/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](../LICENSE)
[![Downloads](https://img.shields.io/github/downloads/isAlexYoung/cmcp/total)](https://github.com/isAlexYoung/cmcp/releases/latest)

[English](README.md) | 中文 | [更新日志](https://github.com/isAlexYoung/cmcp/releases)

**[下载](#下载) · [快速开始](#快速开始) · [主要功能](#主要功能) · [Agent 联动](#agent-联动) · [常见问题](#常见问题) · [许可证](#许可证)**

</div>

## 下载

从 [Releases](https://github.com/isAlexYoung/cmcp/releases/latest) 下载最新版。每个安装包都有对应的 `.sha256` 校验文件。

| 平台 | 安装包 |
|---|---|
| Windows x64，安装向导（推荐） | `CMCP-<版本号>-windows-x64-setup.exe` |
| Windows x64，便携版 | `CMCP-<版本号>-windows-x64.zip` |
| macOS，Apple 芯片 | `CMCP-<版本号>-macos-arm64.dmg` |
| macOS，Intel 芯片 | `CMCP-<版本号>-macos-x64.dmg` |
| Ubuntu 22.04 LTS x64（GNOME / X11） | `CMCP-<版本号>-linux-x64.deb` |

同名的 macOS 和 Linux `.zip` 文件供应用内更新使用；首次安装请在 macOS 下载 `.dmg`，在 Ubuntu 下载 `.deb`。

## 快速开始

你需要一台能通过 HTTPS 地址或 SSH 访问、并已安装 Claude 的云电脑。

**Windows**

1. 运行安装程序，选择安装目录、快捷方式和是否开机启动，不需要管理员权限。安装程序暂未签名，如果 Windows 提示“已保护你的电脑”，点击 **更多信息 → 仍要运行**。使用便携版时，把压缩包完整解压到一个文件夹，再运行 `CMCP.exe`。
2. 打开 CMCP。
3. 点击 **添加设备**，输入它的地址（或 SSH 信息）。
4. 启动连接，按提示登录云电脑。
5. 添加新的云电脑后，完全退出并重新打开云电脑上的 Claude。

现在，云电脑上的 Claude 就能使用这台电脑的工具了。

**macOS**

1. 打开 `.dmg`，把 `CMCP.app` 拖到“应用程序”文件夹。
2. 从“应用程序”打开 CMCP，然后按上面的第 3 到第 5 步操作。

应用使用临时签名，没有经过 Apple 公证，所以首次打开时 macOS 会阻止它。按你的系统版本放行一次即可：

- **macOS 15 及以上**：在提示框里点 **完成**，再打开 **系统设置 → 隐私与安全性**，在页面下方找到 CMCP，点击 **仍要打开** 并确认。
- **macOS 13 和 14**：在“应用程序”里按住 Control 点击 CMCP，选择 **打开**，再在提示框里点 **打开**。
- **提示“已损坏，无法打开”**：这是下载隔离标记造成的。确认安装包的 `.sha256` 校验无误后，在“终端”运行下面的命令，再打开 CMCP：

```bash
xattr -dr com.apple.quarantine /Applications/CMCP.app
```

**Ubuntu 22.04（x64，GNOME / X11）**

1. 安装 `.deb` 包（首次安装需要管理员权限，会一并安装所需的系统依赖）：

```bash
sudo apt install ./CMCP-<版本号>-linux-x64.deb
```

2. 从应用菜单打开 CMCP，或在终端运行 `cmcp`（**不要**使用 `sudo cmcp`），然后按上面的第 3 到第 5 步操作。

Ubuntu 使用说明：

- 保存的密码存放在当前桌面会话的 Secret Service / 登录密钥环中（`libsecret-tools` / `gnome-keyring`），不会以明文保存。
- 本机截图和键鼠操作工具需要 X11 会话（`xdotool`）。
- 如果应用内更新后缺少可选桌面依赖（例如 `xdotool` 或托盘所需的 `gir1.2-dbusmenu-glib-0.4`），可在 **设置 → 关于** 中点击 **安装依赖** 补齐。

## 主要功能

- **多平台支持**：支持 Windows x64、macOS（Apple 芯片 / Intel）和 Ubuntu 22.04 LTS x64（GNOME / X11），三端统一版本并适配多屏不同缩放比例。
- **独立连接管理**：每台云电脑可以分别启动和停止。
- **卡片式界面**：支持自定义名称与图标、拖动排序和折叠详情。
- **连接恢复保护**：断线后支持重连、请求等待、执行结果查询与去重。
- **WebDesktop 与 ClaudeWeb 支持**：支持共享网页登录，以及加密保存密码和自动登录。CMCP 会自动区分 WebDesktop 内置的 ClaudeWeb、ClaudeWeb 独立版和自行安装的 CloudCLI：
  - ClaudeWeb 独立版支持一次性登录码自动登录（密码不会出现在网址里），并且 Windows、macOS、Ubuntu 三端均可通过独立版 ClaudeWeb 2.1.5+ 的网址直连本机 MCP 工具，无需另建 SSH 通道。
  - 同时填写同一台 VPS 的 ClaudeWeb 网址和 SSH 信息时，可开启 **启用 SSH 与网址双通道连接**，两条通道共用同一个本机 MCP 连接器；也可使用 **初始化／修复 ClaudeWeb 连接** 通过 SSH 检查并补齐 VPS 配置。
- **SSH 登录**：一键打开你选定的终端并连上 VPS，支持密码和公钥。一台设备可以只有 SSH、只有网页登录（WebDesktop / ClaudeWeb），或两者都有，并支持为 WebDesktop 和 ClaudeWeb 开启 SSH 隧道。打开终端时会先为这台设备建立后台 SSH 通道，MCP 连接走这条通道；你看到的终端是另一个独立的 SSH 会话。
- **网络代理**：在 **设置 → 连接** 中支持 **自动（系统 / 环境变量）**、**手动 HTTP 代理**（支持 HTTP 代理与 Clash 混合端口，代理失败时明确报错、不会回退直连）和 **直接连接**。仅作用于 CMCP 的云电脑 HTTP/WebSocket 连接和更新下载，不修改系统全局代理；SSH 和外部浏览器保持各自网络设置。
- **断开后关闭窗口**：在 **设置 → 连接** 里选择打开网页的浏览器和 SSH 使用的终端，下拉框显示各自的应用图标。还可以在断开连接时关闭这台设备的独立浏览器窗口（Edge、Chrome/Chromium 或 Firefox，Ubuntu 上同时支持 Snap 版浏览器）和终端窗口。两项默认关闭。
- **个性化设置**：支持浅色、深色与跟随系统主题，简体中文与 English。
- **桌面集成**：支持系统托盘（Windows 与启用 AppIndicators 的 Ubuntu；macOS 上是菜单栏）、经过校验的应用内更新，以及开机自启与桌面快捷方式（Windows 和 macOS；Ubuntu 通过 `.deb` 安装应用菜单入口）。
- **Agent 联动（双向对话）**：支持本地 Agent（如 Codex、DeepSeek Harness、Antigravity 等）通过 CMCP 本机 MCP 接口与 VPS 上的独立版 ClaudeWeb 直接对话并同步查看思考过程；同时也支持 VPS 上的 Claude 通过 CMCP 直接调用本机 Codex CLI 等终端 Agent CLI 协同工作。详见 [Agent 联动](#agent-联动)。
- **Ubuntu 管理员操作（可选）**：在 **设置 → 通用 → 访问权限** 中可开启 **管理员操作（逐次授权）**（默认关闭），允许 Claude 申请读取本机内核警告/错误或安装指定软件包（`lm-sensors`、`adb`、`nodejs`、`npm`、`docker.io`），每次均需本机确认并通过 Ubuntu 系统授权。

## Agent 联动

除了让云端 Claude 操作本机文件、命令和桌面外，CMCP 还支持 **本地 Agent 与 VPS 上的 Claude 双向联动**，在无需开放 SSH 或公网端口的前提下让多端 AI 助手协同完成开发与调试任务。

### 1. 本地 Agent 直接与 VPS 上的 Claude 对话

当你通过 CMCP 连接了独立版 ClaudeWeb（建议配合 ClaudeWeb 2.4.1+）后，可以在本机的 **Codex**、**DeepSeek Harness**、**Antigravity** 等支持 Streamable HTTP MCP 的本地 Agent 里直接和 VPS 上的 Claude Code 对话，例如：“通过 CMCP 连接 VPS 上的 Claude，在 Robot 项目里协作开发一个机器人介绍网页”。

- **开启方式**：打开 **设置 → 连接 → 本地 Agent 接口**，开启 **允许本地 Agent 调用 ClaudeWeb**（Windows、macOS、Ubuntu 三端同步支持，默认关闭）。CMCP 会在本机启动 `http://127.0.0.1:19428/mcp`（端口可在 `1024–65535` 之间调整，仅绑定本机回环地址，采用 Bearer Token 认证并拦截浏览器跨域 Origin），方便本机多个 Agent 共用同一固定地址接入。
- **一键写入与复制配置**：在 **本地 Agent** 下拉框中选择 **Codex**、**DeepSeek Harness** 或 **Antigravity**，点击 **写入配置** 即可自动安装或更新 `cmcp_claudeweb` MCP 连接（写入后重启所选应用即可生效）；也可点击 **复制 Codex 配置** 手动粘贴给其他支持 Streamable HTTP MCP 的客户端。随时可通过 **重置令牌** 立即吊销旧令牌并重新写入或复制配置。
- **双端实时同步**：本地 Agent 发起的新会话会立刻出现在 ClaudeWeb 对应项目的侧栏中，并在模型运行期间显示橙色运行状态小点，不抢占当前浏览器页面焦点；你既能在本地 Agent 中看到流式思考与工具调用进度，也能在打开的 ClaudeWeb 网页里同步观看全过程。
- **权限边界清晰**：本地 Agent 仅拥有项目查询与对话控制工具（`claudeweb_list_devices`、`claudeweb_list_projects`、`claudeweb_chat_send`、`claudeweb_chat_poll`、`claudeweb_chat_history`、`claudeweb_chat_abort`），不暴露任何跳过或代批权限的接口。所有操作权限统一保留在 ClaudeWeb 页面内由你亲自审核确认；触发权限确认时，本地 Agent 会收到等待提示并引导你到 ClaudeWeb 处理。

### 2. VPS 上的 Claude 直接与本机 Codex CLI 等终端 CLI 对话

反过来，VPS 上的 Claude 也可以直接通过 CMCP 的本机命令执行与后台任务工具，调用你本地电脑上已安装的 **Codex CLI**（如 `codex exec` / 交互式任务）或其他终端 Agent CLI，与本地 CLI 进行直接对话与分工协作：

- 让云端 Claude 把本地仓库的代码审查、局部重构、本机环境编译或跨模型交叉验证交给本机 Codex CLI 执行，并实时读取返回结果继续推进。
- 无需在 VPS 上重复配置本机账号、本地依赖或暴露本机端口，两条链路结合即可形成「本机 Agent ↔ VPS 上的 Claude ↔ 本机 Codex CLI 等终端 CLI」的双向协作闭环。

## 用 VPS 上的 Claude 控制本机 Blender

本机安装并启用 [MCP for Blender 插件](https://github.com/ahujasid/mcp-for-blender)，打开 Blender，在侧栏中启动插件服务。CMCP 默认连接 `127.0.0.1:9876`；插件改了端口时，让 Claude 在 Blender 工具的 `port` 参数中填写对应端口。

从 4.20 起 Blender 工具默认关闭：在 设置 →“工具”中打开 Blender（CMCP 检测到 Blender 时也会提示一次）。连接 CMCP 后重新打开 VPS 上的 Claude，即可让它使用 `blender_*` 工具读取当前场景、检查物体、执行 Blender Python，以及获取视口图片。Windows、macOS 和 Ubuntu 使用同一套接口；网页桌面、ClaudeWeb 与 SSH 终端沿用各自现有的 MCP 通道，无需开放 Blender 的公网端口，也不需要另外启动 `uvx` 服务。

例如：“通过 CMCP 检查我本机 Blender 的连接，读取当前场景，然后创建一个红色立方体，给我看视口截图。先不要覆盖已有文件。”

`blender_execute_code` 会立即返回任务编号，Claude 应在同一个 MCP 连接器中调用 `blender_job_status` 查询结果，再继续下一步。脚本等待上限默认 120 秒，可通过 `timeout_ms` 调整，最长 10 分钟。超时或断线不代表 Blender 已停止执行；CMCP 不会自动重复执行修改操作，应先检查场景。退出 CMCP 后任务记录不保留，也不会强制停止 Blender 中已经提交的代码。

此集成直接兼容插件的本机接口，提供场景、物体、Python、视口与任务查询工具；不是将第三方 MCP 服务的全部工具直接导入。素材平台搜索、在线生成与第三方服务端的安全模式不包含在此适配器内。未启动 Blender 时，仅 Blender 工具提示如何连接，其余 MCP 工具正常使用。

## 本机与远程 MCP 工具及工具市场

**设置 → 工具** 可以开关 CMCP 的内置工具组：文件读写、命令执行、后台任务、开发工具链、桌面操作、Blender（Blender 默认关闭）。通过 **适用范围** 可在全局（**所有设备**）和单台设备之间切换（单台设备单独设置后可随时点 **跟随全局** 恢复）。

CMCP 还可以在这台电脑上运行其他本机 MCP 服务器，或连接远程 HTTPS MCP 服务，把它们的工具交给 VPS 上的 Claude：

- **市场**（**设置 → 市场**）：经过审核的预设，例如 Blender、Playwright、Chrome 开发者工具、长期记忆、网页抓取。每个预设固定一个版本，只包含配置和项目链接；第一次启动时由 `npx` 或 `uvx` 从官方源下载。安装后默认关闭。有新版本时会显示“更新到 x.y.z”，你确认后才会更新。
- **粘贴配置**（**设置 → 工具 → 添加**）：粘贴本机 MCP 服务器 README 里给 Claude Desktop 的 `mcpServers` 配置，或添加 **远程 HTTPS MCP 服务**（支持 Streamable HTTP 和 SSE）。需要登录的远程服务会在工具页显示 **登录账号** 按钮，打开官方登录页完成浏览器 OAuth 授权，凭据加密保存在本机并自动续期。
- **自己编写**：每个工具是 `mcp-tools` 文件夹（Windows 在 `user` 旁边，macOS 在 `~/Library/Application Support/CMCP/mcp-tools`，Ubuntu 在 `~/.local/state/cmcp/mcp-tools`）里的一个子文件夹，内含 `cmcp-tool.json`。该文件夹里的 `AGENT.md` 写明了格式和一条命令的测试方法，供人和 AI 编程助手参考。

Claude 看到的工具名是“文件夹名__工具名”，例如 `blender_mcp__get_scene_info`。每个第三方本机工具在整台电脑上只运行一个共享进程（支持配置空闲后自动停止），工具运行中的提问会转给 VPS 上的 Claude，且支持设置 **工具展示方式**（**自动 / 完整 / 紧凑**）以适配不同客户端的工具加载能力。CMCP 只使用电脑上已有的 Node.js、uv、Python 或 Docker，缺少时会提示。令牌和密钥保存在 Windows 加密存储、macOS 钥匙串或 Linux 密钥环中，不会写进文件夹。更新或卸载 CMCP 都会保留 `mcp-tools`。

**提交预设**：新增 `app/mcp-presets/<id>.json`（固定软件包版本）并发起 Pull Request。规则和 CI 的检查方法见 `app/mcp-tools-template/AGENT.md` 第 8 节。

## 常见问题

**提示便携包不完整怎么办？**

有文件没有解压出来。把压缩包重新完整解压到一个新文件夹，再从那里运行 `CMCP.exe`。

**云电脑上的 Claude 看不到工具？**

完全退出并重新打开云电脑上的 Claude。新增的配置只在 Claude 启动时加载。

**关闭窗口后会怎样？**

取决于 **设置 → 通用 → 关闭时最小化到托盘**（macOS 上是 **关闭时最小化到菜单栏**）。开启时保留已连接的设备；关闭后（或在 Ubuntu 托盘服务不可用时），关闭窗口会退出并断开全部连接。

**怎么更新？**

打开 **设置 → 关于 → 检查更新**，CMCP 会按当前平台和架构选择可用的最新稳定版，并自动下载校验。

- **Windows**：自动下载、校验并完成更新。
- **macOS**：如果新版本启动失败，会自动回到原来的版本。更新需要修改 CMCP 所在文件夹的权限，所以装在“应用程序”时请用管理员账户更新。临时签名的应用更新后，macOS 可能要求你重新授予辅助功能等权限。
- **Ubuntu**：应用内更新不需要 `sudo` 密码，校验通过的版本保存在 `~/.local/state/cmcp/updates`，启动失败时会自动回退到旧版本；也可以直接运行 `sudo apt install ./CMCP-<版本号>-linux-x64.deb` 升级。

**怎么卸载？**

在 **Windows** 上打开 **设置 → 关于 → 卸载 CMCP**，用安装向导安装的版本也可以从系统的“已安装的应用”里卸载。它会断开全部连接，尽可能移除云电脑上的 Claude 配置，并删除本机保存的地址、密码和设置。安装版会同时删除程序文件和快捷方式；便携版请之后手动删除程序文件夹和桌面快捷方式。

在 **macOS** 上打开 **设置 → 关于 → 卸载 CMCP**。它同样会断开全部连接，尽可能移除云电脑上的 Claude 配置，并删除应用、`~/Library/Application Support/CMCP` 里的数据、钥匙串中保存的密码和登录项。云电脑未连接又没有保存密码时无法移除它上面的配置，CMCP 会告诉你有几台未移除。如果已经把应用拖进废纸篓，可以运行下面的命令删除数据，再到“钥匙串访问”中删除名为 `CMCP Mac cloud password` 的项目：

```bash
rm -rf ~/Library/Application\ Support/CMCP
```

在 **Ubuntu** 上运行：

```bash
sudo apt remove cmcp
```

这会移除应用程序包，同时保留你的设置、`mcp-tools` 和密钥环密码。如果想一并清除某台设备保存在密钥环中的密码，请在卸载前先在 CMCP 中删除该设备。

**日志在哪里？**

打开 **设置 → 关于 → 日志文件夹**。在 Windows 上，错误会写入程序文件夹里的 `user\error.log`。在 macOS 上，日志和设置都保存在 `~/Library/Application Support/CMCP`。在 Ubuntu 上，日志和状态文件保存在 `~/.local/state/cmcp`（受 `XDG_STATE_HOME` / `CMCP_STATE_DIR` 影响）。

**CMCP 是 Anthropic 的产品吗？**

不是。CMCP 是独立工具，与 Anthropic 没有官方隶属关系。

## 许可证

代码采用 [MIT 许可证](../LICENSE)。内置的第三方组件保留各自的许可证，详见[第三方声明](../THIRD_PARTY_NOTICES.txt)。

### 应用图标

CMCP 图标是为本项目创作的原创图标，版权归 CMCP 所有（© 2026 CMCP），保留所有权利，**不适用** MIT 许可证。

图标只能用于指代 CMCP，或作为未经修改的 CMCP 安装包的一部分使用。未经书面许可，不得商用、修改，也不得用于其他产品或服务。分支项目和衍生产品必须更换图标。详见[完整声明](../THIRD_PARTY_NOTICES.txt)。
