// SSH carries the existing relay protocol over a dedicated non-interactive channel.
// The visible terminal is a separate SSH connection and never carries tool packets.
import fs from 'node:fs';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {TerminalLink} from './terminal-link.mjs';
import {RequestRecovery} from './request-recovery.mjs';
import {spawnSshWithRecovery,HOST_KEY_RECOVERY_ERROR} from './ssh-host-key.mjs';
import {connectorSource as linuxConnectorSource} from './posix-connector.mjs';
import {managedConnectorSource} from './connection-policy.mjs';

export const sshConnectorName = key => 'cmcp-ssh-'+createHash('sha256').update(key).digest('hex').slice(0,16);
const quote = value => "'"+String(value).replace(/'/g,"'\\''")+"'";
export function sshArguments(login, {background=false}={}) {
  if(typeof login?.host!=='string'||!(/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(login.host)||/^[0-9a-fA-F:.]+$/.test(login.host))||login.host.length>253
    ||typeof login.username!=='string'||!/^[A-Za-z0-9_][A-Za-z0-9._@-]{0,63}$/.test(login.username)
    ||!Number.isInteger(login.port)||login.port<1||login.port>65535||!['key','password'].includes(login.method))throw Error('Invalid SSH profile');
  const args=['-p',String(login.port),'-l',login.username];
  if(login.method==='key') {
    if(typeof login.keyPath!=='string'||!login.keyPath||/[\x00-\x1f\x7f]/.test(login.keyPath))throw Error('Invalid SSH key path');
    args.push('-i',login.keyPath,'-o','IdentitiesOnly=yes');
  } else if(login.secret||login.credentialId) args.push('-o','PubkeyAuthentication=no','-o','PreferredAuthentications=keyboard-interactive,password');
  args.push('-o','NumberOfPasswordPrompts=1','-o','ForwardAgent=no','-o','ClearAllForwardings=yes');
  if(background)args.push('-T','-o','ConnectTimeout=30','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3');
  args.push('--',login.host);
  return args;
}

// On a WebDesktop VPS whose `claude` joins one shared session, Claude runs as the terminal
// user (wdterm), so root hands the connector to that user: its config and relay must be ones
// that Claude can read from inside the terminal sandbox.
const standaloneHandoff='if [ "$(id -u)" = 0 ] && [ -f /etc/systemd/system/claudeweb.service ] && [ -d /opt/claudeweb ] '
  +'&& [ "$(systemctl show --property=User --value claudeweb.service 2>/dev/null)" = claudeweb ]; then '
  +'cmcp_home=$(getent passwd claudeweb | cut -d: -f6); [ -n "$cmcp_home" ] || { echo "ClaudeWeb account missing" >&2; exit 70; }; '
  +'exec /usr/sbin/runuser -u claudeweb -- env -i HOME="$cmcp_home" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 "$@"; fi; exec "$@"';
export const sharedSessionHandoff='if [ "$(id -u)" = 0 ] && [ -e /etc/systemd/system/wd-claude-session.service ]; then '
  +'exec /usr/sbin/runuser -u wdterm -g wdguest -- env -i HOME=/home/wdguest PATH=/usr/bin:/bin LANG=C.UTF-8 CMCP_SHARED_SESSION=1 "$@"; fi; '
  +standaloneHandoff;
// A self-hosted CloudCLI that runs as another account than root's SSH login: the setup action
// saved that account (cloudcliUser), and root hands the connector to it the same way, so the
// MCP entry lands in the Claude config that CloudCLI reads. Without root nothing is handed over.
export const validRunAs=value=>typeof value==='string'&&/^[a-z_][a-z0-9_-]{0,31}$/.test(value)&&value!=='root';
export const runAsHandoff=user=>{if(!validRunAs(user))throw Error('Invalid ClaudeWeb account');
  return 'if [ "$(id -u)" = 0 ]; then cmcp_home=$(getent passwd '+user+' | cut -d: -f6); [ -n "$cmcp_home" ] || { echo "ClaudeWeb account missing" >&2; exit 70; }; '
    +'exec /usr/sbin/runuser -u '+user+' -- env -i HOME="$cmcp_home" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 "$@"; fi; exec "$@"';};
export const remoteCommand=(bootstrap,runAs,managed=false)=>'sh -c '+quote(runAs?runAsHandoff(runAs):managed?standaloneHandoff:sharedSessionHandoff)+' sh python3 -I -B -u -c '+quote(bootstrap);

export function bootstrapPayload(key, catalog,platform=process.platform,policy) {
  const source = platform==='linux' ? linuxConnectorSource() : fs.readFileSync(new URL(platform==='darwin'?'../macos/cloudpc-connector.py':'./cloudpc-connector.py',import.meta.url),'utf8');
  return {name:sshConnectorName(key), catalog, ...(policy?{managed:true}:{}),
    relay:fs.readFileSync(new URL('./cloudpc-relay.py',import.meta.url),'utf8'),
    connector:managedConnectorSource(source,policy)};
}

export function sshExitCode(stderr) {
  if(/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(stderr))return 'SSH_HOST_KEY';
  if(/Permission denied|Authentication failed|Too many authentication failures|incorrect passphrase/i.test(stderr))return 'SSH_AUTH';
  if(/Python 3.9|python3:.*not found|Traceback|ValueError:|PermissionError:/i.test(stderr))return 'SSH_SETUP';
  return 'SSH_DISCONNECTED';
}

export class SshPipe extends EventEmitter {
  constructor({ssh='ssh',login,env=process.env,payload,spawnProcess=spawn,knownHostsFile}) {
    super();this.readyState=1;this.bufferedAmount=0;
    const bootstrap=fs.readFileSync(new URL('./ssh-bootstrap.py',import.meta.url),'utf8');
    // No credentials or user paths enter the remote shell command.
    this.child=spawnSshWithRecovery(ssh,[...sshArguments(login,{background:true}),remoteCommand(bootstrap,login.cloudcliUser||undefined,payload.managed===true)],{env,windowsHide:true,stdio:['pipe','pipe','pipe']},{login,spawnProcess,knownHostsFile,input:JSON.stringify(payload)+'\n'});
    let stderr='';
    this.child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-16384);});
    this.child.stdout.on('data',chunk=>this.emit('message',chunk,true));
    this.child.stdin.on('error',()=>{});
    this.child.on('error',()=>this.emit('error',Object.assign(Error('无法启动 SSH 客户端'),{code:'SSH_START'})));
    this.child.on('close',()=>{
      if(this.readyState===3)return;
      this.readyState=3;const code=sshExitCode(stderr);
      this.emit('error',Object.assign(Error(code==='SSH_AUTH'?'SSH 认证失败，请检查密码或密钥':code==='SSH_HOST_KEY'?HOST_KEY_RECOVERY_ERROR:code==='SSH_SETUP'?'云端 MCP 配置失败，请检查 Python 3.9 和账户配置权限':'SSH 连接中断'),{code}));
      this.emit('close',1006,'ssh closed');
    });
  }
  send(text) {
    const message=JSON.parse(text);
    if(message.t==='kill'){this.close();return;}
    if(message.t!=='i'||typeof message.d!=='string'||this.readyState!==1)throw Error('SSH pipe unavailable');
    this.child.stdin.write(message.d);this.bufferedAmount=this.child.stdin.writableLength;
  }
  close(){if(this.readyState===3)return;this.readyState=3;this.child.stdin.end();this.child.kill();queueMicrotask(()=>this.emit('close',1000,'closed'));}
  terminate(){this.close();}
}

export async function startSshMcp({key,legacyMachine,login,ssh,env,forward,catalog,changes,device=null,signal,status=()=>{},transport,policy,retryDelay, heartbeatMs=5000, silenceMs=45000, welcomeTimeoutMs=30000}) {
  const recovery=new RequestRecovery({limit:16384});
  let active=null,attempt=0,closed=false;
  const close=()=>{
    if(closed)return;closed=true;
    if(active?.readyState===1)active.shutdown().catch(()=>active?.terminate());
    else active?.terminate();
  };
  signal.addEventListener('abort',close,{once:true});
  try {
    while(!signal.aborted&&!closed) {
      status('connecting','正在通过 SSH 配置 Claude Code 的本机工具');
      const pipe=transport ? transport() : new SshPipe({ssh,login,env,payload:bootstrapPayload(key,catalog,process.platform,policy)});
      const link=active=new TerminalLink(null,{transport:pipe,startupTimeout:180000,relayErrorCode:'SSH_SETUP'});
      const failure=await new Promise(resolve=>{
        let error,pending=0,lastPong=Date.now(),heartbeat,welcomeTimer,unsubscribe;
        // Questions local tools ask during a call, waiting for the cloud user's answer.
        const questions=new Map();
        const finish=()=>{clearTimeout(welcomeTimer);clearInterval(heartbeat);unsubscribe?.();for(const waiting of questions.values())waiting.reject(Error('Connection closed'));questions.clear();resolve(error);};
        link.on('error',e=>{error=e;});
        link.once('close',code=>{if(code===4002)error=Object.assign(Error('SSH connection replaced'),{code:'SSH_REPLACED'});finish();});
        link.once('open',()=>{
          welcomeTimer=setTimeout(()=>link.fail(Object.assign(Error('云端 MCP 握手超时，正在重新连接'),{code:'SSH_HANDSHAKE_TIMEOUT'})),welcomeTimeoutMs);
          link.send(JSON.stringify({t:'hello',machine:key,...(legacyMachine?{legacyMachine}:{}),name:os.hostname(),version:'ssh-1',recovery:{protocol:1,epoch:recovery.epoch}}));
        });
        link.on('pong',()=>{lastPong=Date.now();});
        link.on('message',async data=>{
          let message;try{message=JSON.parse(data);}catch{return;}
          if(message.t==='welcome') {
            clearTimeout(welcomeTimer);
            attempt=0;lastPong=Date.now();status('ready','本机 MCP 已就绪；进入终端后输入 claude 即可使用');
            // The relay passes catalog changes on to the cloud connector, which refreshes its list.
            if(changes){let last=null;const announce=()=>{try{const revision=changes.revision(device||'');if(revision!==last&&link.readyState===1){last=revision;link.send(JSON.stringify({t:'catalog',revision}));}}catch{}};announce();unsubscribe=changes.on('changed',announce);}
            heartbeat=setInterval(()=>{if(Date.now()-lastPong>silenceMs){link.terminate();return;}try{link.ping();}catch{link.terminate();}},heartbeatMs);
            return;
          }
          if(message.t==='answer'&&typeof message.id==='string'){const waiting=questions.get(message.id);if(waiting){questions.delete(message.id);message.error?waiting.reject(Error(String(message.error))):waiting.resolve(message.result);}return;}
          if(message.t!=='req'||typeof message.id!=='string')return;
          if(pending>=16){link.send(JSON.stringify({t:'res',id:message.id,error:'Too many requests'}));return;}
          pending++;
          try {
            const ask=(params,method='elicitation/create')=>new Promise((resolve,reject)=>{
              const id=randomBytes(16).toString('hex'),timer=setTimeout(()=>{questions.delete(id);reject(Error('No answer within 10 minutes'));},610000);
              questions.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:e=>{clearTimeout(timer);reject(e);}});
              try{link.send(JSON.stringify({t:'ask',id,parent:message.id,msg:{method,params}}));}catch(e){questions.delete(id);clearTimeout(timer);reject(e);}
            });
            const call=msg=>forward(msg,{device:device||'',ask});
            const reply=message.recovery?.protocol===1
              ? {...await recovery.handle(message.recovery.requestId,message.msg,message.recovery.action,call),id:message.id}
              : {t:'res',id:message.id,msg:await call(message.msg)};
            if(link.readyState===1)link.send(JSON.stringify(reply));
          } catch {if(link.readyState===1)link.send(JSON.stringify({t:'res',id:message.id,error:'本机工具调用失败，请检查操作状态'}));}
          finally{pending--;}
        });
      });
      active=null;
      if(signal.aborted||closed)break;
      if(['SSH_AUTH','SSH_HOST_KEY','SSH_SETUP','SSH_START','SSH_REPLACED'].includes(failure?.code)) {
        status('failed',{SSH_AUTH:'SSH 认证失败，请检查密码或密钥',SSH_HOST_KEY:HOST_KEY_RECOVERY_ERROR,SSH_SETUP:'云端 MCP 配置失败，请检查 Python 3.9 和账户配置权限',SSH_START:'无法启动 SSH 客户端',SSH_REPLACED:'云端 MCP 已被其他连接接管，已暂停自动重连'}[failure.code]);return;
      }
      const wait=retryDelay??[1000,3000,5000,10000,20000][Math.min(attempt++,4)];
      status('recovering','SSH 暂时中断，正在恢复；未确认的操作不会重复执行');
      await delay(wait,undefined,{signal}).catch(()=>{});
    }
  } finally {close();signal.removeEventListener('abort',close);}
}
