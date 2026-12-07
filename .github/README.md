<div align="center">

<img src="../app/assets/cmcp-icon-1024.png" alt="CMCP icon" width="128" height="128" />

# CMCP

### Let Claude on your cloud PC use this computer's files, commands and desktop

**Manage every cloud PC from one card-based desktop app, with independent connections, automatic recovery and easy sign-in.**

[![Version](https://img.shields.io/github/v/release/isAlexYoung/cmcp?color=blue&label=version)](https://github.com/isAlexYoung/cmcp/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Ubuntu%2022.04-lightgrey.svg)](https://github.com/isAlexYoung/cmcp/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](../LICENSE)
[![Downloads](https://img.shields.io/github/downloads/isAlexYoung/cmcp/total)](https://github.com/isAlexYoung/cmcp/releases/latest)

English | [中文](README_ZH.md) | [Changelog](https://github.com/isAlexYoung/cmcp/releases)

**[Download](#download) · [Quick Start](#quick-start) · [Features](#features) · [Agent Collaboration](#agent-collaboration) · [FAQ](#faq) · [License](#license)**

</div>

## Download

Get the latest version from [Releases](https://github.com/isAlexYoung/cmcp/releases/latest). Each package has a matching `.sha256` file.

| Platform | Package |
|---|---|
| Windows x64, guided installer (recommended) | `CMCP-<version>-windows-x64-setup.exe` |
| Windows x64, portable | `CMCP-<version>-windows-x64.zip` |
| macOS, Apple silicon | `CMCP-<version>-macos-arm64.dmg` |
| macOS, Intel | `CMCP-<version>-macos-x64.dmg` |
| Ubuntu 22.04 LTS x64 (GNOME / X11) | `CMCP-<version>-linux-x64.deb` |

The macOS and Linux `.zip` files with the same names are for in-app updates. To install for the first time, download `.dmg` on macOS or `.deb` on Ubuntu.

## Quick Start

You need a cloud PC (reachable at an HTTPS address or over SSH) that has Claude installed.

**Windows**

1. Run the installer and choose the install folder, shortcuts and whether to start at sign-in. It does not need administrator rights. The installer is not code-signed yet, so if Windows says it protected your PC, click **More info → Run anyway**. For the portable version, extract the whole zip to a folder and run `CMCP.exe`.
2. Open CMCP.
3. Click **Add device** and enter its address (or SSH details).
4. Start the connection and sign in to the cloud PC when asked.
5. After adding a new cloud PC, fully quit and reopen Claude on it.

Claude on the cloud PC can now use the tools on this computer.

**macOS**

1. Open the `.dmg` and drag `CMCP.app` to the Applications folder.
2. Open CMCP from Applications, then follow steps 3 to 5 above.

The app is ad-hoc signed rather than notarized, so macOS blocks it the first time you open it. Allow it once, depending on your macOS version:

- **macOS 15 and later**: click **Done** in the message, open **System Settings → Privacy & Security**, find CMCP near the bottom of the page, click **Open Anyway** and confirm.
- **macOS 13 and 14**: in Applications, Control-click CMCP, choose **Open**, then click **Open** in the message.
- **If macOS says the app is damaged**: this comes from the download quarantine flag. After checking the package against its `.sha256` file, run this in Terminal and open CMCP again:

```bash
xattr -dr com.apple.quarantine /Applications/CMCP.app
```

**Ubuntu 22.04 (x64, GNOME / X11)**

1. Install the `.deb` package (administrator rights are needed for first-time installation; required system packages are installed with it):

```bash
sudo apt install ./CMCP-<version>-linux-x64.deb
```

2. Open CMCP from the application menu or run `cmcp` in a terminal (do **not** run `sudo cmcp`), then follow steps 3 to 5 above.

Notes for Ubuntu:

- Saved passwords are stored in your desktop session's Secret Service / login keyring (`libsecret-tools` / `gnome-keyring`), never in plain text.
- Screenshot and mouse/keyboard desktop tools require an X11 session (`xdotool`).
- If optional desktop packages (such as `xdotool` or `gir1.2-dbusmenu-glib-0.4` for the system tray) are missing after an in-app update, open **Settings → About** and click **Install dependencies**.

## Features

- **Cross-platform**: Windows x64, macOS (Apple silicon and Intel) and Ubuntu 22.04 LTS x64 (GNOME / X11), with unified release versioning and multi-DPI display support.
- **Independent connections**: start and stop each cloud PC on its own.
- **Card-based interface**: custom names and icons, drag to reorder, collapsible details.
- **Connection recovery**: reconnection, request waiting, result lookup and de-duplication after a dropped connection.
- **WebDesktop & ClaudeWeb**: share a browser sign-in, or save the password encrypted and sign in automatically. CMCP distinguishes WebDesktop's built-in ClaudeWeb, standalone ClaudeWeb and self-installed CloudCLI:
  - Standalone ClaudeWeb supports one-time login code auto sign-in (the password never appears in a URL) and direct **URL-based local MCP connections** across Windows, macOS and Ubuntu without needing a separate SSH channel (with standalone ClaudeWeb 2.1.5+).
  - Devices with both a ClaudeWeb URL and SSH details for the same VPS can enable **Use SSH and URL together** to share a single local MCP connector across both routes, and can use **Set up / repair ClaudeWeb connection** to check or fix the VPS configuration over SSH.
- **SSH sign-in**: open your chosen terminal connected to a VPS with one click, using a password or a key. A device can have SSH, web sign-in (WebDesktop / ClaudeWeb) or both, and supports SSH tunnels for WebDesktop and ClaudeWeb. Opening the terminal first starts a background SSH channel for that device, which carries the MCP connection; the terminal you see is a separate SSH session.
- **Network proxy**: **Settings → Connections** supports **Automatic (system / environment)**, **Manual HTTP proxy** (including HTTP proxies and Clash mixed ports; failures are reported without falling back to direct) and **Direct connection**. This applies only to CMCP's cloud HTTP/WebSocket connections and update downloads without changing the system proxy; SSH and external browsers keep their own settings.
- **Close on disconnect**: **Settings → Connections** picks the browser for web pages and the terminal for SSH, each shown with its own app icon. Disconnecting a device can also close its isolated browser window (Edge, Chrome/Chromium or Firefox, including Snap browsers on Ubuntu) and its terminal window. Both are off by default.
- **Personalization**: light, dark and system themes; English and Simplified Chinese.
- **Desktop integration**: system tray on Windows and Ubuntu (when AppIndicators is available), menu bar on macOS, verified in-app updates, plus start at login and desktop shortcuts (Windows and macOS; Ubuntu installs an application menu entry).
- **Agent collaboration (two-way)**: let local Agents (such as Codex, DeepSeek Harness, Antigravity and other MCP clients) chat directly with Claude on your VPS via CMCP's local MCP endpoint with live thinking synced to ClaudeWeb, and let Claude on the VPS directly converse and collaborate with local terminal CLIs such as Codex CLI. See [Agent Collaboration](#agent-collaboration).
- **Ubuntu administrator requests (optional)**: **Settings → General → Access permissions → Administrator requests** (off by default) lets Claude request local kernel warnings/errors or installation of supported packages (`lm-sensors`, `adb`, `nodejs`, `npm`, `docker.io`), requiring local confirmation and Ubuntu authorization every time.

## Agent Collaboration

Beyond giving cloud Claude access to local files, commands and the desktop, CMCP enables **two-way collaboration between local Agents and Claude on your VPS** without exposing SSH or public ports.

### 1. Local Agents chatting directly with Claude on the VPS

Once CMCP is connected to a standalone ClaudeWeb instance (recommended: ClaudeWeb 2.4.1+), local Agents that support Streamable HTTP MCP—such as **Codex**, **DeepSeek Harness** or **Antigravity**—can talk directly to Claude Code on the VPS (for example: “Use CMCP to connect to Claude on my VPS and work together in the Robot project to build a robot showcase page”).

- **How to enable**: open **Settings → Connections → Local Agent API** and turn on **Allow local Agents to chat with ClaudeWeb** (available on Windows, macOS and Ubuntu; off by default). CMCP starts a loopback-only Streamable HTTP MCP endpoint at `http://127.0.0.1:19428/mcp` (port configurable between `1024` and `65535`) protected by a Bearer token and browser `Origin` rejection, so multiple local Agents can share one stable local address.
- **One-click config & copy**: pick **Codex**, **DeepSeek Harness** or **Antigravity** in the **Local Agent** dropdown and click **Write config** to install or update the `cmcp_claudeweb` MCP entry automatically (restart the chosen app to load it), or click **Copy Codex config** for manual setup in other Streamable HTTP MCP clients. Use **Rotate token** anytime to immediately revoke the previous token and write or copy the updated config.
- **Live two-way visibility**: new sessions started by a local Agent appear immediately in the matching ClaudeWeb project sidebar with the orange running indicator without stealing browser focus. Prompts, live thinking and tool calls stream to both the local Agent and any open ClaudeWeb tab viewing the session.
- **Permissions stay in ClaudeWeb**: local Agents only receive project and conversation controls (`claudeweb_list_devices`, `claudeweb_list_projects`, `claudeweb_chat_send`, `claudeweb_chat_poll`, `claudeweb_chat_history`, `claudeweb_chat_abort`)—no approval or permission-bypass tool is exposed. Every tool/command permission stays in ClaudeWeb for you to review; when approval is needed, polling returns a waiting status directing you to approve in ClaudeWeb.

### 2. Claude on the VPS talking directly to local Codex CLI and other terminal CLIs

In the other direction, Claude on your VPS can use CMCP's local command execution and background task tools to invoke **Codex CLI** and other terminal Agent CLIs installed on your local computer and converse with them directly:

- Delegate local code review, targeted edits, local builds/tests or cross-model verification to your local Codex CLI and feed the results straight back to Claude on the VPS.
- No need to duplicate local accounts/dependencies on the VPS or open public ports—combining both directions creates a seamless two-way workflow between your local Agents/CLIs and Claude on the VPS.

## Control local Blender from Claude on a VPS

Install and enable the [MCP for Blender add-on](https://github.com/ahujasid/mcp-for-blender) on this computer, open Blender and start the add-on server in its sidebar. CMCP connects to `127.0.0.1:9876` by default. If the add-on uses a different port, pass it in the Blender tools' `port` argument.

Since 4.20 the Blender tools are off by default: turn on Settings → Tools → Blender (CMCP also offers this once when it finds Blender). Reconnect CMCP and restart Claude on the VPS to discover the `blender_*` tools. They inspect the live scene and objects, execute Blender Python and return viewport images. Windows, macOS and Ubuntu share the same adapter. WebDesktop, ClaudeWeb and SSH terminals use their existing MCP connections. No public Blender port or separate `uvx` server is needed.

Example: “Use CMCP to check my local Blender connection, inspect the current scene, create a red cube and show a viewport screenshot. Do not overwrite existing files.”

`blender_execute_code` immediately returns a job ID. Poll `blender_job_status` on the same MCP connector before continuing. Script deadlines default to 120 seconds and can be changed with `timeout_ms`, up to 10 minutes. A timeout or dropped connection does not cancel submitted Blender code. Edits are never automatically retried: inspect the scene first. Job records last only for the current CMCP session; exiting CMCP does not forcibly cancel submitted Blender code.

This adapter speaks the add-on's local protocol directly; it does not import every tool from the third-party MCP server. Asset service search, online generation and that server's safe mode are not included. When Blender is closed, only Blender tools report it unavailable; other MCP tools remain usable.

## Local & remote MCP tools and the tool market

**Settings → Tools** switches CMCP's built-in tool groups on or off: files, commands, background tasks, toolchains, desktop and Blender (Blender is off by default). Use **Applies to** to switch tools globally (**All devices**) or override individual devices (with **Follow global** to revert).

CMCP can also run other local MCP servers on this computer and connect to remote HTTPS MCP servers, passing their tools to Claude on the VPS:

- **Market** (**Settings → Market**): reviewed presets such as Blender, Playwright, Chrome DevTools, memory and fetch. Each preset is pinned to one version and holds only a configuration and a link to the project. On first start, `npx` or `uvx` downloads it from the official registry. Installed tools start off. An update to a newer version is shown and applied only after you confirm it.
- **Paste a configuration** (**Settings → Tools → Add**): accepts the Claude Desktop `mcpServers` snippet from a local server's README, or a **remote HTTPS MCP server** (Streamable HTTP and SSE). Remote servers that require authentication show a **Sign in** button on the Tools page to complete OAuth in your browser; credentials are stored encrypted locally and refreshed automatically.
- **Write your own**: every tool is a folder in `mcp-tools` (next to `user` on Windows, `~/Library/Application Support/CMCP/mcp-tools` on macOS, `~/.local/state/cmcp/mcp-tools` on Ubuntu) with a `cmcp-tool.json`. `AGENT.md` in that folder describes the format for people and coding agents, and how to test a tool with one command.

Claude sees these tools as `<folder>__<tool>`, for example `blender_mcp__get_scene_info`. Each third-party local tool runs as one shared process across channels and devices (with configurable idle shutdown), interactive tool questions are forwarded to Claude on the VPS, and **Tool presentation** (**Automatic / Full / Compact**) adapts third-party and Blender tool exposure for clients with or without on-demand tool loading. CMCP uses only the Node.js, uv, Python or Docker already installed and tells you what is missing. Keys and tokens are kept in Windows encryption, macOS Keychain or Linux Secret Service, never in the folder. Updating or uninstalling CMCP keeps `mcp-tools`.

**Contributing a preset**: add `app/mcp-presets/<id>.json` with a pinned package version and open a pull request. The rules and the check that CI runs are in `app/mcp-tools-template/AGENT.md` (section 8).

## FAQ

**CMCP says the portable package is incomplete. What should I do?**

Some files were not extracted. Extract the whole zip again to a new folder and run `CMCP.exe` from there.

**Claude on the cloud PC does not show the tools.**

Fully quit and reopen Claude on the cloud PC. A newly added configuration is only loaded when Claude starts.

**What happens when I close the window?**

It depends on **Settings → General → Minimize to tray on close** (**Minimize to menu bar on close** on macOS). When on, connected devices stay connected. When off (or on Ubuntu when a system tray is not available), closing the window exits and disconnects every cloud PC.

**How do I update?**

Open **Settings → About → Check for updates**. CMCP checks for the latest stable release matching your platform and architecture, then downloads and verifies the update for you.

- **Windows**: downloads, verifies and applies the update automatically.
- **macOS**: if the new version fails to start, CMCP returns to the previous version automatically. Updating needs permission to change the folder CMCP is in, so update from an administrator account when it is in Applications. Because the app is ad-hoc signed, macOS may ask you to grant permissions such as Accessibility again after an update.
- **Ubuntu**: in-app updates do not require `sudo`; verified updates are stored under `~/.local/state/cmcp/updates` and roll back automatically if startup fails. You can also upgrade by installing a newer `.deb` with `sudo apt install ./CMCP-<version>-linux-x64.deb`.

**How do I uninstall?**

On **Windows**, open **Settings → About → Uninstall CMCP**. If you used the guided installer, you can also uninstall from Installed apps in Windows Settings. It disconnects everything, removes the Claude configuration from cloud PCs where it can, and deletes saved addresses, passwords and settings. The installed version also removes its program files and shortcuts. For the portable version, delete the program folder and desktop shortcut yourself afterwards.

On **macOS**, open **Settings → About → Uninstall CMCP**. It also disconnects everything and removes the Claude configuration from cloud PCs where it can, then deletes the app, the data in `~/Library/Application Support/CMCP`, passwords saved in Keychain and the login item. It cannot remove the configuration from a cloud PC that is not connected and has no saved password, and it tells you how many were missed. If you already dragged the app to the Trash, run this command to delete the data, then delete the items named `CMCP Mac cloud password` in Keychain Access:

```bash
rm -rf ~/Library/Application\ Support/CMCP
```

On **Ubuntu**, run:

```bash
sudo apt remove cmcp
```

This removes the application package while keeping your settings, `mcp-tools` and keyring passwords. To remove a device's saved password from the keyring first, delete that device inside CMCP before uninstalling.

**Where are the logs?**

Open **Settings → About → Log folder**. On Windows, errors are written to `user\error.log` in the program folder. On macOS, logs and settings are in `~/Library/Application Support/CMCP`. On Ubuntu, logs and state are in `~/.local/state/cmcp` (or `$XDG_STATE_HOME/cmcp` / `$CMCP_STATE_DIR`).

**Is CMCP an Anthropic product?**

No. CMCP is an independent tool with no official affiliation with Anthropic.

## License

The code is released under the [MIT License](../LICENSE). Bundled third-party components keep their own licenses; see [third-party notices](../THIRD_PARTY_NOTICES.txt).

### App icon

The CMCP icon is original artwork created for this project. It is © 2026 CMCP, all rights reserved, and is **not** covered by the MIT License.

You may use it only to refer to CMCP and as part of unmodified CMCP packages. Without written permission, you may not use it commercially, modify it, or use it for another product or service. Forks and derivative products must replace it. See the [full notice](../THIRD_PARTY_NOTICES.txt).
