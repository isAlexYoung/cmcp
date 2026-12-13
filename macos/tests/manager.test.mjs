import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ManagerState} from '../state.mjs';
import {createManager} from '../manager.mjs';
import {RequestRecovery} from '../../app/request-recovery.mjs';

function fixture(t){const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cmcp-manager-')));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const values=new Map(),calls=[];const secrets=async(op,id,password)=>{calls.push({op,id});if(op==='set')values.set(id,password);if(op==='delete')values.delete(id);if(op==='get')return values.get(id);};return {directory,secrets,values,calls};}
const input=(url='https://first.invalid',password='',autoLogin=false)=>({cloudcli:{url,password,autoLogin},label:'Mac',icon:''});

test('update checks refresh old offers and prepared downloads never restart the manager',async t=>{
  const f=fixture(t);let offered='4.17.3',downloads=0;
  const m=await createManager({...f,proxy:async()=>'',dispatcher:{forward:async()=>null,close:async()=>{}},
    checkUpdate:async()=>({version:offered}),prepareUpdate:async({onProgress})=>{downloads++;onProgress({phase:'verify',received:3,total:3});return {folder:f.directory,zip:'verified.zip',version:offered,sha256:'a'.repeat(64)};}});
  t.after(()=>m.close());
  const call=async route=>{const r=await fetch(m.origin+'/api/update/'+route,{method:'POST',headers:{'content-type':'application/json','x-cmcp-token':m.token},body:'{}'});return {status:r.status,data:await r.json()};};
  assert.equal((await call('check')).data.version,'4.17.3');
  offered='4.17.4';assert.equal((await call('check')).data.version,'4.17.4');
  assert.equal((await call('prepared')).status,400,'an unverified offer cannot be installed');
  const result=await call('download');assert.equal(result.data.directory.version,'4.17.4');
  assert.equal(m.snapshot().updates.state,'ready');assert.equal((await call('prepared')).data.directory.version,'4.17.4');
  assert.equal((await fetch(m.origin+'/api/state',{headers:{'x-cmcp-token':m.token}})).status,200,'download leaves the backend running');
  assert.equal((await call('check')).data.state,'ready');assert.equal(downloads,1,'checking the same version does not re-download');
  offered='4.17.5';assert.equal((await call('check')).data.version,'4.17.5');
  assert.equal((await call('prepared')).status,400,'a superseded package cannot be obtained as the current install candidate');
  await call('download');assert.equal((await call('prepared')).data.directory.version,'4.17.5');assert.equal(downloads,2);
});

test('concurrent update checks share one request and a failure keeps the verified package',async t=>{
  const f=fixture(t);let release,checks=0,fail=false;
  const m=await createManager({...f,proxy:async()=>'',dispatcher:{forward:async()=>null,close:async()=>{}},
    checkUpdate:async()=>{checks++;if(fail)throw Error('offline');return await new Promise(resolve=>{release=resolve;});},
    prepareUpdate:async()=>({version:'4.17.4',folder:f.directory,zip:'verified.zip',sha256:'a'.repeat(64)})});
  t.after(()=>m.close());
  const call=async route=>{const r=await fetch(m.origin+'/api/update/'+route,{method:'POST',headers:{'content-type':'application/json','x-cmcp-token':m.token},body:'{}'});return {status:r.status,data:await r.json()};};
  const first=call('check'),second=call('check');
  const limit=Date.now()+3000;while(!release){if(Date.now()>limit)throw Error('check did not start');await new Promise(r=>setTimeout(r,5));}
  assert.equal((await call('download')).status,400,'a download cannot race a running check');
  release({version:'4.17.4'});assert.equal((await first).data.version,'4.17.4');assert.equal((await second).data.version,'4.17.4');assert.equal(checks,1);
  await call('download');fail=true;const checked=await call('check');assert.equal(checked.data.state,'ready');assert.equal(checked.data.checkError,true);assert.equal((await call('prepared')).status,200);
});
test('chunked transfer sessions can exceed 256 requests without duplicate execution',async()=>{
  const cache=new RequestRecovery({limit:16384});let executed=0;
  for(let i=0;i<1024;i++){const id=i.toString(16).padStart(32,'0');const result=await cache.handle(id,{chunk:i},'execute',async()=>{executed++;return {offset:i};});assert.equal(result.recovery.state,'done');}
  assert.equal((await cache.handle('0'.repeat(32),undefined,'query')).msg.offset,0);assert.equal(executed,1024);
});
test('fresh manager defaults to tray and saves manual ClaudeWeb login without touching Keychain',async t=>{
  const f=fixture(t),state=new ManagerState(f.directory,f.secrets);
  assert.equal(state.preferences.closeAction,'tray');assert.equal(state.preferences.theme,'system');const id=await state.save(input(),async()=>true);
  assert.equal(state.view().targets[0].enabled,false);assert.equal(f.calls.length,0);assert.equal(state.linkTargets()[0].authMode,'cloudcli');assert.equal(id,state.cloudcli.logins[0].id);
});
test('automatic password is Keychain-only and metadata edits preserve its credential reference',async t=>{
  const f=fixture(t),state=new ManagerState(f.directory,f.secrets),password='secret 中文 "';
  const id=await state.save({...input(undefined,password,true)},async()=>true);
  const first=state.cloudcli.logins[0];assert.equal(await state.password('cloudcli:'+id),password);
  assert.ok(!fs.readFileSync(path.join(f.directory,'cloudcli-logins.json'),'utf8').includes(password));
  await state.save({...input(undefined,'',true),id,label:'Renamed'},()=>assert.fail('metadata edit must not probe'));
  assert.equal(state.cloudcli.logins[0].credentialId,first.credentialId);assert.equal(state.cloudcli.logins[0].changed,first.changed);
  assert.equal(state.view().targets[0].cloudcli.hasSavedPassword,true);assert.ok(!JSON.stringify(state.view()).includes(password));
});
test('turning off remembered ClaudeWeb login deletes only the selected password',async t=>{
  const f=fixture(t),state=new ManagerState(f.directory,f.secrets);
  const a=await state.save({...input(undefined,'A',true)},async()=>true),b=await state.save({...input('https://second.invalid','B',true)},async()=>true);
  await state.save({...input(),id:a,autoLogin:false},async()=>true);
  assert.equal(state.cloudcli.logins[0].credentialId,undefined);assert.equal(await state.password('cloudcli:'+b),'B');assert.equal(f.values.size,1);
});
test('active targets allow notes/icons but reject address or credential changes',async t=>{
  const f=fixture(t),state=new ManagerState(f.directory,f.secrets),id=await state.save(input(),async()=>true);state.setEnabled(id,true);
  await state.save({...input(),id,label:'Live note'},()=>assert.fail());
  await assert.rejects(state.save({...input('https://changed.invalid'),id},async()=>true),/先停止/);
  await assert.rejects(state.save({...input(undefined,'new',true),id},async()=>true),/先停止/);
});
test('independent switches, ordering and deletion never reset another target',async t=>{
  const f=fixture(t),s=new ManagerState(f.directory,f.secrets),a=await s.save(input(),async()=>true),b=await s.save(input('https://second.invalid'),async()=>true);
  s.setEnabled(b,true);const revision=s.controlMap().get('cloudcli:'+b).revision;s.setEnabled(a,true);s.setEnabled(a,false);
  assert.equal(s.controlMap().get('cloudcli:'+b).enabled,true);assert.equal(s.controlMap().get('cloudcli:'+b).revision,revision);
  s.reorder([b,a]);assert.equal(s.view().targets[0].id,b);await s.remove(a);assert.equal(s.controlMap().get('cloudcli:'+b).revision,revision);
});
test('invalid icons, duplicate URLs and unsaved automatic passwords are rejected',async t=>{
  const f=fixture(t),s=new ManagerState(f.directory,f.secrets);await s.save(input(),async()=>true);
  for(const value of [{...input(),icon:'data:image/svg+xml;base64,AAAA'},input(),{...input('http://plain.invalid')},{...input('https://second.invalid','',true)}])await assert.rejects(s.save(value,async()=>true));
  assert.equal(s.cloudcli.logins.length,1);assert.equal(f.values.size,0);
});
test('configuration write failure rolls back only the newly created Keychain item',async t=>{
  const f=fixture(t),s=new ManagerState(f.directory,f.secrets),id=await s.save({...input(undefined,'old',true)},async()=>true);
  s.write=()=>{throw Error('disk full');};await assert.rejects(s.save({...input(undefined,'new',true),id},async()=>true));assert.equal(await s.password('cloudcli:'+id),'old');assert.equal(f.values.size,1);
});
test('retired targets are neither exposed nor connected, and their old credentials remain untouched',async t=>{
  const f=fixture(t),id=randomUUID();f.values.set(id,'legacy');fs.writeFileSync(path.join(f.directory,'targets.json'),JSON.stringify({roots:[f.directory],targets:[{id,url:'https://legacy.invalid',changed:'old'}]}));
  const s=new ManagerState(f.directory,f.secrets);assert.equal(f.values.get(id),'legacy');assert.deepEqual(s.view().targets,[]);assert.deepEqual(s.linkTargets(),[]);
});
test('private manager HTTP API enforces token, origin, verbs and explicit target selection',async t=>{
  const f=fixture(t);let closed=0;const m=await createManager({...f,detectShared:async()=>true,proxy:async()=>'',dispatcher:{forward:async()=>null,close:async()=>{closed++;}}});t.after(()=>m.close());
  const call=(route,body={},headers={})=>fetch(m.origin+'/api/'+route,{method:'POST',headers:{'content-type':'application/json','x-cmcp-token':m.token,...headers},body:JSON.stringify(body)});
  assert.equal((await fetch(m.origin+'/api/state')).status,403);
  assert.equal((await call('settings',{}, {origin:'https://evil.invalid'})).status,403);
  assert.equal((await call('targets/start',{id:null})).status,400);
  const id=(await (await call('targets/save',input())).json()).id;
  assert.equal((await call('targets/start',{id})).status,200);assert.equal(m.store.controlMap().get('cloudcli:'+id).enabled,true);
  assert.equal((await call('targets/stop',{id})).status,200);assert.equal(m.snapshot().targets[0].state,'stopped');
  assert.equal((await call('settings',{language:'en',closeAction:'exit'})).status,200);
  assert.equal(m.snapshot().preferences.closeAction,'exit');assert.equal((await call('settings',{language:'invalid'})).status,400);
  const html=await fetch(m.origin+'/');assert.ok(html.headers.get('content-security-policy').includes("default-src 'none'"));
});
test('stopping responds and remains stopped while browser cleanup is stuck or fails',async t=>{
  const f=fixture(t);let cleanupCalls=0;
  const m=await createManager({...f,proxy:async()=>'',dispatcher:{forward:async()=>null,close:async()=>{}},
    closeBrowserPages:async()=>{if(++cleanupCalls===1)return await new Promise(()=>{});throw Error('browser query failed');}});
  t.after(()=>m.close());
  const a=await m.store.save(input(),async()=>true),b=await m.store.save(input('https://second.invalid'),async()=>true);
  const stop=async id=>{const response=await fetch(m.origin+'/api/targets/stop',{method:'POST',signal:AbortSignal.timeout(1500),headers:{'content-type':'application/json','x-cmcp-token':m.token},body:JSON.stringify({id})});assert.equal(response.status,200);assert.equal((await response.json()).stopped,true);};
  m.store.setEnabled(a,true);m.store.setEnabled(b,true);const revision=m.store.controlMap().get('cloudcli:'+b).revision;
  await stop(a);assert.equal(m.snapshot().targets.find(t=>t.id===a).state,'stopped');
  assert.equal(m.store.controlMap().get('cloudcli:'+b).enabled,true);assert.equal(m.store.controlMap().get('cloudcli:'+b).revision,revision);
  await stop(a);assert.equal(cleanupCalls,2);assert.equal(m.snapshot().targets.find(t=>t.id===a).state,'stopped');
  m.store.setEnabled(a,true);assert.equal(m.store.controlMap().get('cloudcli:'+a).enabled,true,'a failed cleanup does not prevent reconnect');
});

test('full application exit disables every connection and closes backend tools',async t=>{
  const f=fixture(t);let closed=0;const m=await createManager({...f,detectShared:async()=>true,proxy:async()=>'',dispatcher:{forward:async()=>null,close:async()=>{closed++;}}});
  await m.store.save(input(),async()=>true);await m.store.save(input('https://second.invalid'),async()=>true);m.store.setEnabled(null,true);
  const res=await fetch(m.origin+'/api/exit',{method:'POST',headers:{'content-type':'application/json','x-cmcp-token':m.token},body:'{}'});assert.equal(res.status,200);
  for(let i=0;i<50&&closed===0;i++)await new Promise(r=>setTimeout(r,20));assert.equal(closed,1);
  assert.equal(m.store.controlMap().size,2);assert.ok([...m.store.controlMap().values()].every(t=>!t.enabled));
});

test('tray snapshot is authenticated and includes display names and states without icons, credentials or URLs',async t=>{
  const f=fixture(t);const m=await createManager({...f,detectShared:async()=>true,proxy:async()=>'',dispatcher:{forward:async()=>null,close:async()=>{}}});t.after(()=>m.close());
  const call=(secret=m.token)=>fetch(m.origin+'/api/tray',{method:'POST',headers:{'content-type':'application/json','x-cmcp-token':secret},body:'{}'});
  assert.equal((await call('wrong')).status,403);
  assert.deepEqual((await (await call()).json()).targets,[]);
  const password='NOT-IN-TRAY-SECRET',id=await m.store.save({...input(undefined,password,true),label:'工作 & 云电脑'},async()=>true);
  let response=await call(),text=await response.text(),value=JSON.parse(text);
  assert.equal(response.status,200);assert.equal(value.targets[0].label,'工作 & 云电脑');assert.equal(value.targets[0].state,'stopped');assert.equal(value.targets[0].enabled,false);
  assert.deepEqual(Object.keys(value.targets[0]).sort(),['enabled','id','label','loginMode','state']);assert.equal(value.language,'zh-CN');assert.equal(value.updating,false);assert.ok(!text.includes(password)&&!text.includes('credentialId')&&!text.includes('https://'));
  await m.store.save({...input(undefined,'',true),id,label:'Renamed'},()=>assert.fail('rename must not probe'));
  assert.equal((await (await call()).json()).targets[0].label,'Renamed');assert.equal(await m.store.password('cloudcli:'+id),password);
});
