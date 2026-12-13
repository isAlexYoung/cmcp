// Only the fixed installer command goes in argv. All private data stays on pipes.
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {sshArguments,sshExitCode} from './ssh-mcp.mjs';
import {readSshLogin} from './ssh-terminal.mjs';

const remote = String.raw`set -euo pipefail
umask 077
exec 9>/run/cmcp-claudeweb-install.lock
flock -n 9 || exit 41
# The installer sets its own private file modes and expects ordinary system defaults.
umask 022
IFS= read -r bind
if [[ $bind == yes ]]; then
  IFS= read -r zone
  IFS= read -r zid
  IFS= read -r account
  IFS= read -r token
fi
# Only forward numeric installer stages. Regular output contains credentials.
stages() {
  local line
  while IFS= read -r line; do
    if [[ $line =~ ^\[([0-9]{2})/15\][[:space:]] ]]; then
      printf 'CMCP_STEP:%.2s\n' "$(printf '%s' "$line" | cut -c2-3)"
    fi
  done
}
echo CMCP_STEP:connected
cli=/opt/claudeweb/current/bin/claudeweb
state=/etc/claudeweb/domain.json
if [[ -x $cli && -f /etc/claudeweb/install.json ]] && systemctl is-active --quiet claudeweb; then
  echo CMCP_STEP:existing
  if [[ $bind == yes ]]; then
    echo CMCP_STEP:14
    printf '%s\n' "$zone" "$zid" "$account" "$token" | "$cli" domain --stdin >/dev/null 2>&1 || exit 43
  fi
else
  echo CMCP_STEP:download
  file=$(mktemp)
  trap 'rm -f -- "$file"' EXIT
  curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 120 https://raw.githubusercontent.com/isAlexYoung/ClaudeWeb/main/install.sh -o "$file" || exit 42
  if [[ $bind == yes ]]; then
    printf '%s\n' "$zone" "$zid" "$account" "$token" | bash "$file" --domain-stdin 2>/dev/null | stages || {
      systemctl is-active --quiet claudeweb && exit 43
      exit 44
    }
  else
    bash "$file" </dev/null 2>/dev/null | stages || exit 44
  fi
fi
unset token
echo CMCP_STEP:verify
systemctl is-active --quiet claudeweb && curl -fsS --noproxy '*' --max-time 10 http://127.0.0.1:3001/ >/dev/null || exit 45
url=''
if [[ -f $state ]] && jq -e '.phase=="ready"' "$state" >/dev/null; then
  url=$(jq -er '"https://" + .hostname' "$state")
fi
[[ $bind != yes || -n $url ]] || exit 43
[[ -s /etc/claudeweb/password ]] || exit 46
jq -nc --rawfile pw /etc/claudeweb/password --arg url "$url" '{cmcp:1,url:$url,password:($pw|sub("\\n$";""))}'
`;
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
export const installCommand='if [ "$(id -u)" = 0 ]; then exec bash -c '+quote(remote)+'; else sudo -n true 2>/dev/null || exit 40; exec sudo -n bash -c '+quote(remote)+'; fi';
const failures={
  40:'请使用 root 或具备免密 sudo 权限的 SSH 账户。',
  41:'这台 VPS 正在搭建 ClaudeWeb，请稍后再试。',
  42:'VPS 下载 ClaudeWeb 安装器失败，请检查 GitHub 连接。',
  43:'ClaudeWeb 已安装，但域名绑定未完成。请检查版本、Cloudflare 授权和域名，再点击搭建重试。',
  44:'安装未完成，请查看 VPS 上的 /var/log/claudeweb/install.log。',
  45:'ClaudeWeb 未通过本机访问检查，请检查服务状态。',
  46:'无法读取登录密码，请在 VPS 上运行 claudeweb password 查看。',
  SSH_AUTH:'SSH 认证失败，请检查密码或密钥。',
  SSH_HOST_KEY:'SSH 主机密钥不匹配，请核实 VPS 身份。',
};
const domainPattern=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export function validateBinding({domain,zoneId,accountId,token}){
  if(!domain||domain.length>253||!domainPattern.test(domain)||![zoneId,accountId].every(v=>/^[a-f0-9]{32}$/.test(v))||
      !/^[a-zA-Z0-9_-]{20,200}$/.test(token))throw Error('请填写 Cloudflare 托管域名、区域 ID、账户 ID 和 API Token。');
}
const stages={
  connect:'正在通过 SSH 连接 VPS',connected:'SSH 已连接，正在检查已有服务',existing:'检测到已运行的 ClaudeWeb，保留原密码',
  download:'正在下载 ClaudeWeb 安装脚本',verify:'正在检查服务状态和本机网页',save:'正在保存登录信息',
  '01':'检查服务器环境','02':'安装系统依赖','03':'下载并校验 ClaudeWeb 安装包','04':'创建用户与目录',
  '05':'安装 ClaudeWeb','06':'安装 Claude Code CLI','07':'安装浏览器','08':'检查可选桌面组件',
  '09':'检查交换空间','10':'配置 IPv6','11':'配置登录密码','12':'配置 sudo 密码','13':'启动 ClaudeWeb 服务',
  '14':'检查并绑定 Cloudflare 域名','15':'完成安装配置'
};
export async function installClaudeWeb({login,binding,progress=()=>{},ssh='ssh',env=process.env,spawnProcess=spawn,timeout=45*60000}){
  if(binding)validateBinding(binding);
  const input=binding?['yes',binding.domain,binding.zoneId,binding.accountId,binding.token,''].join('\n'):'no\n';
  const args=['-F','none','-o','StrictHostKeyChecking=accept-new',...sshArguments(login,{background:true}),installCommand];
  const seen=new Set();
  function report(code){
    if(!Object.hasOwn(stages,code)||seen.has(code)||(!binding&&code==='14'))return;
    seen.add(code);
    progress((/^\d\d$/.test(code)?'['+code+'/15] ':'')+stages[code]);
  }
  report('connect');
  return new Promise((resolve,reject)=>{
    const child=spawnProcess(ssh,args,{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
    let out='',err='',ended=false;
    const finish=(error,value)=>{
      if(ended)return;
      ended=true;clearTimeout(timer);
      if(error){child.kill();reject(Error(error));}else resolve(value);
    };
    const timer=setTimeout(()=>finish('搭建超时，未确认结果，请检查 VPS 服务状态。'),timeout);
    child.once('error',()=>finish('无法启动 SSH 客户端。'));
    child.stdout.setEncoding('utf8');
    let tail='';
    child.stdout.on('data',buf=>{
      if(ended)return;
      out+=buf;
      if(out.length>16384)return finish('安装结果过长。');
      const lines=(tail+buf).split('\n');tail=lines.pop();
      for(const line of lines)if(line.startsWith('CMCP_STEP:'))report(line.slice(10).trim());
    });
    child.stderr.on('data',buf=>{err=(err+buf).slice(-4096);});
    child.stdin.on('error',()=>{});
    child.once('close',code=>{
      if(ended)return;
      if(code!==0)return finish(failures[code]||failures[sshExitCode(err)]||'SSH 连接中断或安装失败，未确认结果。');
      try{
        const {cmcp,url,password}=JSON.parse(out.trim().split('\n').at(-1));
        if(cmcp!==1||typeof password!=='string'||!password||password.length>256||/[\x00-\x1f]/.test(password)||
           typeof url!=='string'||(url&&(!url.startsWith('https://')||url.length>261||!domainPattern.test(url.slice(8))))||
           (binding&&!url.endsWith('.'+binding.domain)))throw Error();
        report('save');
        finish(null,{url,password});
      }catch{finish('安装结果不完整，请检查 VPS 上的 ClaudeWeb。');}
    });
    child.stdin.end(input);
  });
}

async function main(){
  const arg=k=>process.argv[process.argv.indexOf(k)+1];
  let input='';
  for await(const buf of process.stdin){input+=buf;if(input.length>4096)throw Error();}
  const {binding,host,port,username}=JSON.parse(input);
  const login=readSshLogin(arg('--state'),arg('--id'));
  if(login.host!==host||login.port!==port||login.username!==username)throw Error();
  try{
    const progress=message=>process.stdout.write(JSON.stringify({progress:message})+'\n');
    const result=await installClaudeWeb({login,binding,progress,ssh:arg('--ssh')});
    process.stdout.write(JSON.stringify({ok:true,...result})+'\n');
  }catch(error){process.stdout.write(JSON.stringify({ok:false,message:error.message})+'\n');}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{process.exitCode=1;});
