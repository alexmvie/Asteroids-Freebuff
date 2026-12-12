#!/usr/bin/env node
/**
 * Ensure the Blender MCP bridge server is running, then execute ONE
 * MCP tool call. Blender is (re)launched on demand and the port wait is
 * handled here, so a single shell invocation can drive the full chain.
 *
 * Usage:
 *   node scripts/blender-do.mjs get_objects_summary
 *   node scripts/blender-do.mjs execute_blender_code '{"code":"print(bpy.data.objects)"}'
 *   node scripts/blender-do.mjs get_screenshot_of_window_as_image '{"size_limit_in_bytes":200000}'
 */
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';
import fs from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLENDER_BIN = '/Applications/Blender.app/Contents/MacOS/Blender';
const START_SCRIPT = path.join(ROOT, 'artifacts', 'blender-mcp', 'start_blender.py');
const LOG = '/tmp/blender-mcp-gui.log';
const PORT = 9876;
const STARTUP_WAIT_MS = 25000;

function portOpen() {
  return new Promise((resolve) => {
    const s = net.connect(PORT, '127.0.0.1');
    s.on('connect', () => { s.end(); resolve(true); });
    s.on('error', () => resolve(false));
    setTimeout(() => { try { s.destroy(); } catch {} resolve(false); }, 1500);
  });
}

async function ensureBlender() {
  if (await portOpen()) return true;
  // Launch detached (setsid via python shim; direct exec segfaults).
  spawnSync('/bin/bash', ['-c', `nohup ${BLENDER_BIN} --online-mode --python ${START_SCRIPT} > ${LOG} 2>&1 &`]);
  const deadline = Date.now() + STARTUP_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    if (await portOpen()) return true;
  }
  return false;
}

async function main() {
  const [tool, argsJson] = process.argv.slice(2);
  if (!tool) {
    console.error('usage: node scripts/blender-do.mjs <tool> [jsonArgs]');
    process.exit(1);
  }
  let args = {};
  if (argsJson) {
    // @file.json reads the JSON args from a file (avoids shell escaping).
    const src = argsJson.startsWith('@')
      ? fs.readFileSync(
          argsJson.slice(1).startsWith('/')
            ? argsJson.slice(1)
            : path.resolve(ROOT, argsJson.slice(1)),
          'utf8',
        )
      : argsJson;
    try { args = JSON.parse(src); } catch (err) {
      console.error('invalid JSON args:', err.message);
      process.exit(1);
    }
  }

  const ok = await ensureBlender();
  if (!ok) {
    const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').slice(-1500) : '(no log)';
    console.error(`Blender MCP server did not start on 127.0.0.1:${PORT}\n--- log tail ---\n${log}`);
    process.exit(1);
  }

  const res = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'blender-mcp.mjs'), tool, JSON.stringify(args)],
    { encoding: 'utf8', timeout: 600000, env: process.env },
  );
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.status === null ? 1 : res.status);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
