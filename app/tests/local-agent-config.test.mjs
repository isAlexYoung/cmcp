import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {getStaticTOMLValue,parseTOML} from 'toml-eslint-parser';
import {parseDocument} from 'yaml';
import {parse as parseJson} from 'jsonc-parser';
import {writeLocalAgentConfig} from '../local-agent-config.mjs';
import {readLocalAgentToken,rotateLocalAgentToken} from '../local-agent-settings.mjs';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'CMCP agent with spaces-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const state = path.join(home,'CMCP state');
  fs.mkdirSync(state);
  const preferences = (port=19428,enabled=true)=>fs.writeFileSync(path.join(state,'application-preferences.json'),
    JSON.stringify({schema:1,localAgentEnabled:enabled,localAgentPort:port}));
  preferences();
  const write = (agent,env={})=>writeLocalAgentConfig(state,agent,{home,env});
  const prepare = (file,text)=>{
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
    return file;
  };
  return {home,state,write,prepare,preferences};
}

test('Codex preserves TOML and updates its CMCP URL and authorization after port or token changes',t=>{
  const {home,state,write,prepare,preferences}=fixture(t);
  const env={CODEX_HOME:path.join(home,'custom codex')};
  const original='# original comment\r\nmodel = "chosen"\r\n[mcp_servers.another]\r\ncommand = "node"\r\n';
  const file=prepare(path.join(env.CODEX_HOME,'config.toml'),original);
  assert.deepEqual(write('codex',env),{file,changed:true});
  const previous=readLocalAgentToken(state);
  const owned=fs.readFileSync(file,'utf8').replace('Authorization =','"X-Team" = "keep", Authorization =');
  fs.writeFileSync(file,owned+'\r\n[mcp_servers.cmcp_claudeweb.tools.list]\r\napproval_mode = "prompt"\r\n');
  preferences(19871);
  const current=rotateLocalAgentToken(state);
  assert.equal(write('codex',env).changed,true);
  const raw=fs.readFileSync(file,'utf8');
  assert.ok(raw.startsWith(original));
  assert.equal(raw.includes(previous),false);
  const servers=getStaticTOMLValue(parseTOML(raw)).mcp_servers;
  assert.deepEqual(servers.cmcp_claudeweb,{url:'http://127.0.0.1:19871/mcp',
    http_headers:{'X-Team':'keep',Authorization:'Bearer '+current},tools:{list:{approval_mode:'prompt'}}});
  assert.equal(write('codex',env).changed,false);
});

test('Antigravity preserves other connectors and comments in the current user config',t=>{
  const {home,state,write,prepare}=fixture(t);
  const file=prepare(path.join(home,'.gemini','config','mcp_config.json'),
    '{\n  // Existing server\n  "mcpServers": {"other": {"command":"node"}},\n  "setting":true\n}\n');
  assert.equal(write('antigravity').file,file);
  const content=fs.readFileSync(file,'utf8');
  assert.match(content,/\/\/ Existing server/);
  assert.deepEqual(parseJson(content),{setting:true,mcpServers:{other:{command:'node'},
    cmcp_claudeweb:{serverUrl:'http://127.0.0.1:19428/mcp',headers:{Authorization:'Bearer '+readLocalAgentToken(state)}}}});
  assert.equal(write('antigravity').changed,false);
});

test('DeepSeek writes an independent user patch entry and retains existing tags and profile overrides',t=>{
  const {home,state,write,prepare}=fixture(t);
  const env={DSH_HOME:path.join(home,'custom harness')};
  const file=prepare(path.join(env.DSH_HOME,'cordis.patch.yml'),
    '# unrelated\n- insert:\n    - id: sample\n      disabled: !!js "false"\n- id: model\n  config: {model: selected}\n');
  assert.equal(write('deepseek',env).file,file);
  const token=rotateLocalAgentToken(state);
  assert.equal(write('deepseek',env).changed,true);
  const content=fs.readFileSync(file,'utf8');
  assert.match(content,/!!js "false"/);
  const patches=parseDocument(content).toJS();
  assert.equal(patches[1].config.model,'selected');
  assert.deepEqual(patches[2].insert[0],{id:'cmcp_claudeweb',name:'@deepseek-ai/dsh-mcp-client',
    config:{serverName:'cmcp_claudeweb',transport:'streamable-http',url:'http://127.0.0.1:19428/mcp',headers:{Authorization:'Bearer '+token}}});
  assert.equal(write('deepseek',env).changed,false);
});

test('failed writes leave user files untouched and disabling CMCP blocks configuration writes',t=>{
  const {home,write,prepare,preferences}=fixture(t);
  const codex='[mcp_servers.cmcp_claudeweb]\nurl = "https://example.test/mcp"\n';
  const invalidJson='{"mcpServers":';
  const first=prepare(path.join(home,'.codex','config.toml'),codex);
  const second=prepare(path.join(home,'.gemini','config','mcp_config.json'),invalidJson);
  assert.throws(()=>write('codex'),/同名 MCP/);
  assert.throws(()=>write('antigravity'),/格式无效/);
  assert.equal(fs.readFileSync(first,'utf8'),codex);
  assert.equal(fs.readFileSync(second,'utf8'),invalidJson);
  preferences(19428,false);
  assert.throws(()=>write('deepseek'),/请先开启/);
  assert.equal(fs.existsSync(path.join(home,'.dsh')),false);
});
