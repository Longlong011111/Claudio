// Supervises the Node API server and the Python rank server as Electron
// subprocesses. Started on app ready, killed on will-quit.
//
// Dev vs prod:
//   - cwd + script paths are resolved relative to the project root in dev,
//     and relative to app.getAppPath() in a packaged build.
//   - Vite is NOT managed here; in dev it runs via concurrently, in prod
//     the renderer loads from dist-renderer/ directly.

const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

// __dirname is apps/desktop/main/ in dev; inside an asar it'll still resolve
// upward correctly because we ../../.. out of apps/desktop/main/.
const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');

const NODE_SERVER_CWD = path.join(PROJECT_ROOT, 'apps', 'server');
const NODE_SERVER_ENTRY = 'index.js';
const PYTHON_SERVER_SCRIPT = path.join(PROJECT_ROOT, 'apps', 'taste', 'server.py');

// Use system `node` (not Electron's internal Node via process.execPath +
// ELECTRON_RUN_AS_NODE) because better-sqlite3's native binding is compiled
// against the system Node ABI, not Electron's. Packaging later will either
// use electron-rebuild or bundle a standalone node binary.
const NODE_CMD = process.env.CLAUDIO_NODE || 'node';
const PYTHON_CMD =
  process.env.CLAUDIO_PYTHON ||
  (process.platform === 'win32' ? 'python' : 'python3');

/** @type {import('child_process').ChildProcess|null} */
let nodeProc = null;
/** @type {import('child_process').ChildProcess|null} */
let pyProc = null;

// 节点服务死了之后自动重启，最多 5 次，每次间隔 2s。
// 防止服务一旦崩溃整个 app 进入"长得像在跑但所有 API 都 404"的鬼态。
let nodeRestartCount = 0;
const NODE_RESTART_MAX = 5;
const NODE_RESTART_DELAY_MS = 2000;
let appQuitting = false;

function startNode() {
  if (nodeProc) return nodeProc;
  if (!fs.existsSync(path.join(NODE_SERVER_CWD, NODE_SERVER_ENTRY))) {
    console.warn(`[services] node entry not found: ${NODE_SERVER_CWD}/${NODE_SERVER_ENTRY}`);
    return null;
  }
  const child = spawn(NODE_CMD, [NODE_SERVER_ENTRY], {
    cwd: NODE_SERVER_CWD,
    env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
    shell: process.platform === 'win32', // resolve node.cmd shim on Windows
  });
  child.on('error', (err) => {
    console.warn(`[services] node spawn failed: ${err.message} (set CLAUDIO_NODE env var to override)`);
  });
  child.on('exit', (code, signal) => {
    console.log(`[services] node exited code=${code} signal=${signal}`);
    nodeProc = null;
    if (appQuitting) return;
    if (code === 0) { nodeRestartCount = 0; return; }
    if (nodeRestartCount >= NODE_RESTART_MAX) {
      console.error(`[services] node crashed ${nodeRestartCount}× — giving up. Check apps/server logs above.`);
      return;
    }
    nodeRestartCount += 1;
    console.warn(`[services] node crashed — auto-restarting in ${NODE_RESTART_DELAY_MS}ms (attempt ${nodeRestartCount}/${NODE_RESTART_MAX})`);
    setTimeout(startNode, NODE_RESTART_DELAY_MS);
  });
  nodeProc = child;
  return child;
}

function startPython() {
  if (pyProc) return pyProc;
  if (!fs.existsSync(PYTHON_SERVER_SCRIPT)) {
    console.warn(`[services] rank server script not found: ${PYTHON_SERVER_SCRIPT}`);
    return null;
  }
  const child = spawn(PYTHON_CMD, [PYTHON_SERVER_SCRIPT], {
    cwd: PROJECT_ROOT,
    env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  child.on('error', (err) => {
    console.warn(`[services] python spawn failed: ${err.message} (set CLAUDIO_PYTHON env var to override)`);
  });
  child.on('exit', (code, signal) => {
    console.log(`[services] rank exited code=${code} signal=${signal}`);
    pyProc = null;
  });
  pyProc = child;
  return child;
}

function startAll() {
  console.log('[services] starting Node API and Python rank server');
  startNode();
  startPython();
}

function stopAll() {
  appQuitting = true; // 防止自动重启 race condition
  for (const proc of [pyProc, nodeProc]) {
    if (!proc || proc.killed) continue;
    try {
      if (process.platform === 'win32' && proc.pid) {
        // Windows + shell:true spawns cmd.exe -> node.exe; proc.kill() alone
        // only terminates cmd.exe and orphans node.exe on port 8080.
        spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true });
      } else {
        proc.kill();
      }
    } catch (err) {
      console.warn(`[services] kill failed: ${err?.message || err}`);
    }
  }
  nodeProc = null;
  pyProc = null;
}

module.exports = { startAll, stopAll };
