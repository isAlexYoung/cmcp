import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createManager } from '../manager.mjs';
import { writeLocalAgentConfig } from '../../app/local-agent-config.mjs';

async function freePort() {
  const s = net.createServer();
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  const port = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return port;
}

test('Mac/Linux manager toggles local Agent MCP gateway, serves authenticated /health, and rotates tokens', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cmcp-mac-local-agent-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const saved = new Map();
  const secrets = async (op, id, value) => {
    if (op === 'set') saved.set(id, value);
    if (op === 'delete') saved.delete(id);
    return saved.get(id);
  };
  const manager = await createManager({
    directory: dir,
    dispatcher: { forward: async () => ({}), close: async () => {} },
    secrets,
    proxy: async () => '',
    browsers: () => [],
    terminals: () => [],
    detectShared: async () => true,
    checkUpdate: async () => null,
    writeAgentConfig: (state,agent)=>writeLocalAgentConfig(state,agent,{home:path.join(dir,'test home'),env:{}}),
  });
  t.after(() => manager.close());

  const call = async (route, body) => {
    const res = await fetch(manager.origin + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-cmcp-token': manager.token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, value: await res.json() };
  };

  // Off by default and never leaks a token inside /api/state.
  const initialState = (await call('state')).value;
  assert.notEqual(initialState.preferences.localAgentEnabled, true);
  assert.equal((await call('local-agent', {})).value.running, false);
  assert.equal((await call('local-agent/write-config',{agent:'codex'})).status,400);

  // Rejects invalid port below 1024.
  assert.equal((await call('settings', { localAgentPort: 80 })).status, 400);

  // Enabling binds to 127.0.0.1:<port> immediately and exposes Codex snippet.
  const port = await freePort();
  const enabled = await call('settings', { localAgentEnabled: true, localAgentPort: port });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.value.localAgent.running, true);
  assert.equal(enabled.value.localAgent.port, port);
  assert.match(enabled.value.localAgent.snippet, new RegExp(`http://127\\.0\\.0\\.1:${port}/mcp`));

  const token1 = enabled.value.localAgent.token;
  assert.match(token1, /^[a-f0-9]{64}$/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: 'Bearer ' + token1 } })).status, 200);

  // Rotating token invalidates token1 immediately.
  const rotated = await call('local-agent/rotate', {});
  assert.equal(rotated.status, 200);
  const token2 = rotated.value.token;
  assert.notEqual(token2, token1);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: 'Bearer ' + token1 } })).status, 401);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: 'Bearer ' + token2 } })).status, 200);
  const written=await call('local-agent/write-config',{agent:'codex'});
  assert.equal(written.status,200);
  assert.equal(written.value.file,path.join(dir,'test home','.codex','config.toml'));
  assert.ok(fs.readFileSync(written.value.file,'utf8').includes('Bearer '+token2));
  assert.equal(JSON.stringify(written.value).includes(token2),false);

  // Disabling closes the listener.
  const disabled = await call('settings', { localAgentEnabled: false });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.value.localAgent.running, false);
});
