// Local Streamable HTTP MCP gateway allowing multiple local Agents (e.g. Codex,
// Antigravity, Cursor) to chat with Claude Code CLI on connected standalone
// ClaudeWeb VPS instances through CMCP — without SSH and keeping all tool
// permissions strictly governed inside ClaudeWeb's browser UI.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createClaudewebChatHub } from './claudeweb-chat-client.mjs';
import {
  DEFAULT_LOCAL_AGENT_PORT,
  ensureLocalAgentToken,
  readLocalAgentSettings,
  readLocalAgentToken,
} from './local-agent-settings.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_CONCURRENT = 32;

const INSTRUCTIONS = [
  'CMCP Local Agent Bridge to standalone ClaudeWeb on connected VPS devices (no SSH required).',
  'Workflow: 1) Call claudeweb_list_devices to find connected standalone ClaudeWeb devices. 2) Call claudeweb_list_projects (e.g. query="Robot") to locate the project path. 3) Call claudeweb_chat_send with project (for a new conversation) or session_id (to continue). 4) Loop claudeweb_chat_poll with the returned nextCursor while status is "running" or "waiting_permission", reporting Claude\'s thinking and tool steps to the user as they stream.',
  'Permissions are managed exclusively inside the user\'s ClaudeWeb browser window. If status is "waiting_permission", inform the user which tool needs approval in ClaudeWeb and continue polling once approved; never ask to bypass permissions.',
].join(' ');

export const LOCAL_AGENT_TOOLS = [
  {
    name: 'claudeweb_list_devices',
    description: 'List standalone ClaudeWeb VPS devices currently connected in CMCP and ready for local Agent chat.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'claudeweb_list_projects',
    description: 'List projects and recent sessions on a connected standalone ClaudeWeb VPS. Pass query (e.g. "Robot") to search by project name or path.',
    inputSchema: {
      type: 'object',
      properties: {
        device: { type: 'string', description: 'Optional device name or ID. Can be omitted when only one standalone ClaudeWeb device is connected.' },
        query: { type: 'string', description: 'Optional project name or path filter (e.g. "Robot").' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'claudeweb_chat_send',
    description: 'Start a new Claude Code conversation in a ClaudeWeb project or send a follow-up message in an existing session. The conversation immediately appears in the user\'s ClaudeWeb browser with an orange running indicator and live thinking stream.',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        device: { type: 'string', description: 'Optional device name or ID.' },
        project: { type: 'string', description: 'Project name or full path (e.g. "Robot"). Required when starting a new session without session_id.' },
        session_id: { type: 'string', description: 'Existing ClaudeWeb session ID to continue.' },
        prompt: { type: 'string', description: 'Instruction or message to send to Claude Code on the VPS.' },
        model: { type: 'string', description: 'Optional Claude model identifier.' },
        effort: { type: 'string', description: 'Optional reasoning effort level.' },
        wait_seconds: { type: 'number', description: 'Seconds (0–15, default 3) to wait for initial thinking/output before returning.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'claudeweb_chat_poll',
    description: 'Poll a running ClaudeWeb session for live thinking blocks, thinking deltas, tool calls, replies, completion status, or permission prompts waiting in ClaudeWeb.',
    inputSchema: {
      type: 'object',
      required: ['session_id'],
      properties: {
        device: { type: 'string', description: 'Optional device name or ID.' },
        session_id: { type: 'string', description: 'Session ID returned by claudeweb_chat_send or claudeweb_list_projects.' },
        after_cursor: { type: 'integer', description: 'Cursor from the previous send/poll response (default 0).' },
        wait_seconds: { type: 'number', description: 'Long-poll wait duration in seconds (0–30, default 12).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'claudeweb_chat_history',
    description: 'Read recent persisted messages (including thinking and assistant replies) of a ClaudeWeb session.',
    inputSchema: {
      type: 'object',
      required: ['session_id'],
      properties: {
        device: { type: 'string', description: 'Optional device name or ID.' },
        session_id: { type: 'string', description: 'Session ID to inspect.' },
        limit: { type: 'integer', description: 'Maximum messages to return (1–100, default 30).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'claudeweb_chat_abort',
    description: 'Abort an actively running Claude Code turn in ClaudeWeb.',
    inputSchema: {
      type: 'object',
      required: ['session_id'],
      properties: {
        device: { type: 'string', description: 'Optional device name or ID.' },
        session_id: { type: 'string', description: 'Session ID whose active turn should be stopped.' },
      },
      additionalProperties: false,
    },
  },
];

function equalSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function allowedHost(hostHeader, port) {
  if (typeof hostHeader !== 'string') return false;
  const lower = hostHeader.trim().toLowerCase();
  return lower === `127.0.0.1:${port}` || lower === `localhost:${port}` || lower === `[::1]:${port}`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(Error('Request too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); }
      catch { reject(Object.assign(Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function okResult(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

export function createLocalAgentMcp({ stateDir, listDevices, log = () => {} }) {
  const hub = createClaudewebChatHub({ listDevices, log });
  let server = null;
  let boundPort = 0;
  let active = 0;
  let closing = false;
  let state = { enabled: false, running: false, port: DEFAULT_LOCAL_AGENT_PORT, error: '' };
  let syncChain = Promise.resolve();

  function currentToken() {
    return readLocalAgentToken(stateDir);
  }

  async function executeTool(name, args, notifyProgress) {
    const input = args && typeof args === 'object' ? args : {};
    switch (name) {
      case 'claudeweb_list_devices':
        return okResult({ devices: hub.listDevices() });
      case 'claudeweb_list_projects':
        return okResult(await hub.listProjects({ device: input.device, query: input.query }));
      case 'claudeweb_chat_send':
        return okResult(await hub.sendChat({
          device: input.device,
          project: input.project,
          sessionId: input.session_id,
          prompt: input.prompt,
          model: input.model,
          effort: input.effort,
          waitSeconds: input.wait_seconds,
          onProgress: notifyProgress,
        }));
      case 'claudeweb_chat_poll':
        return okResult(await hub.pollChat({
          device: input.device,
          sessionId: input.session_id,
          afterCursor: input.after_cursor,
          waitSeconds: input.wait_seconds,
          onProgress: notifyProgress,
        }));
      case 'claudeweb_chat_history':
        return okResult(await hub.getHistory({
          device: input.device,
          sessionId: input.session_id,
          limit: input.limit,
        }));
      case 'claudeweb_chat_abort':
        return okResult(await hub.abortChat({
          device: input.device,
          sessionId: input.session_id,
        }));
      default:
        return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
    }
  }

  async function handleHttp(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.headers.origin) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Browser-origin requests are not accepted' }));
      return;
    }
    if (!allowedHost(req.headers.host, boundPort)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Host not allowed' }));
      return;
    }
    const token = currentToken();
    if (!token || !equalSecret(req.headers.authorization, `Bearer ${token}`)) {
      res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    const pathname = new URL(req.url || '/', `http://127.0.0.1:${boundPort}`).pathname;
    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, port: boundPort, devices: hub.listDevices().length }));
      return;
    }
    if (pathname !== '/mcp') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' });
      res.end();
      return;
    }
    if (active >= MAX_CONCURRENT) {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too many concurrent requests' }));
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      res.writeHead(error.status || 400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.message || 'Bad request' }));
      return;
    }

    active += 1;
    const mcp = new Server(
      { name: 'cmcp-claudeweb-bridge', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
    );
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: LOCAL_AGENT_TOOLS }));
    mcp.setRequestHandler(CallToolRequestSchema, async request => {
      const progressToken = request.params._meta?.progressToken;
      let progressStep = 0;
      const notifyProgress = progressToken !== undefined
        ? message => {
            progressStep += 1;
            mcp.notification({
              method: 'notifications/progress',
              params: { progressToken, progress: progressStep, message: String(message || '') },
            }).catch(() => {});
          }
        : undefined;
      try {
        return await executeTool(request.params.name, request.params.arguments, notifyProgress);
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error?.message || 'Tool execution failed' }] };
      }
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      active -= 1;
      mcp.close().catch(() => {});
    };
    res.on('close', cleanup);
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      log(`local-agent-mcp error: ${error?.message || error}`);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'MCP request failed' }, id: body?.id ?? null }));
      }
      cleanup();
    }
  }

  async function stopListener() {
    const current = server;
    server = null;
    boundPort = 0;
    if (!current) return;
    current.closeAllConnections?.();
    await new Promise(resolve => current.close(() => resolve()));
  }

  async function applyConfig(explicit) {
    if (closing) return state;
    const cfg = explicit || readLocalAgentSettings(stateDir);
    if (!cfg.enabled) {
      await stopListener();
      hub.close();
      state = { enabled: false, running: false, port: cfg.port, error: '' };
      return state;
    }

    ensureLocalAgentToken(stateDir);
    if (server && boundPort === cfg.port) {
      state = { enabled: true, running: true, port: boundPort, url: `http://127.0.0.1:${boundPort}/mcp`, error: '' };
      return state;
    }

    await stopListener();
    const candidate = http.createServer((req, res) => {
      void handleHttp(req, res).catch(error => {
        log(`local-agent-mcp unhandled: ${error?.message || error}`);
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Internal server error' }));
        }
      });
    });

    try {
      await new Promise((resolve, reject) => {
        candidate.once('error', reject);
        candidate.listen(cfg.port, '127.0.0.1', () => {
          candidate.removeListener('error', reject);
          resolve();
        });
      });
      server = candidate;
      boundPort = candidate.address().port;
      state = { enabled: true, running: true, port: boundPort, url: `http://127.0.0.1:${boundPort}/mcp`, error: '' };
      log(`local Agent MCP ready on 127.0.0.1:${boundPort}/mcp`);
    } catch (error) {
      try { candidate.close(); } catch {}
      const reason = error?.code === 'EADDRINUSE'
        ? `端口 ${cfg.port} 已被占用，请在设置中更换本地 Agent 端口。`
        : (error?.message || '无法启动本地 Agent MCP 接口');
      state = { enabled: true, running: false, port: cfg.port, error: reason };
      log(`local Agent MCP failed on port ${cfg.port}: ${reason}`);
    }
    return state;
  }

  return {
    sync(explicit) {
      syncChain = syncChain.then(() => applyConfig(explicit), () => applyConfig(explicit));
      return syncChain;
    },
    status() {
      return { ...state };
    },
    async close() {
      closing = true;
      await syncChain.catch(() => {});
      await stopListener();
      hub.close();
      state = { ...state, running: false };
    },
  };
}
