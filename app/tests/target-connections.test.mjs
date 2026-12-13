import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocketServer} from 'ws';
import {createTargetConnections, readTargetControls} from '../target-connections.mjs';
import {managedTargetFactory} from '../managed-target.mjs';
import {requestBuffered} from '../desktop-auth.mjs';
import {Cloud} from '../cloud-connector.mjs';
import {configureClaudewebTargets} from '../connection-policy.mjs';

async function until(check, timeout=10000) {
  const end=Date.now()+timeout;
  while (!check()) { if (Date.now()>end) throw Error('condition timeout'); await delay(15); }
}
function board() { return {data:new Map(), set(name,state,message,revision) { this.data.set(name,{state,message,revision}); }}; }
function controls(...names) { return new Map(names.map(name=>[name,{name,enabled:true,revision:name+'-1'}])); }

test('a device defaults to one route and a switched route waits for the previous lease to close',async t=>{
  const direct={name:'cloudcli:device',url:'https://example.test',authMode:'cloudcli'};
  const ssh={name:'tunnel:cloudcli:device',url:'http://127.0.0.1:3001',authMode:'cloudcli',tunnel:{id:'device',app:'cloudcli'}};
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cmcp-policy-'));
  t.after(()=>fs.rmdirSync(directory));
  const targets=configureClaudewebTargets(directory,[direct,ssh],()=>({sshAutoStart:true}));
  assert.deepEqual(targets.map(x=>[x.policy.primary,x.policy.dual]),[['url',false],['ssh',false]]);
  const dual=configureClaudewebTargets(directory,[direct,ssh],()=>({dualConnection:true}));
  assert.deepEqual(dual.map(x=>x.policy.dual),[true,true]);
  assert.equal(dual[0].policy.name,dual[1].policy.name);
  let records=controls(direct.name,ssh.name),release;
  const stopped=new Promise(resolve=>{release=resolve;});
  const starts=[];
  const c=createTargetConnections({readTargets:()=>dual,readControls:()=>records,status:board(),interval:10,
    create:async target=>{starts.push(target.name);return {stop:()=>target.name===direct.name?stopped:null};}});
  t.after(async()=>{release();await c.close();});
  await until(()=>starts.length===1);
  assert.deepEqual(starts,[direct.name]);
  records=controls(ssh.name);
  c.tick();
  await delay(35);
  assert.deepEqual(starts,[direct.name]);
  release();
  await until(()=>starts.length===2);
  assert.deepEqual(starts,[direct.name,ssh.name]);
});

test('ClaudeWeb starts only its selected route by default and stops both routes in dual mode',async t=>{
  const server=http.createServer((_req,res)=>{
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({protocol:'claudeweb-cmcp',version:1,capabilities:{webMcp:1}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const url='http://127.0.0.1:'+server.address().port;
  const direct={name:'cloudcli:device',url,authMode:'cloudcli'};
  const tunnel={...direct,name:'tunnel:cloudcli:device',tunnel:{id:'device',app:'cloudcli'}};
  const calls=[],ended=[];
  let proxyDown=false,tunnelDown=false;
  const factory=managedTargetFactory({
    proxyFor:async()=>{if(proxyDown)throw Error('Proxy unavailable');return '';}, machine:'local',catalog:{list:()=>({tools:[]})},log(){},passwordFor(){},
    openTunnel:async()=>{if(tunnelDown)throw Error('SSH down');return {cloudcli:url,close:async()=>{},getIssue:()=>null};},
    sshOptions:()=>({login:{}}),
    startSshBridge:({signal,status})=>new Promise(resolve=>{
      calls.push('ssh');status(tunnelDown?'failed':'ready');
      signal.addEventListener('abort',()=>{ended.push('ssh');resolve();},{once:true});
    }),
    startWebBridge:({status})=>{
      calls.push('url');status(tunnelDown?'connected':'config-error');
      return {stop:async()=>{ended.push('url');}};
    },
  });
  for (const [entry,dual,expected,brokenProxy,brokenTunnel] of [[direct,false,['url']],[tunnel,false,['ssh']],[direct,true,['ssh','url']],[tunnel,true,['ssh','url']],
    [direct,true,['ssh'],true],[tunnel,true,['ssh'],true],[tunnel,true,['ssh','url'],false,true]]) {
    calls.length=0;ended.length=0;
    const [route]=configureClaudewebTargets(os.tmpdir(),entry===direct?[entry]:[entry,direct],()=>({dualConnection:dual}));
    proxyDown=Boolean(brokenProxy);
    tunnelDown=Boolean(brokenTunnel);
    const controller=new AbortController(),status=board();
    const value=await factory(route,{signal:controller.signal,current:()=>!controller.signal.aborted,status});
    await until(()=>calls.length===expected.length);
    assert.deepEqual([...calls].sort(),expected);
    if(expected.includes('ssh')) assert.equal(status.data.get(route.name).state,brokenProxy&&entry===direct?'recovering':'connected');
    controller.abort();
    await value.stop();
    assert.deepEqual([...ended].sort(),expected);
  }
});

test('proxy changes reconnect enabled web targets while preserving SSH tunnels and disabled targets',async t=>{
  let network='auto';const starts=[],stops=[];
  const targets=[{name:'web',url:'https://web.test'},{name:'tunnel',url:'http://127.0.0.1:1',tunnel:{id:'ssh'}},{name:'off',url:'https://off.test'}];
  const c=createTargetConnections({readTargets:()=>targets,readControls:()=>controls('web','tunnel'),readNetworkRevision:()=>network,status:board(),interval:10,
    create:async target=>{starts.push(target.name);return {stop:()=>stops.push(target.name)};}});
  t.after(()=>c.close());await until(()=>starts.length===2);
  network='manual:127.0.0.1:7897';c.tick();await until(()=>starts.length===3);
  assert.deepEqual(stops,['web']);assert.equal(starts.filter(n=>n==='tunnel').length,1);assert.equal(starts.includes('off'),false);
});
async function desktop(t) {
  const state={pong:true,session:'',logins:0,upgrades:0,sockets:[],requests:0,setups:0};
  const server=http.createServer(async(req,res)=>{
    state.requests++;
    if(state.standalone&&req.url==='/api/auth/cmcp'){
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({protocol:'claudeweb-cmcp',version:1}));
    }
    const chunks=[]; for await (const c of req) chunks.push(c);
    res.setHeader('content-type','application/json');
    if (req.url==='/api/auth/login') {
      state.logins++; state.session=randomBytes(24).toString('hex');
      res.setHeader('set-cookie','wd_session=test-only; Path=/; HttpOnly; Secure; SameSite=Strict');
      return res.end(JSON.stringify({sessionId:state.session}));
    }
    if (req.url==='/api/auth/session') {
      const ok=state.session && req.headers['x-desktop-session']===state.session && req.headers.cookie==='wd_session=test-only';
      res.writeHead(ok?200:401);return res.end(JSON.stringify(ok?{ok:true}:{error:'其他设备已登录'}));
    }
    if (req.url.startsWith('/api/sys/info')) return res.end('{"home":"/home/fixture"}');
    if (req.url.startsWith('/api/sys/fs')) return res.end('{"entries":[]}');
    res.end('{"ok":true}');
  });
  const wss=new WebSocketServer({noServer:true,autoPong:false});
  server.on('upgrade',(req,socket,head)=>{
    const u=new URL(req.url,'http://fixture');
    if (u.searchParams.get('access')!==state.session || req.headers.cookie!=='wd_session=test-only') return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>{
      if (u.pathname==='/api/term/ws') {
        state.setups++;
        ws.send(Buffer.from('Connected: 99 Windows tools\nConfig changed: 0\n'));
        ws.send(JSON.stringify({t:'exit',code:0})); return;
      }
      state.upgrades++; state.sockets.push(ws);
      ws.on('ping',data=>{if(state.pong)ws.pong(data);});
      ws.on('message',raw=>{
        const m=JSON.parse(raw);
        if (m.t==='hello') ws.send(JSON.stringify({t:'welcome'}));
        else if (m.t==='res') state.reply=m;
      });
    });
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{for(const ws of wss.clients) ws.terminate(); await new Promise(r=>wss.close(r)); server.closeAllConnections(); await new Promise(r=>server.close(r));});
  return {url:`http://127.0.0.1:${server.address().port}`, state};
}
async function signIn(gateway) {
  const origin=gateway.localOrigin || new URL(gateway.launchUrl).origin;
  const claim=await requestBuffered(origin+'/__mcp/claim',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({token:new URL(gateway.launchUrl).hash.slice(1)})});
  assert.equal(claim.status,204);
  const cookie=claim.headers['set-cookie'][0].split(';')[0];
  const login=await requestBuffered(origin+'/api/auth/login',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:'{"password":"test-only"}'});
  assert.equal(login.status,200);
}

test('two independent shared desktops: start/stop/restart A preserves B socket, session, gateway and MCP traffic', {timeout:18000}, async t=>{
  const a=await desktop(t), b=await desktop(t), status=board();
  let desired=controls('A');
  const targets=[{name:'A',url:a.url,authMode:'shared-browser'},{name:'B',url:b.url,authMode:'shared-browser'}];
  const manager=createTargetConnections({readTargets:()=>targets,readControls:()=>desired,status,interval:20,
    create:managedTargetFactory({proxyFor:async()=>'',machine:'fixture',version:'test',
      forward:async msg=>({id:msg.id,result:'local-tool-ok'}),askPassword:()=>assert.fail('no password prompt'),passwordFor:()=>assert.fail('no saved password'),notify:()=>{},log:()=>{}})});
  t.after(()=>manager.close());
  await until(()=>manager.values().length===1);
  assert.equal(b.state.requests,0); assert.equal(b.state.upgrades,0);
  await signIn(manager.values()[0].gateway);
  await until(()=>status.data.get('A')?.state==='connected' && a.state.setups===1);
  const firstA=a.state.sockets[0];
  desired.set('B',{name:'B',enabled:true,revision:'B-1'});
  await until(()=>manager.values().length===2);
  const bGate=manager.values().find(x=>x.name==='B').gateway;
  await signIn(bGate);
  await until(()=>status.data.get('B')?.state==='connected' && b.state.setups===1);
  const socketB=b.state.sockets[0], sessionB=bGate.getSessionId(), launchB=bGate.launchUrl;
  assert.equal(a.state.sockets[0],firstA); assert.equal(a.state.upgrades,1); assert.equal(a.state.logins,1);
  desired.set('A',{name:'A',enabled:false,revision:'A-stop'});
  await until(()=>firstA.readyState===3 && manager.values().length===1);
  assert.equal(status.data.get('A').state,'stopped');
  assert.equal(bGate.getSessionId(),sessionB); assert.equal(bGate.launchUrl,launchB);
  assert.equal(socketB.readyState,1); assert.equal(b.state.logins,1); assert.equal(b.state.upgrades,1);
  socketB.send(JSON.stringify({t:'req',id:'after-stop-A',msg:{id:7,method:'tools/list'}}));
  await until(()=>b.state.reply?.id==='after-stop-A'); assert.equal(b.state.reply.msg.result,'local-tool-ok');
  desired.set('A',{name:'A',enabled:true,revision:'A-2'});
  await until(()=>manager.values().length===2);
  const secondGate=manager.values().find(x=>x.name==='A').gateway;
  await signIn(secondGate);
  await until(()=>a.state.upgrades===2 && status.data.get('A')?.state==='connected');
  assert.equal(b.state.upgrades,1); assert.equal(b.state.logins,1); assert.equal(socketB.readyState,1);
  desired.set('B',{name:'B',enabled:false,revision:'B-stop'});
  await until(()=>socketB.readyState===3);
  assert.equal(a.state.sockets[1].readyState,1);
});

test('slow A creation does not block B or allow stopped A to resurrect; one pending slot per target', {timeout:5000}, async t=>{
  let release, callsA=0, stopsA=0;
  const held=new Promise(r=>release=r), status=board(); let desired=controls('A','B');
  const manager=createTargetConnections({readTargets:()=>[{name:'A',url:'https://a.invalid'},{name:'B',url:'https://b.invalid'}],readControls:()=>desired,status,interval:10,
    create:async(t,ctx)=>{if(t.name==='A'){callsA++;await held;ctx.status.set('A','connected');}return {name:t.name,stop:()=>{if(t.name==='A')stopsA++;}};}});
  t.after(()=>manager.close());
  await until(()=>manager.values().some(v=>v.name==='B'));
  desired=controls('B'); await delay(50);
  for(let i=0;i<8;i++){desired.set('A',{name:'A',enabled:true,revision:String(i)});manager.tick();desired.delete('A');manager.tick();}
  assert.equal(callsA,1);
  release(); await until(()=>stopsA===1);
  assert.notEqual(status.data.get('A')?.state,'connected');
  assert.deepEqual(manager.values().map(v=>v.name),['B']);
});

test('corrupt/oversized/duplicate controls fail closed; restart only recreates explicitly enabled targets', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mcp-controls-')),file=path.join(dir,'controls.json');
  t.after(()=>{fs.rmSync(file,{force:true});fs.rmdirSync(dir);});
  assert.equal(readTargetControls(file).size,0);
  for(const body of ['{','{"schema":1,"targets":{}}',JSON.stringify({schema:1,targets:Array(101).fill({name:'A',enabled:true,revision:'x'})}),' '.repeat(262145),JSON.stringify({schema:1,targets:[{name:'A',enabled:true,revision:'1'},{name:'A',enabled:true,revision:'2'}]})]){
    fs.writeFileSync(file,body);assert.equal(readTargetControls(file).size,0);
  }
  fs.writeFileSync(file,JSON.stringify({schema:1,targets:[{name:'A',enabled:false,revision:'1'},{name:'B',enabled:true,revision:'2'}]}));
  for(let i=0;i<2;i++){
    const manager=createTargetConnections({readTargets:()=>[{name:'A',url:'https://a.invalid'},{name:'B',url:'https://b.invalid'},{name:'new',url:'https://new.invalid'}],readControls:()=>readTargetControls(file),status:board(),create:async t=>({name:t.name,stop(){}})});
    await until(()=>manager.values().length===1);assert.equal(manager.values()[0].name,'B');await manager.close();
  }
});

test('stopping during cloud setup aborts only its HTTP request and setup WebSocket', {timeout:5000}, async t=>{
  let pending=0;
  const server=http.createServer((req,res)=>{pending++;req.on('close',()=>pending--);});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const wss=new WebSocketServer({server});let socket;
  wss.on('connection',ws=>{socket=ws;});
  t.after(async()=>{for(const ws of wss.clients)ws.terminate();await new Promise(r=>wss.close(r));server.closeAllConnections();await new Promise(r=>server.close(r));});
  const url=`http://127.0.0.1:${server.address().port}`;
  const control=new AbortController(),cloud=new Cloud(url,'wd_session=test-only',undefined,control.signal);
  const httpCall=cloud.api('/api/sys/info');const rejection=assert.rejects(httpCall);
  await until(()=>pending===1);control.abort();await rejection;await until(()=>pending===0);
  const second=new AbortController(),cmd=new Cloud(url,'wd_session=test-only',undefined,second.signal).command('fixture-only','/home/fixture');
  const commandRejected=assert.rejects(cmd);
  await until(()=>socket?.readyState===1);second.abort();await commandRejected;await until(()=>socket.readyState===3);
});

for (const phase of ['protocol probe','legacy login']) {
  test(`stop A aborts a pending ${phase} without affecting B`, {timeout:5000}, async t=>{
    let pending=0;
    const server=http.createServer((req,res)=>{
      req.resume();
      if (phase==='protocol probe' || req.url==='/api/auth/login') {
        pending++;res.once('close',()=>pending--);return;
      }
      res.writeHead(404);res.end();
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
    let desired=controls('A','B');
    const factory=managedTargetFactory({proxyFor:async()=>'',machine:'test',version:'test',forward:async()=>null,passwordFor:async()=>'test-only',askPassword:()=>assert.fail('stopped login cannot prompt'),notify:()=>{},log:()=>{}});
    let bStops=0;
    const manager=createTargetConnections({readTargets:()=>[{name:'A',url:`http://127.0.0.1:${server.address().port}`},{name:'B',url:'https://b.invalid'}],readControls:()=>desired,status:board(),interval:10,
      create:(target,context)=>target.name==='A'?factory(target,context):Promise.resolve({name:'B',stop(){bStops++;}})});
    t.after(()=>manager.close());
    await until(()=>pending===1 && manager.values().some(x=>x.name==='B'));
    const b=manager.values().find(x=>x.name==='B');
    desired=controls('B');manager.tick();
    await until(()=>pending===0);
    assert.equal(bStops,0);assert.equal(manager.values().find(x=>x.name==='B'),b);
    assert.ok(!manager.values().some(x=>x.name==='A'));
  });
}

test('real server process honors target switches without changing backend PID or the other ClaudeWeb device', {timeout:40000}, async t=>{
  const a=await desktop(t),b=await desktop(t);
  for(const fixture of [a,b])fixture.state.standalone=true;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mcp-multi-server-')),state=path.join(dir,'ClaudeLocalMcp');fs.mkdirSync(state);
  const write=async(name,data)=>{
    const file=path.join(state,name);fs.writeFileSync(file+'.tmp',JSON.stringify(data));
    for(let attempt=0;;attempt++){
      try{fs.renameSync(file+'.tmp',file);return;}
      catch(error){if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt===19)throw error;await delay(25);}
    }
  };
  await write('config.json',{token:randomBytes(32).toString('hex'),roots:[dir]});
  await write('cloudpc-targets.json',[{name:'A',url:a.url,authMode:'shared-browser'},{name:'B',url:b.url,authMode:'shared-browser'}]);
  await write('cloudcli-logins.json',{schema:1,logins:[{name:'A',url:a.url,autoLogin:false},{name:'B',url:b.url,autoLogin:false}]});
  const enable=(aa,bb)=>write('target-controls.json',{schema:1,targets:[{name:'cloudcli:A',enabled:aa,revision:aa?'A-on':'A-off'},{name:'cloudcli:B',enabled:bb,revision:'B-on'}]});
  await enable(true,false);
  const env={...process.env,LOCALAPPDATA:dir,CMCP_STATE_DIR:state};for(const name of ['HTTPS_PROXY','https_proxy','ALL_PROXY','all_proxy']) delete env[name];
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{env,windowsHide:true,stdio:['ignore','ignore','pipe']});
  let error='';child.stderr.on('data',c=>error+=c.toString().slice(0,2000));
  const read=name=>{try{return JSON.parse(fs.readFileSync(path.join(state,name)));}catch{return null;}};
  t.after(async()=>{
    fs.writeFileSync(path.join(state,'stopped.flag'),'test shutdown');
    if(child.exitCode===null)await Promise.race([once(child,'exit'),delay(7000)]);
    if(child.exitCode===null){child.kill();await once(child,'exit');}
    // This entire freshly-created directory belongs to this test, not user state.
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(dir,{recursive:true,force:true});
  });
  await until(()=>read('browser-entries.json')?.targets.length===1,20000);
  assert.equal(b.state.requests,0);
  const pid=read('browser-entries.json').pid;
  assert.equal(pid,child.pid,error);
  assert.equal(read('browser-entries.json').targets[0].name,'cloudcli:A');
  await enable(true,true);
  await until(()=>read('browser-entries.json')?.targets.length===2,15000);
  const launch=read('browser-entries.json').targets.find(x=>x.name==='cloudcli:B').launchUrl;
  assert.equal((await fetch(launch)).status,200);
  await enable(false,true);
  await until(()=>read('browser-entries.json')?.targets.length===1&&read('browser-entries.json').targets[0].name==='cloudcli:B');
  assert.equal(read('browser-entries.json').pid,pid);
  assert.equal(read('browser-entries.json').targets[0].launchUrl,launch);
  assert.equal((await fetch(launch)).status,200);
  assert.equal(child.exitCode,null);
});

test('soft network recovery keeps the managed setup lease, browser session and tool connection', {timeout:6000}, async t=>{
  const d=await desktop(t),status=board();let setups=0;
  const manager=createTargetConnections({readTargets:()=>[{name:'A',url:d.url,authMode:'shared-browser'}],readControls:()=>controls('A'),status,interval:20,
    create:managedTargetFactory({proxyFor:async()=>'',machine:'fixture',version:'test',healthOptions:{interval:50,timeout:200,hardTimeout:1000},
      forward:async()=>({ok:true}),askPassword:()=>assert.fail('no password prompt'),passwordFor:()=>assert.fail('no saved password'),notify:()=>{},log:()=>{},install:async()=>{setups++;return false;}})});
  t.after(()=>manager.close());await until(()=>manager.values().length===1);
  const record=manager.values()[0];await signIn(record.gateway);await until(()=>status.data.get('A')?.state==='connected');
  const installed=record.installed,epoch=record.connectionEpoch,session=record.gateway.getSessionId();d.state.pong=false;
  await until(()=>status.data.get('A')?.state==='unstable');
  assert.equal(record.connected,true);assert.equal(record.installed,installed);assert.equal(record.connectionEpoch,epoch);
  d.state.sockets[0].send(JSON.stringify({t:'req',id:'during-soft',msg:{}}));await until(()=>d.state.reply?.id==='during-soft');
  d.state.pong=true;await until(()=>status.data.get('A')?.state==='connected');await record.setup();
  assert.equal(setups,1);assert.equal(d.state.upgrades,1);assert.equal(d.state.logins,1);assert.equal(record.gateway.getSessionId(),session);
});
