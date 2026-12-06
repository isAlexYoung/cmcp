// Authenticated standalone ClaudeWeb REST + /ws chat bridge for local Agents.
// Reuses the active CMCP session token in memory (no SSH, no password storage here)
// and enforces that all tool permissions remain governed inside ClaudeWeb's browser UI.
import path from 'node:path';
import WebSocket from 'ws';
import { requestBuffered } from './desktop-auth.mjs';
import { finishSocketRequest } from './connection-transport.mjs';

const MAX_EVENTS_PER_SESSION = 2000;
const MAX_PROMPT_BYTES = 200 * 1024;
const IDLE_STREAM_TTL_MS = 30 * 60 * 1000;
const DELTA_COALESCE_MS = 350;

function trimText(value, limit = 1200) {
  if (typeof value !== 'string') return '';
  return value.length > limit ? value.slice(0, limit) + '…' : value;
}

function summarizeInput(input) {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') return trimText(input, 300);
  if (typeof input !== 'object') return trimText(String(input), 300);
  const preferred = ['file_path', 'path', 'command', 'pattern', 'query', 'url', 'description', 'prompt'];
  const parts = [];
  for (const key of preferred) {
    if (typeof input[key] === 'string' && input[key].trim()) {
      parts.push(`${key}=${trimText(input[key].trim(), 160)}`);
    }
  }
  if (parts.length) return parts.join(', ');
  try {
    return trimText(JSON.stringify(input), 300);
  } catch {
    return '';
  }
}

function summarizeToolResult(value) {
  if (typeof value === 'string') return trimText(value, 600);
  if (value && typeof value === 'object') {
    if (typeof value.content === 'string') return trimText(value.content, 600);
    try { return trimText(JSON.stringify(value), 600); } catch {}
  }
  return '';
}

function normalizeProjectRow(row) {
  if (!row || typeof row !== 'object') return null;
  const projectPath = String(row.fullPath || row.path || '').trim();
  if (!projectPath) return null;
  const base = path.posix.basename(projectPath.replace(/\\/g, '/')) || projectPath;
  const displayName = String(row.displayName || base).trim();
  const sessions = Array.isArray(row.sessions) ? row.sessions.slice(0, 10).map(s => ({
    id: String(s?.id || ''),
    summary: trimText(String(s?.summary || ''), 160),
    provider: String(s?.provider || 'claude'),
    lastActivity: String(s?.lastActivity || ''),
  })).filter(s => s.id) : [];
  return {
    projectId: String(row.projectId || projectPath),
    displayName,
    path: projectPath,
    recentSessions: sessions,
  };
}

function matchProjects(projects, query) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return projects;
  const scored = [];
  for (const project of projects) {
    const name = project.displayName.toLowerCase();
    const base = path.posix.basename(project.path.replace(/\\/g, '/')).toLowerCase();
    const full = project.path.toLowerCase();
    let rank = 99;
    if (name === needle || base === needle || full === needle) rank = 0;
    else if (name.startsWith(needle) || base.startsWith(needle)) rank = 1;
    else if (name.includes(needle) || base.includes(needle) || full.includes(needle)) rank = 2;
    if (rank < 99) scored.push({ rank, project });
  }
  scored.sort((a, b) => a.rank - b.rank || a.project.displayName.localeCompare(b.project.displayName));
  return scored.map(item => item.project);
}

const PERMISSION_NOTICE = 'VPS 上的 Claude 正在等待权限确认。请直接前往已打开的 ClaudeWeb 网页中点击“允许”或“拒绝”，之后继续调用 claudeweb_chat_poll 获取后续思考与进展。';

class SessionTracker {
  constructor(sessionId, projectPath = '') {
    this.sessionId = sessionId;
    this.projectPath = projectPath;
    this.status = 'idle'; // idle | running | waiting_permission | completed | error
    this.cursor = 0;
    this.lastSeq = 0;
    this.events = [];
    this.liveThinking = '';
    this.liveText = '';
    this.deltaVersion = 0;
    this.pendingPermissions = new Map();
    this.subscribed = false;
    this.updatedAt = Date.now();
    this.waiters = new Set();
  }

  touch() {
    this.updatedAt = Date.now();
  }

  notify(kind = 'event') {
    this.touch();
    for (const waiter of Array.from(this.waiters)) {
      waiter(kind);
    }
  }

  pushEvent(event) {
    this.cursor += 1;
    const entry = { cursor: this.cursor, timestamp: new Date().toISOString(), ...event };
    this.events.push(entry);
    if (this.events.length > MAX_EVENTS_PER_SESSION) {
      this.events.splice(0, this.events.length - MAX_EVENTS_PER_SESSION);
    }
    this.notify('event');
    return entry;
  }

  handleFrame(frame) {
    if (!frame || typeof frame !== 'object') return;
    if (typeof frame.seq === 'number' && frame.seq > this.lastSeq) {
      this.lastSeq = frame.seq;
    }

    switch (frame.kind) {
      case 'chat_subscribed': {
        this.subscribed = true;
        this.pendingPermissions.clear();
        if (Array.isArray(frame.pendingPermissions)) {
          for (const req of frame.pendingPermissions) {
            if (req && typeof req.requestId === 'string') {
              this.pendingPermissions.set(req.requestId, {
                requestId: req.requestId,
                toolName: String(req.toolName || 'Tool'),
                summary: summarizeInput(req.input),
              });
            }
          }
        }
        if (this.pendingPermissions.size > 0) {
          this.status = 'waiting_permission';
        } else if (frame.isProcessing === true) {
          this.status = 'running';
        } else if (this.status === 'idle') {
          this.status = 'idle';
        }
        this.notify('subscribed');
        return;
      }

      case 'stream_delta': {
        const text = typeof frame.content === 'string' ? frame.content : '';
        if (!text) return;
        if (frame.blockType === 'thinking') {
          this.liveThinking += text;
        } else {
          this.liveText += text;
        }
        this.deltaVersion += 1;
        if (this.status !== 'waiting_permission') this.status = 'running';
        this.notify('delta');
        return;
      }

      case 'thinking': {
        this.liveThinking = '';
        this.deltaVersion += 1;
        const content = typeof frame.content === 'string' ? frame.content : '';
        if (!content) return;
        if (this.status !== 'waiting_permission') this.status = 'running';
        this.pushEvent({ kind: 'thinking', content: trimText(content, 16000) });
        return;
      }

      case 'tool_use': {
        if (this.status !== 'waiting_permission') this.status = 'running';
        this.pushEvent({
          kind: 'tool_use',
          toolName: String(frame.toolName || frame.name || 'Tool'),
          toolUseId: typeof frame.toolId === 'string' ? frame.toolId : (typeof frame.toolUseId === 'string' ? frame.toolUseId : undefined),
          summary: summarizeInput(frame.toolInput ?? frame.input),
        });
        return;
      }

      case 'tool_result': {
        if (this.status !== 'waiting_permission') this.status = 'running';
        this.pushEvent({
          kind: 'tool_result',
          toolName: String(frame.toolName || ''),
          toolUseId: typeof frame.toolId === 'string' ? frame.toolId : (typeof frame.toolUseId === 'string' ? frame.toolUseId : undefined),
          isError: frame.isError === true || frame.toolResult?.isError === true,
          summary: summarizeToolResult(frame.toolResult ?? frame.content),
        });
        return;
      }

      case 'text': {
        // Ignore echoed user messages so local Agents only receive Claude's output.
        if (frame.role === 'user') return;
        this.liveText = '';
        this.deltaVersion += 1;
        const content = typeof frame.content === 'string' ? frame.content : '';
        if (!content) return;
        if (this.status !== 'waiting_permission') this.status = 'running';
        this.pushEvent({ kind: 'text', content: trimText(content, 24000) });
        return;
      }

      case 'permission_request': {
        const requestId = typeof frame.requestId === 'string' ? frame.requestId : '';
        const item = {
          requestId: requestId || 'pending',
          toolName: String(frame.toolName || 'Tool'),
          summary: summarizeInput(frame.input),
        };
        this.pendingPermissions.set(item.requestId, item);
        this.status = 'waiting_permission';
        this.pushEvent({
          kind: 'permission_request',
          toolName: item.toolName,
          summary: item.summary,
        });
        return;
      }

      case 'permission_resolved':
      case 'permission_cancelled': {
        if (typeof frame.requestId === 'string') {
          this.pendingPermissions.delete(frame.requestId);
        }
        if (this.pendingPermissions.size === 0 && this.status === 'waiting_permission') {
          this.status = 'running';
        }
        this.pushEvent({ kind: frame.kind, toolName: String(frame.toolName || '') });
        return;
      }

      case 'turn_resumed': {
        this.status = 'running';
        this.notify('event');
        return;
      }

      case 'error': {
        const content = typeof frame.content === 'string' ? frame.content : String(frame.error || 'ClaudeWeb error');
        this.pushEvent({ kind: 'error', content: trimText(content, 4000) });
        return;
      }

      case 'protocol_error': {
        const code = String(frame.code || 'PROTOCOL_ERROR');
        const content = String(frame.error || code);
        if (code === 'RUN_IN_PROGRESS') {
          this.status = 'running';
        } else {
          this.status = 'error';
        }
        this.pushEvent({ kind: 'error', code, content: trimText(content, 4000) });
        return;
      }

      case 'complete': {
        this.liveThinking = '';
        this.liveText = '';
        this.pendingPermissions.clear();
        const failed = frame.success === false || (typeof frame.exitCode === 'number' && frame.exitCode !== 0 && !frame.aborted);
        this.status = failed ? 'error' : 'completed';
        this.pushEvent({
          kind: 'complete',
          exitCode: typeof frame.exitCode === 'number' ? frame.exitCode : 0,
          aborted: frame.aborted === true,
        });
        return;
      }

      default:
        return;
    }
  }

  snapshotSince(afterCursor) {
    const start = Number.isInteger(afterCursor) && afterCursor > 0 ? afterCursor : 0;
    const fresh = this.events.filter(event => event.cursor > start);
    const thinking = [];
    const tools = [];
    const reply = [];
    const errors = [];
    for (const event of fresh) {
      if (event.kind === 'thinking') thinking.push(event.content);
      else if (event.kind === 'tool_use' || event.kind === 'tool_result') tools.push(event);
      else if (event.kind === 'text') reply.push(event.content);
      else if (event.kind === 'error') errors.push(event.content);
    }
    const pendingPermissions = Array.from(this.pendingPermissions.values()).map(({ toolName, summary }) => ({ toolName, summary }));
    return {
      sessionId: this.sessionId,
      projectPath: this.projectPath || undefined,
      status: this.status,
      thinking,
      thinkingDelta: this.liveThinking ? trimText(this.liveThinking, 8000) : '',
      tools,
      reply,
      replyDelta: this.liveText ? trimText(this.liveText, 8000) : '',
      errors,
      pendingPermissions,
      permissionNotice: pendingPermissions.length > 0 ? PERMISSION_NOTICE : undefined,
      nextCursor: this.cursor,
    };
  }
}

class DeviceChatConnection {
  constructor(deviceId, sessionFn, log) {
    this.deviceId = deviceId;
    this.sessionFn = sessionFn;
    this.log = log;
    this.ws = null;
    this.connecting = null;
    this.token = '';
    this.url = '';
    this.sessions = new Map();
    this.closed = false;
  }

  getTracker(sessionId, projectPath = '') {
    let tracker = this.sessions.get(sessionId);
    if (!tracker) {
      tracker = new SessionTracker(sessionId, projectPath);
      this.sessions.set(sessionId, tracker);
    } else if (projectPath && !tracker.projectPath) {
      tracker.projectPath = projectPath;
    }
    this.pruneIdle();
    return tracker;
  }

  pruneIdle() {
    const cutoff = Date.now() - IDLE_STREAM_TTL_MS;
    for (const [id, tracker] of this.sessions) {
      if (tracker.waiters.size === 0 && tracker.status !== 'running' && tracker.status !== 'waiting_permission' && tracker.updatedAt < cutoff) {
        this.sessions.delete(id);
      }
    }
  }

  async ensureSocket() {
    if (this.closed) throw Error('本地 Agent 通道已关闭');
    const auth = this.sessionFn();
    if (!auth?.token || !auth?.url) {
      this.dropSocket();
      throw Error('该 ClaudeWeb 设备尚未完成连接或未开启自动登录，请先在 CMCP 中连接设备。');
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.token === auth.token && this.url === auth.url) {
      return this.ws;
    }
    if (this.connecting && this.token === auth.token && this.url === auth.url) {
      return this.connecting;
    }
    this.dropSocket();
    this.token = auth.token;
    this.url = auth.url;
    const address = new URL('/ws', auth.url);
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';

    this.connecting = new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(address, {
        agent: auth.agent,
        headers: { authorization: 'Bearer ' + auth.token },
        rejectUnauthorized: true,
        perMessageDeflate: false,
        maxPayload: 16 * 1024 * 1024,
        handshakeTimeout: 20000,
        finishRequest: finishSocketRequest,
      });
      this.ws = ws;

      ws.once('open', () => {
        if (settled) return;
        settled = true;
        this.connecting = null;
        // Re-subscribe any active tracked sessions on reconnect.
        const active = Array.from(this.sessions.values()).filter(t => t.status === 'running' || t.status === 'waiting_permission');
        if (active.length > 0) {
          try {
            ws.send(JSON.stringify({
              type: 'chat.subscribe',
              sessions: active.map(t => ({ sessionId: t.sessionId, lastSeq: t.lastSeq })),
            }));
          } catch {}
        }
        resolve(ws);
      });

      ws.on('message', raw => {
        let frame;
        try { frame = JSON.parse(raw.toString('utf8')); } catch { return; }
        const sid = typeof frame?.sessionId === 'string' ? frame.sessionId : '';
        if (!sid) return;
        const tracker = this.sessions.get(sid);
        if (tracker) tracker.handleFrame(frame);
      });

      ws.once('unexpected-response', (_req, res) => {
        res.resume();
        const error = Error(`无法连接 ClaudeWeb 实时对话通道（HTTP ${res.statusCode}）`);
        if (!settled) { settled = true; this.connecting = null; reject(error); }
        this.dropSocket();
      });

      ws.on('error', error => {
        if (!settled) { settled = true; this.connecting = null; reject(error); }
      });

      ws.on('close', () => {
        if (this.ws === ws) this.ws = null;
        if (!settled) { settled = true; this.connecting = null; reject(Error('ClaudeWeb 实时对话连接已关闭')); }
      });
    });

    return this.connecting;
  }

  dropSocket() {
    const ws = this.ws;
    this.ws = null;
    this.connecting = null;
    if (ws) {
      try { if (ws.readyState === WebSocket.OPEN) ws.close(); else ws.terminate(); } catch {}
    }
  }

  close() {
    this.closed = true;
    this.dropSocket();
    for (const tracker of this.sessions.values()) {
      tracker.notify('closed');
    }
    this.sessions.clear();
  }
}

export function createClaudewebChatHub({ listDevices, log = () => {} }) {
  const deviceConnections = new Map();

  function activeDevices() {
    const list = listDevices() || [];
    return list.map(item => {
      const auth = item.session?.() || null;
      return {
        id: String(item.id || ''),
        label: String(item.label || item.id || ''),
        url: String(auth?.url || item.url || ''),
        ready: Boolean(auth?.token && auth?.url),
        session: item.session,
      };
    });
  }

  function resolveDevice(deviceQuery) {
    const all = activeDevices();
    const ready = all.filter(d => d.ready);
    const needle = String(deviceQuery || '').trim().toLowerCase();
    if (!needle) {
      if (ready.length === 1) return ready[0];
      if (ready.length === 0) {
        throw Error('当前没有已连接的独立版 ClaudeWeb 设备。请先在 CMCP 中使用网址连接并启用自动登录打开独立版 ClaudeWeb。');
      }
      throw Error(`已连接多台 ClaudeWeb 设备，请指定 device：${ready.map(d => `${d.label} (${d.id})`).join('、')}`);
    }
    const exact = all.find(d => d.id.toLowerCase() === needle || d.label.toLowerCase() === needle);
    const hostMatch = exact || all.find(d => {
      try { return new URL(d.url).hostname.toLowerCase() === needle; } catch { return false; }
    });
    const partial = hostMatch || all.find(d => d.label.toLowerCase().includes(needle) || d.id.toLowerCase().includes(needle));
    if (!partial) {
      throw Error(`找不到名为 "${deviceQuery}" 的 ClaudeWeb 设备。当前可用设备：${ready.map(d => `${d.label} (${d.id})`).join('、') || '无'}`);
    }
    if (!partial.ready) {
      throw Error(`设备 "${partial.label}" 当前未建立独立版 ClaudeWeb 网址会话，请先在 CMCP 中连接并确认已启用自动登录。`);
    }
    return partial;
  }

  function connectionFor(device) {
    let conn = deviceConnections.get(device.id);
    if (!conn) {
      conn = new DeviceChatConnection(device.id, device.session, log);
      deviceConnections.set(device.id, conn);
    } else {
      conn.sessionFn = device.session;
    }
    return conn;
  }

  async function apiJson(device, endpoint, { method = 'GET', body, timeout = 20000 } = {}) {
    const auth = device.session();
    if (!auth?.token || !auth?.url) {
      throw Error(`设备 "${device.label}" 的 ClaudeWeb 会话已断开，请重新连接。`);
    }
    const headers = { authorization: 'Bearer ' + auth.token };
    let serialized;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      serialized = JSON.stringify(body);
    }
    const res = await requestBuffered(new URL(endpoint, auth.url), {
      method,
      headers,
      body: serialized,
      agent: auth.agent,
      timeout,
      limit: 4 * 1024 * 1024,
    });
    let parsed = null;
    try { parsed = JSON.parse(res.body); } catch {}
    if (res.status < 200 || res.status >= 300) {
      const detail = parsed?.error?.message || parsed?.error || `HTTP ${res.status}`;
      throw Error(`ClaudeWeb 接口请求失败（${endpoint}）：${detail}`);
    }
    return parsed;
  }

  async function listProjects({ device: deviceQuery, query = '' } = {}) {
    const device = resolveDevice(deviceQuery);
    const raw = await apiJson(device, '/api/projects?sessionsLimit=10');
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : Array.isArray(raw?.projects) ? raw.projects : [];
    const normalized = list.map(normalizeProjectRow).filter(Boolean);
    const matched = matchProjects(normalized, query);
    return {
      device: { id: device.id, label: device.label, url: device.url },
      projects: matched,
    };
  }

  async function resolveProjectPath(device, projectQuery) {
    const query = String(projectQuery || '').trim();
    if (!query) throw Error('新建对话时必须指定 project（项目名称或路径）。');
    const { projects } = await listProjects({ device: device.id, query });
    if (projects.length === 0) {
      const all = await listProjects({ device: device.id });
      const names = all.projects.slice(0, 15).map(p => `${p.displayName} (${p.path})`).join('、') || '无';
      throw Error(`在 ClaudeWeb 中找不到项目 "${query}"。当前已有项目：${names}`);
    }
    const lower = query.toLowerCase();
    const exact = projects.filter(p =>
      p.displayName.toLowerCase() === lower
      || path.posix.basename(p.path.replace(/\\/g, '/')).toLowerCase() === lower
      || p.path.toLowerCase() === lower
    );
    if (exact.length === 1) return exact[0];
    if (projects.length === 1) return projects[0];
    throw Error(`项目名称 "${query}" 匹配到多个候选，请指定更准确的项目名或完整路径：${projects.slice(0, 8).map(p => `${p.displayName} (${p.path})`).join('、')}`);
  }

  async function waitForActivity(tracker, afterCursor, waitSeconds, onProgress) {
    const clampedSeconds = Math.max(0, Math.min(Number.isFinite(Number(waitSeconds)) ? Number(waitSeconds) : 12, 30));
    if (clampedSeconds === 0) return;

    const baselineDelta = tracker.deltaVersion;
    const hasNewEvent = () => tracker.cursor > afterCursor;
    const isTerminalOrBlocked = () => ['waiting_permission', 'completed', 'error'].includes(tracker.status);
    if (hasNewEvent() || isTerminalOrBlocked()) return;

    await new Promise(resolve => {
      let settled = false;
      let coalesceTimer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(deadlineTimer);
        if (coalesceTimer) clearTimeout(coalesceTimer);
        tracker.waiters.delete(onWake);
        resolve();
      };
      const onWake = kind => {
        if (onProgress) {
          if (kind === 'delta' && tracker.liveThinking) {
            onProgress(`[Thinking] ${trimText(tracker.liveThinking.slice(-240), 240)}`);
          } else if (kind === 'event' && tracker.events.length > 0) {
            const last = tracker.events[tracker.events.length - 1];
            if (last.kind === 'tool_use') onProgress(`[Tool] ${last.toolName} ${last.summary || ''}`.trim());
            else if (last.kind === 'thinking') onProgress(`[Thinking] ${trimText(last.content, 240)}`);
            else if (last.kind === 'permission_request') onProgress(`[Permission Required] ${last.toolName}`);
          }
        }
        if (kind === 'closed' || isTerminalOrBlocked() || hasNewEvent()) {
          done();
          return;
        }
        if (kind === 'delta' && tracker.deltaVersion > baselineDelta && !coalesceTimer) {
          coalesceTimer = setTimeout(done, DELTA_COALESCE_MS);
        }
      };
      tracker.waiters.add(onWake);
      const deadlineTimer = setTimeout(done, clampedSeconds * 1000);
    });
  }

  async function sendChat({ device: deviceQuery, prompt, project, sessionId, model, effort, waitSeconds = 3, onProgress } = {}) {
    if (typeof prompt !== 'string' || !prompt.trim()) {
      throw Error('prompt 不能为空。');
    }
    if (Buffer.byteLength(prompt, 'utf8') > MAX_PROMPT_BYTES) {
      throw Error('prompt 内容超过 200 KB 上限。');
    }
    const device = resolveDevice(deviceQuery);
    const conn = connectionFor(device);
    const ws = await conn.ensureSocket();

    let targetSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
    let resolvedProjectPath = '';

    if (!targetSessionId) {
      const matched = await resolveProjectPath(device, project);
      resolvedProjectPath = matched.path;
      const created = await apiJson(device, '/api/providers/sessions', {
        method: 'POST',
        body: {
          provider: 'claude',
          projectPath: matched.path,
          initialMessage: prompt.trim().slice(0, 120),
        },
      });
      targetSessionId = String(created?.data?.sessionId || created?.sessionId || '').trim();
      if (!targetSessionId) {
        throw Error('ClaudeWeb 未返回有效的 sessionId。');
      }
    }

    const tracker = conn.getTracker(targetSessionId, resolvedProjectPath);
    const startCursor = tracker.cursor;
    tracker.status = 'running';
    tracker.liveThinking = '';
    tracker.liveText = '';
    tracker.pendingPermissions.clear();

    // Strictly pass only model/effort; never forward permission-bypass flags.
    const options = {};
    if (typeof model === 'string' && model.trim()) options.model = model.trim();
    if (typeof effort === 'string' && effort.trim()) options.effort = effort.trim();

    ws.send(JSON.stringify({
      type: 'chat.send',
      sessionId: targetSessionId,
      content: prompt,
      announceUserMessage: true,
      options,
    }));

    const initialWait = Math.max(0, Math.min(Number.isFinite(Number(waitSeconds)) ? Number(waitSeconds) : 3, 15));
    await waitForActivity(tracker, startCursor, initialWait, onProgress);

    return {
      device: { id: device.id, label: device.label },
      ...tracker.snapshotSince(startCursor),
    };
  }

  async function pollChat({ device: deviceQuery, sessionId, afterCursor = 0, waitSeconds = 12, onProgress } = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid) throw Error('session_id 不能为空。');
    const device = resolveDevice(deviceQuery);
    const conn = connectionFor(device);
    const ws = await conn.ensureSocket();
    const tracker = conn.getTracker(sid);

    if (!tracker.subscribed && tracker.status === 'idle') {
      ws.send(JSON.stringify({
        type: 'chat.subscribe',
        sessions: [{ sessionId: sid, lastSeq: tracker.lastSeq }],
      }));
      await waitForActivity(tracker, afterCursor, Math.min(2, Number(waitSeconds) || 2), onProgress);
    }

    await waitForActivity(tracker, afterCursor, waitSeconds, onProgress);
    return {
      device: { id: device.id, label: device.label },
      ...tracker.snapshotSince(afterCursor),
    };
  }

  async function getHistory({ device: deviceQuery, sessionId, limit = 30 } = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid) throw Error('session_id 不能为空。');
    const device = resolveDevice(deviceQuery);
    const bounded = Math.max(1, Math.min(Number.isInteger(Number(limit)) ? Number(limit) : 30, 100));
    const raw = await apiJson(device, `/api/providers/sessions/${encodeURIComponent(sid)}/messages?limit=${bounded}&offset=0`);
    const list = Array.isArray(raw?.data?.messages) ? raw.data.messages : Array.isArray(raw?.messages) ? raw.messages : [];
    return {
      device: { id: device.id, label: device.label },
      sessionId: sid,
      messages: list.map(m => ({
        role: m?.role || (m?.kind === 'thinking' ? 'assistant' : undefined),
        kind: m?.kind || 'text',
        content: typeof m?.content === 'string' ? trimText(m.content, 6000) : undefined,
        toolName: m?.toolName || undefined,
        timestamp: m?.timestamp || undefined,
      })),
    };
  }

  async function abortChat({ device: deviceQuery, sessionId } = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid) throw Error('session_id 不能为空。');
    const device = resolveDevice(deviceQuery);
    const conn = connectionFor(device);
    const ws = await conn.ensureSocket();
    ws.send(JSON.stringify({ type: 'chat.abort', sessionId: sid }));
    return { device: { id: device.id, label: device.label }, sessionId: sid, aborted: true };
  }

  function close() {
    for (const conn of deviceConnections.values()) {
      conn.close();
    }
    deviceConnections.clear();
  }

  return {
    listDevices: () => activeDevices().map(({ id, label, url, ready }) => ({ id, label, url, ready })),
    listProjects,
    sendChat,
    pollChat,
    getHistory,
    abortChat,
    close,
  };
}
