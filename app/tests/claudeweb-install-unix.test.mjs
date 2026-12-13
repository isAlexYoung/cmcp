// Execute the exact SSH command with isolated paths and stand-ins. No network or services.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {installCommand} from '../claudeweb-install.mjs';

test('remote shell installs once and binds later without leaking installer output',{skip:process.platform==='win32'},t=>{
  const root=fs.mkdtempSync('/tmp/cmcp-install-');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const stub=(name,program)=>fs.writeFileSync(root+'/'+name,'#!/bin/bash\nset -eu\n'+program,{mode:0o700});
  stub('systemctl','test -f "$ROOT/install.json"');
  stub('id','echo 0');
  stub('curl',String.raw`if [[ $* == *127.0.0.1* ]]; then exit 0; fi
[[ ! -e "$ROOT/install.json" && $* == *install.sh* ]]
for last; do :; done
cp "$ROOT/installer" "$last"`);
  stub('installer',String.raw`echo '[01/15] Checking this server'
echo '[13/15] Starting the service'
echo 'sudo password: NOT-FOR-CMCP'
echo 'fixture-pass' > "$ROOT/password"
echo '{}' > "$ROOT/install.json"
cp "$ROOT/cli" "$ROOT/claudeweb"
if [[ $# != 0 ]]; then
  [[ $1 == --domain-stdin ]]
  "$ROOT/claudeweb" domain --stdin
fi`);
  stub('cli',String.raw`[[ $* == 'domain --stdin' ]]
read -r domain; read -r zone; read -r account; read -r token
[[ $domain == example.test && $zone == ZONE && $account == ACCOUNT && $token == TOKEN ]]
echo '{"hostname":"new.example.test","phase":"ready"}' > "$ROOT/domain.json"`);
  const script=installCommand.replaceAll('/run/cmcp-claudeweb-install.lock',root+'/lock')
    .replaceAll('/opt/claudeweb/current/bin/',root+'/').replaceAll('/etc/claudeweb/',root+'/');
  assert.doesNotMatch(script,/\/etc\/claudeweb|\/opt\/claudeweb|\/run\//);
  const run=input=>{
    const lines=execFileSync('/bin/sh',['-c',script],{input,env:{ROOT:root,PATH:root+':/usr/bin:/bin'},encoding:'utf8'}).trim().split('\n');
    const result=JSON.parse(lines.pop());
    assert.ok(lines.includes('CMCP_STEP:13')||lines.includes('CMCP_STEP:existing'));
    assert.ok(lines.every(line=>/^CMCP_STEP:(connected|existing|download|verify|01|13|14)$/.test(line)));
    return result;
  };
  assert.deepEqual(run('no\n'),{cmcp:1,url:'',password:'fixture-pass'});
  const bound={cmcp:1,url:'https://new.example.test',password:'fixture-pass'};
  const data='yes\nexample.test\nZONE\nACCOUNT\nTOKEN\n';
  assert.deepEqual(run(data),bound);
  fs.unlinkSync(root+'/install.json');fs.unlinkSync(root+'/domain.json');
  assert.deepEqual(run(data),bound);
});
