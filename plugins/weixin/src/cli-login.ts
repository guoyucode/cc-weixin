#!/usr/bin/env bun
/**
 * Standalone login script: bun src/cli-login.ts [clear|qrcode|poll]
 *
 * Subcommands:
 *   (none)   — Interactive login (CLI: QR in terminal + polling)
 *   qrcode   — Get QR code link and save session for later polling (non-blocking, for VSCode)
 *   poll     — Poll for scan result using saved QR session (for VSCode)
 *   clear    — Disconnect and remove saved account
 */

import { startLogin, waitForLogin } from "./login.js";
import { loadAccount, saveAccount, clearAccount, getStateDir, DEFAULT_BASE_URL } from "./accounts.js";
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { homedir } from "node:os";
import { readdirSync } from "node:fs";
import { execSync } from "node:child_process";

const arg = process.argv[2];

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

/** Path to the temporary QR session file (bridges qrcode → poll). */
function qrSessionPath(): string {
  return join(getStateDir(), "qr-session.json");
}

/** Resolve the plugin directory (cache or local dev). */
function resolvePluginDir(): string {
  const cacheBase = join(homedir(), ".claude", "plugins", "cache", "cc-weixin", "weixin");
  if (existsSync(cacheBase)) {
    try {
      const versions = readdirSync(cacheBase).sort();
      if (versions.length > 0) {
        return join(cacheBase, versions[versions.length - 1]);
      }
    } catch {}
  }
  return resolve(dirname(import.meta.dir), ".");
}

/**
 * Register weixin MCP server globally using `claude mcp add --scope user`.
 * This makes `server:weixin` available from any directory.
 */
function registerMcpServer(): void {
  const pluginDir = resolvePluginDir();
  const cmd = `cd "${pluginDir}" && bun install --no-summary 1>&2 && exec bun server.ts`;

  try {
    // Remove existing first (ignore errors if not exists)
    try {
      execSync("claude mcp remove weixin --scope user", { stdio: "ignore" });
    } catch {}

    execSync(`claude mcp add weixin --scope user -- bash -c '${cmd}'`, {
      stdio: "inherit",
    });
    console.log(`\nMCP server registered globally (user scope)`);
    console.log(`  Plugin directory: ${pluginDir}`);
  } catch (err) {
    console.error(`\nFailed to register MCP server: ${err}`);
    console.log("You can manually register with:");
    console.log(`  claude mcp add weixin --scope user -- bash -c '${cmd}'`);
  }
}

/** Print post-login next-steps depending on environment. */
function printNextSteps(): void {
  console.log("\nRestart Claude Code to activate the WeChat channel.");
  console.log("  CLI:    claude --dangerously-load-development-channels server:weixin");
  console.log("  VSCode: restart the Claude Code extension");
}

/* ------------------------------------------------------------------ */
/*  Subcommand: clear                                                 */
/* ------------------------------------------------------------------ */

if (arg === "clear") {
  clearAccount();
  // Also clean up any stale QR session
  try { unlinkSync(qrSessionPath()); } catch {}
  console.log("Account cleared.");
  process.exit(0);
}

/* ------------------------------------------------------------------ */
/*  Subcommand: qrcode  (non-blocking, for VSCode)                    */
/* ------------------------------------------------------------------ */

if (arg === "qrcode") {
  const existing = loadAccount();
  if (existing) {
    console.log("Already connected:");
    console.log(`  User ID: ${existing.userId || "unknown"}`);
    console.log(`  Connected since: ${existing.savedAt}`);
    console.log('\nRun with "clear" argument to disconnect.');
    registerMcpServer();
    printNextSteps();
    process.exit(0);
  }

  const qr = await startLogin(DEFAULT_BASE_URL, { skipQrTerminal: true });

  // Persist qrcodeId so `poll` can pick it up later
  writeFileSync(qrSessionPath(), JSON.stringify({
    qrcodeId: qr.qrcodeId,
    qrcodeUrl: qr.qrcodeUrl,
    createdAt: Date.now(),
  }));

  console.log("Please open the following link in your browser, then scan the QR code with WeChat:\n");
  console.log(`  ${qr.qrcodeUrl}\n`);
  console.log("After scanning, run this script with the 'poll' argument to complete login.");
  process.exit(0);
}

/* ------------------------------------------------------------------ */
/*  Subcommand: poll  (non-blocking check, for VSCode)                */
/* ------------------------------------------------------------------ */

if (arg === "poll") {
  const sessionFile = qrSessionPath();
  if (!existsSync(sessionFile)) {
    console.log("No pending QR session. Run with 'qrcode' first to get a login link.");
    process.exit(1);
  }

  let session: { qrcodeId: string; qrcodeUrl?: string; createdAt: number };
  try {
    session = JSON.parse(readFileSync(sessionFile, "utf-8"));
  } catch {
    console.log("Failed to read QR session file. Run with 'qrcode' again.");
    process.exit(1);
    throw new Error("unreachable"); // help TypeScript understand control flow
  }

  // Session older than 10 minutes is likely expired
  const ageMs = Date.now() - session.createdAt;
  if (ageMs > 10 * 60 * 1000) {
    try { unlinkSync(sessionFile); } catch {}
    console.log("QR session expired (>10 min). Run with 'qrcode' again to get a new link.");
    process.exit(1);
  }

  console.log("Checking login status...");

  const result = await waitForLogin({
    qrcodeId: session.qrcodeId,
    apiBaseUrl: DEFAULT_BASE_URL,
    skipQrTerminal: true,
    // Short timeout — just one poll cycle, don't block VSCode
    timeoutMs: 60000,
    maxRetries: 0,
  });

  if (result.connected && result.token) {
    // Clean up session file
    try { unlinkSync(sessionFile); } catch {}

    saveAccount({
      token: result.token,
      baseUrl: result.baseUrl || DEFAULT_BASE_URL,
      userId: result.userId,
      savedAt: new Date().toISOString(),
    });
    console.log("\nConnected successfully!");
    console.log(`  User ID: ${result.userId}`);
    console.log(`  Base URL: ${result.baseUrl || DEFAULT_BASE_URL}`);
    registerMcpServer();
    printNextSteps();
  } else {
    console.log("\nNot confirmed yet. Make sure you've scanned the QR code and confirmed in WeChat.");
    console.log("Run with 'poll' again to retry, or 'qrcode' to get a new link.");
    process.exit(1);
  }

  process.exit(0);
}

/* ------------------------------------------------------------------ */
/*  Default: interactive CLI login (original behavior)                */
/* ------------------------------------------------------------------ */

const existing = loadAccount();
if (existing) {
  console.log("Already connected:");
  console.log(`  User ID: ${existing.userId || "unknown"}`);
  console.log(`  Connected since: ${existing.savedAt}`);
  console.log('\nRun "bun src/cli-login.ts clear" to disconnect.');
  registerMcpServer();
  printNextSteps();
  process.exit(0);
}

// Start login
console.log("Starting WeChat QR login...\n");
const qr = await startLogin(DEFAULT_BASE_URL);
console.log(`\nScan the QR code above with WeChat, or open this URL:\n${qr.qrcodeUrl}\n`);

const result = await waitForLogin({
  qrcodeId: qr.qrcodeId,
  apiBaseUrl: DEFAULT_BASE_URL,
});

if (result.connected && result.token) {
  saveAccount({
    token: result.token,
    baseUrl: result.baseUrl || DEFAULT_BASE_URL,
    userId: result.userId,
    savedAt: new Date().toISOString(),
  });
  console.log("\nConnected successfully!");
  console.log(`  User ID: ${result.userId}`);
  console.log(`  Base URL: ${result.baseUrl || DEFAULT_BASE_URL}`);
  registerMcpServer();
  printNextSteps();
} else {
  console.log(`\nLogin failed: ${result.message}`);
  process.exit(1);
}
