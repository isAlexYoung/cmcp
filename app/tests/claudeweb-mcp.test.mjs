import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {WebSocketServer} from 'ws';
import {startClaudewebMcp,startPairedClaudewebMcp} from '../claudeweb-mcp.mjs';
import {discoverCloudcli} from '../cloudcli.mjs';
import {managedTargetFactory} from '../managed-target.mjs';
import {configureClaudewebTargets} from '../connection-policy.mjs';

const until=async(predicate, attempts=200)=>{for(let i=0;i<attempts;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('Bridge did not settle');};
async function fixture(t,{refuse=false,pairing=null}={}){
  const calls=[],sockets=new Set(),bootstraps=[];let bootstrap=null,hello=null;
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;
    calls.push({path:req.url,body:raw,authorization:req.headers.authorization});
    res.setHeader('content-type','application/json');
    if(refuse&&req.url==='/api/auth/cmcp/code'){res.statusCode=401;return res.end(JSON.stringify({error:{code:'AUTH_INVALID_PASSWORD'}}));}
    if(pairing&&req.url==='/api/auth/cmcp/paired-status'){
      assert.equal(req.headers.authorization,'CMCP '+pairing.secret);
      if(pairing.unreachable){res.statusCode=502;return res.end('{}');}
      return res.end(JSON.stringify({paired:pairing.paired!==false,allowed:pairing.allowed,label:pairing.label}));
    }
    const values={'/api/auth/cmcp':{protocol:'claudeweb-cmcp',version:1,capabilities:{webMcp:1,...(pairing?{deviceMcp:1}:{})}},'/api/auth/cmcp/code':{code:'one-use-code'},'/api/auth/cmcp/redeem':{token:'private-session'},'/api/auth/cmcp/session-code':{code:'browser-code'},'/api/auth/logout':{success:true}};
    res.end(JSON.stringify(values[req.url]||{}));
  });
  const wss=new WebSocketServer({server,verifyClient:(_info,done)=>{
    if(pairing?.unreachable)done(false,503);
    else done(true);
  }});
  wss.on('connection',(socket,request)=>{
    sockets.add(socket);
    if(pairing){
      assert.equal(pairing.allowed,true);
      assert.match(request.url,/^\/cmcp-ws\?paired=1&route=(web|ssh)$/);
      assert.equal(request.headers.authorization,'CMCP '+pairing.secret);
    }else{
      assert.equal(request.url,'/cmcp-ws');
      assert.equal(request.headers.authorization,'Bearer private-session');
    }
    const frame=message=>socket.send(Buffer.from('CPCMCP1:'+Buffer.from(JSON.stringify(message)).toString('base64')+'\n'),{binary:true});
    let pending='';
    socket.on('message',raw=>{
      const message=JSON.parse(raw);
      if(message.t==='bootstrap'){bootstrap=message.data;bootstraps.push(message.data);frame({t:'ready'});return;}
      if(message.t==='kill'){socket.close();return;}
      const packet=JSON.parse(message.d.trim().slice('CPCMCP1:'.length));
      if(packet.t==='ping'){frame({t:'pong',nonce:packet.nonce});return;}
      pending+=packet.data;frame({t:'ack',id:packet.id,n:packet.n});
      if(packet.end){const value=JSON.parse(Buffer.from(pending,'base64'));pending='';if(value.t==='hello'){hello=value;frame({t:'welcome'});}}
    });
    socket.on('close',()=>sockets.delete(socket));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{for(const socket of sockets)socket.terminate();wss.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  return {url:'http://127.0.0.1:'+server.address().port,calls,bootstraps,sockets,get bootstrap(){return bootstrap;},get hello(){return hello;}};
}
const catalog={list:()=>({tools:[],instructions:'PC tools'}),revision:()=>1,on:()=>()=>{}};

test('standalone discovery opts into the web MCP bridge without changing its login protocol',async t=>{
  const cloud=await fixture(t);
  assert.deepEqual(await discoverCloudcli(cloud.url),{origin:cloud.url,kind:'claudeweb',webMcp:true});
});

test('URL bridge authenticates, registers the platform connector, reuses browser session and signs itself out',async t=>{
  const cloud=await fixture(t),controller=new AbortController(),states=[];
  const bridge=startClaudewebMcp({url:cloud.url,passwordFor:async()=>'saved-password',machine:'fixture',policy:{key:'fixture-device'},catalog,forward:async()=>({}),signal:controller.signal,status:(state,message)=>states.push([state,message])});
  t.after(()=>bridge.stop());
  assert.equal(await bridge.browserCode(),'browser-code');
  await until(()=>states.some(([state])=>state==='connected'));
  assert.match(cloud.bootstrap.name,/^(windows|linux|mac)-pc-files$/);
  assert.match(cloud.bootstrap.connector,/def apply_install/);assert.match(cloud.bootstrap.relay,/class Relay/);
  assert.equal(cloud.hello.machine,'fixture-device');
  assert.equal(cloud.hello.legacyMachine,'fixture');
  assert.deepEqual(JSON.parse(cloud.calls.find(call=>call.path==='/api/auth/cmcp/redeem').body),{code:'one-use-code',mode:'join'});
  assert.equal(cloud.calls.find(call=>call.path==='/api/auth/cmcp/session-code').authorization,'Bearer private-session');
  assert.ok(states.every(([,message])=>!message.includes('SSH')));
  await bridge.stop();
  assert.equal(cloud.calls.at(-1).path,'/api/auth/logout');assert.equal(cloud.calls.at(-1).authorization,'Bearer private-session');
});

test('a refused password never opens a relay or claims that PC tools are connected',async t=>{
  const cloud=await fixture(t,{refuse:true}),controller=new AbortController(),states=[];
  const bridge=startClaudewebMcp({url:cloud.url,passwordFor:async()=>'wrong',machine:'fixture',catalog,forward:async()=>({}),signal:controller.signal,status:state=>states.push(state)});
  t.after(()=>bridge.stop());
  assert.equal(await bridge.browserCode(),null);
  await until(()=>states.includes('config-error'));
  assert.equal(cloud.bootstrap,null);assert.ok(!states.includes('connected'));assert.equal(cloud.calls.length,1);
});

test('stopping while a saved credential is unavailable does not hang or submit it later',async t=>{
  const cloud=await fixture(t),controller=new AbortController();let release;
  const bridge=startClaudewebMcp({url:cloud.url,passwordFor:()=>new Promise(resolve=>{release=resolve;}),machine:'fixture',catalog,forward:async()=>({}),signal:controller.signal,status(){}});
  await bridge.stop();release('late-password');
  assert.equal(await bridge.browserCode(),null);assert.equal(cloud.calls.length,0);
});

test('ClaudeWeb reports a lost SSH web tunnel while its independent MCP channel stays ready',async t=>{
  let pageStatus=200,tunnelIssue=null,toolStatus;
  const server=http.createServer((req,res)=>{
    if(req.url==='/')res.writeHead(pageStatus).end();
    else res.writeHead(200).end(JSON.stringify({protocol:'claudeweb-cmcp',version:1,capabilities:{webMcp:1}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const url='http://127.0.0.1:'+server.address().port;
  const [route]=configureClaudewebTargets(os.tmpdir(),[{
    name:'tunnel:cloudcli:device',url,authMode:'cloudcli',tunnel:{id:'device',app:'cloudcli'},
  }],()=>({}));
  const controller=new AbortController(),states=new Map();
  const status={set:(name,state,message)=>states.set(name,{state,message})};
  t.after(()=>controller.abort());
  const record=await managedTargetFactory({
    proxyFor:async()=>'',machine:'local',catalog:{list:()=>({tools:[]})},log(){},passwordFor(){},selfHostedProbeMs:20,
    openTunnel:async()=>({cloudcli:url,close:async()=>{},getIssue:()=>tunnelIssue}),
    sshOptions:()=>({login:{}}),
    startSshBridge:({status})=>{toolStatus=status;status('ready');},
  })(route,{signal:controller.signal,current:()=>!controller.signal.aborted,status});
  t.after(()=>record.stop());
  const current=()=>states.get(route.name);
  await until(()=>current()?.state==='connected');
  pageStatus=502;
  await until(()=>current().state==='recovering');
  assert.equal(current().message,'SSH MCP：已连接 · 网页 SSH 隧道不可用');
  tunnelIssue={state:'error'};
  await until(()=>current().state==='error');
  assert.match(current().message,/网页 SSH 隧道不可用/);
  tunnelIssue=null;pageStatus=200;
  await until(()=>current().state==='connected');
  assert.equal(current().message,'SSH MCP：已连接');
  toolStatus('recovering');
  assert.equal(current().state,'recovering');
  assert.equal(current().message,'SSH MCP：正在恢复');
});


test('paired connections share one device identity across web and SSH and only start relays once authorized',async t=>{
  const id='a'.repeat(16),secret='b'.repeat(64),pairing={secret,paired:false,allowed:false,label:'windows-web-家用'};
  const cloud=await fixture(t,{pairing}),controller=new AbortController(),states=[];
  const bridge=startPairedClaudewebMcp({id,secret,catalog,forward:async()=>({}),
    routes:[{route:'web',url:cloud.url},{route:'ssh',url:cloud.url}],signal:controller.signal,
    status:(state,message)=>states.push([state,message])});
  t.after(()=>bridge.stop());
  assert.equal((await discoverCloudcli(cloud.url)).deviceMcp,true);
  await until(()=>states.some(([state])=>state==='waiting-pairing'));
  assert.equal(cloud.bootstraps.length,0);
  pairing.paired=true;
  await until(()=>states.some(([state])=>state==='waiting-authorization'),700);
  assert.equal(cloud.bootstraps.length,0);
  assert.ok(bridge.launchClaim.endsWith(createHash('sha256').update(secret).digest('hex')));
  assert.ok(!bridge.launchClaim.includes(secret));
  pairing.allowed=true;
  await until(()=>cloud.bootstraps.length===2&&states.some(([state])=>state==='connected'),700);
  assert.deepEqual(cloud.bootstraps.map(value=>value.name).sort(),['cmcp-ssh-'+id,'cmcp-web-'+id]);
  assert.ok(cloud.bootstraps.every(value=>value.connector.includes('cmcp-pc-'+id)));
  pairing.allowed=false;
  await until(()=>cloud.sockets.size===0&&states.at(-1)[0]==='waiting-authorization',700);
  assert.ok(states.some(([,message])=>message.includes('windows-web-家用')));
});

test('a capable standalone server negotiates the paired transport over the forwarded port and skips legacy SSH',async t=>{
  const cloud=await fixture(t,{pairing:{secret:'b'.repeat(64),allowed:false}});
  const received=[];
  const factory=managedTargetFactory({
    machine:'pair-fixture',catalog,proxyFor:async()=>'',openTunnel:async()=>({cloudcli:cloud.url,getIssue:()=>null,close:async()=>{}}),
    passwordFor:async()=>{assert.fail('manual login never reads a saved password');},
    sshOptions:()=>({}),
    startSshBridge:()=>{assert.fail('paired standalone must not start an untracked SSH worker');},
    startPairedBridge:options=>{
      received.push(options);
      return {stop:async()=>{},session:()=>null,launchClaim:'windows.ssh.'+'a'.repeat(16)+'.'+'b'.repeat(64)};
    },
  });
  const [target]=configureClaudewebTargets(os.tmpdir(),[{
    name:'tunnel:cloudcli:device',authMode:'cloudcli',tunnel:{id:'device',app:'cloudcli'},
  }],()=>({}));
  const controller=new AbortController();
  const record=await factory(target,{signal:controller.signal,current:()=>true,status:{set(){}}});
  t.after(()=>record.stop());
  assert.equal(received.length,1);
  assert.equal(received[0].routes[0].route,'ssh');
  assert.equal(received[0].routes[0].url,cloud.url);
  const launcher=new URL(record.gateway.launchUrl);
  const page=await fetch(launcher.origin+'/__mcp/open');
  assert.equal(page.headers.get('referrer-policy'),'origin');
  const opened=await fetch(launcher.origin+'/__mcp/direct',{method:'POST',headers:{origin:launcher.origin,
    'content-type':'application/json'},body:JSON.stringify({token:launcher.hash.slice(1)})});
  assert.equal((await opened.json()).url,cloud.url+'/#cmcp-pair=windows.ssh.'+'a'.repeat(16)+'.'+'b'.repeat(64));
});

test('a paired target reloads its proof and recovers after a proxy outage without a browser or saved password',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cmcp-pair-'));
  const pairing={allowed:true};
  const cloud=await fixture(t,{pairing});
  const states=[];
  const status={set:(_name,state)=>states.push(state)};
  const configured={name:'cloudcli:fixture-device',authMode:'cloudcli',url:cloud.url,autoLogin:false};
  const [target]=configureClaudewebTargets(directory,[configured],()=>null);
  const controller=new AbortController();
  t.after(()=>{controller.abort();fs.rmSync(directory,{recursive:true,force:true});});
  let passwordReads=0;
  const newProcess=()=>managedTargetFactory({stateDir:directory,machine:'pair-fixture',catalog,
    proxyFor:async()=>'',forward:async()=>({}),
    passwordFor:async()=>{passwordReads++;return '';},
    startPairedBridge:options=>{
      pairing.secret??=options.secret;
      assert.equal(options.secret,pairing.secret);
      return startPairedClaudewebMcp(options);
    },
  });
  const options={signal:controller.signal,current:()=>true,status};
  const first=await newProcess()(target,options);
  await until(()=>states.at(-1)==='connected');
  await first.stop();

  pairing.unreachable=true;
  states.length=0;
  const polls=()=>cloud.calls.filter(({path})=>path==='/api/auth/cmcp/paired-status').length;
  const initialPolls=polls();
  const second=await newProcess()(target,options);
  try{
    await until(()=>polls()>initialPolls&&states.at(-1)==='connecting');
    assert.equal(cloud.bootstraps.length,1);
    pairing.unreachable=false;
    await until(()=>states.at(-1)==='connected'&&cloud.bootstraps.length===2,800);
    assert.equal(passwordReads,0);
    assert.ok(!cloud.calls.some(({path})=>path==='/api/auth/cmcp/code'||path==='/api/auth/cmcp/redeem'));
  }finally{await second.stop();}
});
