import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createLocalAgentMcp, LOCAL_AGENT_TOOLS } from '../local-agent-mcp.mjs';
import {
  codexConfigSnippet,
  ensureLocalAgentToken,
  localAgentSettings,
  rotateLocalAgentToken,
} from '../local-agent-settings.mjs';

async function createMockClaudeweb(t) {
  const token = 'cw-session-token-1234567890';
  const sentFrames = [];
  const createdSessions = [];
  const wsClients = new Set();

  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/projects') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([
        {
          projectId: 'proj-robot',
          path: '/workspace/Robot',
          fullPath: '/workspace/Robot',
          displayName: 'Robot',
          sessions: [{ id: 'sess-existing', summary: '旧对话', provider: 'claude', lastActivity: '2026-12-05T00:00:00Z' }],
        },
        {
          projectId: 'proj-other',
          path: '/workspace/Other',
          fullPath: '/workspace/Other',
          displayName: 'Other',
          sessions: [],
        },
      ]));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/providers/sessions') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const sessionId = 'sess-robot-' + (createdSessions.length + 1);
      createdSessions.push({ sessionId, ...body });
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { sessionId, provider: body.provider, projectPath: body.projectPath } }));
      return;
    }
    if (req.method === 'GET' && url.pathname.endsWith('/messages')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        data: {
          messages: [
            { role: 'user', kind: 'text', content: '开发一个机器人介绍网页', timestamp: '2026-12-06T08:00:00Z' },
            { role: 'assistant', kind: 'thinking', content: '规划页面结构与视觉风格', timestamp: '2026-12-06T08:00:01Z' },
            { role: 'assistant', kind: 'text', content: '已完成机器人介绍网页。', timestamp: '2026-12-06T08:00:05Z' },
          ],
        },
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/ws' || req.headers.authorization !== 'Bearer ' + token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      wsClients.add(ws);
      ws.on('close', () => wsClients.delete(ws));
      ws.on('message', raw => {
        const msg = JSON.parse(raw.toString('utf8'));
        sentFrames.push(msg);
        if (msg.type === 'chat.send') {
          const sid = msg.sessionId;
          // 1) Stream thinking delta, then thinking block, then tool_use, then permission_request.
          ws.send(JSON.stringify({ kind: 'text', role: 'user', sessionId: sid, seq: 1, content: msg.content }));
          ws.send(JSON.stringify({ kind: 'stream_delta', blockType: 'thinking', sessionId: sid, content: '先分析 Robot 项目目录，' }));
          setTimeout(() => {
            if (ws.readyState !== 1) return;
            ws.send(JSON.stringify({ kind: 'thinking', sessionId: sid, seq: 2, content: '先分析 Robot 项目目录，规划机器人介绍网页布局。' }));
            ws.send(JSON.stringify({ kind: 'tool_use', sessionId: sid, seq: 3, toolName: 'Write', toolInput: { file_path: '/workspace/Robot/index.html' } }));
            ws.send(JSON.stringify({ kind: 'permission_request', sessionId: sid, seq: 4, requestId: 'perm-1', toolName: 'Write', input: { file_path: '/workspace/Robot/index.html' } }));
          }, 40);
        } else if (msg.type === 'chat.subscribe') {
          for (const target of msg.sessions || []) {
            ws.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: target.sessionId, isProcessing: false, lastSeq: 0, pendingPermissions: [] }));
          }
        }
      });
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    for (const ws of wsClients) ws.terminate();
    wss.close();
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  });

  return {
    url,
    token,
    sentFrames,
    createdSessions,
    approveInBrowser(sessionId) {
      for (const ws of wsClients) {
        if (ws.readyState !== 1) continue;
        ws.send(JSON.stringify({ kind: 'permission_resolved', sessionId, seq: 5, requestId: 'perm-1', toolName: 'Write' }));
        ws.send(JSON.stringify({ kind: 'tool_result', sessionId, seq: 6, toolName: 'Write', toolResult: 'Wrote /workspace/Robot/index.html' }));
        ws.send(JSON.stringify({ kind: 'text', role: 'assistant', sessionId, seq: 7, content: '已在 Robot 项目中开发好机器人介绍网页 index.html。' }));
        ws.send(JSON.stringify({ kind: 'complete', sessionId, seq: 8, exitCode: 0, success: true }));
      }
    },
  };
}

async function connectMcpClient(url, bearerToken) {
  const client = new Client({ name: 'test-local-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: 'Bearer ' + bearerToken } },
  });
  await client.connect(transport);
  return {
    client,
    async call(name, args = {}) {
      const res = await client.callTool({ name, arguments: args });
      const text = res.content?.[0]?.text || '';
      return { isError: res.isError === true, text, json: res.isError ? null : JSON.parse(text) };
    },
    close: () => client.close().catch(() => {}),
  };
}

test('localAgentSettings validates ports and codexConfigSnippet formats TOML', () => {
  assert.deepEqual(localAgentSettings({}), { localAgentEnabled: false, localAgentPort: 19428 });
  assert.deepEqual(localAgentSettings({ localAgentEnabled: true, localAgentPort: 20428 }), { localAgentEnabled: true, localAgentPort: 20428 });
  assert.throws(() => localAgentSettings({ localAgentPort: 80 }), /1024–65535/);
  assert.throws(() => localAgentSettings({ localAgentPort: 70000 }), /1024–65535/);
  assert.throws(() => localAgentSettings({ localAgentEnabled: 'yes' }), /格式无效/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmcp-agent-settings-'));
  try {
    const first = ensureLocalAgentToken(dir);
    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(ensureLocalAgentToken(dir), first);
    const rotated = rotateLocalAgentToken(dir);
    assert.match(rotated, /^[a-f0-9]{64}$/);
    assert.notEqual(rotated, first);
    const snippet = codexConfigSnippet({ port: 19428, token: rotated });
    assert.match(snippet, /\[mcp_servers\.cmcp_claudeweb\]/);
    assert.match(snippet, /http:\/\/127\.0\.0\.1:19428\/mcp/);
    assert.match(snippet, new RegExp(rotated));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local Agent MCP enforces auth, rejects browser origins, and supports multi-agent concurrent Robot workflow with ClaudeWeb-only permissions', async t => {
  assert.ok(!LOCAL_AGENT_TOOLS.some(tool => /approve|permission/i.test(tool.name)), 'no tool may bypass or approve permissions from local Agents');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmcp-agent-mcp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const cloud = await createMockClaudeweb(t);
  const mcp = createLocalAgentMcp({
    stateDir: dir,
    listDevices: () => [{ id: 'vps-1', label: 'HK-VPS', url: cloud.url, session: () => ({ url: cloud.url, token: cloud.token }) }],
  });
  t.after(() => mcp.close());

  const status = await mcp.sync({ enabled: true, port: 0 });
  assert.equal(status.running, true);
  assert.ok(status.port > 0);
  const endpoint = `http://127.0.0.1:${status.port}/mcp`;
  const token = ensureLocalAgentToken(dir);

  // Security checks: unauthenticated, wrong token, browser Origin header.
  const noAuth = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(noAuth.status, 401);
  const badOrigin = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, origin: 'https://evil.example' },
    body: '{}',
  });
  assert.equal(badOrigin.status, 403);

  // Connect two local Agents concurrently (e.g. Codex + another local Agent).
  const codex = await connectMcpClient(endpoint, token);
  const agent2 = await connectMcpClient(endpoint, token);
  t.after(() => Promise.all([codex.close(), agent2.close()]));

  const [dev1, proj2] = await Promise.all([
    codex.call('claudeweb_list_devices'),
    agent2.call('claudeweb_list_projects', { query: 'Robot' }),
  ]);
  assert.equal(dev1.isError, false);
  assert.equal(dev1.json.devices[0].label, 'HK-VPS');
  assert.equal(proj2.isError, false);
  assert.equal(proj2.json.projects[0].displayName, 'Robot');
  assert.equal(proj2.json.projects[0].path, '/workspace/Robot');

  // Codex starts a chat in the Robot project.
  const started = await codex.call('claudeweb_chat_send', {
    project: 'Robot',
    prompt: '开发一个机器人介绍网页',
    wait_seconds: 1,
  });
  assert.equal(started.isError, false);
  assert.equal(cloud.createdSessions.length, 1);
  assert.equal(cloud.createdSessions[0].provider, 'claude');
  assert.equal(cloud.createdSessions[0].projectPath, '/workspace/Robot');

  const sendFrame = cloud.sentFrames.find(f => f.type === 'chat.send');
  assert.ok(sendFrame);
  assert.equal(sendFrame.announceUserMessage, true);
  assert.equal(sendFrame.options?.permissionMode, undefined);

  // Poll until Claude reaches waiting_permission (while receiving thinking + tool_use).
  let cursor = started.json.nextCursor;
  const collectedThinking = [...(started.json.thinking || [])];
  let latest = started.json;
  for (let i = 0; i < 4 && latest.status !== 'waiting_permission'; i++) {
    const polled = await codex.call('claudeweb_chat_poll', {
      session_id: started.json.sessionId,
      after_cursor: cursor,
      wait_seconds: 2,
    });
    assert.equal(polled.isError, false);
    latest = polled.json;
    cursor = latest.nextCursor;
    collectedThinking.push(...(latest.thinking || []));
  }

  assert.equal(latest.status, 'waiting_permission');
  assert.ok(collectedThinking.some(text => text.includes('机器人介绍网页布局')), 'Codex must see Claude thinking blocks');
  assert.equal(latest.pendingPermissions[0].toolName, 'Write');
  assert.match(latest.permissionNotice, /ClaudeWeb/);

  // User clicks Allow inside the ClaudeWeb browser window; Codex polls and sees completion.
  cloud.approveInBrowser(started.json.sessionId);
  const finished = await codex.call('claudeweb_chat_poll', {
    session_id: started.json.sessionId,
    after_cursor: cursor,
    wait_seconds: 2,
  });
  assert.equal(finished.isError, false);
  assert.equal(finished.json.status, 'completed');
  assert.ok(finished.json.reply.some(text => text.includes('index.html')));

  // Second local Agent reads history and can abort a session.
  const hist = await agent2.call('claudeweb_chat_history', { session_id: started.json.sessionId, limit: 10 });
  assert.equal(hist.isError, false);
  assert.equal(hist.json.messages.length, 3);

  const aborted = await agent2.call('claudeweb_chat_abort', { session_id: started.json.sessionId });
  assert.equal(aborted.isError, false);
  assert.ok(cloud.sentFrames.some(f => f.type === 'chat.abort' && f.sessionId === started.json.sessionId));

  // Rotating token immediately invalidates the old Bearer token.
  const newToken = rotateLocalAgentToken(dir);
  const staleRes = await fetch(`http://127.0.0.1:${status.port}/health`, { headers: { authorization: 'Bearer ' + token } });
  assert.equal(staleRes.status, 401);
  const freshRes = await fetch(`http://127.0.0.1:${status.port}/health`, { headers: { authorization: 'Bearer ' + newToken } });
  assert.equal(freshRes.status, 200);
});
