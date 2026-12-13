using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace CMCP {
    internal sealed class Manager : Form {
        readonly string root = AppDomain.CurrentDomain.BaseDirectory;
        readonly string kit = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
        readonly string stateDirectory = PortableState.DirectoryPath;
        readonly bool preview;
        internal readonly DashboardToolbar toolbar = new DashboardToolbar();
        internal readonly CardList list = new CardList();
        readonly Label status = new Label(), count = new Label(), empty = new Label();
        readonly ResizePanel content = new ResizePanel();
        internal UpdateProgressRing UpdateView {get{return toolbar.Progress;}}
        internal TargetEditorPage Editor;
        internal SettingsPage Settings;
        internal AppSettings Options;
        readonly bool isolated;
        readonly Func<Point> trayPosition;
        NotifyIcon tray;
        internal TrayMenu TrayCommands;
        internal bool TrayVisible;
        bool exiting,updateNotice;
        internal bool ExitPending;
        internal Func<bool> ExitBackend;
        internal Func<int> RunUninstall;
        internal Func<string> FindUninstaller;
        internal Func<bool> ConfirmUninstall;
        Task<bool> backendInitialization;
        internal bool BackendStarting {get;private set;}
        UpdateController updates;
        internal Action<string> Trace;
        void Mark(string message){if(Trace!=null)Trace(message);}
        int editorScroll;
        string revealDevice;
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        // The update button moved to About, so a new version is announced by a dot instead.
        readonly System.Windows.Forms.Timer updateCheck = new System.Windows.Forms.Timer{Interval=15000};
        sealed class PendingAction { internal Process Process; internal InlineWorker Worker; internal readonly Stopwatch Elapsed=Stopwatch.StartNew(); internal long OutputDeadline=-1; internal string Name, Action, Message="", Runtime=""; internal bool Superseded, Failed, DeleteSsh, StopConfirmed; }
        sealed class DeferredAction { internal string Name, Runtime, Action, InitialUrl; internal bool DeleteSsh; }
        internal TimeSpan StopActionTimeout=TimeSpan.FromSeconds(40);
        readonly Dictionary<string,string> progress=new Dictionary<string,string>();
        readonly List<PendingAction> children = new List<PendingAction>();
        readonly List<DeferredAction> deferred = new List<DeferredAction>();
        internal readonly Dictionary<string,TargetCard> Cards = new Dictionary<string,TargetCard>(StringComparer.Ordinal);
        internal UiPreferences Preferences;
        internal SshStore Ssh;
        internal CloudCliStore Cloud;
        internal Func<string,string,string> ReadSshState=SshWorkers.State;
        internal Func<string,string,bool> StopSshWorker=(directory,id)=>SshWorkers.Stop(directory,id);
        internal Func<string,string,int> CloseSshSessions=SshSessions.Close;
        readonly HashSet<string> sshStopping=new HashSet<string>(StringComparer.Ordinal);
        internal Action<ProcessStartInfo> StartTerminal=info=>{using(Process.Start(info)){}};
        // The device's SSH channel without a window; and one setup run per device.
        internal Func<SshLogin,bool> StartChannel;
        internal Func<SshLogin,string,CloudCliSetupRun> StartSetup;
        internal Dictionary<string,string> Kinds=new Dictionary<string,string>(StringComparer.Ordinal);
        readonly Dictionary<string,CloudCliSetupRun> setups=new Dictionary<string,CloudCliSetupRun>(StringComparer.Ordinal);
        Palette colors;
        List<Target> targets = new List<Target>();
        string selected = "", notice = "";
        bool arranging, previewInitialized;
        internal Manager(bool demo, string stateOverride = null, string kitOverride = null,Func<Point> trayPositionOverride=null) {
            trayPosition=trayPositionOverride;
            if (stateOverride != null) stateDirectory = stateOverride;
            if (kitOverride != null) kit = kitOverride;
            preview = demo;isolated=demo||stateOverride!=null; Preferences = demo ? new UiPreferences() : UiPreferences.Load(isolated?stateDirectory:PortableState.PreferencesPath);
            Ssh=demo?DemoSsh():SshStore.Load(stateDirectory);Cloud=demo?new CloudCliStore():CloudCliStore.Load(stateDirectory);
            if(demo)foreach(var target in Demo().Targets)Cloud.Put(new CloudCliLogin{name=target.Name,url=target.Url});
            StartChannel=login=>!preview&&SshChannel.Start(kit,stateDirectory,login,Process.GetCurrentProcess().Id);
            StartSetup=(login,url)=>new CloudCliSetupRun(this,CloudCliSetupRun.Info(kit,stateDirectory,login,Process.GetCurrentProcess().Id,SshCommand.FindSsh(),Program.ExecutablePath,url));
            ExitBackend=isolated?(Func<bool>)(()=>true):(()=>BackendRestart.Run(kit,"manager-exit.ps1"));
            if(!isolated){
                RunUninstall=()=>{using(var process=Actions.Start(kit,"uninstall","")){process.WaitForExit();return process.ExitCode;}};
            FindUninstaller=isolated?(Func<string>)(()=>null):(()=>Installation.Uninstaller(AppDomain.CurrentDomain.BaseDirectory));
                ConfirmUninstall=()=>MessageBox.Show(this,L.Text("确定要卸载 CMCP 吗？\r\n\r\n将断开全部连接，移除云电脑上的 Claude 配置，并删除本机保存的地址、密码和设置。mcp-tools 文件夹会保留。"),Text,MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
            }
            Options=demo?new AppSettings():AppSettings.Load(isolated?stateDirectory:PortableState.PreferencesPath,!isolated&&StartupRegistration.Enabled());L.Set(Options.language);Preferences.dark=Options.IsDark(Preferences.dark);if(Options.theme.Length==0)Options.theme=Preferences.dark?"dark":"light";
            colors=Palette.Create(Preferences.dark);Text="CMCP";
            Icon=System.Drawing.Icon.ExtractAssociatedIcon(Program.ExecutablePath);
            Font=UiFont.Points(11F);AutoScaleMode=AutoScaleMode.None;
            DoubleBuffered=true;SetStyle(ControlStyles.ResizeRedraw,true);
            ClientSize=new Size(1100,720);MinimumSize=new Size(660,500);StartPosition=FormStartPosition.CenterScreen;
            content.Dock=DockStyle.Fill;content.Padding=new Padding(28,10,28,0);
            var heading = new Panel { Dock=DockStyle.Top, Height=66 };
            count.Bounds=new Rectangle(0,2,400,28);count.Font=UiFont.Points(12F,FontStyle.Bold);heading.Controls.Add(count);
            status.Bounds=new Rectangle(0,34,850,24);status.Anchor=AnchorStyles.Left|AnchorStyles.Right|AnchorStyles.Top;heading.Controls.Add(status);
            list.Dock=DockStyle.Fill;list.WheelStarted=FinishTransition;list.Sorted+=MoveCard;
            empty.AutoSize=false;empty.Size=new Size(600,150);empty.TextAlign=ContentAlignment.MiddleCenter;empty.Text="还没有设备\r\n点击右上角「添加设备」，保存后即可连接。";empty.Margin=new Padding(0,30,0,0);
            content.Controls.Add(list);content.Controls.Add(heading);Controls.Add(content);Controls.Add(toolbar);
            toolbar.Add.Click+=delegate{OpenAdd();};
            toolbar.Settings.Click+=delegate{OpenSettings();};
            updates=new UpdateController(root,stateDirectory,isolated,SetUpdateStatus,delegate{exiting=true;Close();},SetUpdateProgress,
                version=>MessageBox.Show(this,String.Format(L.Text("CMCP {0} 已下载并通过校验。\r\n\r\n现在安装并重启吗？安装时会短暂断开全部连接；选择“否”可稍后安装。"),version),"CMCP",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes);
            updateCheck.Tick+=delegate{updateCheck.Interval=6*60*60*1000;updates.Check(false);};if(!isolated)updateCheck.Start();
            // Blender is off by default; once the window is on screen, offer it if Blender is installed.
            if(!isolated){bool offered=false;VisibleChanged+=delegate{if(Visible&&!offered){offered=true;BlenderOffer.Check(this,new CliToolBackend(kit,stateDirectory));}};}
            list.SizeChanged+=delegate{Arrange();};timer.Interval=2000;timer.Tick+=delegate{if(!list.Gliding&&!list.Sorting)RefreshState();};timer.Start();
            Deactivate+=delegate{list.CancelPointerSort();foreach(var card in Cards.Values)card.ClearPointer();};
            ResizeBegin+=delegate{list.Resizing=true;};ResizeEnd+=delegate{list.Resizing=false;Arrange();list.Refresh();};
            FormClosing+=delegate(object sender,FormClosingEventArgs e){if(!exiting&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;if(Options.closeToTray&&!ExitPending)HideToTray();else ExitApplication();}};
            FormClosed+=delegate{timer.Stop();timer.Dispose();updateCheck.Stop();updateCheck.Dispose();updates.Dispose();foreach(var p in children)p.Process.Dispose();};RefreshState();ApplyTheme();EnsureTray();
        }
        internal async void InitializeBackend(Func<bool> initialize,Action<bool> initialized){
            if(backendInitialization!=null||IsDisposed||ExitPending)return;
            BackendStarting=true;notice="正在准备本机连接服务…";RefreshState();
            // Channels belong to this window and need no backend, so they start right away.
            StartAutoChannels();
            backendInitialization=Task.Run(initialize);
            bool healthy=false;try{healthy=await backendInitialization;}catch{}
            if(IsDisposed||ExitPending)return;
            Action complete=delegate{
                if(IsDisposed||ExitPending)return;
                BackendStarting=false;
                var queued=deferred.ToArray();deferred.Clear();
                if(!healthy)foreach(var item in queued)progress.Remove(item.Runtime.Length>0?item.Runtime:item.Name);
                notice=healthy?"":"本机连接服务未能就绪，请检查日志后重试连接。";
                RefreshState();
                if(healthy)foreach(var item in queued){TargetCard card=null;if(item.Name.Length==0||Cards.TryGetValue(item.Name,out card)){Launch(item.Action,card,item.InitialUrl);if(item.DeleteSsh)foreach(var p in children.Where(p=>p.Name==item.Name&&p.Action=="remove"))p.DeleteSsh=true;}}
                if(initialized!=null)initialized(healthy);
            };
            if(InvokeRequired){try{BeginInvoke(complete);}catch{}}else complete();
        }
        void ApplyTheme(){
            BackColor=colors.Page;list.BackColor=colors.Page;toolbar.Apply(colors);
            status.ForeColor=colors.Muted;count.ForeColor=empty.ForeColor=colors.Text;
            UpdateView.Apply(colors);
            foreach(var card in Cards.Values){card.Selected=card.Target.Name==selected;card.Apply(colors);}
            if(Editor!=null)Editor.Apply(colors);
            if(Settings!=null)Settings.Apply(colors);
            if(IsHandleCreated)NativeFrame.Apply(Handle,colors);
            Invalidate(true);
        }
        protected override void OnHandleCreated(EventArgs e){base.OnHandleCreated(e);if(colors!=null)NativeFrame.Apply(Handle,colors);}
        protected override bool ProcessCmdKey(ref Message m,Keys keys){
            if(keys==Keys.Tab||keys==(Keys.Shift|Keys.Tab))foreach(var card in Cards.Values)card.BeginKeyboardNavigation();
            return base.ProcessCmdKey(ref m,keys);
        }
        internal void SetTheme(bool dark){try{var next=Options.Copy();next.theme=dark?"dark":"light";ChangeSettings(next);}catch{Error("设置未能保存，请检查本机文件和注册表权限。");}}
        internal void ChangeSettings(AppSettings next){
            bool startupChanged=next.autoStart!=Options.autoStart;
            if(startupChanged&&!isolated)StartupRegistration.Set(Program.ExecutablePath,next.autoStart);
            try{if(!preview)next.Save(stateDirectory);}catch{if(startupChanged&&!isolated)StartupRegistration.Set(Program.ExecutablePath,Options.autoStart);throw;}
            Options=next;Preferences.dark=next.IsDark(Preferences.dark);colors=Palette.Create(Preferences.dark);L.Set(next.language);
            foreach(var card in Cards.Values)card.RefreshTarget(card.Target);RefreshState();ApplyTheme();
        }
        internal void OpenSettings(){if(Editor!=null||Settings!=null)return;editorScroll=ScrollOffset;Turn(1,delegate{Settings=new SettingsPage(Options.Copy(),colors,ChangeSettings,SettingsAction);if(!isolated){var tools=new CliToolBackend(kit,stateDirectory);Settings.StateDirectory=stateDirectory;Settings.WriteAgentConfig=agent=>LocalAgentConfig.WriteAgent(kit,stateDirectory,agent);Settings.Tools=tools;Settings.Market=tools;Settings.Devices=Preferences.Sort(targets).Where(t=>Cards.ContainsKey(t.Name)).Select(t=>new KeyValuePair<string,string>(t.Name,Cards[t.Name].Caption)).ToList();}Settings.AnimateContent=TurnPart;Settings.SetUpdateAvailable(updates.Available,updates.AvailableVersion,updates.Prepared,updates.Busy,updates.Checking);Settings.SetUpdateStatus(updates.Status);Settings.SetUpdateProgress(updates.Progress);Settings.BackRequested+=CloseSettings;content.Visible=toolbar.Visible=false;Controls.Add(Settings);Settings.BringToFront();});updates.Check(false);}
        internal void CloseSettings(){if(Settings==null)return;Turn(-1,delegate{var old=Settings;Settings=null;Controls.Remove(old);old.Dispose();content.Visible=toolbar.Visible=true;Arrange();ScrollOffset=editorScroll;});}
        internal SnapshotOverlay Transition;
        internal Control.ControlCollection ContentControls{get{return content.Controls;}}
        internal void FinishTransition(){if(Transition!=null)Transition.Finish();}
        bool CanAnimate{get{return Motion.Enabled&&Visible&&WindowState!=FormWindowState.Minimized&&IsHandleCreated;}}
        void Track(SnapshotOverlay overlay){Transition=overlay;overlay.Finished+=delegate{if(Transition==overlay)Transition=null;};}
        // The swap always runs and always finishes first, so state is final at once; only the picture lags.
        void Turn(int direction,Action swap){Turn(this,ClientRectangle,()=>SnapshotOverlay.CaptureClient(this),direction,swap);}
        void TurnPart(Control part,int direction,Action swap){Turn(part.Parent,part.Bounds,()=>SnapshotOverlay.Snapshot(part),direction,swap);}
        void Turn(Control host,Rectangle bounds,Func<Bitmap> capture,int direction,Action swap){
            FinishTransition();
            if(!CanAnimate){swap();return;}
            SnapshotOverlay overlay=null;
            try{overlay=new SnapshotOverlay(capture(),bounds);host.Controls.Add(overlay);overlay.BringToFront();overlay.Update();}
            catch{if(overlay!=null)overlay.Finish();overlay=null;}
            try{swap();}catch{if(overlay!=null)overlay.Finish();throw;}
            if(overlay==null)return;
            try{overlay.BringToFront();host.PerformLayout();Track(overlay);overlay.PlayFade(capture(),direction);}
            catch{overlay.Finish();}
        }
        bool AnimateExpansion(TargetCard card,bool value){
            FinishTransition();
            if(!CanAnimate||Editor!=null||Settings!=null||!list.Visible||list.Sorting||list.Moving||!card.IsHandleCreated)return false;
            SnapshotOverlay overlay=null;
            try{
                int top=card.Top,before=card.Bottom;
                overlay=new SnapshotOverlay(SnapshotOverlay.Snapshot(list),list.Bounds);content.Controls.Add(overlay);overlay.BringToFront();overlay.Update();
                card.SetExpanded(value,false);Arrange();
                var after=SnapshotOverlay.Snapshot(list);Track(overlay);
                // A shorter list can move the scroll position; then the two pictures no longer line up.
                if(card.Top==top)overlay.PlayReveal(after,value,value?before:card.Bottom,value?card.Bottom:before);
                else overlay.PlayFade(after,0);
                return true;
            }catch{if(overlay!=null)overlay.Finish();return card.Expanded==value;}
        }
        internal void SimulateUpdate(string version){updates.SimulateAvailable(version);}
        void SettingsAction(string name){try{
            if(name=="check"){updates.Check(true);return;}if(name=="update"){RunUpdate();return;}if(name=="uninstall"&&RunUninstall!=null){Uninstall();return;}if(isolated){Settings.SetFeedback("Preview: system actions are disabled.",false);return;}
            if(name=="shortcut"){DesktopShortcut.Create(Program.ExecutablePath,Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));Settings.SetFeedback("快捷方式已创建。",false);}
            else if(name=="program")OpenLocal(root);else if(name=="logs")OpenLocal(stateDirectory);else if(name=="releases")Process.Start(new ProcessStartInfo(UpdateController.ReleaseUrl){UseShellExecute=true});
        }catch{if(Settings!=null)Settings.SetFeedback("操作未完成，请查看本机日志；其他连接不受影响。",true);}}
        void RunUpdate(){if(BackendStarting||ExitPending)return;updateNotice=true;if(children.Count>0){SetUpdateStatus("请先完成或取消正在处理的卡片操作。");return;}updates.Install();}
        void SetUpdateStatus(string message){if(IsDisposed)return;toolbar.SetUpdateDot(updates.Available);if(Settings!=null){Settings.SetUpdateAvailable(updates.Available,updates.AvailableVersion,updates.Prepared,updates.Busy,updates.Checking);Settings.SetUpdateStatus(message);}else if(updateNotice&&(updates.Progress==null||!updates.Progress.Visible)){notice=message;status.Text=L.Text(message);}}
        internal void SetUpdateProgress(UpdateProgress value){
            if(IsDisposed)return;
            UpdateView.Set(value);UpdateView.Apply(colors);
            if(Settings!=null)Settings.SetUpdateProgress(value);
        }
        void EnsureTray(){if(tray!=null)return;TrayCommands=new TrayMenu(RefreshState,RestoreManager,ExitApplication,TrayAction,position:trayPosition);tray=new NotifyIcon{Text="CMCP",Icon=Icon,ContextMenuStrip=TrayCommands.ActivationMenu,Visible=!isolated};tray.MouseClick+=delegate(object sender,MouseEventArgs e){if(e.Button==MouseButtons.Left)RestoreManager();};TrayVisible=true;SyncTray();}
        internal void HideToTray(){FinishTransition();EnsureTray();SyncTray();Hide();}
        internal string[] TrayItems {get{return TrayCommands==null?new string[0]:TrayCommands.Menu.Items.OfType<ToolStripMenuItem>().Select(item=>item.Text).ToArray();}}
        TrayTarget TrayValue(TargetCard card){bool blocked=updates.Installing||ExitPending||children.Any(p=>p.Name==card.Target.Name&&(p.Action=="edit"||p.Action=="remove"))||deferred.Any(d=>d.Name==card.Target.Name&&(d.Action=="edit"||d.Action=="remove"));bool active=card.BusyConnect||LocalState.WaitingClaudeWeb(card.Connection.State)||new[]{"connected","connecting","configuring","waiting-login","recovering","unstable"}.Contains(card.Connection.State);string state=card.SshActive&&card.Connection.State=="stopped"&&!card.BusyConnect?"SSH":card.BusyStop?"正在停止":card.BusyConnect&&card.Connection.State=="stopped"?"连接中":LocalState.Caption(card.Connection.State);return new TrayTarget{Name=card.Target.Name,Label=card.Caption,State=state,Tone=state=="SSH"?2:card.Connection.State=="connected"?1:0,Ssh=card.SshActive,Cloud=card.CloudActive,CanConnect=!blocked&&!card.BusyStop&&(card.SshActive||!active),CanDisconnect=!blocked&&!card.BusyStop&&(active||card.Connection.State!="stopped"),CanRename=!updates.Installing&&!ExitPending&&!IsBusy(card.Target.Name),CanSwitch=!updates.Installing&&!ExitPending&&!card.BusyStop};}
        void SyncTray(){if(TrayCommands!=null)TrayCommands.Sync(Preferences.Sort(targets).Where(t=>Cards.ContainsKey(t.Name)).Select(t=>TrayValue(Cards[t.Name])).ToList());}
        internal void TrayAction(string name,string action){TargetCard card;if(!Cards.TryGetValue(name,out card))return;var value=TrayValue(card);if(action=="connect"&&value.CanConnect){if(card.SshActive)OpenTerminal(card);else Launch("connect",card,"");}else if(action=="stop"&&value.CanDisconnect)Launch("stop",card,"");else if(action=="switch"&&value.CanSwitch)SwitchLogin(card);else if(action=="rename"&&value.CanRename){RestoreManager();if(Settings!=null)CloseSettings();if(Editor!=null&&Editor.TargetName!=name){Editor.ShowError("请先保存或返回当前编辑页，再重命名其他设备。");return;}OpenEditor(name);if(Editor!=null){Editor.NameInput.Box.Focus();Editor.NameInput.Box.SelectAll();}}SyncTray();}
        async void Uninstall(){
            if(BackendStarting||ExitPending||updates.Installing||children.Count>0){Settings.SetFeedback("请先完成或取消正在处理的卡片操作。",true);return;}
            // An installed copy has its own uninstaller, which asks first and closes this window.
            string uninstaller=FindUninstaller==null?null:FindUninstaller();
            if(uninstaller!=null){try{Process.Start(new ProcessStartInfo(uninstaller){UseShellExecute=true});}catch{Settings.SetFeedback("无法启动卸载程序。",true);}return;}
            if(!ConfirmUninstall())return;
            ExitPending=true;Enabled=false;timer.Stop();Settings.SetFeedback("正在卸载，请稍候...",false);
            int code=-1;try{code=await Task.Run(RunUninstall);}catch{}
            if(IsDisposed)return;
            ExitPending=false;
            // The script already stopped the backend and deleted the state folder, so nothing may run or save again.
            if(code==0||code==2){
                if(!isolated)try{StartupRegistration.Set(Program.ExecutablePath,false);}catch{}
                if(code==2)MessageBox.Show(this,L.Text("本机设置已删除，但有云电脑当时无法连接，上面的 Claude 配置未能移除。"),Text,MessageBoxButtons.OK,MessageBoxIcon.Information);
                exiting=true;Close();return;
            }
            Enabled=true;timer.Start();if(Settings!=null)Settings.SetFeedback("卸载未完成，未删除的内容仍然保留。",true);
        }
        internal async void ExitApplication(){
            if(exiting||ExitPending)return;
            ExitPending=true;Enabled=false;timer.Stop();
            deferred.Clear();
            if(TrayCommands!=null){TrayCommands.Menu.Close();TrayCommands.SetExiting(true);}
            TrayVisible=false;if(tray!=null)tray.Visible=false;
            if(Visible){notice="正在断开连接并退出…";status.Text=L.Text(notice);status.ForeColor=colors.Muted;Update();}
            // Cancel only this manager's observers before saving a newer stop-all
            // request, so an old connect action cannot re-enable a target later.
            foreach(var pending in children){pending.Superseded=true;try{if(!pending.Process.HasExited)pending.Process.Kill();}catch{}}
            // Initialization must finish before shutdown, otherwise it can start a
            // new backend after the user's explicit exit has already stopped it.
            if(backendInitialization!=null)try{
                if(await Task.WhenAny(backendInitialization,Task.Delay(30000))!=backendInitialization){
                    BackendRestart.Log(kit,"manager-exit.ps1","startup did not settle within 30 seconds; exit cancelled without racing a new backend");
                    ExitPending=false;if(!IsDisposed){if(TrayCommands!=null)TrayCommands.SetExiting(false);TrayVisible=true;if(!isolated&&tray!=null)tray.Visible=true;Enabled=true;timer.Start();RestoreManager();Error("后台启动仍未完成，退出已超时；请稍后重试，详情见 user\\manager-lifecycle.log。");}return;
                }
                await backendInitialization;
            }catch{}
            BackendStarting=false;
            bool stopped=false;try{stopped=isolated?ExitBackend():await Task.Run(()=>ExitBackend());}catch{}
            if(IsDisposed)return;
            ExitPending=false;
            if(stopped){exiting=true;Close();return;}
            if(TrayCommands!=null)TrayCommands.SetExiting(false);
            TrayVisible=true;if(!isolated&&tray!=null)tray.Visible=true;
            Enabled=true;timer.Start();RestoreManager();Error("部分后台进程未能结束，请稍后重试退出；详情已记录到 user\\error.log。");
        }
        internal void RestoreManager(){EnsureTray();Show();if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;Activate();}
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr window,IntPtr rectangle,IntPtr region,uint flags);
        // A minimized window has no client area. Laying every card out for that and back again on
        // restore, with memory Windows trimmed meanwhile, left the window black until it repainted.
        // So layout waits while minimized, and the restored window paints before anything else runs.
        internal bool LayoutHeld;
        void HoldLayout(){if(!LayoutHeld&&IsIconic(Handle)){LayoutHeld=true;SuspendLayout();}}
        void ReleaseLayout(){if(LayoutHeld&&!IsIconic(Handle)){LayoutHeld=false;ResumeLayout(true);RedrawWindow(Handle,IntPtr.Zero,IntPtr.Zero,0x185);}}
        protected override void WndProc(ref Message message){
            if(ManagerSignal.Message!=0&&message.Msg==ManagerSignal.Message){RestoreManager();return;}
            if(ManagerSignal.ExitMessage!=0&&message.Msg==ManagerSignal.ExitMessage){ExitApplication();return;}
            const int dpiChanged=0x02e0, getDpiScaledSize=0x02e4, windowPosChanged=0x0047, settingChange=0x001a;
            if(message.Msg==getDpiScaledSize&&WindowState==FormWindowState.Normal&&message.LParam!=IntPtr.Zero){
                // The in/out SIZE already holds the pending size before DPI scaling.
                // Keep it so Windows can compute the correct drag position for this size.
                message.Result=new IntPtr(1);
                return;
            }
            if(message.Msg==dpiChanged&&WindowState==FormWindowState.Normal&&message.LParam!=IntPtr.Zero){
                FinishTransition();
                SetBounds(Marshal.ReadInt32(message.LParam),Marshal.ReadInt32(message.LParam,4),Width,Height);
                PerformLayout();
                Arrange();
                Invalidate(true);
                message.Result=IntPtr.Zero;
                return;
            }
            if(message.Msg==windowPosChanged)HoldLayout();
            base.WndProc(ref message);
            if(message.Msg==windowPosChanged)ReleaseLayout();
            if(message.Msg==settingChange){if(TrayCommands!=null)TrayCommands.ApplySystemTheme();if(Options!=null&&Options.theme=="system"){Preferences.dark=Options.IsDark(Preferences.dark);colors=Palette.Create(Preferences.dark);ApplyTheme();}}
        }
        protected override void Dispose(bool disposing){if(disposing){TrayVisible=false;if(tray!=null){tray.Visible=false;tray.Dispose();tray=null;}if(TrayCommands!=null){TrayCommands.Dispose();TrayCommands=null;}}base.Dispose(disposing);}
        void SavePreferences(){if(!preview)Preferences.Save(stateDirectory);}
        void Error(string text){notice=text;status.Text=L.Message(text);status.ForeColor=colors.Danger;}
        void OpenLocal(string path){try{if(!File.Exists(path)&&!Directory.Exists(path)){MessageBox.Show(this,L.Text("该位置尚不存在。首次连接后会生成日志。"),Text);return;}Process.Start(new ProcessStartInfo(path){UseShellExecute=true});}catch{Error("无法打开该位置，请检查文件是否存在。");}}
        void Select(TargetCard card){selected=card.Target.Name;foreach(var other in Cards.Values){if(other.Selected==(other==card))continue;other.Selected=other==card;other.Apply(colors);}}
        bool IsBusy(string name){return deployments.ContainsKey(name)||children.Any(p=>p.Name==name&&!p.Superseded)||deferred.Any(d=>d.Name==name);}
        void Launch(string action,TargetCard card,string initialUrl){
            if(ExitPending)return;
            // A device with only SSH has no connection in the backend at all.
            if(card!=null&&card.Connection.Url.Length==0&&(action=="connect"||action=="open")){if(action=="connect"||action=="open")Error(card.TunnelActive?"还没有配置此打开对象的 SSH 隧道，请编辑设备后再连接。":"还没有填写 ClaudeWeb 地址，请编辑设备后再连接。");return;}
            if(updates.Installing){Error("正在下载并校验更新…");return;}
            if(preview){if(card!=null&&(action=="connect"||action=="stop")){if(card.CloudActive&&card.CloudTarget==null)card.CloudTarget=card.Connection;var connection=card.Connection;connection.State=action=="connect"?"connected":"stopped";connection.Detail=LocalState.Detail(connection.State);card.RefreshTarget(card.Target);}return;}
            if(action!="add"&&card==null)return;
            string name=card==null?"":card.Target.Name,runtime=card==null?"":card.ConnectionName;
            if(children.Any(p=>p.Name==name&&(p.Runtime==""||p.Runtime==runtime)&&p.Action==action&&!p.Superseded)||deferred.Any(d=>d.Name==name&&(d.Runtime==""||d.Runtime==runtime)&&d.Action==action))return;
            if((action=="edit"||action=="remove")&&IsBusy(name)){Error("此卡片正在处理操作，请完成后重试。");return;}
            if((action=="connect"||action=="stop")&&(children.Any(p=>p.Name==name&&(p.Action=="edit"||p.Action=="remove"))||deferred.Any(d=>d.Name==name&&(d.Action=="edit"||d.Action=="remove")))){Error("此卡片正在修改，请完成后重试。");return;}
            if(BackendStarting&&backendInitialization!=null){
                if(action=="stop")deferred.RemoveAll(d=>d.Name==name&&(d.Runtime==""||d.Runtime==runtime)&&d.Action=="connect");
                deferred.Add(new DeferredAction{Name=name,Runtime=runtime,Action=action,InitialUrl=initialUrl});
                if(card!=null){card.SetExpanded(true,false);progress[runtime]=action=="stop"?"正在取消此台连接…":action=="open"?"正在打开此台云电脑…":"正在准备连接…";}
                RefreshState();return;
            }
            try{
                var worker=new InlineWorker(kit,action,card!=null&&(card.CloudActive||card.TunnelActive)&&action!="remove"?card.Connection.Name:name,initialUrl,"",false,stateDirectory);
                if(action=="stop")foreach(var old in children.Where(p=>p.Name==name&&(p.Runtime==""||p.Runtime==runtime)&&p.Action=="connect"))old.Superseded=true;
                children.Add(new PendingAction{Process=worker.Process,Worker=worker,Name=name,Runtime=runtime,Action=action});
                if(card!=null){card.SetExpanded(true,false);progress[runtime]=action=="stop"?"正在取消此台连接…":action=="open"?"正在打开此台云电脑…":"正在准备连接…";}
                notice="";RefreshState();
            }catch{Error("操作未能启动，请确认便携包完整且 Windows PowerShell 可用。");}
        }
        void ConnectCard(TargetCard card){Select(card);if(card.SshActive){OpenTerminal(card);return;}bool active=card.Connection.State=="connected"||LocalState.WaitingClaudeWeb(card.Connection.State)||card.BusyConnect||card.Connection.State=="connecting"||card.Connection.State=="configuring"||card.Connection.State=="waiting-login"||card.Connection.State=="recovering"||card.Connection.State=="unstable";if(active)StopCard(card);else Launch("connect",card,"");}
        // On for a self-hosted CloudCLI unless the user turned it off; other devices only when asked.
        internal bool AutoChannel(SshLogin login){string kind;return login!=null&&(login.sshAutoStart.HasValue?login.sshAutoStart.Value:Kinds.TryGetValue(login.name,out kind)&&CloudCliKinds.UsesSshTools(kind));}
        internal int StartAutoChannels(){if(!preview)Kinds=CloudCliKinds.Load(stateDirectory);int started=0;foreach(var login in Ssh.logins.ToArray())if(Preferences.Get(login.name).loginMode=="ssh"&&AutoChannel(login)&&ReadSshState(stateDirectory,login.name)==""&&StartChannel(login))started++;return started;}
        // Over the saved SSH: check the VPS, ask once, add only what is missing, then offer to open CloudCLI.
        readonly Dictionary<string,DeploymentWindow> deployments=new Dictionary<string,DeploymentWindow>();
        async void DeployClaudeWeb(TargetCard card){
            var name=card.Target.Name;
            DeploymentWindow window;
            if(deployments.TryGetValue(name,out window)){window.Show();window.Activate();return;}
            if(IsBusy(name)||setups.ContainsKey(name))return;
            var login=card.Ssh==null?null:card.Ssh.Copy();
            if(!preview){
                if(login==null){OpenEditor(name);if(Editor!=null)Editor.ShowSsh();return;}
                if(new[]{card.CloudTarget,card.CloudTunnelTarget}.Any(t=>t!=null&&t.State!="stopped")){
                    Error("请先停止此设备的 ClaudeWeb 连接，再搭建。");return;
                }
                string prompt="通过 SSH 搭建 ClaudeWeb 并保存登录密码？首次安装会更改系统设置，包括禁用 IPv6。\n"+login.Address+
                    (login.bindDomain?"\nCloudflare · "+login.domain:"\n使用 SSH 隧道，不新建域名。");
                if(MessageBox.Show(this,prompt,"ClaudeWeb",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
            }
            window=new DeploymentWindow(colors,card.Caption,preview);
            deployments.Add(name,window);
            window.Show(this);RefreshState();
            try{
                if(preview){
                    foreach(var stage in new[]{"正在通过 SSH 连接 VPS","正在下载 ClaudeWeb 安装脚本","[01/15] 检查服务器环境","[02/15] 安装系统依赖","[03/15] 下载并校验 ClaudeWeb 安装包","[05/15] 安装 ClaudeWeb","[06/15] 安装 Claude Code CLI","[07/15] 安装浏览器","[13/15] 启动 ClaudeWeb 服务","[14/15] 检查并绑定 Cloudflare 域名","[15/15] 完成安装配置","正在检查服务状态和本机网页","正在保存登录信息"}){
                        if(IsDisposed||window.IsDisposed)return;
                        window.Report(stage);await Task.Delay(800);
                    }
                    window.Finish(true,"示例地址  https://demo.example.com\n正式搭建成功后，可在编辑设备中查看登录密码。本次预览未连接 VPS。",true);
                    return;
                }
                IProgress<string> progressSink=new Progress<string>(window.Report);
                var info=CloudCliSetupRun.Info(kit,stateDirectory,login,Process.GetCurrentProcess().Id,SshCommand.FindSsh(),Program.ExecutablePath,"",true);
                var result=await Task.Run(()=>RunInstaller(info,login,progressSink));
                if(IsDisposed)return;
                if(result==null||!Object.Equals(LocalState.Get(result,"ok"),true)){
                    window.Finish(false,result==null?"搭建未完成，请检查 SSH 和安装日志。":LocalState.Text(LocalState.Get(result,"message")));return;
                }
                var password=LocalState.Text(LocalState.Get(result,"password"));
                var url=LocalState.Text(LocalState.Get(result,"url"));
                var latest=SshStore.Load(stateDirectory).Get(name);
                if(latest==null||latest.Address!=login.Address||String.IsNullOrEmpty(password)||password.Length>256||
                   url.Length>0&&!CloudCliLogin.ValidUrl(url))throw new InvalidDataException();
                latest.cloudcliSecret=CloudCliLogin.Protect(password);latest.cloudcliAutoLogin=true;
                latest.cloudcliTunnel=true;latest.cloudcliPort=3001;latest.webTunnel=false;
                latest.cloudcliUser=login.username=="root"?"claudeweb":"";latest.sshAutoStart=false;
                Ssh.Put(latest);SaveSsh();
                if(url.Length>0)SaveCloud(new CloudCliLogin{url=url,autoLogin=true,secret=latest.cloudcliSecret},name);
                var pref=Preferences.Get(name);
                Preferences.Set(name,pref.label,pref.icon,targets,pref.note,pref.hideAddress);
                pref=Preferences.Get(name);pref.loginMode="cloudcli";pref.cloudcliRoute=url.Length>0?"url":"ssh";
                SavePreferences();card.UpdatePreference(pref);
                window.Finish(true,(url.Length>0?url:"SSH 隧道 · 127.0.0.1:3001")+"\n登录密码已加密保存，请在「编辑设备 → "+(url.Length>0?"网址登录":"SSH 登录")+"」中点击「查看」。");
            }catch{if(!IsDisposed)window.Finish(false,"未能完成搭建或保存配置。请检查 SSH 和本地凭据，可重试搭建。");}
            finally{deployments.Remove(name);if(!IsDisposed)RefreshState();}
        }
        static IDictionary<string,object> RunInstaller(ProcessStartInfo info,SshLogin login,IProgress<string> progressSink){
            object binding=login.bindDomain?(object)new{login.domain,login.zoneId,login.accountId,token=SshSecret.Unprotect(login.tokenCipher)}:null;
            var json=new System.Web.Script.Serialization.JavaScriptSerializer();
            var bytes=System.Text.Encoding.UTF8.GetBytes(json.Serialize(new{login.host,login.port,login.username,binding}));
            using(var child=Process.Start(info)){
                child.BeginErrorReadLine();
                try{child.StandardInput.BaseStream.Write(bytes,0,bytes.Length);}
                finally{Array.Clear(bytes,0,bytes.Length);child.StandardInput.Close();}
                IDictionary<string,object> result=null;
                string line;
                while((line=child.StandardOutput.ReadLine())!=null){
                    var item=LocalState.Obj(json.DeserializeObject(line));
                    if(item.ContainsKey("progress"))progressSink.Report(LocalState.Text(item["progress"]));
                    else result=item;
                }
                child.WaitForExit();return child.ExitCode==0?result:null;
            }
        }
        internal void SetupCloudCli(TargetCard card){
            Select(card);string name=card.Target.Name;
            if(card.Ssh==null){Error(card.CloudKind==CloudCliKinds.ClaudeWeb?"ClaudeWeb 独立版需要 SSH 信息：本机工具经此设备的 SSH 后台通道连接，请在“SSH 登录”中填写。":"自行安装的 CloudCLI 需要 SSH 信息：本机工具经此设备的 SSH 后台通道连接，请在“SSH 登录”中填写。");OpenEditor(name);if(Editor!=null)Editor.ShowSsh();return;}
            if(deployments.ContainsKey(name)||setups.ContainsKey(name)||preview&&StartSetup==null)return;
            CloudCliSetupRun run;try{run=StartSetup(card.Ssh,card.Cloud==null?"":card.Cloud.url);}catch{Error("无法启动初始化，请确认便携包完整。");return;}
            setups[name]=run;card.SetupRunning=true;card.SetExpanded(true,false);progress[card.ConnectionName]="正在通过 SSH 检查 VPS（只读）…";RefreshState();
            bool finished=false;
            run.Event+=data=>{
                if(IsDisposed)return;
                string kind=data==null?"exit":LocalState.Text(LocalState.Get(data,"t"));TargetCard current;Cards.TryGetValue(name,out current);
                if(kind=="progress"){progress[card.ConnectionName]=LocalState.Text(LocalState.Get(data,"message"));RefreshState();return;}
                if(kind=="plan"){
                    var plan=LocalState.Obj(LocalState.Get(data,"plan"));
                    Func<string,IEnumerable<string>> lines=key=>((LocalState.Get(plan,key) as object[])??new object[0]).Select(LocalState.Text);
                    bool ok;string password=null;
                    using(var dialog=new CloudCliSetupDialog(lines("summary"),lines("steps"),Object.Equals(LocalState.Get(plan,"needsPassword"),true))){ok=dialog.ShowDialog(this)==DialogResult.OK;if(ok)password=dialog.TakePassword();}
                    if(ok)try{ApplySetup(name,LocalState.Obj(LocalState.Get(plan,"save")));}catch{ok=false;Error("无法保存 SSH 信息，未更改其他内容。");}
                    run.Answer(ok,password);password=null;return;
                }
                if(finished)return;finished=true;setups.Remove(name);if(current!=null)current.SetupRunning=false;
                if(kind!="done"){progress.Remove(card.ConnectionName);Error("初始化未完成，请查看本机日志。");RefreshState();return;}
                string message=LocalState.Text(LocalState.Get(data,"message"));bool success=Object.Equals(LocalState.Get(data,"ok"),true),cancelled=Object.Equals(LocalState.Get(data,"cancelled"),true);
                progress[card.ConnectionName]=message;Kinds=CloudCliKinds.Load(stateDirectory);RefreshState();
                if(cancelled)return;
                if(!success){MessageBox.Show(this,L.Message(message),L.Text("初始化／修复 ClaudeWeb 连接"),MessageBoxButtons.OK,MessageBoxIcon.Warning);return;}
                if(MessageBox.Show(this,L.Message(message)+"\r\n\r\n"+L.Text("现在打开 ClaudeWeb 吗？"),L.Text("初始化／修复 ClaudeWeb 连接"),MessageBoxButtons.YesNo,MessageBoxIcon.Information)==DialogResult.Yes&&current!=null)OpenCloud(current);
            };
        }
        // Only the fields the setup decided; the rest of the SSH details stay as the user saved them.
        void ApplySetup(string name,IDictionary<string,object> save){
            var login=Ssh.Get(name);if(login==null||save==null)throw new InvalidDataException();
            string user=LocalState.Text(LocalState.Get(save,"cloudcliUser"));int port=Convert.ToInt32(LocalState.Get(save,"cloudcliPort"));bool tunnel=Object.Equals(LocalState.Get(save,"cloudcliTunnel"),true);
            if(!SshLogin.ValidAccount(user)||port<1||port>65535)throw new InvalidDataException();
            var next=login.Copy();next.cloudcliUser=user;next.cloudcliPort=port;next.cloudcliTunnel=tunnel;next.sshAutoStart=Object.Equals(LocalState.Get(save,"sshAutoStart"),true);
            Ssh.Put(next);try{SaveSsh();}catch{Ssh.Put(login);throw;}
            TargetCard card;if(tunnel&&Cloud.Get(name)==null&&Cards.TryGetValue(name,out card)){var p=Preferences.Get(name);p.loginMode="cloudcli";p.cloudcliRoute="ssh";Preferences.Set(name,p.label,p.icon,targets,p.note);Preferences.Get(name).loginMode="cloudcli";Preferences.Get(name).cloudcliRoute="ssh";try{SavePreferences();}catch{}card.Ssh=next;card.UpdatePreference(Preferences.Get(name));}
        }
        // Opens CloudCLI, starting its connection first when it is stopped.
        void OpenCloud(TargetCard card){Launch(card.Connection.State=="stopped"?"connect":"open",card,"");}
        void StopCard(TargetCard card){if(card.SshActive)StopSsh(card);else Launch("stop",card,"");}
        // Stops the background channel of this device. Its terminal windows stay unless the
        // settings ask to close them; then the ssh inside each one ends and the window closes.
        void StopSsh(TargetCard card){
            Select(card);string name=card.Target.Name;
            if(card.SshState.Length==0||!sshStopping.Add(name))return;
            card.SshStopping=true;card.UpdateActions();
            bool closeTerminals=Options.closeTerminal;
            // Back on this window's thread by name: the worker's answer must never touch a control from the pool.
            Task.Run(()=>{
                bool stopped=false;try{stopped=StopSshWorker(stateDirectory,name);}catch{}
                if(closeTerminals)try{CloseSshSessions(stateDirectory,name);}catch{}
                try{BeginInvoke(new Action(()=>SshStopFinished(card,name,stopped,closeTerminals)));}catch(InvalidOperationException){}
            });
        }
        void SshStopFinished(TargetCard card,string name,bool stopped,bool closedTerminals){
            if(IsDisposed)return;
            if(stopped){notice=closedTerminals?"SSH 通道已停止，终端窗口已关闭。":"SSH 通道已停止；已打开的终端窗口不受影响。";status.Text=L.Text(notice);}
            else{sshStopping.Remove(name);card.SshStopping=false;Error("无法停止 SSH 通道，请稍后重试。");}
            RefreshState();
        }
        int ConnectedDevices(){TargetCard card;return targets.Count(t=>t.State=="connected"||(Cards.TryGetValue(t.Name,out card)&&(card.SshState=="ready"||card.CloudTarget!=null&&card.CloudTarget.State=="connected")));}
        internal void OpenAdd(){
            if(ExitPending)return;
            if(Editor!=null||Settings!=null)return;editorScroll=ScrollOffset;
            ShowEditor(new Target{Name="",Url=""},new CardPreference());
        }
        void ShowEditor(Target target,CardPreference preference){
            Turn(1,delegate{
                string kind;Editor=new TargetEditorPage(target,preference,colors,Ssh.Get(target.Name),Cloud.Get(target.Name),Kinds.TryGetValue(target.Name,out kind)?kind:"");Editor.AnimateContent=TurnPart;
                Editor.BackRequested+=CloseEditor;Editor.SaveRequested+=SaveEditor;
                content.Visible=false;toolbar.Visible=false;Controls.Add(Editor);Editor.BringToFront();ActiveControl=null;
            });
        }
        void EditCard(TargetCard card){OpenEditor(card.Target.Name);}
        internal void OpenEditor(string name){
            if(ExitPending)return;
            TargetCard card;if(Editor!=null||Settings!=null||!Cards.TryGetValue(name,out card))return;
            Select(card);editorScroll=ScrollOffset;
            ShowEditor(card.Target,card.Preference);
        }
        internal void CloseEditor(){
            if(Editor==null)return;
            if(!Editor.Save.Enabled){Editor.ShowError("正在保存，请等待本页校验完成。");return;}
            Turn(-1,delegate{
                var previous=Editor;Editor=null;Controls.Remove(previous);previous.Dispose();
                content.Visible=true;toolbar.Visible=true;Arrange();ScrollOffset=editorScroll;
                foreach(var card in Cards.Values)card.ClearPointer();
            });
        }
        void SaveEditor(){
            Mark("editor-save begin");
            if(Editor==null)return;
            var editor=Editor;
            if(editor.IsNew){SaveDevice(editor,null);return;}
            TargetCard card;if(!Cards.TryGetValue(editor.TargetName,out card)){editor.ShowError("所选设备已不存在，请返回列表。");return;}
            if(card.CloudTarget!=null&&card.CloudTarget.State!="stopped"&&(editor.CloudPasswordInput.Box.Text.Length>0||editor.HasCloud!=(card.Cloud!=null)||card.Cloud!=null&&(editor.CloudUrlInput.Box.Text.Trim().TrimEnd('/')!=card.Cloud.url.TrimEnd('/')||editor.CloudRemember.Checked!=card.Cloud.autoLogin))){editor.ShowError("请先停止 ClaudeWeb 连接，再修改地址、密码或自动登录。");return;}
            if(IsBusy(card.Target.Name)){editor.ShowError("此设备正在处理操作，请完成后重试。");return;}
            var proposed=editor.BuildSsh(card.Target.Name);if((card.WebTunnelTarget!=null&&card.WebTunnelTarget.State!="stopped"||card.CloudTunnelTarget!=null&&card.CloudTunnelTarget.State!="stopped")&&new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(proposed)!=new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(card.Ssh)){editor.ShowError("请先停止此设备的 SSH 隧道，再修改连接信息。");return;}
            SaveDevice(editor,card);
        }
        bool SaveDevice(TargetEditorPage editor,TargetCard card){
            if(card==null&&targets.Count>=100){editor.ShowError("最多保存 100 台设备。");return false;}
            string name=card!=null?card.Target.Name:"ssh-"+Guid.NewGuid().ToString("N").Substring(0,12);
            try{
                var login=editor.BuildSsh(name);
                SaveCloud(editor.BuildCloud(name),name);
                if(login!=null){Ssh.Put(login);SaveSsh();}else if(Ssh.Remove(name))SaveSsh();
                Preferences.Set(name,editor.DisplayName,editor.IconData,WithSshOnly(targets),editor.Note,editor.HideAddress.Checked);if(card==null||login==null){var first=Preferences.Get(name);first.loginMode=editor.HasCloud||editor.CloudTunnel.Checked?"cloudcli":"ssh";first.cloudcliRoute=editor.HasCloud?"url":"ssh";}SavePreferences();
                if(card!=null){card.Ssh=login;card.UpdatePreference(Preferences.Get(name));}
            }catch{editor.ShowError("无法保存 SSH 信息，未更改其他内容。");return false;}
            if(card==null)revealDevice=name;
            CloseEditor();RefreshState();return true;
        }
        void SaveCloud(CloudCliLogin login,string name){
            if(login==null&&Cloud.Get(name)==null)return;
            if(login!=null&&Cloud.logins.Any(l=>l.name!=name&&l.url.TrimEnd('/')==login.url.TrimEnd('/')))throw new IOException("该 ClaudeWeb 地址已添加。");
            var before=Cloud.logins.ToList();try{if(login==null)Cloud.Remove(name);else{login.name=name;Cloud.Put(login);}if(!preview)Cloud.Save(stateDirectory);}catch{Cloud.logins=before;throw;}
        }
        void SaveSsh(){if(!preview)Ssh.Save(stateDirectory);}
        static Target SshOnlyTarget(string name){return new Target{Name=name,Url="",Mode="SSH",State="stopped",Detail=""};}
        // The backend never hears of these devices; only this window lists them.
        List<Target> WithSshOnly(IEnumerable<Target> known){
            var merged=preview?known.Where(t=>!t.Name.StartsWith("cloudcli:",StringComparison.Ordinal)&&!t.Name.StartsWith("tunnel:",StringComparison.Ordinal)).ToList():new List<Target>();
            foreach(var login in Cloud.logins)if(!merged.Any(t=>t.Name==login.name))merged.Add(SshOnlyTarget(login.name));
            foreach(var login in Ssh.logins)if(!merged.Any(t=>t.Name==login.name)&&!children.Any(p=>p.DeleteSsh&&p.Name==login.name))merged.Add(SshOnlyTarget(login.name));
            return merged;
        }
        void ChooseApp(TargetCard card,string mode){
            Select(card);var p=card.Preference;var before=Preferences.cards.ToList();
            string previous=p.loginMode,web=p.webRoute,cloud=p.cloudcliRoute,route=card.TunnelActive?"ssh":"url";bool terminal=card.SshActive;
            try{TurnPart(card,mode=="ssh"?1:-1,delegate{
                Preferences.cards=Preferences.Sort(targets).Select(t=>Preferences.Get(t.Name)).ToList();
                Preferences.Set(p.name,p.label,p.icon,targets,p.note,p.hideAddress);var next=Preferences.Get(p.name);next.loginMode=mode;
                // Changing the web application must not change the transport the user just selected.
                if(!terminal){if(mode=="web")next.webRoute=route;else if(mode=="cloudcli")next.cloudcliRoute=route;}
                SavePreferences();card.UpdatePreference(next);
            });}catch{p.loginMode=previous;p.webRoute=web;p.cloudcliRoute=cloud;Preferences.cards=before;card.UpdatePreference(p);Error("无法保存打开对象，请重试。");}SyncTray();
        }
        void ChooseRoute(TargetCard card,string route){
            if(route!="url"&&route!="ssh"||card.SshActive&&route=="ssh")return;Select(card);var p=card.Preference;var before=Preferences.cards.ToList();
            string previous=p.cloudcliRoute,mode=p.loginMode;
            try{TurnPart(card,route=="ssh"?1:-1,delegate{
                Preferences.cards=Preferences.Sort(targets).Select(t=>Preferences.Get(t.Name)).ToList();
                Preferences.Set(p.name,p.label,p.icon,targets,p.note,p.hideAddress);var next=Preferences.Get(p.name);
                next.loginMode="cloudcli";next.cloudcliRoute=route;
                SavePreferences();card.UpdatePreference(next);
            });}catch{p.loginMode=mode;p.cloudcliRoute=previous;Preferences.cards=before;card.UpdatePreference(p);Error("无法保存连接方式，请重试。");}SyncTray();
        }
        internal void SwitchLogin(TargetCard card){
            ChooseApp(card,card.CloudActive?"ssh":"cloudcli");
        }
        internal void OpenTerminal(TargetCard card){
            Select(card);var login=card.Ssh;if(login==null){Error("还没有填写 SSH 信息，请编辑设备后再连接。");return;}
            if(preview){notice="预览不会打开终端。";status.Text=L.Text(notice);return;}
            var terminal=Terminals.Resolve(Options.terminal,Terminals.Detect());
            string ssh=SshCommand.FindSsh();
            if(terminal==null||(terminal.Id!="gitbash"&&ssh==null)){Error("未找到 ssh。请在 Windows 设置的“可选功能”中安装 OpenSSH 客户端。");return;}
            try{
                var mcp=new SshCommand.McpLaunch{Node=Path.Combine(kit,"runtime","node.exe"),Script=Path.Combine(kit,"ssh-terminal.mjs"),Directory=stateDirectory,Owner=Process.GetCurrentProcess().Id};
                StartTerminal(SshCommand.Start(terminal,login,ssh,Program.ExecutablePath,mcp,Options.closeTerminal?SshSessions.Folder(stateDirectory,login.name):null));
                notice=L.Text("已打开终端")+" · "+login.Address;status.Text=notice;
            }catch{Error("无法打开所选终端，请在设置中换一个终端后重试。");}
        }
        static SshStore DemoSsh(){var demo=new SshStore();demo.logins.Add(new SshLogin{name="preview-b",host="203.0.113.24",username="root"});return demo;}
        void CollectActions(){
            foreach(var pending in children.ToArray()){
                // Never wait indefinitely on a worker or on inherited progress pipes.
                bool exited=false;try{exited=pending.Process.HasExited;}catch{exited=true;}
                if(exited&&pending.Worker!=null&&!pending.Worker.OutputEnded){
                    if(pending.OutputDeadline<0)pending.OutputDeadline=pending.Elapsed.ElapsedMilliseconds+1000;
                    if(pending.Elapsed.ElapsedMilliseconds<pending.OutputDeadline)continue;
                }
                if(pending.Worker!=null)foreach(var data in pending.Worker.Drain()){
                    if(pending.Superseded)continue;
                    string kind=LocalState.Text(LocalState.Get(data,"kind")),message=LocalState.Text(LocalState.Get(data,"message"));
                    pending.Message=message;pending.Failed|=kind=="error";
                    if(pending.Action=="stop"&&kind=="complete")pending.StopConfirmed=true;
                    progress[pending.Runtime.Length>0?pending.Runtime:pending.Name]=message;
                }
                if(!exited&&pending.Action=="stop"&&pending.Elapsed.Elapsed>=StopActionTimeout){
                    // Only our observer is terminated. The persisted per-device switch
                    // and shared Node backend are never changed by this watchdog.
                    try{pending.Process.Kill();}catch{}
                    pending.Failed=true;exited=true;
                    pending.Message=pending.StopConfirmed?"连接已停止，但网页窗口未能自动关闭，请手动关闭。":"停止操作等待超时，请查看本机日志。";
                    if(!pending.Superseded)progress[pending.Runtime.Length>0?pending.Runtime:pending.Name]=pending.Message;
                }
                try{if(!exited)continue;
                    if(pending.Action=="remove"&&pending.DeleteSsh&&pending.Process.ExitCode==0&&Ssh.Remove(pending.Name))try{SaveSsh();}catch{}
                    if(!pending.Superseded){
                        if(pending.Process.ExitCode!=0&&!pending.Failed&&pending.Message.Length==0)progress[pending.Runtime.Length>0?pending.Runtime:pending.Name]="操作未完成，请查看本机日志；其他连接不受影响。";
                        else if(pending.Action=="stop"&&pending.Process.ExitCode==0)progress[pending.Runtime.Length>0?pending.Runtime:pending.Name]=pending.StopConfirmed&&pending.Message.Length>0?pending.Message:"此台连接已停止。";
                        else if(pending.Action=="open"&&pending.Process.ExitCode==0)progress[pending.Runtime.Length>0?pending.Runtime:pending.Name]="已打开此台云电脑。";
                        else if(pending.Action=="connect"&&pending.Process.ExitCode==0&&!pending.Failed)progress.Remove(pending.Runtime.Length>0?pending.Runtime:pending.Name);
                    }
                }catch{}
                pending.Process.Dispose();children.Remove(pending);
            }
        }
        void DeleteCard(TargetCard card){if(deployments.ContainsKey(card.Target.Name))return;Select(card);if(preview){Ssh.Remove(card.Target.Name);targets.Remove(card.Target);Cards.Remove(card.Target.Name);list.Controls.Remove(card);card.Dispose();Arrange();return;}if(MessageBox.Show(this,(L.Language=="en"?"Remove this device and stop its connection?\r\n":"删除这台设备的本地配置并停止它的连接？\r\n")+(card.Target.Url.Length>0?card.Target.Url:card.Ssh!=null?card.Ssh.Address:"")+(L.Language=="en"?"\r\nVPS and local files are preserved. Other connections remain unchanged.":"\r\n不会删除 VPS 或本机文件，其他连接保持不变。"),L.Text("删除设备"),MessageBoxButtons.OKCancel,MessageBoxIcon.Warning)==DialogResult.OK){
            try{SaveCloud(null,card.Target.Name);}catch{Error("无法删除 ClaudeWeb 配置，请重试。");return;}
            if(card.Target.Url.Length==0){Ssh.Remove(card.Target.Name);try{SaveSsh();}catch{Error("无法保存 SSH 信息，未更改其他内容。");}targets.Remove(card.Target);RefreshState();return;}
            Launch("remove",card,"");foreach(var pending in children.Where(p=>p.Name==card.Target.Name&&p.Action=="remove"))pending.DeleteSsh=true;foreach(var pending in deferred.Where(d=>d.Name==card.Target.Name&&d.Action=="remove"))pending.DeleteSsh=true;}}
        void CopyCard(TargetCard card){if(card.SshActive?card.Ssh==null:card.Connection.Url.Length==0)return;try{Clipboard.SetText(card.Address);notice="地址已复制（不包含登录凭据）";status.Text=L.Text(notice);}catch{Error("剪贴板暂时不可用，请稍后重试。");}}
        TargetCard CreateCard(Target target){var card=new TargetCard(target,Preferences.Get(target.Name)){Margin=new Padding(0,0,0,Palette.Gap),Font=Font};card.SelectedCard+=Select;card.SwitchRequested+=SwitchLogin;card.AppChosen+=ChooseApp;card.RouteChosen+=ChooseRoute;card.ConnectRequested+=ConnectCard;card.StopRequested+=StopCard;card.EditRequested+=EditCard;card.DeleteRequested+=DeleteCard;card.CopyRequested+=CopyCard;card.OpenRequested+=delegate(TargetCard c){Select(c);if(c.SshActive)OpenTerminal(c);else Launch("open",c,"");};card.LogsRequested+=delegate{if(!preview)OpenLocal(stateDirectory);};card.SetupRequested+=SetupCloudCli;card.DeployRequested+=DeployClaudeWeb;card.MoveRequested+=MoveByKeyboard;card.AnimateExpansion=AnimateExpansion;card.SizeChanged+=delegate{Arrange();};
            card.DragEnter+=delegate(object sender,DragEventArgs e){e.Effect=CanDrop(e)?DragDropEffects.Move:DragDropEffects.None;};card.DragOver+=delegate(object sender,DragEventArgs e){e.Effect=CanDrop(e)?DragDropEffects.Move:DragDropEffects.None;};card.DragDrop+=delegate(object sender,DragEventArgs e){if(CanDrop(e))DropMove((string)e.Data.GetData(typeof(string)),card.Target.Name,card.PointToClient(new Point(e.X,e.Y)).Y>card.Height/2);};return card;}
        bool CanDrop(DragEventArgs e){return e.Data.GetDataPresent(typeof(string))&&Cards.ContainsKey((string)e.Data.GetData(typeof(string)));}
        internal void MoveCard(string from,string before){try{Preferences.Move(from,before,targets);SavePreferences();Arrange(true);}catch{Error("排序未能保存，请检查界面偏好文件。");}}
        internal void DropMove(string from,string hit,bool after){if(from==hit)return;var ordered=Preferences.Sort(targets).Where(t=>t.Name!=from).ToList();int index=ordered.FindIndex(t=>t.Name==hit);if(index<0)return;MoveCard(from,after?(index+1<ordered.Count?ordered[index+1].Name:""):hit);}
        void MoveByKeyboard(TargetCard card,int direction){var ordered=Preferences.Sort(targets);int index=ordered.FindIndex(t=>t.Name==card.Target.Name);if(index+direction<0||index+direction>=ordered.Count)return;MoveCard(card.Target.Name,direction<0?ordered[index-1].Name:index+2<ordered.Count?ordered[index+2].Name:"");}
        internal void RefreshState(){
            CollectActions();
            var snapshot=preview?new Snapshot{Running=true,Targets=!previewInitialized?Demo().Targets:targets}:LocalState.Load(stateDirectory);targets=WithSshOnly(snapshot.Targets);previewInitialized=true;
            if(!preview)Kinds=CloudCliKinds.Load(stateDirectory);
            count.Text="设备  ·  "+targets.Count;
            status.Text=notice.Length>0?notice:preview?"交互预览 · 示例数据，不会连接 VPS":snapshot.ReadError?"本地状态暂时无法完整读取，将自动刷新":Preferences.ReadError?"界面偏好文件无法读取，已保留原文件":Ssh.ReadError?"SSH 配置文件无法读取，已保留原文件":snapshot.Stale?"后台状态未更新，请检查连接":snapshot.Running?ConnectedDevices()+" 台已连接 · 每台设备独立控制":"后台尚未运行 · 打开界面不会自动连接";
            if(L.Language=="en"){count.Text="Devices  ·  "+targets.Count;status.Text=snapshot.Running&&notice.Length==0&&!preview&&!snapshot.ReadError&&!snapshot.Stale?ConnectedDevices()+" connected · Each PC is controlled independently":L.Message(status.Text);empty.Text="No devices yet\r\nAdd a device to get started.";}else empty.Text="还没有设备\r\n点击右上角「添加设备」，保存后即可连接。";
            toolbar.Enabled=list.Enabled=!ExitPending;
            foreach(var key in Cards.Keys.Where(key=>!targets.Any(t=>t.Name==key)).ToArray()){var old=Cards[key];Cards.Remove(key);list.Controls.Remove(old);old.Dispose();}
            if(!targets.Any(t=>t.Name==selected))selected=targets.Count>0?targets[0].Name:"";
            foreach(var target in targets){TargetCard card;if(!Cards.TryGetValue(target.Name,out card)){card=CreateCard(target);Cards.Add(target.Name,card);list.Controls.Add(card);}
                card.WebTunnelTarget=snapshot.Targets.FirstOrDefault(t=>t.Name=="tunnel:web:"+target.Name);card.CloudTunnelTarget=snapshot.Targets.FirstOrDefault(t=>t.Name=="tunnel:cloudcli:"+target.Name);
                card.Ssh=Ssh.Get(target.Name);card.Cloud=Cloud.Get(target.Name);
                if(preview&&card.Cloud!=null){
                    target.Url=card.Cloud.url;
                    if(card.Preference.loginMode=="")card.Preference.loginMode="cloudcli";
                }
                if(!preview&&(card.Preference.loginMode!="cloudcli"&&card.Preference.loginMode!="ssh"||card.Preference.loginMode=="ssh"&&card.Ssh==null)){
                    card.Preference.loginMode=card.Cloud!=null||card.Ssh!=null&&card.Ssh.cloudcliTunnel?"cloudcli":"ssh";
                    if(card.Cloud==null&&card.Ssh!=null)card.Preference.cloudcliRoute="ssh";
                }
                card.CloudTarget=preview&&card.Cloud!=null?target:snapshot.Targets.FirstOrDefault(t=>t.Name=="cloudcli:"+target.Name);
                string cloudKind;card.CloudKind=Kinds.TryGetValue(target.Name,out cloudKind)?cloudKind:"";card.SetupRunning=setups.ContainsKey(target.Name);card.Deploying=deployments.ContainsKey(target.Name);
                string channel=card.Ssh==null?"":preview&&ReadSshState==SshWorkers.State?"":ReadSshState(stateDirectory,target.Name);if(channel!=null)card.SshState=channel;
                if(card.SshState.Length==0)sshStopping.Remove(target.Name);card.SshStopping=sshStopping.Contains(target.Name);
                card.BusyConnect=children.Any(p=>p.Name==target.Name&&(p.Runtime==""||p.Runtime==card.ConnectionName)&&p.Action=="connect"&&!p.Superseded)||deferred.Any(d=>d.Name==target.Name&&(d.Runtime==""||d.Runtime==card.ConnectionName)&&d.Action=="connect");card.BusyStop=children.Any(p=>p.Name==target.Name&&(p.Runtime==""||p.Runtime==card.ConnectionName||p.Action=="remove")&&(p.Action=="stop"||p.Action=="remove"))||deferred.Any(d=>d.Name==target.Name&&(d.Runtime==""||d.Runtime==card.ConnectionName||d.Action=="remove")&&(d.Action=="stop"||d.Action=="remove"));
                string message;if(progress.TryGetValue(card.ConnectionName,out message)){
                    var connection=card.CloudActive||card.TunnelActive?card.Connection:target;connection.Detail=LocalState.WorkerDetail(connection,message,card.BusyConnect);
                }
                if(target.AutoLogin&&(target.State=="password"||target.State=="locked"||target.State=="expired"))target.Detail=LocalState.Detail(target.State);
                card.RefreshTarget(target);card.Edit.Enabled=card.Delete.Enabled=!IsBusy(target.Name);
            }
            toolbar.Add.Enabled=!ExitPending&&!children.Any(p=>p.Action=="add"||p.Action=="edit"||p.Action=="remove")&&!deferred.Any(d=>d.Action=="add"||d.Action=="edit"||d.Action=="remove");Arrange();RevealAddedDevice();ApplyTheme();SyncTray();
        }
        void Arrange(){Arrange(false);}
        void Arrange(bool animate){if(arranging||IsDisposed)return;arranging=true;try{
            if(Cards.Count==0){list.Place(new TargetCard[0],false);if(!list.Controls.Contains(empty))list.Controls.Add(empty);empty.Visible=true;empty.Width=Math.Max(100,list.ClientSize.Width-22);}
            else{list.Controls.Remove(empty);list.Place(Preferences.Sort(targets).Where(t=>Cards.ContainsKey(t.Name)&&Cards[t.Name].Parent==list).Select(t=>Cards[t.Name]).ToList(),animate);}
        }finally{arranging=false;}}

        void RevealAddedDevice(){
            TargetCard card;
            if(revealDevice==null||Editor!=null||Settings!=null||!Cards.TryGetValue(revealDevice,out card))return;
            revealDevice=null;
            list.Reveal(card);
        }
        internal bool TestIndependentButtons(){if(Cards.Count!=2)return false;var cards=Cards.Values.ToArray();var process=Process.GetCurrentProcess();var pending=new PendingAction{Process=process,Name=cards[0].Target.Name,Action="connect"};try{children.Add(pending);RefreshState();return cards[0].BusyConnect&&cards[0].Details.Stop.Enabled&&!cards[0].Edit.Enabled&&!cards[1].BusyConnect&&cards[1].Edit.Enabled&&cards[1].Details.Open.Enabled;}finally{children.Remove(pending);process.Dispose();RefreshState();}}
        internal bool LayoutFits(){return (Editor==null||Editor.LayoutFits)&&Cards.Values.All(c=>c.Right<=list.ClientSize.Width&&c.Connect.Left>=40&&c.Delete.Right<c.Width&&c.Details.Open.Right<c.Details.Width&&c.Details.Logs.Right<c.Details.Width)&&toolbar.Add.Right<=toolbar.ClientSize.Width&&toolbar.Add.Left>toolbar.Settings.Right;}
        internal int ScrollOffset { get { return list.ScrollOffset; } set { list.ScrollOffset=value; } }
        internal static Snapshot Demo(){var s=new Snapshot{Running=true};s.Targets.Add(new Target{Name="preview-a",Url="https://desktop1.example.com",Mode="ClaudeWeb 登录",State="connected",DesktopClient=true,CliClient=false,Detail=LocalState.Detail("connected")});s.Targets.Add(new Target{Name="preview-b",Url="https://desktop2.example.com",Mode="ClaudeWeb 登录",State="stopped",Detail=LocalState.Detail("stopped")});
#if CMCP_PREVIEW
            for(int i=3;i<=16;i++)s.Targets.Add(new Target{Name="preview-"+i,Url="https://desktop"+i+".example.com",Mode="ClaudeWeb 登录",State="stopped",Detail=LocalState.Detail("stopped")});
#endif
            return s;}
    }
}
