import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

export const DEFAULT_LOCAL_AGENT_PORT = 19428;
const TOKEN_FILE = 'local-agent-token';
const TOKEN_PATTERN = /^[a-f0-9]{48,128}$/;

export function localAgentSettings(value = {}) {
  const localAgentEnabled = value?.localAgentEnabled === true;
  const rawPort = value?.localAgentPort;
  const localAgentPort = rawPort === undefined || rawPort === null || rawPort === ''
    ? DEFAULT_LOCAL_AGENT_PORT
    : Number(rawPort);
  if (value?.localAgentEnabled !== undefined && typeof value.localAgentEnabled !== 'boolean') {
    throw Object.assign(Error('本地 Agent 接口开关格式无效。'), { code: 'CMCP_LOCAL_AGENT_SETTINGS' });
  }
  if (!Number.isInteger(localAgentPort) || localAgentPort < 1024 || localAgentPort > 65535) {
    throw Object.assign(Error('请填写 1024–65535 之间的本地 Agent 端口。'), { code: 'CMCP_LOCAL_AGENT_SETTINGS' });
  }
  return { localAgentEnabled, localAgentPort };
}

export function readLocalAgentSettings(stateDir) {
  try {
    const file = path.join(stateDir, 'application-preferences.json');
    if (fs.statSync(file).size > 32768) {
      return { enabled: false, port: DEFAULT_LOCAL_AGENT_PORT, invalid: true };
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (raw?.schema !== 1) {
      return { enabled: false, port: DEFAULT_LOCAL_AGENT_PORT, invalid: true };
    }
    const parsed = localAgentSettings(raw);
    return { enabled: parsed.localAgentEnabled, port: parsed.localAgentPort, invalid: false };
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { enabled: false, port: DEFAULT_LOCAL_AGENT_PORT, invalid: false };
    }
    return { enabled: false, port: DEFAULT_LOCAL_AGENT_PORT, invalid: true };
  }
}

function assertSafeTokenFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 512) {
      throw Error('Unsafe local agent token file');
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

function writeTokenAtomic(file, token) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  assertSafeTokenFile(file);
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, token + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, token + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fs.unlinkSync(tmp); } catch {}
  }
  try { fs.chmodSync(file, 0o600); } catch {}
}

export function readLocalAgentToken(stateDir) {
  const file = path.join(stateDir, TOKEN_FILE);
  try {
    assertSafeTokenFile(file);
    const value = fs.readFileSync(file, 'utf8').trim();
    return TOKEN_PATTERN.test(value) ? value : '';
  } catch (error) {
    if (error?.code === 'ENOENT') return '';
    return '';
  }
}

export function ensureLocalAgentToken(stateDir) {
  const existing = readLocalAgentToken(stateDir);
  if (existing) return existing;
  return rotateLocalAgentToken(stateDir);
}

export function rotateLocalAgentToken(stateDir) {
  const token = randomBytes(32).toString('hex');
  writeTokenAtomic(path.join(stateDir, TOKEN_FILE), token);
  return token;
}

export function localAgentRevision(stateDir) {
  const settings = readLocalAgentSettings(stateDir);
  const token = readLocalAgentToken(stateDir);
  const tokenHash = token ? createHash('sha256').update(token).digest('hex').slice(0, 16) : '';
  return JSON.stringify([settings.enabled, settings.port, settings.invalid, tokenHash]);
}

export function codexConfigSnippet({ port = DEFAULT_LOCAL_AGENT_PORT, token = '' } = {}) {
  const url = `http://127.0.0.1:${port}/mcp`;
  return [
    '[mcp_servers.cmcp_claudeweb]',
    `url = "${url}"`,
    `http_headers = { Authorization = "Bearer ${token}" }`,
  ].join('\n');
}
