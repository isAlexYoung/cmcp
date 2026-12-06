import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {getStaticTOMLValue, parseTOML} from 'toml-eslint-parser';
import {applyEdits, modify, parse as parseJson} from 'jsonc-parser';
import {isMap, isSeq, parseDocument} from 'yaml';
import {codexConfigSnippet, ensureLocalAgentToken, readLocalAgentSettings} from './local-agent-settings.mjs';

const serverName = 'cmcp_claudeweb';
const dshPlugin = '@deepseek-ai/dsh-mcp-client';
const invalidConfig = 'Agent 配置格式无效，未写入。';
const conflictingServer = '已存在同名 MCP 配置，请先检查该配置。';
const writeFailed = '无法写入 Agent 配置，请检查文件权限后重试。';
const configChanged = 'Agent 配置刚刚发生变化，请重试。';
const validObject = value => value && typeof value === 'object' && !Array.isArray(value);
const localUrl = value => typeof value === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(value);
const eolOf = text => text.includes('\r\n') ? '\r\n' : '\n';
const hasAuthorization = headers => Object.keys(headers ?? {}).some(key => key.toLowerCase() === 'authorization');

function readToml(text) {
  try {
    const ast = parseTOML(text);
    return {ast, config: getStaticTOMLValue(ast)};
  } catch {
    throw Error(invalidConfig);
  }
}

function updateCodex(text, {url, port, token, authorization}) {
  const {ast, config} = readToml(text);
  const existing = config.mcp_servers?.[serverName];
  const eol = eolOf(text);
  if (existing === undefined) {
    const separator = text && !text.endsWith('\n') ? eol + eol : text ? eol : '';
    const result = text + separator + codexConfigSnippet({port, token}).replaceAll('\n', eol) + eol;
    readToml(result);
    return result;
  }
  const table = ast.body[0].body.find(node => node.type === 'TOMLTable' && node.resolvedKey.join('.') === 'mcp_servers.' + serverName && node.resolvedKey.length === 2);
  if (!table || !localUrl(existing.url) || existing.command || existing.bearer_token_env_var ||
      existing.http_headers_helper || hasAuthorization(existing.env_http_headers)) throw Error(conflictingServer);
  const key = node => node.key.keys.map(part => part.name ?? part.value);
  const urlNode = table.body.find(node => key(node).length === 1 && key(node)[0] === 'url');
  const inline = table.body.find(node => key(node).length === 1 && key(node)[0] === 'http_headers');
  const authKey = Object.keys(existing.http_headers ?? {}).find(name => name.toLowerCase() === 'authorization');
  if (!urlNode || (inline && inline.value.type !== 'TOMLInlineTable')) throw Error(conflictingServer);
  const headerTable = ast.body[0].body.find(node => node.type === 'TOMLTable' && node.resolvedKey.length === 3 &&
    node.resolvedKey[0] === 'mcp_servers' && node.resolvedKey[1] === serverName && node.resolvedKey[2] === 'http_headers');
  const authNode = inline?.value.body.find(node => key(node).length === 1 && key(node)[0] === authKey)
    ?? headerTable?.body.find(node => key(node).length === 1 && key(node)[0] === authKey)
    ?? table.body.find(node => key(node).length === 2 && key(node)[0] === 'http_headers' && key(node)[1] === authKey);
  const edits = [[...urlNode.value.range, JSON.stringify(url)]];
  if (authNode) {
    edits.push([...authNode.value.range, JSON.stringify(authorization)]);
  } else if (authKey) {
    throw Error(conflictingServer);
  } else if (inline) {
    // Replacing an inline table with a superset retains the other header values.
    const headers = {...existing.http_headers, Authorization: authorization};
    const value = '{ ' + Object.entries(headers).map(([name, value]) => {
      if (typeof value !== 'string') throw Error(conflictingServer);
      return JSON.stringify(name) + ' = ' + JSON.stringify(value);
    }).join(', ') + ' }';
    edits.push([...inline.value.range, value]);
  } else {
    // Insert immediately after the relevant table header, before its other keys.
    const target = headerTable ?? table;
    const newline = text.indexOf('\n', target.range[0]);
    const prefix = headerTable ? '' : 'http_headers.';
    if (newline === -1) edits.push([text.length, text.length, eol + prefix + 'Authorization = ' + JSON.stringify(authorization) + eol]);
    else edits.push([newline + 1, newline + 1, prefix + 'Authorization = ' + JSON.stringify(authorization) + eol]);
  }
  const result = edits.sort((a,b) => b[0]-a[0]).reduce((content,[start,end,value]) => content.slice(0,start)+value+content.slice(end),text);
  readToml(result);
  return result;
}

function updateAntigravity(text, {url, authorization}) {
  const input = text.trim() ? text : '{}';
  const errors = [];
  const config = parseJson(input, errors, {allowTrailingComma:true});
  if (errors.length || !validObject(config) || (Object.hasOwn(config,'mcpServers') && !validObject(config.mcpServers))) throw Error(invalidConfig);
  const existing = config.mcpServers?.[serverName];
  if (existing !== undefined && (!validObject(existing) || !localUrl(existing.serverUrl ?? existing.url) ||
      existing.command || existing.oauth || (existing.headers !== undefined && !validObject(existing.headers)))) throw Error(conflictingServer);
  const entry = ['mcpServers',serverName];
  const options = {formattingOptions:{insertSpaces:true,tabSize:2,eol:eolOf(text)}};
  if (!existing) {
    const result = applyEdits(input,modify(input,entry,{serverUrl:url,headers:{Authorization:authorization}},options));
    return result.endsWith('\n') ? result : result+eolOf(text);
  }
  const urlField = Object.hasOwn(existing,'serverUrl') ? 'serverUrl' : 'url';
  const header = Object.keys(existing.headers ?? {}).find(name => name.toLowerCase() === 'authorization') ?? 'Authorization';
  const updated = applyEdits(input,modify(input,[...entry,urlField],url,options));
  return applyEdits(updated,modify(updated,[...entry,'headers',header],authorization,options));
}

function updateDeepSeek(text, {url, authorization}) {
  const doc = parseDocument(text,{uniqueKeys:true});
  if (doc.errors.length || (doc.contents && !isSeq(doc.contents))) throw Error(invalidConfig);
  const row = {id:serverName, name:dshPlugin, config:{serverName,transport:'streamable-http',url,headers:{Authorization:authorization}}};
  if (!doc.contents) doc.contents = doc.createNode([]);
  const matches = [];
  for (const patch of doc.contents.items) {
    if (!isMap(patch)) throw Error(invalidConfig);
    if (patch.get('id') === serverName) throw Error(conflictingServer);
    const insert = patch.get('insert',true);
    if (isSeq(insert)) matches.push(...insert.items.filter(item => isMap(item) && item.get('id') === serverName));
  }
  if (matches.length > 1) throw Error(conflictingServer);
  const existing = matches[0];
  if (existing) {
    const config = existing.get('config',true);
    if (existing.get('name') !== dshPlugin || !isMap(config) || !localUrl(config.get('url')) ||
        config.get('serverName') !== serverName || config.get('transport') !== 'streamable-http' || config.has('oauth') ||
        (config.has('headers') && !isMap(config.get('headers',true)))) throw Error(conflictingServer);
    const headers = config.get('headers',true);
    const header = headers?.items.find(pair => String(pair.key.value).toLowerCase() === 'authorization')?.key.value ?? 'Authorization';
    config.set('url',url);
    if (headers) headers.set(header,authorization);
    else config.set('headers',{Authorization:authorization});
  } else {
    doc.add({insert:[row]});
  }
  return doc.toString().replaceAll('\n',eolOf(text));
}

const agents = {
  codex: {location:(home,env)=>path.join(env.CODEX_HOME || path.join(home,'.codex'),'config.toml'), update:updateCodex},
  deepseek: {location:(home,env)=>path.join(env.DSH_HOME || path.join(home,'.dsh'),'cordis.patch.yml'), update:updateDeepSeek},
  antigravity: {location:home=>path.join(home,'.gemini','config','mcp_config.json'), update:updateAntigravity},
};

function readExisting(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 4*1024*1024) throw Error(invalidConfig);
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function writeLocalAgentConfig(stateDirectory, agent, {home=os.homedir(),env=process.env}={}) {
  if (!Object.hasOwn(agents,agent)) throw Error('不支持此本地 Agent。');
  const settings = readLocalAgentSettings(stateDirectory);
  if (!settings.enabled) throw Error('请先开启本地 Agent 接口。');
  const implementation = agents[agent];
  const config = implementation.location(home,env);
  if (!path.isAbsolute(config)) throw Error('Agent 配置路径必须是绝对路径。');
  const port = settings.port;
  const token = ensureLocalAgentToken(stateDirectory);
  const connection = {port,token,url:`http://127.0.0.1:${port}/mcp`,authorization:'Bearer '+token};
  let temporary;
  try {
    // Follow an existing dotfile symlink, preserving the link and writing beside the real file.
    const file = fs.existsSync(config) ? fs.realpathSync(config) : config;
    if (file === config && !fs.existsSync(config) && fs.lstatSync(config,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error(writeFailed);
    const original = readExisting(file);
    const raw = original?.toString('utf8') ?? '';
    if (original && !original.equals(Buffer.from(raw))) throw Error(invalidConfig);
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
    const updated = bom + implementation.update(raw.slice(bom.length),connection);
    if (updated === raw) return {file:config,changed:false};
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    temporary = path.join(path.dirname(file),'.cmcp-'+randomUUID()+'.tmp');
    fs.writeFileSync(temporary,updated,{mode:0o600,flag:'wx'});
    const current = readExisting(file);
    if (original ? !current?.equals(original) : current) throw Error(configChanged);
    fs.renameSync(temporary,file);
    return {file:config,changed:true};
  } catch (error) {
    if ([invalidConfig,conflictingServer,configChanged].includes(error.message)) throw error;
    throw Error(writeFailed);
  } finally {
    if (temporary) fs.rmSync(temporary,{force:true});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [agent,stateDirectory] = process.argv.slice(2);
    if (!stateDirectory) throw Error(writeFailed);
    console.log(JSON.stringify(writeLocalAgentConfig(stateDirectory,agent)));
  } catch (error) {
    console.log(JSON.stringify({error:error.message}));
    process.exitCode = 1;
  }
}
