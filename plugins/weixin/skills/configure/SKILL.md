---
name: weixin-configure
description: Connect or disconnect your WeChat account via QR code scan
user-invocable: true
argument-hint: "[clear]"
---

# WeChat Configure

Manage your WeChat connection.

## Instructions

**IMPORTANT**: All commands must run from the **plugin root directory** (where `package.json` is), NOT from the skills directory.

The base command prefix is:
```bash
cd "${CLAUDE_PLUGIN_ROOT:-$(dirname $(dirname $0))}" && bun install --no-summary 1>&2
```

### Detect environment

Check if you are running inside **VSCode** (Claude Code extension) or **CLI** (terminal).
- VSCode: bash commands block until completion — stdout is only shown after the script exits. Interactive login (QR + long-polling) will hang. Use the **two-step flow** below.
- CLI: the interactive flow works fine.

### CLI flow (default)

Run the interactive login — it displays a QR code in the terminal and polls until scanned:
```bash
cd "${CLAUDE_PLUGIN_ROOT:-$(dirname $(dirname $0))}" && bun install --no-summary 1>&2 && bun src/cli-login.ts
```

### VSCode flow (two-step)

**Step 1** — Get the QR code link (returns immediately):
```bash
cd "${CLAUDE_PLUGIN_ROOT:-$(dirname $(dirname $0))}" && bun install --no-summary 1>&2 && bun src/cli-login.ts qrcode
```

Show the link to the user and tell them to open it in a browser, then scan the QR code with WeChat.

**Step 2** — After the user says they have scanned, check the result:
```bash
cd "${CLAUDE_PLUGIN_ROOT:-$(dirname $(dirname $0))}" && bun install --no-summary 1>&2 && bun src/cli-login.ts poll
```

If it returns "Not confirmed yet", ask the user to make sure they confirmed in WeChat, then run `poll` again. If the QR session expired, run `qrcode` again to get a new link.

### Disconnect

If the user provides `clear` as an argument:
```bash
cd "${CLAUDE_PLUGIN_ROOT:-$(dirname $(dirname $0))}" && bun install --no-summary 1>&2 && bun src/cli-login.ts clear
```

## Post-connection

The script automatically registers the weixin MCP server globally using `claude mcp add --scope user`, so `server:weixin` works from any directory.

After connecting, tell the user to restart Claude Code to activate the WeChat channel:
- **CLI**: `claude --dangerously-load-development-channels server:weixin`
- **VSCode**: restart the Claude Code extension

**Do NOT mention** `claude --channels plugin:weixin@cc-weixin` — this requires an official allowlist and is not yet available.
