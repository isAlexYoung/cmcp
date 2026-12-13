import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {installClaudeWeb} from '../claudeweb-install.mjs';

const login={host:'example.test',port:22,username:'root',method:'password'};
const binding={domain:'example.test',zoneId:'a'.repeat(32),accountId:'b'.repeat(32),token:'private-fixture-token-12345'};
const response={cmcp:1,url:'https://fresh.example.test',password:'test-only-pass'};
function fixture(result,code=0){
  const f={};
  f.spawnProcess=(exe,args,options)=>{
    f.args=args;f.options=options;f.input='';
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough(),kill(){}});
    child.stdin.on('data',c=>f.input+=c);
    child.stdin.on('end',()=>{
      child.stderr.end(binding.token);
      child.stdout.write('CMCP_ST');
      child.stdout.write('EP:02\nCMCP_STEP:02\nCMCP_STEP:14\nCMCP_STEP:'+binding.token+'\n');
      child.stdout.end(JSON.stringify(result)+'\n');child.emit('close',code);
    });
    return child;
  };
  return f;
}
test('installation uses a single hidden SSH session with private stdin',async()=>{
  const f=fixture(response),messages=[];
  assert.deepEqual(await installClaudeWeb({login,binding,progress:m=>messages.push(m),spawnProcess:f.spawnProcess}),{url:response.url,password:response.password});
  assert.equal(messages.length,4);
  assert.match(messages[1],/02\/15/);
  assert.match(messages[2],/Cloudflare/);
  assert.ok(!messages.join().includes(binding.token));
  assert.equal(f.input,['yes',binding.domain,binding.zoneId,binding.accountId,binding.token,''].join('\n'));
  assert.equal(f.options.windowsHide,true);
  assert.equal(f.args.includes('-T'),true);
  assert.ok(!f.args.join(' ').includes(binding.token));
  assert.ok(!f.args.join(' ').includes(response.password));
});
test('unbound installation sends no Cloudflare data and returns the SSH login password',async()=>{
  const f=fixture({...response,url:''});
  const result=await installClaudeWeb({login,spawnProcess:f.spawnProcess});
  assert.equal(result.url,'');assert.equal(f.input,'no\n');
});
test('invalid input, foreign domains, malformed responses and SSH failure cannot yield saved credentials',async()=>{
  await assert.rejects(installClaudeWeb({login,binding:{...binding,token:'bad'},spawnProcess:()=>assert.fail()}),/Cloudflare/);
  for(const [data,code] of [[{...response,url:'https://elsewhere.test'},0],[{},0],[response,43],[response,255]]){
    await assert.rejects(installClaudeWeb({login,binding,spawnProcess:fixture(data,code).spawnProcess}),e=>!e.message.includes(binding.token)&&!e.message.includes(response.password));
  }
});
