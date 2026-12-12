#!/usr/bin/env node
/**
 * Minimal stdio JSON-RPC bridge to the Blender Lab MCP server.
 *
 * The server (artifacts/blender-mcp/venv/bin/blender-mcp) connects to
 * the Blender add-on's TCP socket on localhost:9876. This script spawns
 * the server once per invocation, runs the MCP handshake and ONE tool
 * call, then exits with the tool result on stdout.
 *
 * Usage:
 *   node scripts/blender-mcp.mjs get_scene_info
 *   node scripts/blender-mcp.mjs execute_blender_code '{"code":"print(bpy.data.objects)"}'
 *   node scripts/blender-mcp.mjs get_screenshot_of_window_as_image '{"size_limit_in_bytes":200000}'
 *
 * Exit code 0 = success (JSON result on stdout), 1 = error (message on stderr).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_BIN =
  process.env.BLENDER_MCP_BIN || path.join(ROOT, 'artifacts', 'blender-mcp', 'venv', 'bin', 'blender-mcp');

const [tool, argsJson] = process.argv.slice(2);
if (!tool) {
  console.error('usage: node scripts/blender-mcp.mjs <tool> [jsonArgs]');
  process.exit(1);
}

let args = {};
if (argsJson) {
  try {
    args = JSON.parse(argsJson);
  } catch (err) {
    console.error('invalid JSON args:', err.message);
    process.exit(1);
  }
}

const child = spawn(SERVER_BIN, [], {
  // 127.0.0.1 (not 'localhost'): the add-on binds IPv4 and the
  // connection helper uses an AF_INET socket.
  env: { ...process.env, BLENDER_MCP_HOST: '127.0.0.1', BLENDER_MCP_PORT: '9876' },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let buffer = '';
let stderrBuf = '';
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject, timer }

function send(obj) {
  child.stdin.write(JSON.stringify(obj) + '\n');
}

function request(method, params, { timeoutMs = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout after ${timeoutMs}ms waiting for ${method}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

child.stdout.on('data', (chunk) => {
  buffer += chunk.toString();
  let idx;
  while ((idx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue; // non-JSON noise on stdout
    }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  }
});

child.stderr.on('data', (chunk) => {
  stderrBuf += chunk.toString();
});

child.on('exit', (code) => {
  for (const { reject } of pending.values()) {
    reject(new Error(`server exited (code ${code})`));
  }
  pending.clear();
});

async function main() {
  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'freebuff-blender-bridge', version: '1.0.0' },
  });
  // FastMCP also accepts the "initialized" notification.
  send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });

  const result = await request('tools/call', {
    name: tool,
    arguments: args,
  });
  const content = (result && result.content) || [];
  let savedImages = 0;
  for (const c of content) {
    if (c.type === 'image' && c.data) {
      const outFile = args.out_file || '/tmp/blender-mcp-shot.png';
      fs.writeFileSync(outFile, Buffer.from(c.data, 'base64'));
      savedImages++;
      console.log(`[image saved] ${outFile} (${Buffer.from(c.data, 'base64').length} bytes)`);
    } else if (c.text) {
      console.log(c.text);
    }
  }
  if (savedImages === 0) {
    console.log(JSON.stringify(result));
  }
  child.stdin.end();
  setTimeout(() => process.exit(0), 100);
}

main().catch((err) => {
  console.error(`blender-mcp call failed: ${err.message}`);
  if (stderrBuf) console.error('server stderr:', stderrBuf.slice(0, 2000));
  process.exit(1);
});
