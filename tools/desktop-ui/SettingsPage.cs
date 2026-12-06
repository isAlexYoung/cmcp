using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace CMCP {
    // Categories on the left, grouped rows in a centered column on the right. All row
    // controls stay direct children of one sheet, so wheel and keyboard handling are shared.
    internal sealed partial class SettingsPage : UserControl {
        sealed class Row { internal Label Title,Description; internal Control Control; internal Func<bool> Dim; }
        sealed class Section { internal Label Heading; internal Control Leading; internal readonly List<Row> Rows=new List<Row>(); }
        const int ColumnWidth=680,RowHeight=56,RowPadding=16,OptionWidth=128;
        internal readonly EditorViewport Viewport=new EditorViewport{Dock=DockStyle.Fill,AutoScroll=true};
        internal readonly ModernButton Back=new ModernButton{Glyph="back",Text="返回",Nav=true,AccessibleName="返回"};
        internal readonly ModernButton GeneralTab=new ModernButton{Glyph="sliders",Text="通用",Nav=true},ConnectTab=new ModernButton{Glyph="link",Text="连接",Nav=true},ToolsTab=new ModernButton{Glyph="tools",Text="工具",Nav=true},MarketTab=new ModernButton{Glyph="market",Text="市场",Nav=true},AboutTab=new ModernButton{Glyph="info",Text="关于",Nav=true};
        const int General=0,Connect=1,ToolsIndex=2,MarketIndex=3,About=4;
        static readonly string[] PageTitles={"通用","连接","工具","市场","关于"},PageGlyphs={"sliders","link","tools","market","info"};
        readonly ResizePanel side=new ResizePanel{Dock=DockStyle.Left,Width=176},top=new ResizePanel{Dock=DockStyle.Top,Height=56};
        readonly Label group=new Label(),version=new Label(),title=new Label{TextAlign=ContentAlignment.MiddleLeft};
        readonly Label feedback=new Label{AutoSize=false};
        readonly SettingsSheet sheet=new SettingsSheet();
        readonly AppSettings settings;
        readonly Action<AppSettings> change;
        readonly Action<string> action;
        readonly List<Action> refresh=new List<Action>();
        readonly List<Section> sections=new List<Section>();
        readonly string currentVersion=System.Reflection.Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
        Palette colors;
        int page=General;
        bool laying,updateAvailable,updateReady,updateBusy,updateChecking;
        string availableVersion;
        internal string UpdateStatus="检查更新";
        internal string StateDirectory;
        internal Action<string> WriteAgentConfig;
        readonly UpdateProgressView updateView=new UpdateProgressView();
        UpdateProgress updateProgress;
        internal Action<Control,int,Action> AnimateContent;
        internal void ShowAbout(){page=About;Build();}
        internal void ShowConnect(){page=Connect;Build();}
        internal void ShowTools(){page=ToolsIndex;Build();}
        internal void ShowMarket(){page=MarketIndex;Build();}
        void ShowTab(int to){
            if(page==to)return;
            int direction=to>page?1:-1;
            Action swap=delegate{page=to;Build();};
            if(AnimateContent!=null)AnimateContent(Viewport,direction,swap);else swap();
        }
        internal event Action BackRequested;
        internal SettingsPage(AppSettings values,Palette palette,Action<AppSettings> changed,Action<string> invoked){
            Dock=DockStyle.Fill;Font=UiFont.Points(11F);settings=values;colors=palette;change=changed;action=invoked;
            side.Font=UiFont.Points(10.5F);sheet.Font=UiFont.Points(10.5F);group.Font=UiFont.Points(9F);version.Font=UiFont.Points(9F);
            title.Font=UiFont.Points(13F,FontStyle.Bold);
            version.Text="CMCP v"+currentVersion;
            side.Controls.AddRange(new Control[]{Back,group,GeneralTab,ConnectTab,ToolsTab,MarketTab,AboutTab,version});top.Controls.Add(title);Viewport.Controls.Add(sheet);
            Controls.Add(Viewport);Controls.Add(top);Controls.Add(side);
            title.Bounds=new Rectangle(58,0,420,55);
            top.Paint+=delegate(object sender,PaintEventArgs e){
                e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                PaintUi.Icon(e.Graphics,PageGlyphs[page],new Rectangle(28,17,22,22),colors.Text);
                using(var p=new Pen(colors.Border))e.Graphics.DrawLine(p,0,top.Height-1,top.Width,top.Height-1);
            };
            side.Paint+=delegate(object sender,PaintEventArgs e){using(var p=new Pen(colors.Border))e.Graphics.DrawLine(p,side.Width-1,0,side.Width-1,side.Height);};
            Back.Click+=delegate{if(BackRequested!=null)BackRequested();};GeneralTab.Click+=delegate{ShowTab(General);};ConnectTab.Click+=delegate{ShowTab(Connect);};ToolsTab.Click+=delegate{ShowTab(ToolsIndex);};MarketTab.Click+=delegate{ShowTab(MarketIndex);};AboutTab.Click+=delegate{ShowTab(About);};
            side.SizeChanged+=delegate{LayoutSide();};
            Viewport.SizeChanged+=delegate{PlaceSheet();};
            SizeChanged+=delegate{side.Width=Width<800?150:176;};
            sheet.SizeChanged+=delegate{LayoutRows();};
            LayoutSide();Build();
        }
        void LayoutSide(){
            int width=side.Width-20;
            Back.Bounds=new Rectangle(10,14,width,36);group.Bounds=new Rectangle(20,60,width-20,20);
            GeneralTab.Bounds=new Rectangle(10,84,width,38);ConnectTab.Bounds=new Rectangle(10,124,width,38);ToolsTab.Bounds=new Rectangle(10,164,width,38);MarketTab.Bounds=new Rectangle(10,204,width,38);AboutTab.Bounds=new Rectangle(10,244,width,38);
            version.Bounds=new Rectangle(20,Math.Max(290,side.Height-38),width-20,22);
            side.Invalidate();
        }
        void PlaceSheet(){
            int client=Viewport.ClientSize.Width,pad=client<560?18:28,width=Math.Max(200,Math.Min(ColumnWidth,client-2*pad));
            sheet.SetBounds((client-width)/2,20+Viewport.AutoScrollPosition.Y,width,sheet.Height);
        }
        Section AddSection(string text){
            var section=new Section{Heading=new Label{Font=new Font(sheet.Font,FontStyle.Bold),TextAlign=ContentAlignment.MiddleLeft}};
            sheet.Controls.Add(section.Heading);refresh.Add(delegate{section.Heading.Text=L.Text(text);});sections.Add(section);return section;
        }
        void AddRow(Section section,Func<string> name,Func<string> detail,Control control){
            var row=new Row{Title=new Label{Font=sheet.Font},Control=control};
            sheet.Controls.Add(row.Title);refresh.Add(delegate{row.Title.Text=name();});
            if(detail!=null){row.Description=new Label{Font=UiFont.Points(9F)};sheet.Controls.Add(row.Description);refresh.Add(delegate{row.Description.Text=detail();});}
            if(control!=null)sheet.Controls.Add(control);
            section.Rows.Add(row);
        }
        void AddRow(Section section,string name,string detail,Control control){
            AddRow(section,()=>L.Text(name),detail==null?(Func<string>)null:(()=>L.Text(detail)),control);
        }
        ModernButton Command(string text,Action click,bool primary=false){
            var b=new ModernButton{Text=text,CenterText=true,Primary=primary,Neutral=!primary,Font=sheet.Font};b.Click+=delegate{click();};return b;
        }
        ModernButton Danger(string text,Action click){
            var b=new ModernButton{Text=text,CenterText=true,Destructive=true,Font=sheet.Font};b.Click+=delegate{click();};return b;
        }
        ToggleSwitch Switch(string text,Func<bool> value,Action<AppSettings,bool> edit){
            var toggle=new ToggleSwitch{Text=L.Text(text),Checked=value(),Colors=colors,Size=new Size(48,30)};
            toggle.Click+=delegate{Commit(s=>edit(s,toggle.Checked));};
            refresh.Add(delegate{toggle.Checked=value();toggle.Text=L.Text(text);});return toggle;
        }
        RoundedSheet Group(int count){return new RoundedSheet{Size=new Size(count*OptionWidth+10,40)};}
        void Option(RoundedSheet track,int index,string glyph,string text,Action<AppSettings> edit,Func<bool> chosen){
            var b=new ModernButton{Glyph=glyph,Text=text,Segment=true,Font=sheet.Font,Bounds=new Rectangle(5+index*OptionWidth,4,OptionWidth,32)};
            b.Click+=delegate{if(!chosen())Commit(edit);};
            track.Controls.Add(b);refresh.Add(delegate{b.Selected=chosen();b.Invalidate();});
        }
        void RefreshControls(){
            title.Text=L.Text(PageTitles[page]);group.Text=L.Text("设置");
            foreach(var update in refresh)update();
            Apply(colors);LayoutRows();top.Invalidate();
        }
        void Commit(Action<AppSettings> edit){var next=settings.Copy();edit(next);try{change(next);settings.CopyFrom(next);}catch{RefreshControls();SetFeedback("设置未能保存，请检查本机文件和注册表权限。",true);return;}RefreshControls();SetFeedback("设置已保存。",false);}
        void Build(){
            refresh.Clear();sections.Clear();
            sheet.Controls.Remove(feedback);sheet.Controls.Remove(updateView);foreach(Control c in sheet.Controls.Cast<Control>().ToArray())c.Dispose();sheet.Controls.Clear();
            GeneralTab.Selected=page==General;ConnectTab.Selected=page==Connect;ToolsTab.Selected=page==ToolsIndex;MarketTab.Selected=page==MarketIndex;AboutTab.Selected=page==About;feedback.Text="";
            if(page==About)BuildAbout();else if(page==Connect)BuildConnect();else if(page==ToolsIndex)BuildTools();else if(page==MarketIndex)BuildMarket();else BuildGeneral();
            sheet.Controls.Add(feedback);
            Viewport.AutoScrollPosition=Point.Empty;PlaceSheet();RefreshControls();
        }
        void BuildGeneral(){
            var appearance=AddSection("外观");
            var language=new DropdownField(new[]{new KeyValuePair<string,string>("zh-CN","简体中文"),new KeyValuePair<string,string>("en","English")}){Font=sheet.Font,Size=new Size(150,36),Colors=colors};
            language.Chosen+=key=>Commit(s=>s.language=key);refresh.Add(delegate{language.Value=settings.language;language.AccessibleName=L.Text("界面语言");language.Invalidate();});
            AddRow(appearance,"界面语言",null,language);
            var theme=Group(3);
            Option(theme,0,"monitor","跟随系统",s=>s.theme="system",()=>settings.theme=="system");
            Option(theme,1,"sun","浅色",s=>s.theme="light",()=>settings.theme=="light");
            Option(theme,2,"moon","深色",s=>s.theme="dark",()=>settings.theme=="dark");
            AddRow(appearance,"主题",null,theme);
            var window=AddSection("窗口");
            AddRow(window,"开机自启","登录 Windows 后启动到系统托盘；只恢复原来已启用的连接。",Switch("开机自启",()=>settings.autoStart,(s,on)=>s.autoStart=on));
            AddRow(window,"关闭时最小化到托盘","开启时保留已连接的设备；关闭后，点叉号会退出并断开全部连接。",Switch("关闭时最小化到托盘",()=>settings.closeToTray,(s,on)=>s.closeToTray=on));
            var shortcuts=AddSection("快捷方式");
            AddRow(shortcuts,"桌面快捷方式","为当前程序创建 CMCP 桌面快捷方式。",Command("创建",delegate{action("shortcut");}));
        }
        // What a connection opens, and whether stopping it closes that window again.
        void BuildConnect(){
            BuildNetwork();
            {
            var web=AddSection("网页桌面");
            var browsers=Browsers.Detect();
            var choices=new List<KeyValuePair<string,string>>{new KeyValuePair<string,string>("","系统默认浏览器")};
            choices.AddRange(browsers.Select(b=>new KeyValuePair<string,string>(b.Id,b.Label)));
            var browser=new DropdownField(choices.ToArray()){Font=sheet.Font,Size=new Size(216,36),Colors=colors};
            // Each browser shows its own program icon; the default shows the program Windows uses now.
            var preset=Browsers.IconOf(Browsers.DefaultProgram(),20);if(preset!=null)browser.Images[""]=preset;
            foreach(var b in browsers){var image=Browsers.IconOf(b.Path,20);if(image!=null)browser.Images[b.Id]=image;}
            Func<BrowserChoice> chosen=()=>browsers.FirstOrDefault(b=>b.Id==settings.browser);
            browser.Chosen+=key=>Commit(s=>s.browser=key);
            refresh.Add(delegate{browser.Value=chosen()==null?"":chosen().Id;browser.AccessibleName=L.Text("浏览器");browser.Invalidate();});
            AddRow(web,"浏览器","打开网页桌面时使用的浏览器。这里只列出这台电脑已安装的浏览器。",browser);
            // A page in the system default browser is a tab of the user's own window, which CMCP cannot close.
            var closeWeb=Switch("断开连接后关闭网页",()=>settings.closeWeb&&chosen()!=null,(s,on)=>s.closeWeb=on);
            refresh.Add(delegate{closeWeb.Enabled=chosen()!=null;});
            AddRow(web,()=>L.Text("断开连接后关闭网页"),()=>chosen()==null?L.Text("系统默认浏览器打开的网页 CMCP 无法关闭。请先在上面选择具体的浏览器。")
                :String.Format(L.Text("网页在 CMCP 单独打开的 {0} 窗口中显示，断开连接时关闭这个窗口。这个窗口的登录状态与平时的浏览器分开，第一次需要登录一次。"),chosen().Label),closeWeb);
            web.Rows[web.Rows.Count-1].Dim=()=>chosen()==null;
            }
            {
            var web=AddSection("ClaudeWeb");
            var browsers=Browsers.Detect();
            var choices=new List<KeyValuePair<string,string>>{new KeyValuePair<string,string>("","系统默认浏览器")};
            choices.AddRange(browsers.Select(b=>new KeyValuePair<string,string>(b.Id,b.Label)));
            var browser=new DropdownField(choices.ToArray()){Font=sheet.Font,Size=new Size(216,36),Colors=colors};
            // Each browser shows its own program icon; the default shows the program Windows uses now.
            var preset=Browsers.IconOf(Browsers.DefaultProgram(),20);if(preset!=null)browser.Images[""]=preset;
            foreach(var b in browsers){var image=Browsers.IconOf(b.Path,20);if(image!=null)browser.Images[b.Id]=image;}
            Func<BrowserChoice> chosen=()=>browsers.FirstOrDefault(b=>b.Id==settings.cloudcliBrowser);
            browser.Chosen+=key=>Commit(s=>s.cloudcliBrowser=key);
            refresh.Add(delegate{browser.Value=chosen()==null?"":chosen().Id;browser.AccessibleName=L.Text("浏览器");browser.Invalidate();});
            AddRow(web,"浏览器","打开 ClaudeWeb 时使用的浏览器。这里只列出这台电脑已安装的浏览器。",browser);
            // A page in the system default browser is a tab of the user's own window, which CMCP cannot close.
            var closeWeb=Switch("断开连接后关闭网页",()=>settings.closeCloudcli&&chosen()!=null,(s,on)=>s.closeCloudcli=on);
            refresh.Add(delegate{closeWeb.Enabled=chosen()!=null;});
            AddRow(web,()=>L.Text("断开连接后关闭网页"),()=>chosen()==null?L.Text("系统默认浏览器打开的网页 CMCP 无法关闭。请先在上面选择具体的浏览器。")
                :String.Format(L.Text("网页在 CMCP 单独打开的 {0} 窗口中显示，断开连接时关闭这个窗口。这个窗口的登录状态与平时的浏览器分开，第一次需要登录一次。"),chosen().Label),closeWeb);
            web.Rows[web.Rows.Count-1].Dim=()=>chosen()==null;
            }
            var console=AddSection("SSH");
            var installed=Terminals.Detect();
            var terminal=new DropdownField(installed.Select(t=>new KeyValuePair<string,string>(t.Id,t.Label)).ToArray()){Font=sheet.Font,Size=new Size(216,36),Colors=colors};
            terminal.Chosen+=key=>Commit(s=>s.terminal=key);
            refresh.Add(delegate{var current=Terminals.Resolve(settings.terminal,installed);terminal.Value=current==null?"":current.Id;terminal.AccessibleName=L.Text("终端");terminal.Invalidate();});
            AddRow(console,"终端","SSH 登录时使用的终端。这里只列出这台电脑已安装的终端。",terminal);
            AddRow(console,"断开连接后关闭终端","断开连接时结束这台设备的 SSH 会话，终端窗口或标签页随之关闭。只对之后打开的终端生效。",Switch("断开连接后关闭终端",()=>settings.closeTerminal,(s,on)=>s.closeTerminal=on));
            BuildLocalAgent();
        }
        void BuildNetwork(){
            var network=AddSection("网络代理");
            var mode=new DropdownField(new[]{new KeyValuePair<string,string>("auto","自动（系统 / 环境变量）"),new KeyValuePair<string,string>("manual","手动 HTTP 代理"),new KeyValuePair<string,string>("direct","直接连接")}){Font=sheet.Font,Size=new Size(216,36),Value=settings.proxyMode,Colors=colors};
            var host=new EditorInput{Width=216,Cue="127.0.0.1"};host.Box.Text=settings.proxyHost;host.Box.MaxLength=253;
            var port=new EditorInput{Width=128,Cue="7890"};port.Box.Text=settings.proxyPort.ToString();port.Box.MaxLength=5;
            Action enabled=delegate{host.Enabled=port.Enabled=mode.Value=="manual";};
            mode.Chosen+=key=>{mode.Value=key;mode.Invalidate();enabled();};enabled();
            refresh.Add(delegate{mode.AccessibleName=L.Text("代理模式");host.Box.AccessibleName=L.Text("代理地址");port.Box.AccessibleName=L.Text("代理端口");});
            AddRow(network,"代理模式","手动模式连接失败时会报错，不会回退直连。",mode);
            AddRow(network,"代理地址","只填写主机名或 IP，不含 http://。支持 HTTP 代理和 Clash 混合端口。",host);
            AddRow(network,"代理端口","填写代理软件的监听端口（1–65535）。",port);
            AddRow(network,"应用代理","用于云电脑 HTTP/WebSocket 连接及更新下载。保存后自动重连网页设备；SSH 和外部浏览器使用各自的网络设置。",Command("保存代理",delegate{
                int number=settings.proxyPort;string address=settings.proxyHost;
                if(mode.Value=="manual"){
                    address=host.Box.Text.Trim();
                    if(!AppSettings.ValidProxyHost(address)||!Int32.TryParse(port.Box.Text,out number)||number<1||number>65535){SetFeedback("请填写有效的代理主机和 1–65535 的端口。",true);return;}
                }
                var next=settings.Copy();next.proxyMode=mode.Value;next.proxyHost=address;next.proxyPort=number;
                try{change(next);settings.proxyMode=next.proxyMode;settings.proxyHost=next.proxyHost;settings.proxyPort=next.proxyPort;RefreshControls();SetFeedback("代理设置已保存，网页设备将使用新设置重连。",false);}
                catch{SetFeedback("设置未能保存，请检查本机文件和注册表权限。",true);}
            }));
        }
        void BuildLocalAgent(){
            var section=AddSection("本地 Agent 接口");
            var toggle=Switch("允许本地 Agent 调用 ClaudeWeb",()=>settings.localAgentEnabled,(s,on)=>{s.localAgentEnabled=on;if(on&&!String.IsNullOrEmpty(StateDirectory))try{LocalAgentConfig.EnsureToken(StateDirectory);}catch{}});
            AddRow(section,"允许本地 Agent 调用 ClaudeWeb","开启后在本机 127.0.0.1 启动 MCP 接口，方便 Codex 等多个本地 Agent 同时连接已打开的独立版 ClaudeWeb，实时查看思考过程；权限统一在 ClaudeWeb 网页中确认。",toggle);
            var port=new EditorInput{Width=128,Cue="19428"};port.Box.Text=settings.localAgentPort.ToString();port.Box.MaxLength=5;
            refresh.Add(delegate{port.Box.AccessibleName=L.Text("监听端口");});
            AddRow(section,"监听端口","仅监听本机 127.0.0.1（1024–65535），方便多个 Agent 使用固定地址连接。",port);
            AddRow(section,"应用端口","保存后立即生效，本地 Agent 使用此端口上的 /mcp 地址连接。",Command("保存端口",delegate{
                int number;
                if(!Int32.TryParse(port.Box.Text.Trim(),out number)||number<1024||number>65535){SetFeedback("请填写 1024–65535 之间的端口。",true);return;}
                var next=settings.Copy();next.localAgentPort=number;
                try{change(next);settings.localAgentPort=number;RefreshControls();SetFeedback("本地 Agent 端口已保存。",false);}
                catch{SetFeedback("设置未能保存，请检查本机文件和注册表权限。",true);}
            }));
            var copy=Command("复制 Codex 配置",delegate{
                if(!settings.localAgentEnabled){SetFeedback("未开启；开启开关后可复制配置。",true);return;}
                try{
                    string token=String.IsNullOrEmpty(StateDirectory)?"PREVIEW_TOKEN":LocalAgentConfig.EnsureToken(StateDirectory);
                    Clipboard.SetText(LocalAgentConfig.CodexSnippet(settings.localAgentPort,token));
                    SetFeedback("已复制 Codex MCP 配置。",false);
                }catch{SetFeedback("无法读取或复制本地 Agent 配置。",true);}
            });
            refresh.Add(delegate{copy.Enabled=settings.localAgentEnabled;});
            AddRow(section,()=>L.Text("连接配置"),()=>settings.localAgentEnabled?L.Text("MCP 地址：")+"http://127.0.0.1:"+settings.localAgentPort+"/mcp":L.Text("未开启；开启开关后可复制配置。"),copy);
            var agents=new[]{new KeyValuePair<string,string>("codex","Codex"),new KeyValuePair<string,string>("deepseek","DeepSeek Harness"),new KeyValuePair<string,string>("antigravity","Antigravity")};
            var agent=new DropdownField(agents){Value="codex",Font=sheet.Font,Size=new Size(216,36),Colors=colors};
            agent.Chosen+=key=>{agent.Value=key;agent.Invalidate();};
            bool writing=false;
            AddRow(section,"本地 Agent","选择要写入 MCP 配置的本地应用。",agent);
            var write=Command("写入配置",async delegate{
                if(writing||!settings.localAgentEnabled||WriteAgentConfig==null)return;
                string selected=agent.Value,label=agents.First(item=>item.Key==selected).Value;
                writing=true;RefreshControls();
                try{
                    await System.Threading.Tasks.Task.Run(()=>WriteAgentConfig(selected));
                    if(!IsDisposed)SetFeedback(String.Format(L.Text("配置已写入，请重启 {0}。"),label),false);
                }catch(System.IO.IOException error){if(!IsDisposed)SetFeedback(error.Message,true);}
                catch{if(!IsDisposed)SetFeedback("无法写入 Agent 配置，请检查文件权限后重试。",true);}
                finally{writing=false;if(!IsDisposed)RefreshControls();}
            });
            refresh.Add(delegate{agent.AccessibleName=L.Text("本地 Agent");agent.Enabled=!writing;write.Enabled=settings.localAgentEnabled&&!writing&&WriteAgentConfig!=null;});
            AddRow(section,"写入配置","安装或更新 CMCP 的 MCP 连接，写入后请重启所选应用。",write);
            var rotate=Command("重置令牌",delegate{
                if(!settings.localAgentEnabled||String.IsNullOrEmpty(StateDirectory))return;
                try{LocalAgentConfig.RotateToken(StateDirectory);SetFeedback("令牌已重置，请更新本地 Agent 配置。",false);}
                catch{SetFeedback("设置未能保存，请检查本机文件和注册表权限。",true);}
            });
            refresh.Add(delegate{rotate.Enabled=settings.localAgentEnabled&&!String.IsNullOrEmpty(StateDirectory);});
            AddRow(section,"访问令牌","重置后旧的 Bearer 令牌会立即失效，请重新写入或复制配置。",rotate);
        }
        void BuildAbout(){
            var updates=AddSection("更新");
            sheet.Controls.Add(updateView);updateView.Set(updateProgress);updates.Leading=updateView;
            var run=Command("下载更新",delegate{action("update");},true);
            refresh.Add(delegate{run.Text=L.Text(updateReady?"安装更新":"下载更新");run.Enabled=updateAvailable&&!updateBusy;run.Invalidate();});
            AddRow(updates,()=>updateAvailable?L.Text("发现新版本")+" "+availableVersion:"CMCP "+currentVersion,
                ()=>updateAvailable?L.Text("当前版本")+" "+currentVersion+"  ·  "+L.Text(updateReady?"更新已下载并校验，可稍后安装。":"下载并校验后，由你确认是否安装。"):"Windows x64"+(UpdateStatus=="检查更新"?"":"  ·  "+L.Text(UpdateStatus)),run);
            var check=Command("检查更新",delegate{action("check");});
            refresh.Add(delegate{check.Text=L.Text(updateChecking?"正在检查…":"检查更新");check.Enabled=!updateBusy;check.Invalidate();});
            AddRow(updates,()=>L.Text("检查更新"),()=>L.Text(UpdateStatus=="检查失败，请重试"?UpdateStatus:"重新获取最新版本，包括已发现更新之后发布的版本。"),check);
            AddRow(updates,"发布页","查看每个版本的更新内容。",Command("打开",delegate{action("releases");}));
            var folders=AddSection("本机文件夹");
            AddRow(folders,"程序文件夹",null,Command("打开",delegate{action("program");}));
            AddRow(folders,"日志文件夹",null,Command("打开",delegate{action("logs");}));
            var removal=AddSection("卸载");
            AddRow(removal,"卸载 CMCP",Installation.Uninstaller(AppDomain.CurrentDomain.BaseDirectory)!=null?"断开全部连接，移除云电脑上的 Claude 配置，并删除本机保存的地址、密码、设置和程序文件。mcp-tools 文件夹会保留。":"断开全部连接，移除云电脑上的 Claude 配置，并删除本机保存的地址、密码和设置。程序文件夹和桌面快捷方式需要之后手动删除。mcp-tools 文件夹会保留。",Danger("卸载",delegate{action("uninstall");}));
        }
        void LayoutRows(){
            if(laying)return;
            laying=true;
            try{
                int width=sheet.ClientSize.Width,y=0;
                sheet.Cards.Clear();sheet.Dividers.Clear();
                foreach(var section in sections){
                    section.Heading.Bounds=new Rectangle(0,y,width,24);y+=32;
                    if(section.Leading!=null){
                        bool shown=section.Leading.Visible;
                        section.Leading.Bounds=new Rectangle(0,y,width,shown?128:0);if(shown)y+=132;
                    }
                    int cardTop=y;bool first=true;
                    foreach(var row in section.Rows){
                        var button=row.Control as ModernButton;
                        if(button!=null)button.Size=new Size(Math.Max(64,TextRenderer.MeasureText(L.Text(button.Text),button.Font).Width+28),34);
                        int controlWidth=row.Control==null?0:row.Control.Width+20,textWidth=Math.Max(60,width-2*RowPadding-controlWidth);
                        const TextFormatFlags wrap=TextFormatFlags.WordBreak|TextFormatFlags.NoPrefix;
                        int titleHeight=TextRenderer.MeasureText(row.Title.Text,row.Title.Font,new Size(textWidth,0),wrap).Height;
                        int detailHeight=row.Description==null?0:TextRenderer.MeasureText(row.Description.Text,row.Description.Font,new Size(textWidth,0),wrap).Height+2;
                        int height=Math.Max(RowHeight,titleHeight+detailHeight+20),textTop=y+(height-titleHeight-detailHeight)/2;
                        if(!first)sheet.Dividers.Add(y);
                        row.Title.Bounds=new Rectangle(RowPadding,textTop,textWidth,titleHeight);
                        if(row.Description!=null)row.Description.Bounds=new Rectangle(RowPadding,textTop+titleHeight+2,textWidth,detailHeight-2);
                        if(row.Control!=null)row.Control.Location=new Point(width-RowPadding-row.Control.Width,y+(height-row.Control.Height)/2);
                        y+=height;first=false;
                    }
                    sheet.Cards.Add(new Rectangle(0,cardTop,Math.Max(1,width-1),y-cardTop));
                    y+=22;
                }
                feedback.Bounds=new Rectangle(0,y,width,44);y+=44;
                if(sheet.Height!=y)sheet.Height=y;
                Viewport.AutoScrollMinSize=new Size(0,y+44);
                sheet.Invalidate();
            }finally{laying=false;}
        }
        internal void SetFeedback(string message,bool error){feedback.Text=L.Message(message);feedback.ForeColor=error?colors.Danger:colors.Success;if(error)Viewport.ScrollControlIntoView(feedback);}
        internal void SetUpdateAvailable(bool available,string newVersion,bool prepared=false,bool busy=false,bool checking=false){if(updateAvailable==available&&availableVersion==newVersion&&updateReady==prepared&&updateBusy==busy&&updateChecking==checking)return;updateAvailable=available;availableVersion=newVersion;updateReady=prepared;updateBusy=busy;updateChecking=checking;AboutTab.Dot=available;AboutTab.Invalidate();RefreshControls();}
        internal void SetUpdateStatus(string value){UpdateStatus=value;RefreshControls();}
        internal void SetUpdateProgress(UpdateProgress value){updateProgress=value;updateView.Set(value);updateView.Apply(colors);RefreshControls();}
        internal void Apply(Palette palette){
            colors=palette;BackColor=top.BackColor=Viewport.BackColor=sheet.BackColor=colors.Page;sheet.Colors=colors;title.ForeColor=colors.Text;title.BackColor=colors.Page;
            side.BackColor=group.BackColor=version.BackColor=colors.Side;group.ForeColor=version.ForeColor=colors.Muted;
            foreach(var b in new[]{Back,GeneralTab,ConnectTab,ToolsTab,MarketTab,AboutTab}){b.Colors=colors;b.BackColor=colors.Side;b.Invalidate();}
            feedback.BackColor=colors.Page;
            foreach(var section in sections){
                section.Heading.BackColor=colors.Page;section.Heading.ForeColor=colors.Text;
                foreach(var row in section.Rows){
                    row.Title.BackColor=colors.Surface;row.Title.ForeColor=row.Dim!=null&&row.Dim()?colors.Muted:colors.Text;
                    if(row.Description!=null){row.Description.BackColor=colors.Surface;row.Description.ForeColor=colors.Muted;}
                    ApplyControl(row.Control);
                }
            }
            Invalidate(true);updateView.Apply(colors);
        }
        void ApplyControl(Control control){
            var input=control as EditorInput;if(input!=null){input.Apply(colors);return;}
            var b=control as ModernButton;var track=control as RoundedSheet;var toggle=control as ToggleSwitch;var field=control as DropdownField;var actions=control as ToolRowActions;
            if(actions!=null){actions.BackColor=colors.Surface;foreach(Control child in actions.Controls)ApplyControl(child);}
            if(b!=null){b.Colors=colors;b.BackColor=colors.Surface;b.Invalidate();}
            if(track!=null){track.Colors=colors;track.BackColor=colors.Surface;foreach(var option in track.Controls.OfType<ModernButton>()){option.Colors=colors;option.BackColor=colors.Surface;option.Invalidate();}}
            if(toggle!=null){toggle.Colors=colors;toggle.BackColor=colors.Surface;toggle.Invalidate();}
            if(field!=null){field.Colors=colors;field.BackColor=colors.Surface;field.Invalidate();}
        }
        protected override bool ProcessCmdKey(ref Message m,Keys keys){if(keys==Keys.Escape){if(BackRequested!=null)BackRequested();return true;}return base.ProcessCmdKey(ref m,keys);}
        protected override void Dispose(bool disposing){if(disposing){updateView.Dispose();if(switches!=null){switches.Drain();switches.Dispose();}}base.Dispose(disposing);}
    }
    // Paints the rounded row groups behind the controls.
    internal sealed class SettingsSheet : ResizePanel {
        internal Palette Colors=Palette.Create(false);
        internal readonly List<Rectangle> Cards=new List<Rectangle>();
        internal readonly List<int> Dividers=new List<int>();
        protected override void OnPaint(PaintEventArgs e){
            base.OnPaint(e);e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            foreach(var card in Cards)PaintUi.Box(e.Graphics,card,12,Colors.Surface,Colors.Border);
            e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.None;
            using(var p=new Pen(Colors.Border))foreach(int y in Dividers)e.Graphics.DrawLine(p,1,y,Width-2,y);
        }
    }
    // A field that opens a themed menu of choices.
    internal sealed class DropdownField : Control {
        sealed class MenuColors : ProfessionalColorTable {
            readonly Palette colors;
            internal MenuColors(Palette palette){colors=palette;UseSystemColors=false;}
            public override Color MenuBorder{get{return colors.Border;}}
            public override Color ToolStripDropDownBackground{get{return colors.Surface;}}
            public override Color MenuItemSelected{get{return colors.Active;}}
            public override Color MenuItemBorder{get{return colors.Active;}}
            public override Color ImageMarginGradientBegin{get{return colors.Surface;}}
            public override Color ImageMarginGradientMiddle{get{return colors.Surface;}}
            public override Color ImageMarginGradientEnd{get{return colors.Surface;}}
            public override Color CheckBackground{get{return colors.Surface;}}
            public override Color CheckSelectedBackground{get{return colors.Active;}}
            public override Color CheckPressedBackground{get{return colors.Active;}}
        }
        // Rows fill the menu's whole width; the current choice stays pale blue.
        sealed class MenuRenderer : ToolStripProfessionalRenderer {
            readonly Palette colors;
            internal MenuRenderer(Palette palette):base(new MenuColors(palette)){colors=palette;}
            protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e){
                bool current=Equals(e.Item.Tag,true),hot=e.Item.Selected;
                Color fill=current?Motion.Mix(colors.Surface,colors.Blue,hot?0.32:0.22):hot?colors.Active:colors.Surface;
                using(var b=new SolidBrush(fill))e.Graphics.FillRectangle(b,new Rectangle(Point.Empty,e.Item.Size));
            }
            protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e){
                e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                using(var path=PaintUi.Round(new Rectangle(0,0,e.ToolStrip.Width-1,e.ToolStrip.Height-1),MenuRadius))using(var p=new Pen(colors.Border))e.Graphics.DrawPath(p,path);
            }
        }
        const double MenuMilliseconds=130;
        const int MenuRadius=8,MenuInset=4;
        readonly System.Diagnostics.Stopwatch menuClock=new System.Diagnostics.Stopwatch();
        FrameClock menuFrames;
        bool closingMenu,finishingMenu;
        double menuFrom,menuLevel;
        internal bool Animating{get{return menuFrames!=null;}}
        readonly KeyValuePair<string,string>[] items;
        internal readonly ContextMenuStrip Menu=new ContextMenuStrip{ShowImageMargin=false,ShowCheckMargin=false};
        bool hover,dismissedByThisClick;
        internal Palette Colors=Palette.Create(false);
        internal string Value;
        internal string DisplayOverride;
        internal Func<string,bool> ChoiceVisible;
        internal int PreferredFieldWidth{get{return items.Max(i=>TextRenderer.MeasureText(L.Text(i.Value),Font).Width)+44;}}
        // Optional per-choice pictures, owned by this field.
        internal readonly Dictionary<string,Image> Images=new Dictionary<string,Image>();
        const int ImageSize=20;
        internal event Action<string> Chosen;
        internal DropdownField(KeyValuePair<string,string>[] choices){
            items=choices;TabStop=true;Cursor=Cursors.Hand;AccessibleRole=AccessibleRole.ComboBox;
            SetStyle(ControlStyles.UserPaint|ControlStyles.AllPaintingInWmPaint|ControlStyles.OptimizedDoubleBuffer|ControlStyles.Selectable|ControlStyles.StandardClick,true);
            Menu.Opened+=delegate{Invalidate();};Menu.Closed+=delegate{Invalidate();};
            Menu.Closing+=delegate(object sender,ToolStripDropDownClosingEventArgs e){
                NoteClosing(e.CloseReason,Cursor.Position);
                if(finishingMenu||!Motion.Enabled||!IsHandleCreated)return;
                // Keep it on screen while it folds away; the animation closes it for real.
                e.Cancel=true;if(!closingMenu)AnimateMenu(true);
            };
        }
        internal bool IsOpen{get{return Menu.Visible&&!closingMenu;}}
        void AnimateMenu(bool closing){
            closingMenu=closing;menuFrom=menuLevel;menuClock.Restart();Invalidate();
            if(menuFrames==null){menuFrames=new FrameClock(this,MenuFrame);menuFrames.Start();}
        }
        void MenuFrame(){
            double t=Math.Min(1,menuClock.ElapsedMilliseconds/MenuMilliseconds),goal=closingMenu?0:1;
            ApplyMenuLevel(menuFrom+(goal-menuFrom)*Motion.EaseOut(t));
            if(t<1)return;
            menuFrames.Stop();menuFrames=null;
            if(closingMenu){finishingMenu=true;try{Menu.Close();}finally{finishingMenu=false;closingMenu=false;}}
            else ClearMenuMotion();
            Invalidate();
        }
        void ApplyMenuLevel(double level){
            menuLevel=level;Menu.Opacity=Math.Max(0.01,level);
            ShapeMenu(Math.Max(1,(int)Math.Round(Menu.Height*level)));
        }
        void ShapeMenu(int visibleHeight){
            var old=Menu.Region;
            using(var path=PaintUi.Round(new Rectangle(0,0,Menu.Width,Menu.Height),MenuRadius)){var shape=new Region(path);shape.Intersect(new Rectangle(0,0,Menu.Width,visibleHeight));Menu.Region=shape;}
            if(old!=null)old.Dispose();
        }
        void ClearMenuMotion(){ShapeMenu(Menu.Height);Menu.Opacity=1;menuLevel=1;}
        internal string Arrow{get{return IsOpen?"up":"chevron";}}
        // The menu closes on mouse down, before this field sees the click, so a click on the
        // field while it is open must be remembered or it would open the menu straight again.
        internal void NoteClosing(ToolStripDropDownCloseReason reason,Point screen){
            if(reason!=ToolStripDropDownCloseReason.AppClicked)return;
            dismissedByThisClick=IsHandleCreated&&ClientRectangle.Contains(PointToClient(screen));
        }
        internal void TestClick(){OnClick(EventArgs.Empty);OnMouseUp(new MouseEventArgs(MouseButtons.Left,1,0,0,0));}
        internal bool Choose(string key){
            if(key==Value||!items.Any(i=>i.Key==key&&(ChoiceVisible==null||ChoiceVisible(key))))return false;
            if(Chosen!=null)Chosen(key);
            return true;
        }
        void Open(){
            if(closingMenu&&Menu.Visible){AnimateMenu(false);return;}
            // The pictures belong to this field, so the old rows let go of them first.
            foreach(ToolStripItem old in Menu.Items.Cast<ToolStripItem>().ToArray()){old.Image=null;old.Dispose();}
            var choices=items.Where(i=>ChoiceVisible==null||ChoiceVisible(i.Key)).ToArray();
            if(choices.Length==0)return;
            int menuWidth=Math.Max(Width,choices.Max(i=>TextRenderer.MeasureText(L.Text(i.Value),Font).Width)+32+(Images.Count>0?ImageSize+8:0));
            Menu.Items.Clear();Menu.Font=Font;Menu.BackColor=Colors.Surface;Menu.ForeColor=Colors.Text;Menu.AutoSize=false;Menu.MinimumSize=Size.Empty;Menu.Size=new Size(menuWidth,choices.Length*34+2*MenuInset);Menu.Padding=new Padding(1,MenuInset,1,MenuInset);Menu.DropShadowEnabled=false;Menu.Renderer=new MenuRenderer(Colors);
            Menu.ShowImageMargin=Images.Count>0;Menu.ImageScalingSize=new Size(ImageSize,ImageSize);
            foreach(var pair in choices){
                string key=pair.Key;Image image;Images.TryGetValue(key,out image);
                var item=new ToolStripMenuItem(L.Text(pair.Value)){ForeColor=Colors.Text,Tag=key==Value,Margin=Padding.Empty,AutoSize=false,Size=new Size(menuWidth-2,34),Image=image,ImageScaling=ToolStripItemImageScaling.None};
                item.Click+=delegate{Choose(key);};Menu.Items.Add(item);
            }
            if(!Motion.Enabled||!IsHandleCreated){Menu.Show(this,new Point(0,Height+2));ClearMenuMotion();return;}
            // Fully clipped first, so no frame shows the whole menu before it unfolds.
            menuLevel=0;Menu.Show(this,new Point(0,Height+2));ApplyMenuLevel(0);AnimateMenu(false);
        }
        protected override void OnClick(EventArgs e){
            base.OnClick(e);Focus();
            if(dismissedByThisClick)return;
            if(IsOpen)Menu.Close();else Open();
        }
        protected override void OnMouseUp(MouseEventArgs e){base.OnMouseUp(e);dismissedByThisClick=false;}
        protected override bool IsInputKey(Keys key){return key==Keys.Down||base.IsInputKey(key);}
        protected override void OnKeyDown(KeyEventArgs e){if(e.KeyCode==Keys.Space||e.KeyCode==Keys.Enter||e.KeyCode==Keys.Down){e.Handled=true;Open();}base.OnKeyDown(e);}
        protected override void OnGotFocus(EventArgs e){base.OnGotFocus(e);Invalidate();}
        protected override void OnLostFocus(EventArgs e){base.OnLostFocus(e);Invalidate();}
        protected override void OnMouseEnter(EventArgs e){hover=true;Invalidate();base.OnMouseEnter(e);}
        protected override void OnMouseLeave(EventArgs e){hover=false;Invalidate();base.OnMouseLeave(e);}
        protected override void OnPaint(PaintEventArgs e){
            var g=e.Graphics;g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using(var b=new SolidBrush(BackColor))g.FillRectangle(b,ClientRectangle);
            PaintUi.Box(g,new Rectangle(0,0,Width-1,Height-1),8,hover?Colors.Subtle:Colors.Surface,Focused&&ShowFocusCues?Colors.SelectionBorder:Colors.Border);
            string text=DisplayOverride??items.Where(i=>i.Key==Value).Select(i=>L.Text(i.Value)).FirstOrDefault()??"";
            Image picture;int left=12;
            if(Value!=null&&Images.TryGetValue(Value,out picture)){g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;g.DrawImage(picture,new Rectangle(12,(Height-ImageSize)/2,ImageSize,ImageSize));left=12+ImageSize+8;}
            PaintUi.Text(g,text,Font,new Rectangle(left,0,Width-left-28,Height),Colors.Text);
            PaintUi.Icon(g,Arrow,new Rectangle(Width-28,(Height-16)/2,16,16),Colors.Muted);
        }
        protected override void Dispose(bool disposing){if(disposing){if(menuFrames!=null){menuFrames.Stop();menuFrames=null;}Menu.Dispose();foreach(var image in Images.Values)image.Dispose();Images.Clear();}base.Dispose(disposing);}
    }
    // Still a CheckBox, so keyboard use, accessibility and wheel handling stay as they were.
    // Its row shows the label, so only the switch itself is painted.
    internal sealed class ToggleSwitch : CheckBox {
        const double SlideMilliseconds=130;
        const int TrackWidth=44,TrackHeight=24,Thumb=18;
        internal Palette Colors=Palette.Create(false);
        internal double Level;
        readonly Timer motion=new Timer{Interval=15};
        readonly System.Diagnostics.Stopwatch clock=new System.Diagnostics.Stopwatch();
        double from;
        internal ToggleSwitch(){SetStyle(ControlStyles.UserPaint|ControlStyles.AllPaintingInWmPaint|ControlStyles.OptimizedDoubleBuffer,true);Cursor=Cursors.Hand;motion.Tick+=delegate{Advance();};}
        protected override void OnEnabledChanged(EventArgs e){base.OnEnabledChanged(e);Cursor=Enabled?Cursors.Hand:Cursors.Default;Invalidate();}
        protected override void OnCheckedChanged(EventArgs e){
            base.OnCheckedChanged(e);
            if(!Motion.Enabled||!IsHandleCreated||!Visible){motion.Stop();Level=Checked?1:0;Invalidate();return;}
            from=Level;clock.Restart();motion.Start();
        }
        void Advance(){
            double t=clock.ElapsedMilliseconds/SlideMilliseconds,goal=Checked?1:0;
            Level=from+(goal-from)*Motion.EaseOut(t);
            if(t>=1){Level=goal;motion.Stop();}
            Invalidate();
        }
        protected override void OnPaint(PaintEventArgs e){
            var g=e.Graphics;g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using(var b=new SolidBrush(BackColor))g.FillRectangle(b,ClientRectangle);
            // Unavailable: a faint track that no longer looks clickable.
            int left=Width-TrackWidth-2,top=(Height-TrackHeight)/2;var fill=Enabled?Motion.Mix(Colors.Track,Colors.Blue,Level):Motion.Mix(Colors.Track,Colors.Surface,0.55);
            PaintUi.Box(g,new Rectangle(left,top,TrackWidth,TrackHeight),TrackHeight/2,fill,fill);
            int inset=(TrackHeight-Thumb)/2,x=left+inset+(int)Math.Round((TrackWidth-Thumb-2*inset)*Level);
            using(var b=new SolidBrush(Color.White))g.FillEllipse(b,x,top+inset,Thumb,Thumb);
            if(Focused&&ShowFocusCues)using(var path=PaintUi.Round(new Rectangle(left-1,top-2,TrackWidth+1,TrackHeight+3),TrackHeight/2+1))using(var p=new Pen(Colors.SelectionBorder))g.DrawPath(p,path);
        }
        protected override void Dispose(bool disposing){if(disposing){motion.Stop();motion.Dispose();}base.Dispose(disposing);}
    }
}
