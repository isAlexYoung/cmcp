import {edgeScrollSpeed,markChosen,MENU_MS,menuKey,menuPlace,pageDirection,revealGuard,turn,wheelScroll} from '/ui/motion.js';
import {updateRing,updateSchedule,updateView} from '/ui/update-state.js';
import {createSwitchSaver} from '/ui/tool-saver.js';
import {proxySettings} from '/ui/network-settings.js';
let proxyDraft;
const root=document.querySelector('#app'),notice=document.querySelector('#notice'),reveal=revealGuard();
const cardViews=new WeakMap(), reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const deviceScroll=wheelScroll({
  read:()=>window.scrollY,write:y=>window.scrollTo(0,y),
  limit:()=>document.scrollingElement.scrollHeight-document.scrollingElement.clientHeight,
  requestFrame:callback=>requestAnimationFrame(callback),cancelFrame:id=>cancelAnimationFrame(id),now:()=>performance.now(),
});
let scrollIdle=0,refreshRequest=0;
let token=location.hash.slice(1),data={targets:[],preferences:{language:'zh-CN',theme:'system',closeAction:'tray',autoStart:false}},page='home',selected='',expanded=new Set(),busy=new Set(),editor=null,dragId=null,noticeTimer,nativeSequence=0,homeScroll=0,renderedView='';
history.replaceState(null,'',location.pathname);
let ringState={};
const english={
  '本地 Agent':'Local Agent','选择要写入 MCP 配置的本地应用。':'Choose the local app to configure.','写入配置':'Write config','安装或更新 CMCP 的 MCP 连接，写入后请重启所选应用。':'Add or update the CMCP connection, then restart the selected app.','配置已写入，请重启 {0}。':'Configuration written. Restart {0}.',
  'Agent 配置格式无效，未写入。':'The Agent configuration could not be parsed. No changes were written.','已存在同名 MCP 配置，请先检查该配置。':'An MCP entry with that name already exists. Check it before retrying.','无法写入 Agent 配置，请检查文件权限后重试。':'Could not write the Agent configuration. Check file permissions and retry.','Agent 配置刚刚发生变化，请重试。':'The Agent configuration changed. Retry the write.','请先开启本地 Agent 接口。':'Enable the Local Agent API first.','Agent 配置路径必须是绝对路径。':'The Agent configuration path must be absolute.','不支持此本地 Agent。':'This local Agent is not supported.',
  '网络代理':'Network proxy','代理模式':'Proxy mode','自动（系统 / 环境变量）':'Automatic (system / environment)','手动 HTTP 代理':'Manual HTTP proxy','直接连接':'Direct connection','代理地址':'Proxy host','代理端口':'Proxy port','应用代理':'Apply proxy','保存代理':'Save proxy',
  '本地 Agent 接口':'Local Agent API','允许本地 Agent 调用 ClaudeWeb':'Allow local Agents to chat with ClaudeWeb','开启后在本机 127.0.0.1 启动 MCP 接口，方便 Codex 等多个本地 Agent 同时连接已打开的独立版 ClaudeWeb，实时查看思考过程；权限统一在 ClaudeWeb 网页中确认。':'Starts a local 127.0.0.1 MCP endpoint so multiple local Agents (such as Codex) can chat with connected standalone ClaudeWeb instances and view live thinking. All tool permissions remain in ClaudeWeb.','监听端口':'Listening port','仅监听本机 127.0.0.1（1024–65535），方便多个 Agent 使用固定地址连接。':'Binds only to 127.0.0.1 (1024–65535) so multiple local Agents share one stable address.','保存端口':'Save port','请填写 1024–65535 之间的端口。':'Enter a port between 1024 and 65535.','本地 Agent 接口已保存':'Local Agent settings saved','连接配置':'Connection config','复制 Codex 配置':'Copy Codex config','重置令牌':'Rotate token','已复制 Codex MCP 配置':'Codex MCP config copied','令牌已重置，请更新本地 Agent 配置':'Token rotated; update your local Agent config','运行中：':'Running: ','未开启；开启开关后可复制配置。':'Off. Turn on the switch to copy configuration.',
  '手动模式连接失败时会报错，不会回退直连。':'Manual proxy failures are reported; connections never fall back to direct.',
  '只填写主机名或 IP，不含 http://。支持 HTTP 代理和 Clash 混合端口。':'Enter a hostname or IP without http://. HTTP proxies and Clash mixed ports are supported.',
  '填写代理软件的监听端口（1–65535）。':'Enter the proxy listener port (1–65535).',
  '用于云电脑 HTTP/WebSocket 连接及更新下载。保存后自动重连网页设备；SSH 和外部浏览器使用各自的网络设置。':'Applies to cloud HTTP/WebSocket connections and updates. Saving reconnects web devices; SSH and external browsers use their own network settings.',
  '请填写有效的代理主机和 1–65535 的端口。':'Enter a valid proxy host and a port from 1 to 65535.',
  'SSH 主机指纹自动恢复失败，请检查服务器及本机 known_hosts 文件权限。':'Automatic SSH host key recovery failed. Check the server and local known_hosts file permissions.',
  '正在恢复':'Recovering',
  '未运行':'Not running','正在重连':'Reconnecting','已断开':'Disconnected','设备':'Devices','添加设备':'Add device','编辑设备':'Edit device','设置':'Settings','通用':'General','关于':'About','返回':'Back','正在恢复':'Recovering','已连接':'Connected','已停止':'Stopped','连接中':'Connecting','连接异常':'Connection error','等待网页登录':'Waiting for browser sign-in','连接已被接管':'Connection replaced','成功连接':'Connected','未连接':'Connect','停止连接':'Disconnect','打开云电脑':'Open desktop','查看日志':'View logs','复制地址':'Copy address','编辑':'Edit','删除':'Delete','展开详情':'Expand details','收起详情':'Collapse details','连接状态':'Connection status','登录方式':'Sign-in method','网页桌面登录':'Web desktop sign-in','网页桌面自动登录':'Automatic browser sign-in','自动识别 / 旧版':'Legacy sign-in','名称 / 备注':'Name / note','网页地址':'Web address','密码':'Password','选择图片':'Choose image','恢复默认':'Reset icon','保存':'Save','添加':'Add','取消':'Cancel','记住密码并自动登录':'Remember password and sign in automatically','密码已保存在钥匙串，同一地址留空保留。':'Password is in Keychain. Leave blank to keep it for the same address.','未勾选时使用网页桌面手动登录；保存时不会提交共享密码。':'Unchecked uses manual browser sign-in. Saving never submits the shared password.','界面语言':'Language','浅色':'Light','深色':'Dark','跟随系统':'System','开机自启':'Start at login','桌面快捷方式':'Desktop shortcut','检查更新':'Check for updates','已是最新版':'Already up to date','更新':'Updates','程序文件夹':'Application folder','日志文件夹':'Log folder','暂无设备，点击右上角添加。':'No devices yet. Add one using the button above.','每台设备独立控制':'Each connection is controlled independently','已复制':'Copied','设置已保存':'Settings saved','请选择 PNG、JPEG 或 ICO 图片。':'Choose a PNG, JPEG or ICO image.','图标过大，请选择较小的图片。':'Icon is too large. Choose a smaller image.','确定删除此连接？':'Delete this connection?','输入新密码':'Enter a new password','启动连接后，进度会显示在这里。':'Connection progress appears here after starting.','正在等待连接恢复。':'Waiting for the connection to recover.','请在打开的 ClaudeWeb 中完成登录。':'Complete sign-in in the shared browser page.','已连接，可以使用本机工具。':'Connected. Local tools are ready.','已停止连接。':'Connection is stopped.','操作未完成，请检查连接状态后重试。':'Action failed. Check the connection state and try again.','正在配置 Claude':'Configuring Claude','需要更新密码':'Password needs updating','显示密码':'Show password','排序':'Reorder','运行环境':'Platform','本次更新已下载并校验，正在重启程序。':'Update downloaded and verified. Restarting the app.','卸载':'Uninstall','卸载 CMCP':'Uninstall CMCP','卸载 CMCP？这会断开全部连接，尽量移除云电脑上的 Claude 配置，并删除本机的程序、设置和保存的密码。':'Uninstall CMCP? This disconnects everything, removes the Claude configuration from cloud PCs where it can, and deletes the app, its settings and saved passwords from this Mac.'
};
Object.assign(english,{'下载更新':'Download update','安装更新':'Install update','下载并校验后，由你确认是否安装。':'Download and verify first, then choose whether to install.','重新获取最新版本，包括已发现更新之后发布的版本。':'Fetch the latest release, including versions published after the last check.','更新已下载并校验，可稍后安装。':'Update downloaded and verified. You can install it later.','更新已下载并校验，等待安装确认':'Update verified, awaiting installation approval','当前版本仍在运行；点击“安装更新”后确认安装。':'The current version is still running. Choose Install update to confirm installation.'});
Object.assign(english,{'网址登录':'URL sign-in','网址直连':'Direct URL','SSH 隧道':'SSH tunnel','打开对象':'Open application','连接方式':'Connection method','服务端口':'Service port','访问密码':'Access password','启用 SSH 隧道':'Enable SSH tunnel','网页桌面':'Web desktop','ClaudeWeb 尚未提供 CMCP 登录接口，请升级 VPS 上的 WebDesktop 或 ClaudeWeb。':'ClaudeWeb does not provide CMCP sign-in yet. Update WebDesktop or ClaudeWeb on the VPS.','ClaudeWeb 独立版：网页可以打开；本机工具经此设备的 SSH 后台通道连接。':'Standalone ClaudeWeb: the page can be opened; local tools connect through this device\'s SSH channel.','ClaudeWeb 独立版暂时无法访问，正在重试。':'Standalone ClaudeWeb cannot be reached right now. Retrying.','ClaudeWeb 独立版：保存的密码无法自动登录，请在网页输入密码，或在 CMCP 中修改密码。':'Standalone ClaudeWeb: the saved password could not sign in. Enter it on the page, or change it in CMCP.','ClaudeWeb 独立版：密码错误次数过多，登录暂时受限，请稍后重试。':'Standalone ClaudeWeb: too many wrong passwords; sign-in is blocked for a while. Try again later.','ClaudeWeb 登录':'ClaudeWeb sign-in','ClaudeWeb 地址':'ClaudeWeb address','打开 ClaudeWeb':'Open ClaudeWeb','手动 ClaudeWeb 登录可留空':'Optional for manual ClaudeWeb sign-in','还没有填写 ClaudeWeb 地址，请编辑设备后再连接。':'No ClaudeWeb address yet. Edit this device before connecting.','打开 ClaudeWeb 时使用的浏览器。这里只列出这台 Mac 已安装的浏览器。':'The browser used for ClaudeWeb. Only browsers installed on this Mac are listed.','保存时不登录；启动连接后使用保存的密码自动尝试一次。':'Saving does not sign in. Connecting allows one automatic sign-in attempt.'});
Object.assign(english,{'初始化／修复 ClaudeWeb 连接':'Set up / repair ClaudeWeb connection','本机工具通道':'Local tools channel','需要 SSH 信息':'SSH details needed','检查结果':'What was found','将要进行以下修改，确认后只执行一次：':'These changes will be made once you confirm:','无需修改，确认后启动本机工具通道并核对结果。':'Nothing to change. Confirm to start the local tools channel and check the result.','sudo 密码（只用于这一次，不会保存）':'sudo password (used this once, never saved)','sudo 密码':'sudo password','确认修改':'Make changes','继续':'Continue','关闭':'Close','启动时连接本机工具':'Connect local tools at startup','启用 SSH 与网址双通道连接':'Use SSH and URL together','ClaudeWeb 启用 SSH 与网址双通道连接':'Use SSH and URL together for ClaudeWeb','同时填写同一台 VPS 的 ClaudeWeb 网址和 SSH 信息时生效。启用后，本机工具可在两条通道间切换，Claude 只显示一个本机连接器。':'Available when the ClaudeWeb URL and SSH details point to the same VPS. Local tools can switch between routes using a single connector in Claude.','正在通过 SSH 检查 VPS（只读）…':'Checking the VPS over SSH (read-only)…','正在处理…':'Working…','通过 SSH 检查 VPS，只补上缺少的 Claude CLI 和 MCP 条目':'Checks the VPS over SSH and adds only a missing Claude CLI or MCP entry'});
Object.assign(english,{'关闭窗口':'Close window','版本':'Version','Ubuntu 开发版；后续通过 .deb 包更新。':'Ubuntu development build. Install a newer .deb package to update.','系统包管理器':'System package manager','使用 sudo apt remove cmcp 卸载；用户配置和系统密钥环中的密码会保留。':'Uninstall with sudo apt remove cmcp. User settings and passwords in the system keyring are preserved.'});
const t=s=>{
  const text=data.preferences.language==='en'?(english[s]||s):s;
  return data.platform?.startsWith('linux-')?text.replaceAll('这台 Mac','这台 Linux 电脑').replaceAll('this Mac','this Linux PC').replaceAll('钥匙串','系统密钥环').replaceAll('Keychain','Secret Service').replaceAll('Mac 更新包','Linux 更新包').replaceAll('Mac update package','Linux update package'):text;
};
Object.assign(english,{
  '关闭时最小化到托盘':'Minimize to tray when closing',
  '隐藏主窗口并保持连接。可以从托盘重新打开主界面或退出。托盘不可用时，关闭窗口会退出。':'Hide the window and keep connections running. Reopen or exit from the tray. Closing exits when the tray is unavailable.',
  '关闭窗口会退出 CMCP 并停止本机连接。':'Closing the window exits CMCP and stops its connections.',
  '桌面工具依赖':'Desktop tool dependencies',
  '安装依赖':'Install dependencies',
  '缺少系统包':'Missing system packages',
  '请使用 .deb 安装系统依赖。':'Use the .deb to install system dependencies.',
  '正在等待系统授权或安装依赖…':'Waiting for system authorization or installing dependencies…',
  '依赖已安装。':'Dependencies installed.',
  '已取消依赖安装。':'Dependency installation canceled.',
  '依赖安装未完成。可以重试或使用 .deb 安装。':'Dependencies could not be installed. Retry or use the .deb.',
  '已有安装或更新正在进行。':'An install or update is already running.',
  '请等依赖安装结束后再安装更新。':'Wait for dependency installation to finish before installing the update.',
  '访问权限':'Access permissions',
  '管理员操作（逐次授权）':'Administrator requests',
  '开启后，Claude 可申请读取内核日志或安装指定软件包。每次操作都需要在本机确认和授权。日志会返回给发起请求的连接，软件安装会修改系统。':'Let Claude request kernel logs or installation of supported packages. Every request needs local confirmation and authorization. Logs are sent to the requesting connection. Installing packages changes this system.',
});
const paths={logs:'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M9 8h6 M9 12h6 M9 16h4',deploy:'M12 3v12 M7 10l5 5 5-5 M4 15v5h16v-5',globe:'M3 12h18 M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 3a4 9 0 1 0 0 18a4 9 0 1 0 0-18',market:'M4 9h16v11H4z M8 9a4 4 0 0 1 8 0',tools:'M5 19l7-7 M13.6 10.4a4.5 4.5 0 1 0 5.4-5.4l-2.5 2.5-2-.5-.5-2 2.5-2.5',link:'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',settings:'M19.4 9.9L22.5 10.4L22.5 13.6L19.4 14.1L18.7 15.7L20.5 18.3L18.3 20.5L15.7 18.7L14.1 19.4L13.6 22.5L10.4 22.5L9.9 19.4L8.3 18.7L5.7 20.5L3.5 18.3L5.3 15.7L4.6 14.1L1.5 13.6L1.5 10.4L4.6 9.9L5.3 8.3L3.5 5.7L5.7 3.5L8.3 5.3L9.9 4.6L10.4 1.5L13.6 1.5L14.1 4.6L15.7 5.3L18.3 3.5L20.5 5.7L18.7 8.3z M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8',profile:'M4 5h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M7 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M4 16a3 3 0 0 1 6 0 M13 9h6 M13 12h6 M13 16h4',sliders:'M4 7h10M18 7h2M4 17h2M10 17h10 M16 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M8 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4',info:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 11v5 M12 7.5v.01',sun:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M19.5 12H22 M17.3 17.3l1.8 1.8 M12 19.5V22 M6.7 17.3l-1.8 1.8 M4.5 12H2 M6.7 6.7L4.9 4.9 M12 4.5V2 M17.3 6.7l1.8-1.8',moon:'M20.5 14.2A8.4 8.4 0 1 1 9.8 3.5a6.7 6.7 0 0 0 10.7 10.7z',monitor:'M3 4h18v12H3z M12 16v4 M8 20h8',back:'M19 12H5m6-6-6 6 6 6',plus:'M12 5v14M5 12h14',edit:'m4 16 11-11 4 4L8 20H4v-4 M14 6l4 4',copy:'M9 8h11v13H9z M5 17H3V3h13v2',delete:'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7m4-7v7',down:'m6 9 6 6 6-6',up:'m6 15 6-6 6 6',play:'m7 4 13 8-13 8V4z',stop:'M6 6h12v12H6z',check:'m4 12 5 5L20 6',eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',terminal:'M3 5h18v14H3z M7 9l3 3-3 3 M13 15h4',swap:'M5 8h14 M15 4l4 4-4 4 M19 16H5 M9 12l-4 4 4 4'};
function el(tag,classes,text){const node=document.createElement(tag);if(classes)node.className=classes;if(text!==undefined)node.textContent=text;return node;}
function glyph(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',paths[name]||paths.monitor);svg.append(p);return svg;}
function button(text,action,{icon,classes='',title}={}){const b=el('button',classes);b.type='button';b.title=t(title||text);b.setAttribute('aria-label',t(title||text));if(icon)b.append(glyph(icon));if(text){if(icon)b.append(document.createTextNode(' '));b.append(document.createTextNode(t(text)));}b.addEventListener('click',event=>{event.stopPropagation();Promise.resolve(action(event)).catch(error=>toast(error.message));});return b;}
async function api(route,body){const res=await fetch('/api/'+route,{method:body===undefined?'GET':'POST',headers:{'x-cmcp-token':token,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});const value=await res.json();if(!res.ok)throw Error(data.preferences.language==='en'?(english[value.error]||t('操作未完成，请检查连接状态后重试。')):value.error);return value;}
window.cmcpNativeReply=(id,value,error)=>{const pending=nativePending.get(id);if(!pending)return;nativePending.delete(id);clearTimeout(pending.timer);error?pending.reject(Error(error)):pending.resolve(value);};
const nativePending=new Map();
function native(action,payload={}){if(!window.webkit?.messageHandlers?.cmcp)return Promise.reject(Error('Native host unavailable'));return new Promise((resolve,reject)=>{const id=++nativeSequence;const timer=['update','install-update','install-desktop-dependencies'].includes(action)?null:setTimeout(()=>{nativePending.delete(id);reject(Error('Native action timed out'));},180000);nativePending.set(id,{resolve,reject,timer});window.webkit.messageHandlers.cmcp.postMessage({id,action,payload});});}
function toast(message){notice.textContent=t(message);notice.classList.add('visible');clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>notice.classList.remove('visible'),5000);}
function theme(){
  const element=document.documentElement,chosen=data.preferences.theme;
  const value=chosen==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):chosen;
  if(element.dataset.theme!==value)element.dataset.theme=value;
  if(element.lang!==data.preferences.language)element.lang=data.preferences.language;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',theme);
function stateName(target){if(!target.enabled)return '已停止';return ({connected:'已连接',connecting:'连接中',unstable:'正在恢复',recovering:'正在恢复',configuring:'正在配置 Claude','config-error':'连接异常','waiting-login':'等待网页登录','waiting-pairing':'等待网页登录','waiting-authorization':'等待 MCP 授权',offline:'连接中',password:'需要更新密码',locked:'连接异常',expired:'连接异常',replaced:'连接已被接管',error:'连接异常'})[target.state]||'连接中';}
function icon(dataURL,large=false){const box=el('div','project-icon'+(large?' editor-icon':''));if(dataURL){const img=el('img');img.src=dataURL;img.alt='';box.append(img);}else box.append(glyph('monitor'));return box;}
function toolbar(title){const h=el('header');if(page!=='home')h.append(button('',()=>{editor=null;go('home');},{icon:'back',classes:'icon-button',title:'返回'}));h.append(el(page==='home'?'h1':'h2','',page==='home'?'CMCP':t(title)));if(page==='home'){const gear=button('',()=>go('settings'),{icon:'settings',classes:'icon-button soft gear',title:'设置'});gear.removeAttribute('title');gear.append(dot());const right=el('div','right');const add=button('添加设备',()=>openEditor(),{icon:'plus',classes:'primary'});add.removeAttribute('title');add.lastChild.replaceWith(el('span','add-device-label',t('添加设备')));right.append(add);const ring=el('div','update-ring');ring.hidden=true;ring.tabIndex=0;ring.setAttribute('role','progressbar');ring.setAttribute('aria-valuemin','0');ring.setAttribute('aria-valuemax','100');ring.dataset.focusKey='update:ring';ring.innerHTML='<svg viewBox="0 0 32 32" aria-hidden="true"><circle class="ring-track" cx="16" cy="16" r="12"/><circle class="ring-fill" cx="16" cy="16" r="12" pathLength="100"/><text class="ring-error" x="16" y="21">!</text></svg>';h.append(gear,ring,right);for(const [index,node]of [...h.querySelectorAll('button')].entries())node.dataset.focusKey='header:'+index;}return h;}
function dot(){const node=el('span','dot');node.hidden=true;node.setAttribute('aria-hidden','true');return node;}
let updateActive=false,updatePolling=false,updateChecking=false,updateUI=null;
Object.assign(english,{'正在检查当前安装':'Checking the current installation','正在获取更新信息':'Getting update information','正在下载更新':'Downloading update','正在校验下载文件':'Verifying the download','正在解压更新':'Extracting update','正在校验安装包':'Verifying the package','更新已准备，正在重新启动…':'Update verified. Restarting…','更新未完成':'Update did not complete','请稍候；验证完成前不会替换当前安装。':'Please wait. The current installation stays in place until verification succeeds.','下载连接失败，请检查网络或代理后点击更新重试。':'Download failed. Check the network or proxy, then click Update to retry.','下载超时，请检查网络后点击更新重试。':'The download timed out. Check the network, then click Update to retry.','下载文件校验失败，当前安装未替换，请点击更新重新下载。':'Download verification failed. The installation is unchanged. Click Update to download again.','没有找到有效的 Mac 更新包，请前往发布页检查。':'No valid Mac update package was found. Check the release page.','更新准备失败，当前安装未替换；可重试或在设置中打开日志文件夹。':'Update preparation failed. The installation is unchanged. Retry or open the log folder in Settings.'});
Object.assign(english,{'SSH 通道已停止；已打开的终端窗口不受影响。':'The SSH channel stopped. Open terminal windows are not affected.'});
Object.assign(english,{'浏览器':'Browser','系统默认浏览器':'System default browser','打开网页桌面时使用的浏览器。这里只列出这台 Mac 已安装的浏览器。':'The browser that opens shared web pages. Only browsers installed on this Mac are listed.','断开连接后关闭网页':'Close the web page on disconnect','网页在 CMCP 单独打开的 {0} 窗口中显示，断开连接时关闭这个窗口。这个窗口的登录状态与平时的浏览器分开，第一次需要登录一次。':'The page opens in a separate {0} window from CMCP, which closes on disconnect. Its sign-in is kept apart from your usual browser, so you sign in there once.','Safari 打开的网页 CMCP 无法关闭。请在上面选择 Chrome、Edge 或 Firefox。':'CMCP cannot close a page in Safari. Choose Chrome, Edge or Firefox above.','系统默认浏览器打开的网页 CMCP 无法关闭。请先在上面选择具体的浏览器。':'CMCP cannot close a page in the system default browser. Choose a specific browser above first.','SSH 登录时使用的终端。这里只列出这台 Mac 已安装的终端。':'The terminal used for SSH. Only terminals installed on this Mac are listed.','断开连接后关闭终端':'Close the terminal on disconnect','断开连接时结束这台设备的 SSH 会话，终端窗口随之关闭。只对之后打开的终端生效。':'Disconnecting ends this device\'s SSH session and closes its terminal window. Applies to terminals opened from now on.','SSH 通道已停止，终端窗口已关闭。':'SSH channel stopped and terminal windows closed.'});
Object.assign(english,{'外观':'Appearance','主题':'Theme','窗口':'Window','快捷方式':'Shortcuts','创建':'Create','打开':'Open','发布页':'Releases','本机文件夹':'Local folders','立即更新':'Update now','发现新版本':'New version','当前版本':'Current version','更新时会短暂断开连接。':'Connections drop briefly during the update.','查看每个版本的更新内容。':'See what changed in each version.','关闭时最小化到菜单栏':'Minimize to menu bar on close','开启时窗口隐藏到菜单栏，已连接的设备保持连接；关闭后，关闭窗口会退出并断开全部连接。':'When on, the window hides to the menu bar and connected devices stay connected. When off, closing the window exits and disconnects everything.','登录 Mac 后在菜单栏运行，不打开窗口；可以从菜单栏图标打开主界面。':'After you sign in to this Mac, CMCP runs in the menu bar without opening its window. Open it from the menu bar icon.','在桌面创建 CMCP 的替身。':'Create an alias to CMCP on the desktop.','快捷方式已创建。':'Desktop shortcut created.','设置 · 有可用更新':'Settings · Update available','正在检查…':'Checking…','检查失败，请重试':'Check failed. Try again.','断开全部连接，尽量移除云电脑上的 Claude 配置，并删除本机的程序、设置和保存的密码。':'Disconnects everything, removes the Claude configuration from cloud PCs where it can, and deletes the app, its settings and saved passwords from this Mac.'});
function renderUpdateProgress(){
  const u=data.updates||{};ringState=updateRing(u,ringState);
  let banner=root.querySelector('.update-banner');
  const stages={installed:'正在检查当前安装',release:'正在获取更新信息',download:'正在下载更新',checksum:'正在获取校验信息',extract:'正在解压更新',verify:'正在校验安装包',ready:'更新已下载并校验，等待安装确认',restart:'更新已准备，正在重新启动…'};
  const failed=u.state==='failed',title=t(failed?'更新未完成':stages[u.phase]||'正在获取更新信息');
  let detail=t('请稍候；验证完成前不会替换当前安装。'),percent=null;
  if(failed)detail=t(({network:'下载连接失败，请检查网络或代理后点击更新重试。',timeout:'下载超时，请检查网络后点击更新重试。',checksum:'下载文件校验失败，当前安装未替换，请点击更新重新下载。',release:'没有找到有效的 Mac 更新包，请前往发布页检查。'})[u.code]||'更新准备失败，当前安装未替换；可重试或在设置中打开日志文件夹。');
  else if(u.state==='ready'){percent=100;detail=t('当前版本仍在运行；点击“安装更新”后确认安装。');}
  else if(Number.isFinite(u.received)&&u.received>=0&&Number.isFinite(u.total)&&u.total>0&&u.received<=u.total){percent=Math.floor(u.received/u.total*100);detail=u.unit==='files'?`${u.received} / ${u.total} ${t('个文件')} · ${percent}%`:`${(u.received/1048576).toFixed(1)} / ${(u.total/1048576).toFixed(1)} MB · ${percent}%`;}
  const ring=root.querySelector('.update-ring');if(ring){ring.hidden=!ringState.visible;if(ringState.visible){ring.classList.toggle('failed',failed);ring.querySelector('.ring-fill').style.strokeDashoffset=String(100-ringState.percent);ring.setAttribute('aria-label',title);ring.setAttribute('aria-valuenow',String(ringState.percent));const hint=title+'\n'+(failed?'':t('总体进度（估算）')+'：'+ringState.percent+'%\n')+detail;ring.setAttribute('aria-valuetext',hint);if(ring.dataset.tooltip!==hint)ring.dataset.tooltip=hint;}}
  if(page!=='about'){banner?.remove();return;}
  if(!banner){banner=el('section','update-banner');banner.setAttribute('aria-live','polite');}
  const slot=root.querySelector('.update-slot');if(slot){if(banner.parentNode!==slot)slot.append(banner);}else{const main=root.querySelector('main');if(banner.parentNode!==main.parentNode)main.parentNode.insertBefore(banner,main);}
  banner.hidden=!ringState.visible;if(banner.hidden)return;
  banner.classList.toggle('failed',failed);const meter=el('progress');meter.max=100;if(percent!==null)meter.value=percent;
  banner.replaceChildren(el('strong','',title),el('p','muted',detail));if(!failed)banner.append(meter);
}
function syncUpdates(){
  const view=updateView(data.updates,updateChecking,updateActive);
  for(const node of root.querySelectorAll('.dot'))node.hidden=!view.offered;
  const gear=root.querySelector('.gear');if(gear){const label=t(view.offered?'设置 · 有可用更新':'设置');gear.removeAttribute('title');delete gear.dataset.tooltip;gear.setAttribute('aria-label',label);}
  if(updateUI){const {run,check,checkDetail,title,detail}=updateUI,label=t(view.button);title.textContent=view.offered?`${t('发现新版本')} ${view.version||''}`.trim():'CMCP '+data.version;detail.textContent=view.offered?`${t('当前版本')} ${data.version} · ${t(view.prepared?'更新已下载并校验，可稍后安装。':'下载并校验后，由你确认是否安装。')}`:[String(data.platform||'').replace('macos-','macOS '),view.status&&t(view.status)].filter(Boolean).join(' · ');run.textContent=label;run.title=label;run.setAttribute('aria-label',label);run.disabled=view.busy||!view.offered||(view.prepared&&!!dependencyInstall);const checkLabel=t(updateChecking?'正在检查…':'检查更新');check.textContent=checkLabel;check.title=checkLabel;check.setAttribute('aria-label',checkLabel);check.disabled=view.busy;checkDetail.textContent=t(view.status||'重新获取最新版本，包括已发现更新之后发布的版本。');}
  renderUpdateProgress();
}
// While an update runs the backend reports its old state until the download starts.
async function refreshUpdateProgress(){if(updatePolling)return;updatePolling=true;try{const value=await api('state');if(!updateActive||['updating','failed','ready'].includes(value.updates?.state)){data.updates=value.updates;syncUpdates();}}catch{}finally{updatePolling=false;}}
async function checkUpdates(){if(updateActive||updateChecking)return;updateChecking=true;syncUpdates();try{data.updates=await api('update/check',{});}catch{if(!updateView(data.updates).offered)data.updates={state:'error',version:null};}finally{updateChecking=false;syncUpdates();}}
async function installUpdate(){if(updateActive||updateChecking)return;const version=data.updates?.version||null,prepared=data.updates?.state==='ready';updateActive=true;if(!prepared)data.updates={state:'updating',phase:'release',version};syncUpdates();const timer=setInterval(refreshUpdateProgress,500);try{const value=await native(prepared?'install-update':'update');if(value?.prepared)data.updates={state:'ready',phase:'ready',version:value.version,received:1,total:1};}catch{await refreshUpdateProgress();if(data.updates?.state!=='failed')data.updates={state:'failed',code:'prepare',version};}finally{clearInterval(timer);updateActive=false;syncUpdates();}}
// `at` only says when a state was last reported, and nothing on the page shows it.
function listView(){return JSON.stringify([data.targets,data.preferences.language],(key,value)=>key==='at'?undefined:value);}
// Rebuilding only on a real change keeps the 2 s refresh from disturbing focus, tooltips or a press in progress.
function applyState(next){
  const before=JSON.stringify(data.updates),language=data.preferences.language;
  data=updateActive?{...next,updates:data.updates}:next;
  theme();
  if(page==='home'&&language!==data.preferences.language)render();
  else syncHomeWhenIdle();
  if(JSON.stringify(data.updates)!==before)syncUpdates();
}
async function refresh(){
  const request=++refreshRequest;
  try{const next=await api('state');if(request===refreshRequest)applyState(next);}
  catch(error){if(token&&request===refreshRequest)toast(error.message);}
}
const channelText={
  '网址 MCP':'URL MCP','SSH MCP':'SSH MCP','已连接':'Connected','正在恢复':'Reconnecting',
  '连接中':'Connecting','连接异常':'Connection failed','不可用':'Unavailable',
  '网页 SSH 隧道不可用':'SSH web tunnel unavailable','ClaudeWeb 网页不可用':'ClaudeWeb page unavailable',
};
Object.assign(english,{'等待 MCP 授权':'Waiting for MCP authorization','请打开 ClaudeWeb 完成设备登录':'Open ClaudeWeb to finish signing in.','请在 ClaudeWeb 的账户设置中开启「授权 MCP」':'Turn on Authorize MCP in ClaudeWeb account settings.'});
function progress(target){
  if(target.state==='waiting-pairing')return t('请打开 ClaudeWeb 完成设备登录');
  if(target.state==='waiting-authorization'){
    const suffix='请在 ClaudeWeb 的账户设置中开启「授权 MCP」';
    if(data.preferences.language!=='en'&&target.message)return target.message;
    if(target.message&&target.message.endsWith(' · '+suffix))return target.message.slice(0,-(suffix.length+3))+' · '+t(suffix);
    return t(suffix);
  }
  if(target.message){
    if(data.preferences.language!=='en')return target.message;
    const parts=target.message.split(' · ').map(part=>part.split('：'));
    if(parts.every(part=>part.length<=2&&part.every(value=>Object.hasOwn(channelText,value)))){
      return parts.map(part=>part.map(value=>channelText[value]).join(': ')).join(' · ');
    }
  }
  return t(target.state==='connected'?'已连接，可以使用本机工具。':target.state==='waiting-login'?'请在打开的 ClaudeWeb 中完成登录。':!target.enabled?'已停止连接。':'正在等待连接恢复。');
}
async function connect(target){target=connectionFor(target);if(!target.url)return toast(target.route==='ssh'?'还没有配置此打开对象的 SSH 隧道，请编辑设备后再连接。':'还没有填写 ClaudeWeb 地址，请编辑设备后再连接。');if(busy.has(target.id)&&!target.enabled)return;busy.add(target.id);selected=target.id;render();const opening=[...root.querySelectorAll('.card')].find(node=>node.dataset.id===target.id);if(opening&&!expanded.has(target.id)){void opening.offsetHeight;setExpanded(opening,true);}try{if(target.enabled){await api('targets/stop',{id:target.id});}else{await api('targets/start',{id:target.id});await refresh();const value=await api('targets/open',{id:target.id});if(!value.opened)await native('open',{url:value.url});}}finally{busy.delete(target.id);await refresh();}}
function clientState(target,running){if(!target.enabled)return '已断开';if(['connected','configuring','config-error'].includes(target.state))return running?'已连接':'未运行';if(['recovering','unstable','connecting','offline','waiting-login'].includes(target.state))return running?'正在重连':'未运行';return '已断开';}
function sshStateName(value){return ({ready:'已连接',failed:'连接异常',recovering:'正在恢复',connecting:'连接中'})[value]||'已停止';}
function usesCloudcli(target){return target.loginMode==='cloudcli';}
function connectionFor(target){if(target.route==='ssh'&&!usesSsh(target))return {...target,...target.tunnels?.[target.loginMode||'web'],authMode:usesCloudcli(target)?'cloudcli':'shared-browser'};return !usesCloudcli(target)?target:{...target,url:'',state:'stopped',enabled:false,message:'已停止',...target.cloudcli,authMode:'cloudcli'};}
function usesSsh(target){return target.loginMode?target.loginMode==='ssh':!!target.ssh?.active;}
function activeSsh(target){return usesSsh(target)?target.ssh||{address:'',command:'',missing:true}:null;}
async function openTerminal(target){if(!target.ssh)return toast('还没有填写 SSH 信息，请编辑设备后再连接。');selected=target.id;await api('targets/terminal',{id:target.id});toast('已打开终端');}
async function switchLogin(target,mode){selected=target.id;await api('targets/login',{id:target.id,mode:mode|| (usesCloudcli(target)?'ssh':'cloudcli')});await refresh();const identity=[...root.querySelectorAll('.card')].find(node=>node.dataset.id===target.id)?.querySelector('.identity');if(identity&&!matchMedia('(prefers-reduced-motion: reduce)').matches){reveal.start();identity.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'cubic-bezier(.2,.7,.2,1)'});}}
// A CloudCLI installed without WebDesktop: its tools go through the device's SSH channel.
function selfHostedCloudcli(target){return usesCloudcli(target)&&['self-hosted','claudeweb'].includes(target.cloudcliKind);}
function setupOffered(target){return usesCloudcli(target)&&target.cloudcliKind!=='webdesktop'&&(!!target.ssh||['self-hosted','claudeweb'].includes(target.cloudcliKind));}
let setupDialog=null;
function closeSetup(){setupDialog?.remove();setupDialog=null;}
// One dialog for the whole run. It lives outside #app, so the list refresh never replaces it.
async function setupCloudcli(target,installing=false){
  if(installing){
    if(!target.ssh){openEditor(data.targets.find(d=>d.id===target.id)||target,'ssh');return;}
    const text=t('通过 SSH 搭建 ClaudeWeb 并保存登录密码？首次安装会更改系统设置，包括禁用 IPv6。')+'\n'+target.ssh.address+
      (target.ssh.bindDomain?'\nCloudflare · '+target.ssh.domain:'\nSSH · 127.0.0.1:3001');
    if(!await native('confirm',{text}))return;
  }
  const title=installing?'搭建 ClaudeWeb':'初始化／修复 ClaudeWeb 连接';
  if(!target.ssh){toast((target.cloudcliKind==='claudeweb'?'ClaudeWeb 独立版':'自行安装的 CloudCLI ')+'需要 SSH 信息：本机工具经此设备的 SSH 后台通道连接，请在“SSH 登录”中填写。');openEditor(data.targets.find(d=>d.id===target.id)||target,'ssh');return;}
  closeSetup();const overlay=el('div','modal'),panel=el('div','modal-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label',t(title));overlay.append(panel);document.body.append(overlay);setupDialog=overlay;
  const show=(...nodes)=>{panel.replaceChildren(el('h3','',t(title)),...nodes);};
  const list=items=>{const ul=el('ul','modal-list');for(const item of items)ul.append(el('li','',item));return ul;};
  const log=el('div','deploy-log'),clock=el('p','muted');
  log.setAttribute('role','log');
  const stamp=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(x=>String(x).padStart(2,'0')).join(':');
  function updateLog(view){
    if(!installing||!view.steps)return;
    clock.textContent=stamp(view.elapsed)+'  ·  '+(target.label||target.ssh.address);
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<8;
    for(const step of view.steps.slice(log.childElementCount)){
      log.append(el('div','',stamp(step.elapsed)+'    '+step.message));
    }
    if(follow)log.scrollTop=log.scrollHeight;
  }
  const finish=result=>{const actions=el('div','modal-actions');actions.append(button('关闭',closeSetup));if(result.ok)actions.append(button('打开 ClaudeWeb',async()=>{closeSetup();const current=connectionFor(data.targets.find(d=>d.id===target.id)||target);try{if(!current.enabled){await api('targets/start',{id:target.id});await refresh();}const value=await api('targets/open',{id:target.id});if(!value.opened)await native('open',{url:value.url});}catch(error){toast(error.message);}},{classes:'primary',icon:'monitor'}));show(el('p',result.ok?'':'danger',result.message),...(result.summary?.length?[list(result.summary)]:[]),...(log.childElementCount?[clock,log]:[]),actions);refresh();};
  const poll=async()=>{while(setupDialog===overlay){const view=await api('targets/cloudcli-setup/status',{id:target.id}).catch(()=>null);if(!view)return finish({ok:false,message:t("连接中断，请检查搭建结果。")});if(installing&&!log.isConnected)show(clock,log);updateLog(view);if(view.phase==='done')return finish(view.result||{ok:false,message:'初始化未完成'});if(!installing)show(el('p','muted',view.progress||t('正在处理…')));await new Promise(r=>setTimeout(r,800));}};
  show(el('p','muted',t(installing?'正在通过 SSH 搭建 ClaudeWeb…':'正在通过 SSH 检查 VPS（只读）…')));
  let view;try{view=await api(installing?'targets/install':'targets/cloudcli-setup',{id:target.id});}catch(error){return finish({ok:false,message:error.message});}
  updateLog(view);
  if(view.phase==='done')return finish(view.result);
  if(view.phase!=='confirm')return poll();
  const plan=view.plan,nodes=[el('p','muted',t('检查结果')),list(plan.summary)];let password=null;
  if(plan.steps.length){nodes.push(el('p','',t('将要进行以下修改，确认后只执行一次：')),list(plan.steps));}else nodes.push(el('p','',t('无需修改，确认后启动本机工具通道并核对结果。')));
  if(plan.needsPassword){password=el('input');password.type='password';password.autocomplete='off';password.placeholder=t('sudo 密码（只用于这一次，不会保存）');password.setAttribute('aria-label',t('sudo 密码'));nodes.push(password);}
  const actions=el('div','modal-actions'),go=button(plan.steps.length?'确认修改':'继续',async()=>{const value=password?password.value:undefined;if(password)password.value='';go.disabled=true;try{await api('targets/cloudcli-setup/answer',{id:target.id,ok:true,...value!==undefined?{password:value}:{}});}catch(error){return finish({ok:false,message:error.message});}poll();},{classes:'primary'});
  actions.append(button('取消',async()=>{await api('targets/cloudcli-setup/answer',{id:target.id,ok:false}).catch(()=>{});closeSetup();refresh();}),go);nodes.push(actions);show(...nodes);(password||go).focus();
}
function details(target){const wrap=el('div','detail-wrap'),box=el('div','detail'),ssh=activeSsh(target);const rows=ssh?[['SSH 地址',ssh.address],['登录方式',ssh.missing?'SSH':'SSH · '+t(ssh.method==='key'?'公钥':'密码')]]:[['连接状态',t(stateName(target))],['登录方式',t('ClaudeWeb 登录')]];if(!ssh&&target.clients)rows.push(['Claude Desktop',t(clientState(target,target.clients.desktop))],['CLI',t(clientState(target,target.clients.cli))]);const selfHosted=!ssh&&selfHostedCloudcli(target);if(selfHosted&&target.sshState)rows.push(['本机工具通道',target.ssh?t(sshStateName(target.sshState)):t('需要 SSH 信息')]);for(const [label,value]of rows){const row=el('div','data-row');row.append(el('span','muted',t(label)),el('span','',value));box.append(row);}box.append(el('p','progress muted',ssh?t('点击“打开终端”，用设置里选定的终端连接这台设备。SSH 不经过 MCP 连接。')+(target.url&&target.enabled?' '+t('ClaudeWeb 连接')+'：'+t(stateName(target)):''):progress(target)));const actions=el('div','detail-actions');actions.append(ssh?button('打开终端',()=>openTerminal(target),{icon:'terminal'}):button('打开 ClaudeWeb',async()=>{if(!target.url)return toast(target.route==='ssh'?'还没有配置此打开对象的 SSH 隧道，请编辑设备后再连接。':'还没有填写 ClaudeWeb 地址，请编辑设备后再连接。');const value=await api('targets/open',{id:target.id});if(!value.opened)await native('open',{url:value.url});},{icon:'globe'}),button('停止连接',async()=>{if(ssh){const result=await api('targets/ssh-stop',{id:target.id});toast(result.closedTerminals?'SSH 通道已停止，终端窗口已关闭。':'SSH 通道已停止；已打开的终端窗口不受影响。');}else await api('targets/stop',{id:target.id});await refresh();},{icon:'stop',classes:'danger'}),button('查看日志',()=>native('logs'),{icon:'logs'}));actions.children[1].disabled=ssh?!target.sshState:!target.enabled;
  const deploy=button('点击搭建 ClaudeWeb',()=>setupCloudcli(target,true),{icon:'deploy'});
  deploy.disabled=['checking','confirm','running'].includes(target.setup);
  actions.append(deploy);if(!ssh&&setupOffered(target)){const setup=button('初始化／修复 ClaudeWeb 连接',()=>setupCloudcli(target),{icon:'settings',classes:'soft setup-action',title:'通过 SSH 检查 VPS，只补上缺少的 Claude CLI 和 MCP 条目'});setup.disabled=['checking','confirm','running'].includes(target.setup);actions.append(setup);}box.append(actions);wrap.append(box);return wrap;}
function setExpanded(node,value){value?expanded.add(node.dataset.id):expanded.delete(node.dataset.id);reveal.start();node.classList.toggle('expanded',value);node.querySelector('.card-head').setAttribute('aria-expanded',String(value));const arrow=node.querySelector('.card-tail').lastChild,label=t(value?'收起详情':'展开详情');arrow.replaceChildren(glyph(value?'up':'down'));arrow.title=label;arrow.setAttribute('aria-label',label);}
function card(target){const device=target;target=connectionFor(target);const card=el('section','card'+(selected===target.id?' selected':'')+(expanded.has(target.id)?' expanded':''));card.dataset.id=target.id;cardViews.set(card,cardView(device));const head=el('div','card-head');head.tabIndex=0;head.setAttribute('role','button');head.setAttribute('aria-expanded',String(expanded.has(target.id)));const toggle=()=>{selected=target.id;for(const node of root.querySelectorAll('.card'))node.classList.toggle('selected',node===card);setExpanded(card,!expanded.has(target.id));};head.addEventListener('click',event=>{if(!event.target.closest('button,.grip,.select-field'))toggle();});head.addEventListener('keydown',event=>{if(event.target===head&&(event.key==='Enter'||event.key===' ')){event.preventDefault();toggle();}});
  const grip=el('span','grip','⠿');grip.title=t('排序');grip.addEventListener('pointerdown',event=>startSort(event,card));const badge=icon(target.icon);badge.classList.add('device-note');if(target.note){badge.dataset.tooltip=target.note;badge.tabIndex=0;badge.setAttribute('aria-label',t('备注'));}head.append(grip,badge);const identity=el('div','identity'+(target.hideAddress?' address-hidden':''));const ssh=activeSsh(target);identity.append(el('strong','',target.hideAddress&&target.customLabel===false?t('未命名设备'):target.label));if(!target.hideAddress)identity.append(el('span','url',ssh||target.route==='ssh'?target.ssh?.host||'':target.url));head.append(identity);
  const tail=el('div','card-tail'),actions=el('div','actions'),label=el('span','state-label '+((ssh?target.sshState==='ready':target.state==='connected'&&target.enabled)?'connected':''),(ssh?'Terminal':'ClaudeWeb')+' · '+t(ssh?sshStateName(target.sshState):stateName(target)));let connectText=target.enabled?(['recovering','unstable'].includes(target.state)?'正在恢复':target.state==='connected'?'成功连接':'连接中'):'未连接';const connectButton=ssh?button('打开终端',()=>openTerminal(target),{icon:'terminal',classes:'connect soft',title:'用设置里选定的终端连接这台设备'}):button(connectText,()=>connect(target),{icon:target.enabled?(target.state==='connected'?'check':'stop'):'play',classes:'connect '+(target.enabled&&target.state==='connected'?'primary':'soft'),title:target.enabled?'停止连接':'未连接'});const appField=dropdown('打开对象',[['cloudcli','ClaudeWeb'],...(ssh||target.route==='ssh'?[['ssh','Terminal']]:[])],usesSsh(target)?'ssh':usesCloudcli(target)?'cloudcli':'web',value=>switchLogin(device,value)),routeField=dropdown('连接方式',[['url',t('网址直连')],['ssh',ssh?'SSH':t('SSH 隧道')]],usesSsh(target)||target.route==='ssh'?'ssh':'url',async value=>{await api('targets/route',{id:target.id,route:value});await refresh();});appField.classList.add('card-app-choice');routeField.classList.add('card-route-choice');appField.querySelector('.select-box').dataset.focusKey=target.id+':app';routeField.querySelector('.select-box').dataset.focusKey=target.id+':route';actions.append(appField,routeField,connectButton,button('',()=>openEditor(device),{icon:'edit',classes:'icon-button',title:'编辑'}),button('',async()=>{const text=ssh||target.route==='ssh'?target.ssh?.host:target.url;if(!text)return;await native('copy',{text});toast('已复制');},{icon:'copy',classes:'icon-button',title:ssh?'复制 IP':'复制地址'}),button('',async()=>{const result=await native('confirm',{text:t('确定删除此连接？')});if(result){await api('targets/delete',{id:target.id});expanded.delete(target.id);await refresh();}},{icon:'delete',classes:'icon-button danger',title:'删除'}));tail.append(label,actions,button('',toggle,{icon:expanded.has(target.id)?'up':'down',classes:'icon-button',title:expanded.has(target.id)?'收起详情':'展开详情'}));head.append(tail);card.append(head);const accordion=el('div','accordion'),inner=el('div');inner.append(details(target));accordion.append(inner);card.append(accordion);
  head.dataset.focusKey=target.id;for(const [index,node]of [...card.querySelectorAll('button')].entries())node.dataset.focusKey=target.id+':'+index;
  return card;
}

let cancelSort;
function startSort(event,card){
  if(event.button!==0||!event.isPrimary||dragId)return;
  event.preventDefault();
  deviceScroll.cancel();
  const grip=event.currentTarget,id=event.pointerId,start=event.clientY;
  grip.setPointerCapture(id);
  dragId=card.dataset.id;
  const others=[...card.parentNode.children].filter(node=>node!==card);
  const header=root.querySelector('header');
  let y=start,frame=null,last=0,remainder=0,marker=null,active=false;
  function slot(){
    return others.find(node=>{
      const bounds=node.getBoundingClientRect();
      return y<bounds.top+bounds.height/2;
    });
  }
  function tick(time){
    frame=null;
    if(!card.isConnected||!grip.hasPointerCapture(id)){finish(false);return;}
    const speed=edgeScrollSpeed(y,header?.getBoundingClientRect().bottom||0,window.innerHeight);
    if(speed){
      remainder+=speed*Math.min(50,time-last)/1000;
      const distance=Math.trunc(remainder);remainder-=distance;
      if(distance)window.scrollBy(0,distance);
    }
    last=time;
    const before=slot(),next=before||others.at(-1);
    const side=before?'drop-before':'drop-after';
    if(next!==marker||!marker?.classList.contains(side)){
      marker?.classList.remove('drop-before','drop-after');
      marker=next;marker?.classList.add(side);
    }
    if(speed)frame=requestAnimationFrame(tick);
  }
  function queue(){
    if(active&&frame===null){last=performance.now();frame=requestAnimationFrame(tick);}
  }
  function move(e){
    if(e.pointerId!==id)return;
    if(e.pointerType==='mouse'&&!(e.buttons&1)){finish(true);return;}
    y=e.clientY;
    if(!active&&Math.abs(y-start)>=4){
      active=true;card.classList.add('dragging');
    }
    queue();
  }
  function up(e){if(e.pointerId===id){y=e.clientY;finish(true);}}
  function escape(e){if(e.key==='Escape')finish(false);}
  function cancel(){finish(false);}
  function finish(commit){
    if(cancelSort!==cancel)return;
    deviceScroll.cancel();
    if(frame!==null)cancelAnimationFrame(frame);
    grip.removeEventListener('pointermove',move);
    grip.removeEventListener('pointerup',up);
    grip.removeEventListener('lostpointercapture',cancel);
    grip.removeEventListener('pointercancel',cancel);
    window.removeEventListener('keydown',escape);
    window.removeEventListener('blur',cancel);
    window.removeEventListener('scroll',queue);
    if(grip.hasPointerCapture(id))grip.releasePointerCapture(id);
    card.classList.remove('dragging');
    marker?.classList.remove('drop-before','drop-after');
    dragId=cancelSort=null;
    if(active&&commit&&card.isConnected)saveSort(card,slot());
    postponeHomeSync();
  }
  cancelSort=cancel;
  grip.addEventListener('pointermove',move);
  grip.addEventListener('pointerup',up);
  grip.addEventListener('pointercancel',cancel);
  grip.addEventListener('lostpointercapture',cancel);
  window.addEventListener('keydown',escape);
  window.addEventListener('blur',cancel);
  window.addEventListener('scroll',queue,{passive:true});
}
async function saveSort(card,before){
  if(card.nextElementSibling===before||(!before&&!card.nextElementSibling))return;
  const targets=data.targets.slice(),from=targets.findIndex(t=>t.id===card.dataset.id);
  if(from<0)return;
  const [moving]=targets.splice(from,1);
  const to=before?targets.findIndex(t=>t.id===before.dataset.id):targets.length;
  if(to<0)return;
  targets.splice(to,0,moving);
  const old=new Map([...card.parentNode.children].map(c=>[c,c.getBoundingClientRect().top]));
  data.targets=targets;
  const scroll=window.scrollY;
  card.parentNode.insertBefore(card,before||null);
  window.scrollTo(0,scroll);
  renderedView=listView();
  if(!reducedMotion.matches)for(const [c,top] of old){
    const bounds=c.getBoundingClientRect(),delta=top-bounds.top;
    if(delta&&bounds.bottom>0&&bounds.top<window.innerHeight&&Math.abs(delta)<window.innerHeight)
      c.animate([{transform:'translateY('+delta+'px)'},{transform:'translateY(0)'}],{duration:160,easing:'ease-out'});
  }
  ++refreshRequest;
  try{await api('targets/order',{ids:targets.map(t=>t.id)});}
  catch(e){toast(e.message);await refresh();}
}
function cardView(target){return JSON.stringify(target,(key,value)=>key==='at'?undefined:value);}
function fillHeading(heading){
  const connected=data.targets.filter(t=>t.sshState==='ready'||t.cloudcli?.enabled&&t.cloudcli.state==='connected'||t.enabled&&t.state==='connected').length;
  heading.replaceChildren(el('strong','',t('设备')+' · '+data.targets.length),el('p','muted',`${connected} ${t('已连接')} · ${t('每台设备独立控制')}`));
}
function emptyList(){return el('div','empty',t('暂无设备，点击右上角添加。'));}
function home(main){
  const heading=el('div','heading'),list=el('div','cards');
  fillHeading(heading);
  for(const target of data.targets)list.append(card(target));
  if(!data.targets.length)list.append(emptyList());
  main.append(heading,list);
}
function syncHomeWhenIdle(){
  if(page!=='home'||dragId||reveal.active()||deviceScroll.active()||scrollIdle)return;
  const view=listView(),list=root.querySelector('.cards');
  if(view===renderedView)return;
  if(!list){render();return;}
  hideMenu();
  const focus=document.activeElement,focusKey=focus?.dataset.focusKey,focusId=focus?.closest('.card')?.dataset.id;
  const existing=new Map(Array.from(list.children,node=>[node.dataset.id,node]));
  const ids=new Set(data.targets.map(target=>target.id));
  for(const [id,node] of existing)if(!ids.has(id)){node.remove();existing.delete(id);}
  if(!data.targets.length)list.replaceChildren(emptyList());
  let position=list.firstElementChild;
  for(const target of data.targets){
    const old=existing.get(target.id);
    const node=old&&cardViews.get(old)===cardView(target)?old:card(target);
    if(old&&old!==node){if(position===old)position=node;old.replaceWith(node);}
    if(position!==node)list.insertBefore(node,position);
    position=node.nextElementSibling;
  }
  fillHeading(root.querySelector('.heading'));
  renderedView=view;
  if(focusId&&!focus.isConnected){
    if(focusKey)restoreFocus(focusKey);
    else Array.from(list.children).find(node=>node.dataset.id===focusId)?.querySelector('.card-head').focus({preventScroll:true});
  }
}
function postponeHomeSync(){
  clearTimeout(scrollIdle);
  scrollIdle=setTimeout(()=>{scrollIdle=0;syncHomeWhenIdle();},130);
}
window.addEventListener('wheel',event=>{
  if(page!=='home'||reducedMotion.matches||document.querySelector('.modal')||event.defaultPrevented||!event.cancelable)return;
  if(deviceScroll.wheel(event,document.documentElement.clientHeight)){
    event.preventDefault();
    postponeHomeSync();
  }
},{passive:false});
window.addEventListener('scroll',()=>{if(page==='home')postponeHomeSync();},{passive:true});
reducedMotion.addEventListener('change',()=>deviceScroll.cancel());
const editorTabs={general:['常规','profile'],web:['网址登录','monitor'],ssh:['SSH 登录','terminal']};
function openEditor(target,category='general'){const ssh=target?.ssh;editor={id:target?.id||'',label:target?.label||'',note:target?.note||'',hideAddress:target?.hideAddress===true,icon:target?.icon||'',category,cloudUrl:target?.cloudcli?.url||'',cloudPassword:'',cloudAutoLogin:target?.cloudcli?.autoLogin===true,cloudHasSavedPassword:target?.cloudcli?.hasSavedPassword===true,host:ssh?.host||'',port:String(ssh?.port||22),username:ssh?.username||'',method:ssh?.method||'password',keyPath:ssh?.keyPath||'',secret:'',saved:ssh||null,domain:ssh?.domain||'',zoneId:ssh?.zoneId||'',accountId:ssh?.accountId||'',token:'',bindDomain:ssh?.bindDomain===true,forgetSecret:false,preferSsh:!!target&&usesSsh(target),cloudcliTunnel:ssh?.cloudcliTunnel===true,cloudcliPort:String(ssh?.cloudcliPort??3001),cloudcliTunnelPassword:'',cloudcliTunnelAuto:ssh?.cloudcliAutoLogin===true,dualConnection:ssh?.dualConnection===true};go('editor');}
const editorHasCloud=()=>editor.cloudUrl.trim()!=='';
const editorHasSsh=()=>!!(editor.host.trim()||editor.username.trim()||(editor.method==='key'&&editor.keyPath.trim()));
// A saved secret is kept only for the same server, user and method; the backend decides the same way.
function secretKept(){const s=editor.saved;return !!s?.hasSecret&&!editor.forgetSecret&&s.method===editor.method&&s.host.toLowerCase()===editor.host.trim().toLowerCase()&&s.username===editor.username.trim()&&(s.method!=='key'||s.keyPath===editor.keyPath.trim());}
function editorMarks(){for(const [value,has]of [['web',editorHasCloud()],['ssh',editorHasSsh()]]){const node=root.querySelector(`.settings-nav [data-value=${value}] .filled`);if(node)node.hidden=!has;}}
function revealPassword(input,tunnel){
  return button('',async()=>{
    if(input.type==='text'){
      input.type='password';
      if(input.readOnly){input.value='';input.readOnly=false;}
      return;
    }
    if(!input.value){
      const saved=editor;
      const {password}=await api('targets/reveal',{id:saved.id,tunnel});
      if(saved!==editor||!input.isConnected||input.value)return;
      input.readOnly=true;input.value=password;
    }
    input.type='text';
  },{icon:'eye',classes:'icon-button',title:'显示密码'});
}
function editInput(key,type,hint,{disabled=false,focus=key}={}){const input=el('input');input.type=type;input.value=editor[key];input.placeholder=hint?t(hint):'';input.disabled=disabled;input.autocomplete=type==='password'?'new-password':'off';input.spellcheck=false;input.dataset.focusKey='edit:'+focus;input.addEventListener('input',()=>{editor[key]=input.value;editorMarks();});return input;}
function replaceEditorColumn(){hideMenu();root.querySelector('.editor-column')?.replaceWith(editorColumn());editorMarks();}
function editorColumn(){const column=el('div','settings-column editor-column');
  const section=(title,note,...rows)=>{const s=el('section','settings-section'),card=el('div','set-card');card.append(...rows);s.append(el('h3','',t(title)),card);if(note)s.append(el('p','hint',t(note)));column.append(s);};
  const row=(title,...controls)=>{const node=el('div','edit-row'),box=el('div','edit-control');box.append(...controls);if(controls.some(control=>control.classList.contains('switch')))node.classList.add('edit-toggle');node.append(el('span','edit-label',t(title)),box);return node;};
  if(editor.category==='general'){
    const picker=el('input');picker.type='file';picker.accept='image/png,image/jpeg,image/x-icon';picker.hidden=true;picker.addEventListener('change',()=>{const file=picker.files[0];if(!file)return;if(file.size>250000)return toast('图标过大，请选择较小的图片。');if(!['image/png','image/jpeg','image/x-icon','image/vnd.microsoft.icon'].includes(file.type))return toast('请选择 PNG、JPEG 或 ICO 图片。');const reader=new FileReader();reader.onload=()=>{editor.icon=reader.result;replaceEditorColumn();};reader.readAsDataURL(file);});
    const spacer=el('span','edit-grow');
    const note=el('textarea');note.value=editor.note;note.maxLength=200;note.rows=2;note.dataset.focusKey='edit:note';note.addEventListener('input',()=>editor.note=note.value);
    section('外观','',row('图标',icon(editor.icon),spacer,button('选择本机图片',()=>picker.click(),{classes:'soft'}),button('恢复默认',()=>{editor.icon='';replaceEditorColumn();}),picker),row('名称',editInput('label','text','')),row('备注',note));
    const hide=el('input','switch');hide.type='checkbox';hide.setAttribute('role','switch');hide.setAttribute('aria-label',t('隐藏卡片中的网址和IP'));hide.checked=editor.hideAddress;hide.dataset.focusKey='edit:hideAddress';hide.addEventListener('change',()=>editor.hideAddress=hide.checked);section('显示','',row('隐藏卡片中的网址和IP',hide));
  }else if(editor.category==='web'){
    {const password=editInput('cloudPassword','password',editor.cloudHasSavedPassword?'密码已保存在钥匙串，同一地址留空保留。':'手动 ClaudeWeb 登录可留空');
    const remember=el('input','switch');remember.type='checkbox';remember.setAttribute('role','switch');remember.setAttribute('aria-label',t('记住密码'));remember.checked=editor.cloudAutoLogin;remember.dataset.focusKey='edit:cloudAutoLogin';remember.addEventListener('change',()=>editor.cloudAutoLogin=remember.checked);
    section('ClaudeWeb','',row('ClaudeWeb 地址',editInput('cloudUrl','url','https://')),row('密码',password,revealPassword(password,false)));
    section('自动登录','保存时不登录；启动连接后使用保存的密码自动尝试一次。',row('记住密码',remember));
    }
  }else{
    const key=editor.method==='key',kept=secretKept();
    const method=dropdown('方法',[['password',t('密码')],['key',t('公钥')]],editor.method,value=>{editor.method=value;replaceEditorColumn();});
    const secret=editInput('secret','password',kept?'已保存在钥匙串，留空保留':'可留空，连接时在终端输入');
    const secretRow=row(key?'私钥口令':'密码',secret,...(kept?[button('清除',()=>{editor.forgetSecret=true;editor.secret='';replaceEditorColumn();},{classes:'soft'})]:[]));
    const browse=button('浏览…',async()=>{const chosen=await native('pickKey');if(chosen){editor.keyPath=chosen;replaceEditorColumn();}},{classes:'soft',title:'选择私钥文件'});browse.disabled=!key;
    const keyRow=row('私钥',editInput('keyPath','text','',{disabled:!key}),browse);keyRow.classList.toggle('off',!key);
    section('连接','搭建 ClaudeWeb 需要 root 或免密 sudo。',row('主机',editInput('host','text','域名或 IP')),row('端口',Object.assign(editInput('port','text',''),{className:'edit-short'})));
    section('认证','',row('方法',method),row('用户名',editInput('username','text','root')),...(key?[keyRow,secretRow]:[secretRow,keyRow]));
    const toggle=(key,label)=>{
      const s=el('input','switch');s.type='checkbox';s.setAttribute('role','switch');s.setAttribute('aria-label',t(label));
      s.checked=editor[key];s.dataset.focusKey='edit:'+key;s.addEventListener('change',()=>editor[key]=s.checked);return s;
    };
    const pass=editInput('cloudcliTunnelPassword','password','手动登录可留空；已保存的密码留空保留');
    section('ClaudeWeb','同时填写同一台 VPS 的 ClaudeWeb 网址和 SSH 信息时生效。启用后，本机工具可在两条通道间切换，Claude 只显示一个本机连接器。',
      row('启用 SSH 隧道',toggle('cloudcliTunnel','启用 SSH 隧道')),row('服务端口',editInput('cloudcliPort','text','')),
      row('访问密码',pass,revealPassword(pass,true)),row('自动登录',toggle('cloudcliTunnelAuto','自动登录')),
      row('启用 SSH 与网址双通道连接',toggle('dualConnection','启用 SSH 与网址双通道连接')));
    section('Cloudflare 域名（可选）','填写 Cloudflare 托管的根域名。开启后，搭建时会创建随机子域名并绑定，不会替换已有域名。',
      row('域名',editInput('domain','text','example.com')),row('区域 ID (Zone ID)',editInput('zoneId','text','')),
      row('账户 ID',editInput('accountId','text','')),row('API Token',editInput('token','password',editor.saved?.hasToken?'已加密保存；留空保留':'')),
      row('搭建时绑定域名',toggle('bindDomain','搭建时绑定域名')));
    section('Terminal','使用上方的 SSH 凭据打开终端；终端程序可在设置的连接页面选择。');
  }
  return column;}
function editorHeading(head){const [title,name]=editorTabs[editor.category];head.replaceChildren(glyph(name),el('h2','',t(title)));}
function showEditorTab(next,nav,head){if(editor.category===next)return;hideMenu();const names=Object.keys(editorTabs),direction=Math.sign(names.indexOf(next)-names.indexOf(editor.category));editor.category=next;markChosen(nav,next);editorHeading(head);const column=editorColumn();root.querySelector('.editor-column').replaceWith(column);window.scrollTo(0,0);turn(column,direction);}
const sshErrors=['请输入正确的主机地址（域名或 IP）。','端口必须是 1 到 65535 之间的数字。','请输入正确的用户名。','认证方法无效。','请选择私钥文件。','这是公钥文件，请选择不带 .pub 的私钥文件。','找不到这个私钥文件。'];
async function saveEditor(save,nav,head){
  if(!editorHasSsh()&&(editor.bindDomain||editor.domain||editor.token||editor.zoneId||editor.accountId))throw Error(t('绑定域名需要填写 SSH 信息。'));
  if(!editorHasSsh()&&!editorHasCloud()){if(editor.category==='general')showEditorTab('web',nav,head);throw Error('请填写 ClaudeWeb 地址或 SSH 信息。');}
  save.disabled=true;
  try{const input={id:editor.id,label:editor.label,note:editor.note,hideAddress:editor.hideAddress,icon:editor.icon,cloudcli:editorHasCloud()?{url:editor.cloudUrl,password:editor.cloudPassword,autoLogin:editor.cloudAutoLogin}:null,ssh:editorHasSsh()?{host:editor.host,port:editor.port,username:editor.username,method:editor.method,keyPath:editor.keyPath,secret:editor.secret,forgetSecret:editor.forgetSecret,binding:{enabled:editor.bindDomain,domain:editor.domain,zoneId:editor.zoneId,accountId:editor.accountId,token:editor.token},...Object.fromEntries(['cloudcli'].flatMap(app=>[[app+'Tunnel',editor[app+'Tunnel']],[app+'Port',Number(editor[app+'Port'])],[app+'Password',editor[app+'TunnelPassword']],[app+'AutoLogin',editor[app+'TunnelAuto']]])),dualConnection:editor.dualConnection}:null};const {id}=await api('targets/save',input);editor=null;await refresh();go('home',input.id?'':id);}
  catch(error){if(sshErrors.some(text=>t(text)===error.message))showEditorTab('ssh',nav,head);throw error;}
  finally{save.disabled=false;}}
function editorView(){const layout=el('div','settings-page editor-page'),side=el('aside','settings-side'),nav=el('nav','settings-nav'),body=el('div','settings-body'),head=el('header'),main=el('main');
  for(const [value,[label,name]]of Object.entries(editorTabs)){const option=button(label,()=>showEditorTab(value,nav,head),{icon:name});option.dataset.value=value;option.dataset.focusKey='nav:'+value;if(value!=='general'){const mark=el('span','filled');mark.setAttribute('aria-hidden','true');option.append(mark);}nav.append(option);}markChosen(nav,editor.category);
  const leave=()=>{editor=null;go('home');};
  side.append(button('返回',leave,{icon:'back'}),el('div','side-label',t(editor.id?'编辑设备':'添加设备')),nav);editorHeading(head);main.append(editorColumn());
  const footer=el('div','form-footer'),save=button(editor.id?'保存':'添加',()=>saveEditor(save,nav,head),{icon:editor.id?'check':'plus',classes:'primary'});footer.append(button('取消',leave),save);main.append(footer);body.append(head,main);layout.append(side,body);root.replaceChildren(layout);editorMarks();}
async function uninstall(){if(await native('confirm',{text:t('卸载 CMCP？这会断开全部连接，尽量移除云电脑上的 Claude 配置，并删除本机的程序、设置和保存的密码。')}))await native('uninstall');}
async function saveSettings(value){const previous=data.preferences.autoStart;if(value.autoStart!==undefined){await native('autostart',{enabled:value.autoStart});}try{await api('settings',value);}catch(error){if(value.autoStart!==undefined)await native('autostart',{enabled:previous}).catch(()=>{});throw error;}data.preferences={...data.preferences,...value};theme();await native('preferences',data.preferences).catch(()=>{});if(value.language!==undefined)render();toast('设置已保存');}
function segments(title,items,current,choose){const group=el('div','segments');group.setAttribute('role','group');group.setAttribute('aria-label',t(title));for(const [value,label,icon]of items){const option=button(label,()=>{if(!option.classList.contains('chosen'))return choose(value,group);},{icon});option.dataset.value=value;option.dataset.focusKey=title+':'+value;group.append(option);}markChosen(group,current);return group;}
// The list hangs off <body> so no card or scrolling area can clip it. Focus stays on the
// field and the list follows it; a click during the fold just turns the transition around.
let openMenu=null,menuSerial=0,browserIcons={},iconsAsked=false;
function dropdown(title,items,current,choose){
  const field=el('div','select-field'),box=el('div','select-box');let value=current,open=false,list=null,rows=[],cursor=0,timer;
  const picture=key=>{const source=items.find(item=>item[0]===key)?.[2];if(!source)return [];const image=el('img','select-icon');image.src=source;image.alt='';return [image];};
  const paint=()=>{box.replaceChildren(...picture(value),el('span','',items.find(item=>item[0]===value)[1]),glyph(open?'up':'down'));box.setAttribute('aria-expanded',String(open));};
  const point=(index,lit=true)=>{cursor=index;rows.forEach((row,i)=>row.classList.toggle('active',lit&&i===index));box.setAttribute('aria-activedescendant',rows[index].id);};
  const menu={remove(){clearTimeout(timer);list?.remove();list=null;rows=[];open=false;box.removeAttribute('aria-controls');box.removeAttribute('aria-activedescendant');paint();if(openMenu===menu)openMenu=null;},hide(){if(!open)return;open=false;list.classList.remove('open');paint();if(list.getAnimations().length)timer=setTimeout(menu.remove,MENU_MS+20);else menu.remove();}};
  const build=()=>{const id='select-list-'+(++menuSerial);list=el('div','select-list');list.id=id;list.setAttribute('role','listbox');list.setAttribute('aria-label',t(title));rows=items.map(([key,label],index)=>{const row=el('div','select-option'+(key===value?' chosen':''));row.append(...picture(key),el('span','',label));row.id=id+'-'+index;row.setAttribute('role','option');row.setAttribute('aria-selected',String(key===value));return row;});list.append(...rows);
    list.addEventListener('mousedown',event=>event.preventDefault());list.addEventListener('pointermove',event=>{const index=rows.indexOf(event.target.closest('.select-option'));if(index>=0&&!(index===cursor&&rows[index].classList.contains('active')))point(index);});list.addEventListener('pointerleave',()=>{if(rows.length)point(cursor,false);});list.addEventListener('click',event=>{const index=rows.indexOf(event.target.closest('.select-option'));if(index>=0)pick(index);});
    document.body.append(list);const place=menuPlace(box.getBoundingClientRect(),list.getBoundingClientRect().height,innerHeight);list.style.left=place.left+'px';list.style.top=place.top+'px';list.style.width=place.width+'px';list.classList.toggle('above',place.above);box.setAttribute('aria-controls',id);point(items.findIndex(item=>item[0]===value),false);void list.offsetHeight;};
  const show=()=>{if(open)return;clearTimeout(timer);if(!list){openMenu?.remove();build();}open=true;openMenu=menu;list.classList.add('open');paint();};
  const pick=index=>{menu.hide();const next=items[index][0],before=value;if(next===before)return;value=next;paint();Promise.resolve(choose(next)).catch(error=>{value=before;paint();toast(error.message);});};
  box.tabIndex=0;box.dataset.focusKey='select:'+title;box.setAttribute('role','combobox');box.setAttribute('aria-haspopup','listbox');box.setAttribute('aria-label',t(title));
  box.addEventListener('click',()=>{box.focus({preventScroll:true});open?menu.hide():show();});
  box.addEventListener('keydown',event=>{const step=menuKey(event.key,open,cursor,items.length);if(!step||(event.repeat&&step.action!=='move'))return;if(step.action!=='leave')event.preventDefault();if(step.action==='open')show();else if(step.action==='move')point(step.cursor);else if(step.action==='pick')pick(cursor);else menu.hide();});
  paint();field.append(box);return field;}
const hideMenu=()=>openMenu?.hide();
document.addEventListener('pointerdown',event=>{if(!event.target.closest?.('.select-list,.select-box'))hideMenu();},true);document.addEventListener('scroll',hideMenu,true);window.addEventListener('resize',hideMenu);window.addEventListener('blur',hideMenu);
const settingTabs={settings:['通用','sliders'],connect:['连接','link'],tools:['工具','tools'],market:['市场','market'],about:['关于','info']},RELEASES='https://github.com/isAlexYoung/cmcp/releases';
function settingsHeading(head){const [title,name]=settingTabs[page];head.replaceChildren(glyph(name),el('h2','',t(title)));}
function settings(){const layout=el('div','settings-page'),side=el('aside','settings-side'),nav=el('nav','settings-nav'),body=el('div','settings-body'),head=el('header'),main=el('main');
  for(const [value,[label,name]]of Object.entries(settingTabs)){const option=button(label,()=>{if(page!==value)showTab(value,nav,head);},{icon:name});option.dataset.value=value;option.dataset.focusKey='nav:'+value;if(value==='about')option.append(dot());nav.append(option);}markChosen(nav,page);
  side.append(button('返回',()=>go('home'),{icon:'back'}),el('div','side-label',t('设置')),nav,el('div','side-version','CMCP v'+data.version));settingsHeading(head);main.append(settingsColumn());body.append(head,main);layout.append(side,body);root.replaceChildren(layout);}
// Only the content below the heading moves; the sidebar and keyboard focus stay put.
function showTab(next,nav,head){hideMenu();const direction=pageDirection(page,next);page=next;markChosen(nav,next);settingsHeading(head);const column=settingsColumn();root.querySelector('.settings-column').replaceWith(column);syncUpdates();window.scrollTo(0,0);turn(column,direction);}
let dependencyInstall;
function showDesktopDependencies(card,row){
  const install=button('安装依赖',async()=>{
    if(dependencyInstall)return;
    showInstalling();
    dependencyInstall=native('install-desktop-dependencies').finally(()=>{dependencyInstall=null;syncUpdates();});
    syncUpdates();
    try{
      const state=await dependencyInstall;
      show(state);
      if(!state.missing.length)toast('依赖已安装。');
      else toast(state.cancelled?'已取消依赖安装。':'依赖安装未完成。可以重试或使用 .deb 安装。');
    }catch(error){
      await refresh();
      throw error;
    }
  },{classes:'soft'});
  install.dataset.focusKey='update:dependencies';
  const dependencyRow=row('桌面工具依赖','',install),detail=dependencyRow.querySelector('.row-detail');
  function showInstalling(){
    install.disabled=true;
    detail.textContent=t('正在等待系统授权或安装依赖…');
  }
  function show(state){
    if(!state.missing.length){dependencyRow.remove();return;}
    if(!dependencyRow.parentNode)card.append(dependencyRow);
    install.disabled=!state.canInstall;
    detail.textContent=t('缺少系统包')+' '+state.missing.join('、');
    if(!state.canInstall)detail.textContent+='。'+t('请使用 .deb 安装系统依赖。');
  }
  const refresh=()=>native('desktop-dependencies').then(show).catch(()=>{install.disabled=false;});
  if(dependencyInstall){
    card.append(dependencyRow);
    showInstalling();
    dependencyInstall.then(show,refresh);
  }else refresh();
}
function settingsColumn(){const column=el('div','settings-column');updateUI=null;
  const section=(title,...rows)=>{const s=el('section','settings-section'),card=el('div','set-card');card.append(...rows);s.append(el('h3','',t(title)),card);column.append(s);return s;};
  const row=(title,detail,control)=>{const node=el(control.type==='checkbox'?'label':'div','set-row'),text=el('span','row-text');text.append(el('span','row-title',title&&t(title)),el('span','row-detail',detail&&t(detail)));node.append(text,control);return node;};
  const toggle=(name,checked,save)=>{const box=el('input','switch');box.type='checkbox';box.setAttribute('role','switch');box.checked=checked;box.dataset.focusKey='switch:'+name;box.addEventListener('change',()=>save(box.checked).catch(error=>{box.checked=!box.checked;toast(error.message);}));return box;};
  const open=(title,action)=>button('打开',action,{classes:'soft',title});
  if(page==='settings'){
    const field=dropdown('界面语言',[['zh-CN','简体中文'],['en','English']],data.preferences.language,language=>saveSettings({language}));
    const theme=segments('主题',[['system','跟随系统','monitor'],['light','浅色','sun'],['dark','深色','moon']],data.preferences.theme,async(value,group)=>{markChosen(group,value);try{await saveSettings({theme:value});}catch(error){markChosen(group,data.preferences.theme);throw error;}});
    section('外观',row('界面语言','',field),row('主题','',theme));
    const windowRows=[],linux=data.platform?.startsWith('linux-');
    if(data.capabilities?.autostart!==false)windowRows.push(row('开机自启','登录 Mac 后在菜单栏运行，不打开窗口；可以从菜单栏图标打开主界面。',toggle('autoStart',data.preferences.autoStart,on=>saveSettings({autoStart:on}))));
    if(data.capabilities?.tray!==false)windowRows.push(row(
      linux?'关闭时最小化到托盘':'关闭时最小化到菜单栏',
      linux?'隐藏主窗口并保持连接。可以从托盘重新打开主界面或退出。托盘不可用时，关闭窗口会退出。':'开启时窗口隐藏到菜单栏，已连接的设备保持连接；关闭后，关闭窗口会退出并断开全部连接。',
      toggle('closeAction',data.preferences.closeAction==='tray',on=>saveSettings({closeAction:on?'tray':'exit'}))));
    else windowRows.push(row('关闭窗口','关闭窗口会退出 CMCP 并停止本机连接。',el('span')));
    section('窗口',...windowRows);
    if(data.capabilities?.adminRequests){
      const warning='开启后，Claude 可申请读取内核日志或安装指定软件包。每次操作都需要在本机确认和授权。日志会返回给发起请求的连接，软件安装会修改系统。';
      const access=toggle('linuxAdminRequests',data.preferences.linuxAdminRequests===true,async enabled=>{
        if(enabled&&!await native('confirm',{text:t(warning)})){
          access.checked=false;
          return;
        }
        await saveSettings({linuxAdminRequests:enabled});
      });
      const adminRow=row('管理员操作（逐次授权）',warning,access);
      adminRow.querySelector('.row-detail').classList.add('admin-warning');
      section('访问权限',adminRow);
    }
    if(data.capabilities?.shortcut!==false)section('快捷方式',row('桌面快捷方式','在桌面创建 CMCP 的替身。',button('创建',async()=>{await native('shortcut');toast('快捷方式已创建。');},{classes:'soft',title:'桌面快捷方式'})));
  }else if(page==='connect'){
    proxyDraft??={...proxySettings(data.preferences)};
    const host=el('input','proxy-host'),port=el('input','proxy-port');host.value=proxyDraft.proxyHost;host.maxLength=253;host.placeholder='127.0.0.1';port.value=proxyDraft.proxyPort;port.type='number';port.min='1';port.max='65535';port.step='1';
    host.dataset.focusKey='proxy:host';port.dataset.focusKey='proxy:port';host.setAttribute('aria-label',t('代理地址'));port.setAttribute('aria-label',t('代理端口'));
    host.addEventListener('input',()=>{proxyDraft.proxyHost=host.value;});port.addEventListener('input',()=>{proxyDraft.proxyPort=port.value;});
    const enable=()=>{host.disabled=port.disabled=proxyDraft.proxyMode!=='manual';};enable();
    const mode=dropdown('代理模式',[['auto',t('自动（系统 / 环境变量）')],['manual',t('手动 HTTP 代理')],['direct',t('直接连接')]],proxyDraft.proxyMode,async value=>{proxyDraft.proxyMode=value;enable();});mode.classList.add('wide');mode.dataset.proxyMode='true';
    const save=button('保存代理',async()=>{
      const value=proxySettings(proxyDraft.proxyMode==='manual'?{proxyMode:'manual',proxyHost:host.value.trim(),proxyPort:Number(port.value)}:{...proxySettings(data.preferences),proxyMode:proxyDraft.proxyMode});
      save.disabled=true;try{await saveSettings(value);proxyDraft={...value};host.value=value.proxyHost;port.value=value.proxyPort;}finally{save.disabled=false;}
    },{classes:'soft'});save.dataset.focusKey='proxy:save';
    section('网络代理',row('代理模式','手动模式连接失败时会报错，不会回退直连。',mode),row('代理地址','只填写主机名或 IP，不含 http://。支持 HTTP 代理和 Clash 混合端口。',host),row('代理端口','填写代理软件的监听端口（1–65535）。',port),row('应用代理','用于云电脑 HTTP/WebSocket 连接及更新下载。保存后自动重连网页设备；SSH 和外部浏览器使用各自的网络设置。',save));
    // A page CMCP may close opens with a profile of its own; Safari and the system default cannot.
    {
    const browsers=data.browsers||[],chosen=browsers.find(item=>item.id===data.preferences.cloudcliBrowser),closable=['chrome','edge','firefox'].includes(chosen?.id);
    if(!iconsAsked){iconsAsked=true;native('icons',{ids:['default',...browsers.map(item=>item.id)]}).then(found=>{browserIcons={'':found.default,...Object.fromEntries(browsers.map(item=>[item.id,found[item.id]]))};if(page==='connect')root.querySelector('.settings-column')?.replaceWith(settingsColumn());}).catch(()=>{iconsAsked=false;});}
    const browser=dropdown('浏览器',[['',t('系统默认浏览器'),browserIcons['']],...browsers.map(item=>[item.id,item.label,browserIcons[item.id]])],chosen?.id||'',async value=>{await saveSettings({cloudcliBrowser:value});root.querySelector('.settings-column')?.replaceWith(settingsColumn());});browser.classList.add('wide');
    const closeWeb=toggle('closeCloudcli',closable&&data.preferences.closeCloudcli===true,on=>saveSettings({closeCloudcli:on}));closeWeb.disabled=!closable;
    const webRow=row('断开连接后关闭网页',closable?t('网页在 CMCP 单独打开的 {0} 窗口中显示，断开连接时关闭这个窗口。这个窗口的登录状态与平时的浏览器分开，第一次需要登录一次。').replace('{0}',chosen.label):chosen?'Safari 打开的网页 CMCP 无法关闭。请在上面选择 Chrome、Edge 或 Firefox。':'系统默认浏览器打开的网页 CMCP 无法关闭。请先在上面选择具体的浏览器。',closeWeb);webRow.classList.toggle('off',!closable);
    section('ClaudeWeb',row('浏览器','打开 ClaudeWeb 时使用的浏览器。这里只列出这台 Mac 已安装的浏览器。',browser),webRow);
    }
    const terminals=data.terminals||[],rows=[];
    if(terminals.length){const current=terminals.find(item=>item.id===data.preferences.terminal)||terminals[0];rows.push(row('终端','SSH 登录时使用的终端。这里只列出这台 Mac 已安装的终端。',dropdown('终端',terminals.map(item=>[item.id,item.label]),current.id,terminal=>saveSettings({terminal}))));}
    rows.push(row('断开连接后关闭终端','断开连接时结束这台设备的 SSH 会话，终端窗口随之关闭。只对之后打开的终端生效。',toggle('closeTerminal',data.preferences.closeTerminal===true,on=>saveSettings({closeTerminal:on}))));
    section('SSH',...rows);
    {
    let enabled=data.preferences.localAgentEnabled===true;
    let portVal=data.preferences.localAgentPort??19428;
    const agentPort=el('input','proxy-port');agentPort.type='number';agentPort.min='1024';agentPort.max='65535';agentPort.step='1';agentPort.value=String(portVal);agentPort.setAttribute('aria-label',t('监听端口'));
    const copyBtn=button('复制 Codex 配置',async()=>{
      const info=await api('local-agent',{});
      if(!info.snippet){toast('未开启；开启开关后可复制配置。');return;}
      await native('copy',{text:info.snippet});toast('已复制 Codex MCP 配置');
    },{classes:'soft'});
    const rotateBtn=button('重置令牌',async()=>{
      await api('local-agent/rotate',{});toast('令牌已重置，请更新本地 Agent 配置');
    },{classes:'soft'});
    const agents=[['codex','Codex'],['deepseek','DeepSeek Harness'],['antigravity','Antigravity']];
    let selectedAgent='codex',writing=false;
    const agentChoice=dropdown('本地 Agent',agents,selectedAgent,value=>{selectedAgent=value;});
    const writeBtn=button('写入配置',async()=>{
      if(!enabled||writing)return;
      const target=selectedAgent;
      writing=true;writeBtn.disabled=true;
      try{
        await api('local-agent/write-config',{agent:target});
        toast(t('配置已写入，请重启 {0}。').replace('{0}',agents.find(([id])=>id===target)[1]));
      }finally{writing=false;writeBtn.disabled=!enabled;}
    },{classes:'soft'});
    const cfgWrap=el('div','tool-actions');cfgWrap.append(copyBtn,rotateBtn);
    const cfgRow=row('连接配置','',cfgWrap);
    const cfgDetail=cfgRow.querySelector('.row-detail');
    const syncLocalAgentUI=(on,port,info)=>{
      enabled=on;portVal=port;
      copyBtn.disabled=!on;rotateBtn.disabled=!on;writeBtn.disabled=!on||writing;
      cfgRow.classList.toggle('off',!on);
      if(!on){cfgDetail.textContent=t('未开启；开启开关后可复制配置。');return;}
      if(info){cfgDetail.textContent=info.error?info.error:(info.running?t('运行中：')+info.url:t('未运行'));return;}
      cfgDetail.textContent=t('运行中：')+`http://127.0.0.1:${port}/mcp`;
    };
    syncLocalAgentUI(enabled,portVal);
    if(enabled){
      api('local-agent',{}).then(info=>{if(enabled)syncLocalAgentUI(true,info.port??portVal,info);}).catch(()=>{});
    }
    const agentSwitch=toggle('localAgentEnabled',enabled,async on=>{
      await saveSettings({localAgentEnabled:on});
      const info=on?await api('local-agent',{}).catch(()=>null):null;
      if(agentSwitch.checked===on)syncLocalAgentUI(on,info?.port??portVal,info);
    });
    const savePort=button('保存端口',async()=>{
      const p=Number(agentPort.value);
      if(!Number.isInteger(p)||p<1024||p>65535){toast('请填写 1024–65535 之间的端口。');return;}
      savePort.disabled=true;
      try{
        await saveSettings({localAgentPort:p});
        const info=enabled?await api('local-agent',{}).catch(()=>null):null;
        syncLocalAgentUI(enabled,p,info);
      }finally{savePort.disabled=false;}
    },{classes:'soft'});
    const portWrap=el('div','tool-actions');portWrap.append(agentPort,savePort);
    section('本地 Agent 接口',
      row('允许本地 Agent 调用 ClaudeWeb','开启后在本机 127.0.0.1 启动 MCP 接口，方便 Codex 等多个本地 Agent 同时连接已打开的独立版 ClaudeWeb，实时查看思考过程；权限统一在 ClaudeWeb 网页中确认。',agentSwitch),
      row('监听端口','仅监听本机 127.0.0.1（1024–65535），方便多个 Agent 使用固定地址连接。',portWrap),
      row('本地 Agent','选择要写入 MCP 配置的本地应用。',agentChoice),
      row('写入配置','安装或更新 CMCP 的 MCP 连接，写入后请重启所选应用。',writeBtn),
      cfgRow);
    }
  }else if(page==='tools')toolsColumn(section,row,toggle,open);
  else if(page==='market')marketColumn(section,row);
  else{
    const run=button('下载更新',installUpdate,{classes:'primary'});run.dataset.focusKey='update:run';const status=row('','',run);
    const check=button('检查更新',checkUpdates);check.dataset.focusKey='update:check';const checkRow=row('检查更新','重新获取最新版本，包括已发现更新之后发布的版本。',check);
    updateUI={run,check,checkDetail:checkRow.querySelector('.row-detail'),title:status.querySelector('.row-title'),detail:status.querySelector('.row-detail')};
    let versionSection;
    if(data.capabilities?.selfUpdate!==false){versionSection=section('更新',status,checkRow,row('发布页','查看每个版本的更新内容。',open('发布页',()=>native('open',{url:RELEASES}))));versionSection.querySelector('.set-card').before(el('div','update-slot'));}
    else {updateUI=null;versionSection=section('版本',row('CMCP '+data.version,'Ubuntu 开发版；后续通过 .deb 包更新。',el('span')));}
    if(data.platform?.startsWith('linux-'))showDesktopDependencies(versionSection.querySelector('.set-card'),row);
    section('本机文件夹',row('程序文件夹','',open('程序文件夹',()=>native('program'))),row('日志文件夹','',open('日志文件夹',()=>native('logs'))));
    if(data.capabilities?.nativeUninstall!==false)section('卸载',row('卸载 CMCP','断开全部连接，尽量移除云电脑上的 Claude 配置，并删除本机的程序、设置和保存的密码。',button('卸载',uninstall,{classes:'danger-outline uninstall',title:'卸载 CMCP'})));
    else section('卸载',row('系统包管理器','使用 sudo apt remove cmcp 卸载；用户配置和系统密钥环中的密码会保留。',el('span')));
  }
  return column;}
// Settings > Tools: built-in groups and the user's mcp-tools (app/mcp-tools-cli.mjs on the backend).
let toolState=null;
const toolGroups=[['files','文件读写','读写允许的本机文件夹，以及与 VPS 之间传输文件。'],['commands','命令执行','在本机运行终端命令或程序。'],['processes','后台任务','启动、查看和停止本机后台进程。'],['toolchains','开发工具链','查找本机的 C/C++、Android、Web、Python、Java、Git、Docker 等工具。'],['desktop','桌面操作','截图、打开网页、模拟鼠标键盘。'],['blender','Blender','通过 Blender 插件操作本机打开的 Blender。']];
function reloadTools(){toolState=null;if(page==='tools')root.querySelector('.settings-column')?.replaceWith(settingsColumn());}
// After a save or another change the rows are updated where they are; only a changed tool list
// rebuilds the page, and then at the same scroll position.
let patching=null,patchAgain=false;
async function patchTools(){
  if(patching){patchAgain=true;return patching;}
  patching=(async()=>{
    let value;try{value=await api('tools',toolScope?{device:toolScope}:{});}catch(error){toast(error.message);return;}
    const shape=list=>list.map(x=>x.id+(x.auth?'+signin':'')).join('\n');
    const same=toolState&&!toolState.error&&shape(toolState.tools)===shape(value.tools);
    toolState=value;if(page!=='tools')return;
    const column=root.querySelector('.settings-column');if(!column)return;
    if(!same){const y=window.scrollY;column.replaceWith(settingsColumn());window.scrollTo(0,y);toolRebuilds++;return;}
    for(const [name] of toolGroups){const box=column.querySelector(`[data-focus-key="tool-group:${name}"]`);if(box&&!toolSwitches.pending('groups',name)){box.checked=value.groups[name]===true;const f=column.querySelector(`[data-follow="groups:${name}"]`);if(f)f.hidden=!(value.overriddenGroups||[]).includes(name);}}
    for(const tool of value.tools){
      const box=column.querySelector(`[data-focus-key="tool:${tool.id}"]`),node=box?.closest('.set-row');if(!box)continue;
      box.disabled=tool.errors.length>0;if(!toolSwitches.pending('tools',tool.id)){box.checked=tool.enabled&&tool.approved;const f=column.querySelector(`[data-follow="tools:${tool.id}"]`);if(f)f.hidden=!tool.overridden;}
      node.querySelector('.row-title').textContent=tool.name+(tool.version?' '+tool.version:'');node.querySelector('.row-detail').textContent=toolDetail(tool);
    }
  })().finally(()=>{patching=null;if(patchAgain){patchAgain=false;patchTools();}});
  return patching;
}
let toolRebuilds=0;
// Switches of the scope shown: this computer (\'\') or one device's own settings over it.
let toolScope='';
const toolSwitches=createSwitchSaver({save:value=>api('tools/apply',toolScope?{...value,device:toolScope}:value),onSaved:()=>{toast('已保存，正在通知已连接的 Claude。');patchTools();},onError:error=>{toast(t('操作未完成：')+error.message);patchTools();}});
// One switch on the Tools page: it changes at once, and the save waits for quick clicks to end.
function toolSwitch(kind,id,checked,label,beforeOn){
  const box=el('input','switch');box.type='checkbox';box.setAttribute('role','switch');box.checked=checked;box.dataset.focusKey=(kind==='groups'?'tool-group:':'tool:')+id;box.setAttribute('aria-label',t(label));
  box.addEventListener('change',async()=>{const on=box.checked;if(on&&beforeOn&&!await beforeOn()){box.checked=false;return;}toolSwitches.want(kind,id,on);
    if(toolScope){const follow=box.closest('.set-row')?.querySelector('[data-follow]');if(follow)follow.hidden=false;}});
  return box;}
// In a device's scope: the button that removes the device's own setting for this switch.
function followButton(kind,id,overridden,global){
  const b=button('跟随全局',()=>{toolSwitches.want(kind,id,null);b.hidden=true;const box=b.closest('.set-row')?.querySelector('input.switch');if(box)box.checked=global();},{classes:'soft'});
  b.dataset.follow=kind+':'+id;b.hidden=!overridden;return b;}
async function toolAction(work,done){try{await work();if(done)toast(done);}catch(error){toast(t('操作未完成：')+error.message);}patchTools();}
function toolDetail(tool){const parts=[tool.description];const en=data.preferences.language==='en';
  if(tool.errors.length)parts.push(t('无法使用：')+tool.errors.join('; '));else if(tool.runtime)parts.push(en?tool.runtime.en:tool.runtime.zh);else if(tool.missingSecrets.length)parts.push(t('缺少密钥：')+tool.missingSecrets.map(s=>s.slice(s.indexOf(':')+1)).join(', '));
  else if(tool.auth&&(tool.auth.needed||!tool.auth.signedIn))parts.push(t(tool.auth.signedIn?'需要重新登录：点“登录账号”。':'需要登录：点“登录账号”在浏览器里完成。'));
  else if(tool.enabled&&tool.approved)parts.push(tool.tools?t('已开启，{0} 个工具').replace('{0}',tool.tools.length):t('已开启，第一次使用时读取工具列表'));
  if(tool.warnings.some(w=>w.code==='UNPINNED'))parts.push(t('未固定版本：每次启动可能变成新版本。'));return parts.filter(Boolean).join('  ·  ');}
function toolsColumn(section,row,toggle,open){
  if(!toolState){section('本机工具',row('正在读取本机工具…','',el('span')));api('tools',toolScope?{device:toolScope}:{}).then(value=>{toolState=value;},error=>{toolState={error:error.message};}).then(()=>{if(page==='tools')root.querySelector('.settings-column')?.replaceWith(settingsColumn());});return;}
  if(toolState.error){section('本机工具',row('无法读取本机工具',toolState.error,button('重试',reloadTools,{classes:'soft'})));return;}
  const blender=toolState.blender.detected?t('已检测到 Blender：')+toolState.blender.detected:t('没有检测到本机安装的 Blender。');
  if(data.targets?.length){
    const scope=dropdown('适用范围',[['',t('所有设备')],...data.targets.map(x=>[x.id,x.label||x.id])],toolScope,async value=>{await toolSwitches.flush();toolScope=value||'';reloadTools();});
    section('适用范围',row('适用范围','“所有设备”是这台电脑的开关。选择一台设备后，开关只改这台设备，其余设备不受影响。',scope));
  }
  const groupControl=(name,title)=>{const box=toolSwitch('groups',name,toolState.groups[name]===true,title);if(!toolScope)return box;
    const actions=el('span','tool-actions');actions.append(followButton('groups',name,(toolState.overriddenGroups||[]).includes(name),()=>toolState.globalGroups?.[name]===true),box);return actions;};
  section('内置工具',...toolGroups.filter(([name])=>!(name==='desktop'&&data.capabilities?.desktopControl===false)&&!(name==='blender'&&data.capabilities?.blender===false)).map(([name,title,detail])=>row(title,name==='blender'?t(detail)+' '+blender:detail,groupControl(name,title))));
  const customRows=toolState.tools.map(tool=>{
    const actions=el('span','tool-actions'),en=data.preferences.language==='en';
    const box=toolSwitch('tools',tool.id,tool.enabled&&tool.approved,tool.name,async()=>{
      const current=toolState.tools.find(x=>x.id===tool.id)||tool;if(current.approved)return true;
      const ok=await native('confirm',{text:(en?current.describe.en:current.describe.zh)+'\n\n'+t('开启这个工具吗？')});if(ok)current.approved=true;return ok;});
    box.disabled=tool.errors.length>0;
    actions.append(button('日志',()=>api('tools/open',{what:'log',id:tool.id}).catch(error=>toast(error.message)),{classes:'soft'}),
      ...tool.auth?[button('登录账号',()=>{toast(t('正在浏览器里打开 {0} 的登录页面，请在 5 分钟内完成。').replace('{0}',tool.name));return toolAction(()=>api('tools/login',{id:tool.id}),'已登录，正在通知已连接的 Claude。');},{classes:'soft'})]:[],
      toolScope?followButton('tools',tool.id,tool.overridden===true,()=>tool.global===true):button('删除',async()=>{if(await native('confirm',{text:t('删除 {0}？\r\n\r\n文件夹会移到 mcp-tools 里以 .removed- 开头的文件夹，可以手动恢复。').replace('{0}',tool.name)}))toolAction(()=>api('tools/remove',{id:tool.id}),'已删除，正在通知已连接的 Claude。');},{classes:'danger-outline'}),box);
    const node=row('','',actions);node.querySelector('.row-title').textContent=tool.name+(tool.version?' '+tool.version:'');node.querySelector('.row-detail').textContent=toolDetail(tool);return node;});
  section('自定义工具',...(customRows.length?customRows:[row('还没有自定义工具','粘贴 GitHub 上 MCP 服务器给出的配置即可添加；也可以照 mcp-tools 文件夹里的 AGENT.md 自己编写。',el('span'))]));
  const idle=dropdown('空闲后停止',[['10','10 分钟'],['30','30 分钟'],['120','2 小时'],['0','从不']],String([10,30,120,0].includes(toolState.idleMinutes)?toolState.idleMinutes:30),value=>toolAction(()=>api('tools/set',{idle:Number(value)}),'设置已保存。'));
  section('管理',row('添加工具','粘贴 MCP 服务器的配置（例如 README 里 Claude Desktop 的 mcpServers 片段）。添加后默认关闭。',button('添加',addTool,{classes:'soft'})),
    row('刷新工具列表','重新读取 mcp-tools 文件夹和每个已开启工具的工具列表，并通知已连接的 Claude。',button('刷新',()=>toolAction(()=>api('tools/refresh',{}),'已请求刷新。'),{classes:'soft'})),
    row('空闲后停止','第三方工具多久没有被调用就停止；下次调用时会自动重新启动。',idle),
    row('工具展示方式','紧凑：第三方工具和 Blender 只以 3 个工具（列出、查看、调用）出现，适合不能按需加载工具的客户端。自动：Claude Desktop，以及在代理后面、没有工具搜索的 Claude Code 使用紧凑方式。',dropdown('工具展示方式',[['auto','自动'],['full','完整'],['compact','紧凑']],toolState.exposure||'auto',value=>toolAction(()=>api('tools/set',{exposure:value}),'设置已保存。'))),
    row('mcp-tools 文件夹','每个工具一个子文件夹。更新和卸载 CMCP 都会保留它。',open('mcp-tools 文件夹',()=>api('tools/open',{what:'folder'}).catch(error=>toast(error.message)))));}
// Settings > Market: reviewed presets with pinned versions. Installing leaves the tool off; an
// update runs only after the user confirmed the new version. Nothing updates by itself.
let marketState=null;
const runtimeNames={node:'Node.js',uv:'uv',python:'Python',docker:'Docker',blender:'Blender',chrome:'Google Chrome'};
function marketDetail(p){const en=data.preferences.language==='en',parts=[en?p.summary.en:p.summary.zh];
  if(p.blocked&&!p.installed)parts.push(en?p.blocked.en:p.blocked.zh);
  if(p.requires.length){const missing=p.requires.find(r=>!r.ok);parts.push(t('需要：')+p.requires.map(r=>(runtimeNames[r.name]||r.name)+(r.ok?' ✓':' ✗')).join('、')+(missing?.hint?'  ·  '+(en?missing.hint.en:missing.hint.zh):''));}
  if(p.update)parts.push(t('有新版本 {0}').replace('{0}',p.update));if(p.installed?.modified)parts.push(t('清单已被手动修改'));if(p.license)parts.push(p.license);
  return parts.filter(Boolean).join('  ·  ');}
function reloadMarket(){const y=window.scrollY;marketState=null;if(page==='market'){root.querySelector('.settings-column')?.replaceWith(settingsColumn());window.scrollTo(0,y);}}
async function marketAction(work,done){try{await work();toast(done);}catch(error){toast(t('操作未完成：')+error.message);}toolState=null;
  const y=window.scrollY;try{marketState=await api('market',{});}catch(error){marketState={error:error.message};}if(page==='market'){root.querySelector('.settings-column')?.replaceWith(settingsColumn());window.scrollTo(0,y);}}
function marketColumn(section,row){
  if(!marketState){section('工具市场',row('正在读取工具市场…','',el('span')));api('market',{}).then(value=>{marketState=value;},error=>{marketState={error:error.message};}).then(()=>{if(page==='market')root.querySelector('.settings-column')?.replaceWith(settingsColumn());});return;}
  if(marketState.error){section('工具市场',row('无法读取工具市场',marketState.error,button('重试',reloadMarket,{classes:'soft'})));return;}
  section('工具市场',row('经过审核的预设','每个预设固定一个版本，只包含配置和项目链接；第一次启动时由 npx 或 uvx 从官方源下载。安装后默认关闭，到“工具”页开启。CMCP 不会自动更新它们。',el('span')));
  const en=data.preferences.language==='en';
  section('预设',...marketState.presets.map(p=>{
    const actions=el('span','tool-actions');
    const home=button('主页',()=>{if(/^https:\/\//.test(p.homepage))native('open',{url:p.homepage});},{classes:'soft'});
    const label=p.update?t('更新到 {0}').replace('{0}',p.update):p.installed?t('已安装'):t('安装');
    const main=button('',async()=>{
      if(p.update){const text=t('把 {0} 从 {1} 更新到 {2}？').replace('{0}',en?p.title.en:p.title.zh).replace('{1}',p.installed.version).replace('{2}',p.update)+'\n\n'+(en?p.describe.en:p.describe.zh)+(p.installed.modified?'\n\n'+t('你改过这个工具的清单，更新会覆盖这些修改。'):'');
        if(await native('confirm',{text}))marketAction(()=>api('market/update',{id:p.id,confirmed:true}),'已更新，正在通知已连接的 Claude。');}
      else if(!p.installed)marketAction(()=>api('market/install',{id:p.id}),'已安装。到“工具”页开启后 Claude 才能使用。');
      else{page='tools';toolState=null;render();}
    },{classes:p.update?'primary':'soft'});main.textContent=label;main.setAttribute('aria-label',label);main.dataset.preset=p.id;main.disabled=!!p.blocked&&!p.installed;
    actions.append(home,main);
    const node=row('','',actions);node.querySelector('.row-title').textContent=(en?p.title.en:p.title.zh)+' '+(p.installed?.version||p.version);node.querySelector('.row-detail').textContent=marketDetail(p);return node;}));}
// The paste box is a modal in the page; nothing reaches the folder before the preview is confirmed.
function addTool(){
  const shade=el('div','modal'),box=el('div','modal-panel tool-import'),area=el('textarea');box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label',t('添加工具'));area.rows=10;area.spellcheck=false;area.placeholder='{"mcpServers": {"blender": {"command": "uvx", "args": ["mcp-for-blender"]}}}';
  const close=()=>shade.remove();
  const next=button('下一步',async()=>{const text=area.value.trim();if(!text)return;let preview;try{preview=await api('tools/import',{text});}catch(error){toast(error.message);return;}
    const en=data.preferences.language==='en',summary=preview.items.map(item=>item.id+': '+(en?item.describe.en:item.describe.zh)+(item.warnings.some(w=>w.code==='UNPINNED')?'\n  '+t('未固定版本：每次启动可能变成新版本。'):'')).join('\n');
    if(!await native('confirm',{text:summary+'\n\n'+t('添加到 mcp-tools 文件夹吗？添加后默认关闭。')}))return;
    close();toolAction(()=>api('tools/import',{text,apply:true}),'已添加。打开开关后 Claude 才能使用。');},{classes:'primary'});
  const actions=el('div','modal-actions');actions.append(button('取消',close,{classes:'soft'}),next);
  box.append(el('h3','',t('添加工具')),el('p','hint',t('粘贴 MCP 服务器的配置（例如 README 里 Claude Desktop 的 mcpServers 片段）。添加后默认关闭。')),area,actions);shade.append(box);document.body.append(shade);area.focus();
  shade.addEventListener('keydown',event=>{if(event.key==='Escape')close();});}
// Blender is off by default; offer it once when this Mac has Blender and the window is on screen.
let blenderAsked=false;
async function offerBlender(){if(blenderAsked||document.visibilityState!=='visible'||window.CMCP_TEST)return;blenderAsked=true;
  try{const value=await api('tools',{});if(!value.blender.detected||value.blender.offerDone||value.groups.blender)return;
    const yes=await native('confirm',{text:t('检测到这台电脑安装了 Blender。\r\n\r\n要让 VPS 上的 Claude 通过 CMCP 操作本机的 Blender 吗？以后可以在 设置 > 工具 中更改。')});
    if(yes)await api('tools/set',{group:'blender',on:true});await api('tools/set',{blenderOfferDone:true});toolState=null;}catch{}}
document.addEventListener('visibilitychange',()=>{if(data)setTimeout(offerBlender,1500);});
function go(next,newDevice=''){
  cancelSort?.();
  const direction=pageDirection(page,next);
  deviceScroll.cancel();clearTimeout(scrollIdle);scrollIdle=0;
  if(page==='home')homeScroll=window.scrollY;
  page=next;render();
  if(next==='editor'){const surface=root.querySelector('.editor-page');surface.tabIndex=-1;surface.focus({preventScroll:true});}
  window.scrollTo(0,next==='home'?homeScroll:0);turn(root,direction);
  if(newDevice)Array.from(root.querySelectorAll('.card')).find(node=>node.dataset.id===newDevice)?.scrollIntoView({block:'nearest'});
}
// A card shows its buttons only while it holds focus, so the card has to take focus first.
function restoreFocus(key){const node=[...root.querySelectorAll('[data-focus-key]')].find(item=>item.dataset.focusKey===key);if(!node)return;node.closest('.card')?.querySelector('.card-head').focus({preventScroll:true});node.focus({preventScroll:true});}
function render(){hideMenu();const scroll=window.scrollY,focusKey=document.activeElement?.dataset?.focusKey;renderedView=listView();updateUI=null;if(page==='settings'||page==='connect'||page==='tools'||page==='market'||page==='about')settings();else if(page==='editor')editorView();else{root.replaceChildren(toolbar(''));const main=el('main');root.append(main);home(main);}syncUpdates();window.scrollTo(0,scroll);if(focusKey)restoreFocus(focusKey);}
window.cmcpOpenAdd=()=>openEditor();
window.cmcpRenameTarget=id=>{if(page==='editor'&&editor?.id!==id){toast(data.preferences.language==='en'?'Save or cancel the current editor before renaming another device.':'请先保存或取消当前编辑，再重命名其他设备。');return false;}const target=data.targets.find(target=>target.id===id);if(!target)return false;if(page!=='editor')openEditor(target);else if(editor.category!=='general'){editor.category='general';render();}const input=root.querySelector('input[type=text]');input?.focus();input?.select();return !!input;};
window.cmcpTrayError=()=>toast('操作未完成，请检查连接状态后重试。');
if(window.CMCP_TEST)window.cmcpToolsTest={showMarket(){page='market';marketState=null;render();},showTools(){page='tools';toolState=null;render();},state:()=>({rebuilds:toolRebuilds,busy:toolSwitches.busy,loaded:!!toolState,market:!!marketState}),saved:()=>api('tools',{})};
if(window.CMCP_TEST)window.cmcpTest={showSettings(themeValue,language){data.preferences.theme=themeValue;data.preferences.language=language;page='settings';theme();render();},showEditor(){openEditor(data.targets[0],'web');},sshFirst(){data={...data,targets:data.targets.map((target,index)=>index?target:{...target,enabled:false,state:'stopped',loginMode:'ssh',ssh:{host:'192.0.2.9',port:22,username:'root',method:'password',keyPath:'',hasSecret:false,active:true,address:'root@192.0.2.9:22',command:'ssh -p 22 root@192.0.2.9'}})};render();},renameFirst(){return window.cmcpRenameTarget(data.targets[0].id);},showUpdate(){data.updates={state:'updating',phase:'download',received:37,total:100};renderUpdateProgress();},showUpdateFailed(){data.updates={state:'failed',code:'checksum'};renderUpdateProgress();},showAbout(){page='about';render();},showUpdateState(value){data.updates=value;syncUpdates();},resendState(){applyState(data);},relabelFirst(label){applyState({...data,targets:data.targets.map((target,index)=>index?target:{...target,label})});},refreshNow:refresh};
Object.assign(english,{'总体进度（估算）':'Overall progress (estimated)','正在获取校验信息':'Getting checksum information','显示':'Display','隐藏卡片中的网址和IP':'Hide web address and IP on cards','未命名设备':'Unnamed device','复制 IP':'Copy IP','还没有填写 SSH 信息，请编辑设备后再连接。':'No SSH details yet. Edit this device before connecting.','还没有填写网页桌面地址，请编辑设备后再连接。':'No web desktop address yet. Edit this device before connecting.','选择本机图片':'Choose local image','常规':'General','SSH 登录':'SSH sign-in','登录':'Sign-in','图标':'Icon','名称':'Name','备注':'Note','当前登录方式':'Current sign-in','网页桌面':'Web desktop','连接':'Connection','自动登录':'Automatic sign-in','记住密码':'Remember password','主机':'Host','端口':'Port','认证':'Authentication','方法':'Method','用户名':'Username','私钥':'Private key','私钥口令':'Passphrase','公钥':'Public key','浏览…':'Browse…','清除':'Clear','网页':'Web','显示在卡片上的名字':'Shown on the card','域名或 IP':'Domain or IP','可留空，连接时在终端输入':'Optional; asked in the terminal','已保存在钥匙串，留空保留':'In Keychain; leave blank to keep','手动网页桌面登录可留空':'Optional for manual shared sign-in','选择私钥文件':'Choose a private key file','搭建 ClaudeWeb 需要 root 或免密 sudo。':'SSH only opens a terminal. It does not use the MCP connection.','请填写 ClaudeWeb 地址或 SSH 信息。':'Fill in at least one sign-in: a web desktop address or an SSH host.','请输入正确的主机地址（域名或 IP）。':'Enter a valid host (domain or IP).','端口必须是 1 到 65535 之间的数字。':'The port must be a number from 1 to 65535.','请输入正确的用户名。':'Enter a valid username.','认证方法无效。':'Invalid authentication method.','请选择私钥文件。':'Choose a private key file.','这是公钥文件，请选择不带 .pub 的私钥文件。':'This is a public key. Choose the private key without .pub.','找不到这个私钥文件。':'This private key file was not found.','请先停止此连接，再删除网页桌面登录。':'Stop this connection before removing web desktop sign-in.','最多保存 100 台设备。':'Up to 100 devices can be saved.','备注不能包含控制字符。':'The note cannot contain control characters.','打开终端':'Open terminal','切换登录方式：网页桌面 / ClaudeWeb / SSH':'Switch sign-in: shared web / SSH','用设置里选定的终端连接这台设备':'Connect in the terminal chosen in Settings','复制 SSH 命令（不含密码）':'Copy the SSH command (no password)','已打开终端':'Terminal opened','无法打开所选终端，请在设置中换一个终端后重试。':'The chosen terminal could not be opened. Pick another one in Settings and retry.','还没有填写 SSH 信息，填写并保存后就能切换。':'No SSH details yet. Fill them in and save to switch.','还没有填写网页桌面地址，填写并保存后就能切换。':'No web desktop address yet. Fill it in and save to switch.','SSH 地址':'SSH address','网页桌面连接':'Web desktop connection','点击“打开终端”，用设置里选定的终端连接这台设备。SSH 不经过 MCP 连接。':'Open terminal connects in the terminal chosen in Settings. SSH does not use the MCP connection.','终端':'Terminal','SSH 使用的终端':'Terminal for SSH','点击卡片上的“打开终端”时使用。这里只列出这台 Mac 已安装的终端。':'Used by Open terminal on a card. Only terminals installed on this Mac are listed.'});
await refresh();await native('preferences',data.preferences).catch(()=>{});native('ready').catch(()=>{});
if(!window.CMCP_TEST){const tick=updateSchedule(()=>{if(data.capabilities?.selfUpdate!==false)return checkUpdates();});document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});}
setInterval(()=>{if(!busy.size&&page==='home'&&!dragId)refresh();},2000);
Object.assign(english,{"工具": "Tools", "内置工具": "Built-in tools", "自定义工具": "Custom tools", "管理": "Manage", "本机工具": "Local tools", "正在读取本机工具…": "Reading local tools…", "无法读取本机工具": "Could not read local tools", "重试": "Retry", "文件读写": "Files", "读写允许的本机文件夹，以及与 VPS 之间传输文件。": "Read and write the allowed local folders and transfer files to and from the VPS.", "命令执行": "Commands", "在本机运行终端命令或程序。": "Run terminal commands or programs on this Mac.", "后台任务": "Background tasks", "启动、查看和停止本机后台进程。": "Start, check and stop background processes on this computer.", "开发工具链": "Toolchains", "查找本机的 C/C++、Android、Web、Python、Java、Git、Docker 等工具。": "Find the C/C++, Android, Web, Python, Java, Git, Docker and other tools on this Mac.", "桌面操作": "Desktop", "截图、打开网页、模拟鼠标键盘。": "Take screenshots, open web pages and use the mouse and keyboard.", "通过 Blender 插件操作本机打开的 Blender。": "Control the Blender open on this computer through its add-on.", "已检测到 Blender：": "Blender found: ", "没有检测到本机安装的 Blender。": "Blender was not found on this computer.", "还没有自定义工具": "No custom tools yet", "粘贴 GitHub 上 MCP 服务器给出的配置即可添加；也可以照 mcp-tools 文件夹里的 AGENT.md 自己编写。": "Paste the configuration an MCP server gives on GitHub, or write one following AGENT.md in the mcp-tools folder.", "日志": "Log", "登录账号": "Sign in", "正在浏览器里打开 {0} 的登录页面，请在 5 分钟内完成。": "Opening the sign-in page for {0} in your browser. Finish within 5 minutes.", "已登录，正在通知已连接的 Claude。": "Signed in. Telling connected Claude sessions.", "需要登录：点“登录账号”在浏览器里完成。": "Sign-in needed: click Sign in and finish in your browser.", "需要重新登录：点“登录账号”。": "Sign in again: click Sign in.", "删除": "Delete", "这个工具还没有日志。": "This tool has no log yet.", "删除 {0}？\r\n\r\n文件夹会移到 mcp-tools 里以 .removed- 开头的文件夹，可以手动恢复。": "Delete {0}?\r\n\r\nIts folder moves to a folder starting with .removed- inside mcp-tools, so it can be restored by hand.", "已删除，正在通知已连接的 Claude。": "Deleted. Telling connected Claude sessions.", "开启这个工具吗？": "Turn this tool on?", "已开启，正在通知已连接的 Claude。": "Turned on. Telling connected Claude sessions.", "已关闭，正在通知已连接的 Claude。": "Turned off. Telling connected Claude sessions.", "添加工具": "Add tool", "粘贴 MCP 服务器的配置（例如 README 里 Claude Desktop 的 mcpServers 片段）。添加后默认关闭。": "Paste an MCP server's configuration, such as the Claude Desktop mcpServers snippet from its README. New tools start off.", "添加到 mcp-tools 文件夹吗？添加后默认关闭。": "Add to the mcp-tools folder? New tools start off.", "已添加。打开开关后 Claude 才能使用。": "Added. Claude can use it once you turn it on.", "刷新工具列表": "Refresh tool list", "重新读取 mcp-tools 文件夹和每个已开启工具的工具列表，并通知已连接的 Claude。": "Read the mcp-tools folder and every enabled tool's list again, and tell connected Claude sessions.", "刷新": "Refresh", "已请求刷新。": "Refresh requested.", "10 分钟": "10 minutes", "30 分钟": "30 minutes", "2 小时": "2 hours", "从不": "Never", "空闲后停止": "Stop when idle", "第三方工具多久没有被调用就停止；下次调用时会自动重新启动。": "How long a third-party tool may go unused before it stops. It starts again on the next call.", "mcp-tools 文件夹": "mcp-tools folder", "每个工具一个子文件夹。更新和卸载 CMCP 都会保留它。": "One subfolder per tool. Updating or uninstalling CMCP keeps it.", "操作未完成：": "Not completed: ", "无法使用：": "Unavailable: ", "缺少密钥：": "Missing secret: ", "已开启，{0} 个工具": "On, {0} tools", "已开启，第一次使用时读取工具列表": "On; the tool list is read on first use", "未固定版本：每次启动可能变成新版本。": "Version not pinned: each start may run a newer version.", "下一步": "Next", "添加": "Add", "检测到这台电脑安装了 Blender。\r\n\r\n要让 VPS 上的 Claude 通过 CMCP 操作本机的 Blender 吗？以后可以在 设置 > 工具 中更改。": "Blender is installed on this computer.\r\n\r\nLet Claude on your VPS control this computer's Blender through CMCP? You can change this later in Settings > Tools."});
Object.assign(english,{'已保存，正在通知已连接的 Claude。':'Saved. Telling connected Claude sessions.'});
Object.assign(english,{"市场": "Market", "工具市场": "Tool market", "正在读取工具市场…": "Reading the tool market…", "无法读取工具市场": "Could not read the tool market", "经过审核的预设": "Reviewed presets", "每个预设固定一个版本，只包含配置和项目链接；第一次启动时由 npx 或 uvx 从官方源下载。安装后默认关闭，到“工具”页开启。CMCP 不会自动更新它们。": "Each preset is pinned to one version and holds only a configuration and the project link; npx or uvx download it from the official source on first start. Installed presets start off; turn them on on the Tools page. CMCP never updates them by itself.", "预设": "Presets", "主页": "Homepage", "更新到 {0}": "Update to {0}", "已安装": "Installed", "安装": "Install", "把 {0} 从 {1} 更新到 {2}？": "Update {0} from {1} to {2}?", "你改过这个工具的清单，更新会覆盖这些修改。": "You changed this tool's manifest; the update replaces those changes.", "已更新，正在通知已连接的 Claude。": "Updated. Telling connected Claude sessions.", "已安装。到“工具”页开启后 Claude 才能使用。": "Installed. Claude can use it once you turn it on on the Tools page.", "有新版本 {0}": "New version {0}", "清单已被手动修改": "Manifest changed by hand", "需要：": "Needs: "});
Object.assign(english,{"适用范围": "Applies to", "所有设备": "All devices", "“所有设备”是这台电脑的开关。选择一台设备后，开关只改这台设备，其余设备不受影响。": "\"All devices\" are this computer's switches. With a device chosen, a switch changes only that device.", "跟随全局": "Follow global"});
Object.assign(english,{"工具展示方式": "Tool presentation", "自动": "Automatic", "完整": "Full", "紧凑": "Compact", "紧凑：第三方工具和 Blender 只以 3 个工具（列出、查看、调用）出现，适合不能按需加载工具的客户端。自动：Claude Desktop，以及在代理后面、没有工具搜索的 Claude Code 使用紧凑方式。": "Compact: third-party tools and Blender appear as three tools (list, describe, call), for clients that cannot load tools on demand. Automatic: compact for Claude Desktop and for Claude Code behind a gateway without tool search."});
