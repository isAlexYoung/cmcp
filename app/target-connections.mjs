import fs from 'node:fs';
import {HOST_KEY_RECOVERY_ERROR} from './ssh-host-key.mjs';

// Only explicit enables connect, including after Windows restarts. The BAT
// start entry explicitly enables all; missing/corrupt preferences never do so.
export function readTargetControls(file) {
  try {
    if (fs.statSync(file).size > 256 * 1024) throw Error('Control file too large');
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (data?.schema !== 1 || !Array.isArray(data.targets) || data.targets.length > 400) throw Error('Invalid controls');
    const controls = new Map();
    for (const t of data.targets) {
      if (typeof t?.name !== 'string' || !t.name || t.name.length > 512 || typeof t.enabled !== 'boolean' || typeof t.revision !== 'string' || !t.revision || controls.has(t.name)) throw Error('Invalid target control');
      controls.set(t.name, t);
    }
    return controls;
  } catch { return new Map(); }
}

export const targetRevision = (target, controls) => controls?.get(target.name)?.enabled === true ? controls.get(target.name).revision : null;

// Independent slots: a slow/offline VPS never blocks another target's stop or
// start. A cancelled setup must settle before that same slot can start again.
export function createTargetConnections({readTargets, readControls, readNetworkRevision = () => '', create, status, onChange = () => {}, interval = 250, retryMs = 10000}) {
  const slots = new Map();
  let closed = false;
  const signature = (t, revision, network) => JSON.stringify([t.url, t.stamp, t.authMode, t.autoLogin===true, revision, t.tunnel && !t.policy?.dual ? '' : network]);
  const snapshot = (targets = readTargets().slice(0, 400)) => {
    const controls = readControls(), desired = new Map(), network = readNetworkRevision();
    const groups = new Map();
    for (const t of targets) {
      if (!t?.name || !t?.url || desired.has(t.name)) continue;
      const revision = targetRevision(t, controls);
      if (revision !== null) {
        const next={target:t, revision, signature:signature(t, revision, network)};
        const key=t.policy?.key;
        if (!key) desired.set(t.name,next);
        else {
          const previous=groups.get(key);
          const time=item=>Number(controls.get(item.target.name)?.requestTime)||0;
          if (!previous||time(next)>time(previous)||(time(next)===time(previous)&&!t.tunnel)) groups.set(key,next);
        }
      }
      else status.set(t.name, 'stopped', '此云电脑已停止；其他云电脑不受影响', controls?.get(t.name)?.revision);
    }
    for (const entry of groups.values()) desired.set(entry.target.name,entry);
    return desired;
  };
  function retire(slot) {
    if (slot.retiring) return;
    slot.retiring = true;
    slot.controller.abort();
    slot.cleanup = Promise.resolve().then(() => slot.value?.stop()).catch(() => {});
    onChange();
    Promise.allSettled([slot.pending, slot.cleanup]).then(() => {
      if (slots.get(slot.name) === slot) slots.delete(slot.name);
      onChange();
    });
  }
  function tick() {
    if (closed) return;
    const targets = readTargets().slice(0, 400);
    const desired = snapshot(targets);
    // Disabled devices still need a status row. Only forget removed profiles.
    status.prune?.(new Set(targets.map(t => t?.name)));
    for (const [name, slot] of slots) if (slot.signature !== desired.get(name)?.signature) retire(slot);
    for (const [name, d] of desired) {
      const old = slots.get(name);
      if (old) {
        if (!old.retiring && old.failed && Date.now() >= old.retryAt) retire(old);
        else if (!old.retiring) old.value?.setup?.();
        continue;
      }
      if (slots.size >= 400) continue;
      const group=d.target.policy?.key;
      if (group && [...slots.values()].some(slot=>slot.group===group)) continue;
      const slot = {name, group, signature:d.signature, controller:new AbortController(), value:null};
      slots.set(name, slot);
      const current = () => !closed && !slot.controller.signal.aborted && slots.get(name) === slot && snapshot().get(name)?.signature === slot.signature;
      const guardedStatus = {set:(name, state, message) => { if (current()) status.set(name, state, message, d.revision); },clients:(name, value) => { if (current()) status.clients?.(name, value); }};
      slot.pending = Promise.resolve().then(() => create(d.target, {signal:slot.controller.signal, current, status:guardedStatus})).then(async value => {
        if (!current()) { await value.stop(); return; }
        slot.value = value;
        onChange();
      }).catch(error => {
        if (current()) {
          slot.failed = true; slot.retryAt = ['SSH_AUTH','SSH_HOST_KEY','SSH_START'].includes(error.code)?Infinity:Date.now() + retryMs;
          const sshError={SSH_AUTH:'SSH 认证失败，请检查密码或密钥。',SSH_HOST_KEY:HOST_KEY_RECOVERY_ERROR,SSH_START:'无法启动 SSH 客户端，请检查系统的 OpenSSH 安装。'}[error.code];
          const proxyError={CMCP_PROXY_SETTINGS:'无法读取代理设置，请在设置 → 连接中检查；不会回退直连。',PROXY_FAILED:'代理连接失败，请检查代理地址和端口；不会回退直连。'}[error.code];
          guardedStatus.set(name, sshError?'error':'offline', sshError||proxyError||(error.code==='CLOUDCLI_PROTOCOL_REQUIRED'?'ClaudeWeb 尚未提供 CMCP 登录接口，请升级 VPS 上的 WebDesktop 或 ClaudeWeb。':'无法连接此云电脑；其他连接不受影响，稍后重试'));
        }
      });
    }
  }
  const timer = setInterval(tick, interval); timer.unref(); tick();
  return {
    tick,
    values:() => [...slots.values()].filter(s => !s.retiring && s.value).map(s => s.value),
    async close() { closed = true; clearInterval(timer); for (const slot of slots.values()) retire(slot); await Promise.allSettled([...slots.values()].flatMap(s => [s.pending, s.cleanup])); },
  };
}
