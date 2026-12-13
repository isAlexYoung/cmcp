using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace CMCP {
    internal static class DashboardTests {
        internal static Action<string> Trace;
        internal static int? DarkCaptionResult, LightCaptionResult;
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool GetUpdateRect(IntPtr window,IntPtr rectangle,bool erase);
        static void Pump(){Application.DoEvents();}
        static bool Until(Func<bool> condition,Manager form){var until=DateTime.UtcNow.AddSeconds(12);do{Pump();form.RefreshState();if(condition())return true;System.Threading.Thread.Sleep(30);}while(DateTime.UtcNow<until);return false;}
        // Keep the previous painted pixels and repaint ONLY the regions WinForms
        // invalidates during a real resize. DrawToBitmap alone forces a full
        // repaint, which masked the user's stale-border bug in earlier tests.
        sealed class RetainedSurface : IDisposable {
            readonly Control control;
            readonly Bitmap pixels=new Bitmap(2200,900);
            readonly int oldWidth;
            Rectangle dirty=Rectangle.Empty;
            readonly InvalidateEventHandler invalidated;
            static readonly System.Reflection.BindingFlags flags=System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance;
            internal RetainedSurface(Control item){
                control=item;oldWidth=item.Width;Paint(item.ClientRectangle);
                invalidated=delegate(object sender,InvalidateEventArgs e){dirty=dirty.IsEmpty?e.InvalidRect:Rectangle.Union(dirty,e.InvalidRect);};control.Invalidated+=invalidated;
            }
            void Paint(Rectangle clip){
                if(clip.IsEmpty)return;
                using(var g=Graphics.FromImage(pixels)){
                    g.SetClip(clip);var e=new PaintEventArgs(g,clip);
                    typeof(Control).GetMethod("OnPaintBackground",flags).Invoke(control,new object[]{e});
                    typeof(Control).GetMethod("OnPaint",flags).Invoke(control,new object[]{e});
                }
            }
            internal bool Cleared(){
                Paint(Rectangle.Intersect(control.ClientRectangle,dirty));
                // Rows and gaps differ in color on the sheet, so what matters there is that the old edge repaints.
                if(control is SettingsSheet)return control.Width>oldWidth+30&&dirty.Contains(oldWidth-2,control.Height/2);
                Color expected=control.BackColor;
                return control.Width>oldWidth+30&&pixels.GetPixel(oldWidth-2,control.Height/2).ToArgb()==expected.ToArgb();
            }
            public void Dispose(){control.Invalidated-=invalidated;pixels.Dispose();}
        }
        static System.Collections.Generic.IEnumerable<Control> Descendants(Control parent){foreach(Control c in parent.Controls){yield return c;foreach(var child in Descendants(c))yield return child;}}
        static void TestEditorResize(Manager form,Action<bool,string> check,bool adding,bool dark){
            form.SetTheme(dark);if(adding)form.OpenAdd();else form.OpenEditor("preview-a");
            form.ClientSize=new Size(800,720);Pump();form.Editor.NameInput.Box.Focus();Pump();
            var surfaces=Descendants(form.Editor).Where(c=>(c is EditorInput||c is SettingsSheet)&&c.Visible).Select(c=>new RetainedSurface(c)).ToArray();
            try{form.ClientSize=new Size(1320,720);Pump();check(surfaces.All(s=>s.Cleared()),(adding?"add":"edit")+" "+(dark?"dark":"light")+" resize repaints retained input and outer sheet borders");}
            finally{foreach(var surface in surfaces)surface.Dispose();form.CloseEditor();}
        }
        internal static void HoverIcons(string temp,Action<bool,string> check){
            string file=Path.Combine(temp,"hover-icon.png");
            using(var picture=new Bitmap(72,72)){using(var g=Graphics.FromImage(picture))g.Clear(Color.OrangeRed);picture.Save(file,System.Drawing.Imaging.ImageFormat.Png);}
            string custom=UiPreferences.ImportIcon(file);
            var flags=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
            var move=typeof(TargetCard).GetMethod("OnMouseMove",flags);var style=typeof(Control).GetMethod("GetStyle",flags);
            using(var form=new Manager(true)){
                form.Show();Pump();var card=form.Cards["preview-a"];
                foreach(bool dark in new[]{false,true})foreach(bool image in new[]{false,true}){
                    form.SetTheme(dark);card.Preference.icon=image?custom:"";card.UpdatePreference(card.Preference);card.TestHover(true);Pump();card.TestHover(true);
                    int parentPaints=0,iconPaints=0;
                    InvalidateEventHandler parent=delegate{parentPaints++;},badge=delegate{iconPaints++;};
                    card.Invalidated+=parent;card.IconNote.Invalidated+=badge;
                    using(var before=new Bitmap(44,44))using(var after=new Bitmap(44,44)){
                        card.IconNote.DrawToBitmap(before,new Rectangle(0,0,44,44));
                        for(int i=0;i<40;i++)move.Invoke(card,new object[]{new MouseEventArgs(MouseButtons.None,0,140+i%30,40+i%15,0)});
                        card.IconNote.DrawToBitmap(after,new Rectangle(0,0,44,44));
                        bool same=true;for(int y=0;y<44;y++)for(int x=0;x<44;x++)same&=before.GetPixel(x,y)==after.GetPixel(x,y);
                        bool buffered=(bool)style.Invoke(card.IconNote,new object[]{ControlStyles.OptimizedDoubleBuffer})&&(bool)style.Invoke(card.IconNote,new object[]{ControlStyles.Opaque});
                        check(parentPaints==0&&iconPaints==0&&same&&buffered,"moving inside a card keeps its "+(image?"custom":"default")+" icon stable in "+(dark?"dark":"light")+" theme (parent invalidations="+parentPaints+", icon invalidations="+iconPaints+")");
                    }
                    card.Invalidated-=parent;card.IconNote.Invalidated-=badge;
                }
            }
        }
        static void DragPainting(Action<bool,string> check){
            using(var form=new Manager(true)){
                form.Show();Pump();
                foreach(bool dark in new[]{false,true})foreach(bool compact in new[]{false,true}){
                    form.SetTheme(dark);form.ClientSize=new Size(compact?800:1440,850);Pump();
                    var card=form.Cards["preview-b"];bool painted=true;string evidence="";
                    foreach(bool expanded in new[]{false,true}){
                        card.SetExpanded(expanded,false);form.RefreshState();form.list.FinishMotion();Pump();
                        int listPaints=0,cardPaints=0,detailPaints=0;
                        PaintEventHandler listPaint=delegate{listPaints++;},cardPaint=delegate{cardPaints++;},detailPaint=delegate{detailPaints++;};
                        form.list.Paint+=listPaint;card.Paint+=cardPaint;card.Details.Paint+=detailPaint;
                        try{
                            int start=card.Top;form.list.BeginSort(card,start+35);
                            foreach(int delta in new[]{-6,-12,-18,6,12,18}){
                                listPaints=cardPaints=detailPaints=0;
                                // Do not pump messages: continuous mouse input can postpone WM_PAINT.
                                form.list.MoveSort(start+35+delta);
                                painted&=listPaints>0&&cardPaints>0&&!GetUpdateRect(card.IconNote.Handle,IntPtr.Zero,false)&&(!expanded||detailPaints>0);
                                if(!painted)evidence+=" move="+delta+" expanded="+expanded+" paints="+listPaints+","+cardPaints+","+detailPaints;
                            }
                            listPaints=cardPaints=detailPaints=0;form.list.EndSort(false);
                            painted&=!form.list.Moving&&listPaints>0&&cardPaints>0&&!GetUpdateRect(card.IconNote.Handle,IntPtr.Zero,false)&&(!expanded||detailPaints>0)&&card.Top==start;
                            if(!painted)evidence+=" settle="+listPaints+","+cardPaints+","+detailPaints+" top="+card.Top+" expected="+start;
                        }finally{form.list.Paint-=listPaint;card.Paint-=cardPaint;card.Details.Paint-=detailPaint;}
                    }
                    check(painted,"dragging collapsed and expanded cards and settling their positions repaints the list, card, icon and details before returning in "+(dark?"dark":"light")+" "+(compact?"compact":"wide")+" layout"+evidence);
                    card.SetExpanded(false,false);
                }
            }
        }
        internal static void Run(string temp,Action<bool,string> check){
            HoverIcons(temp,check);
            DragPainting(check);
            string directory=Path.Combine(temp,"dashboard");Directory.CreateDirectory(directory);
            var targets=Manager.Demo().Targets;var prefs=UiPreferences.Load(directory);
            check(!prefs.ReadError&&prefs.Sort(targets)[0].Name=="preview-a","fresh UI preferences preserve existing connection order");
            prefs.Set("preview-a","我的工作电脑","",targets);prefs.Move("preview-b","preview-a",targets);prefs.dark=true;prefs.Save(directory);
            var loaded=UiPreferences.Load(directory);
            check(!loaded.ReadError&&loaded.dark&&loaded.Get("preview-a").label=="我的工作电脑"&&loaded.Sort(targets)[0].Name=="preview-b","Unicode remarks, theme and order persist separately from target IDs");
            check(!File.Exists(Path.Combine(directory,"cloudpc-targets.json"))&&!File.Exists(Path.Combine(directory,"target-controls.json")),"presentation saves never create backend configuration or switches");
            string image=Path.Combine(directory,"icon.png");using(var b=new Bitmap(48,32)){using(var g=Graphics.FromImage(b))g.Clear(Color.OrangeRed);b.Save(image,System.Drawing.Imaging.ImageFormat.Png);}
            string encoded=UiPreferences.ImportIcon(image);using(var b=UiPreferences.DecodeIcon(encoded))check(b.Width==72&&b.Height==72,"custom icon normalizes to a detached 72px PNG");
            prefs.Set("preview-a","我的工作电脑",encoded,targets);prefs.Save(directory);check(UiPreferences.Load(directory).Get("preview-a").icon==encoded,"custom icon persists without referencing user image path");
            File.Delete(image);using(var b=UiPreferences.DecodeIcon(UiPreferences.Load(directory).Get("preview-a").icon))check(b.Width==72,"deleting original icon does not break saved card");
            File.WriteAllText(UiPreferences.PathFor(directory),"{");var bad=UiPreferences.Load(directory);bool refused=false;try{bad.Save(directory);}catch(IOException){refused=true;}
            check(bad.ReadError&&refused&&File.ReadAllText(UiPreferences.PathFor(directory))=="{","malformed UI preferences are not overwritten");
            File.WriteAllText(UiPreferences.PathFor(directory),"{\"schema\":1,\"cards\":[{\"name\":\"a\",\"icon\":\"invalid\"}]}");check(UiPreferences.Load(directory).ReadError,"invalid custom image metadata fails closed");
            File.WriteAllText(UiPreferences.PathFor(directory),new string('x',UiPreferences.MaxBytes+1));check(UiPreferences.Load(directory).ReadError,"presentation file has a fixed size bound");File.Delete(UiPreferences.PathFor(directory));
            var many=new UiPreferences();for(int i=0;i<101;i++)many.cards.Add(new CardPreference{name="item-"+i});bool capped=false;try{many.Save(directory);}catch(IOException){capped=true;}check(capped,"presentation entries capped at 100");
            using(var form=new Manager(true)){
                form.Trace=Trace;
                form.Show();Pump();var a=form.Cards["preview-a"];var b=form.Cards["preview-b"];
                check(form.LayoutFits(),"real wide WinForms cards and toolbar fit inside window");
                check(a.Connect.Text=="成功连接"&&a.Connect.Primary&&b.Connect.Text=="未连接"&&!b.Connect.Primary,"connection pill reflects confirmed versus disconnected state");
                b.Target.State="unstable";b.TestHover(true);b.UpdateActions();
                check(b.StatusText.Text=="ClaudeWeb · 正在恢复"&&b.Connect.Text=="连接中","soft recovery keeps the card in an active connection state");
                b.Connect.PerformClick();check(b.Target.State=="stopped"&&a.Target.State=="connected","soft recovery stop action cancels only B instead of starting another connection");
                b.TestHover(true);b.Connect.PerformClick();check(b.Target.State=="connected"&&a.Target.State=="connected","card connect dispatch addresses B only in isolated interactive demo");
                b.Connect.PerformClick();check(b.Target.State=="stopped"&&a.Target.State=="connected","card disconnect leaves A intact in isolated interactive demo");
                int collapsedHeight=a.Height;
                a.SetExpanded(true,false);Pump();check(a.Details.Visible&&a.Height>collapsedHeight&&b.Top>=a.Bottom,"accordion expands inside card and shifts following card");
                a.Toggle.PerformClick();a.SetExpanded(false,false);Pump();check(!a.Details.Visible&&a.Height==collapsedHeight,"accordion collapse restores the header height at the current window size and display scale");
                a.SetExpanded(true,false);form.RefreshState();Pump();check(Object.ReferenceEquals(a,form.Cards["preview-a"])&&a.Expanded,"status polling preserves card instance and expanded state");
                a.TestHover(false);check(!a.Edit.Visible&&!a.Copy.Visible&&!a.Delete.Visible,"secondary card actions hide outside hover");a.TestHover(true);check(a.Edit.Visible&&a.Copy.Visible&&a.Delete.Visible,"secondary card actions reveal on hover");
                form.MoveCard("preview-b","preview-a");check(form.list.Moving,"sorting starts a real position transition");form.list.FinishMotion();Pump();check(b.Top<a.Top,"reorder moves existing controls without reconnecting targets");
                form.DropMove("preview-b","preview-a",true);form.list.FinishMotion();Pump();check(a.Top<b.Top,"dragging onto lower half can move first card to end");
                form.DropMove("preview-b","preview-a",false);form.list.FinishMotion();Pump();check(b.Top<a.Top,"dragging onto upper half can move card to start");
                var orderBefore=form.Preferences.Sort(targets).Select(t=>t.Name).ToArray();
                form.list.BeginSort(b,b.Top+35);form.list.MoveSort(a.Bottom-10);
                check(form.list.Sorting&&form.Preferences.Sort(targets).Select(t=>t.Name).SequenceEqual(orderBefore),"drag preview moves controls without saving preferences");
                form.list.EndSort(false);form.list.FinishMotion();Pump();check(b.Top<a.Top,"cancelled drag restores original order");
                form.list.BeginSort(b,b.Top+35);form.list.MoveSort(a.Bottom-10);form.list.EndSort(true);form.list.FinishMotion();Pump();check(a.Top<b.Top,"pointer drag commits new order on release");
                bool oldExpanded=b.Expanded;int opens=0;b.OpenRequested+=delegate{opens++;};
                b.TestCardClick(160,76);check(opens==0&&b.Expanded!=oldExpanded,"clicking card URL only toggles details, never opens cloud desktop");b.SetExpanded(false,false);
                form.OpenAdd();Pump();check(form.Editor!=null&&form.Editor.IsNew&&form.Editor.Parent==form&&form.OwnedForms.Length==0,"add uses the same embedded page with no popup");
                form.Editor.Back.PerformClick();Pump();check(form.Editor==null,"add back returns to unchanged card list");
                b.BeginKeyboardNavigation();b.Focus();Pump();check(b.Selected&&b.Edit.Visible&&b.CanFocus,"keyboard focus selects card and reveals accessible actions");
                check(form.Cards.Values.Count(c=>c.Selected)==1,"exactly one current card has selected styling");
                foreach(var size in new[]{new Size(660,500),new Size(800,600),new Size(1100,720),new Size(1440,850)}){
                    form.ClientSize=size;Pump();check(form.LayoutFits(),"responsive layout fits at "+size.Width+"x"+size.Height);
                }
                form.SetTheme(true);Pump();DarkCaptionResult=NativeFrame.LastCaptionResult;check(form.Preferences.dark&&a.Colors.Dark&&a.Details.Colors.Dark,"dark theme reaches cards and nested details");form.SetTheme(false);Pump();LightCaptionResult=NativeFrame.LastCaptionResult;check(!a.Colors.Dark,"light theme restores semantic colors");
                var bar=form.Controls.OfType<DashboardToolbar>().Single();check(bar.Settings.Enabled&&bar.Add.Enabled&&bar.Controls.Count==3,"the toolbar holds only the settings and add entries");
                check(!File.Exists(Path.Combine(directory,"config.json")),"all UI tests use isolated state and never create a bridge token");
                check(form.Text=="CMCP","native title contains only CMCP");
                check(form.Controls.Count==2&&!form.Controls.OfType<FlowLayoutPanel>().Any(),"main page has no footer or bottom links");
                check(a.Font.Unit==GraphicsUnit.Pixel&&Math.Abs(a.Font.Size-11F*96F/72F)<0.01f&&a.Connect.Height==40&&a.Edit.Width==36&&a.Connect.Width==136,"card text and controls use the same pixel-based layout");
                b.ClearPointer();form.RefreshState();Pump();b.ClearPointer();check(b.StatusText.Visible&&b.StatusText.Text=="ClaudeWeb · 已停止"&&!b.ActionsVisible,"idle card always shows stopped status without action buttons");
                b.BusyConnect=true;b.UpdateActions();check(b.StatusText.Visible&&b.StatusText.Text=="ClaudeWeb · 连接中","pending connect immediately exposes a nonempty status");b.BusyConnect=false;
                b.TestHover(true);b.Connect.PerformClick();b.ClearPointer();Pump();b.ClearPointer();check(b.StatusText.Visible&&b.StatusText.Text=="ClaudeWeb · 已连接"&&!b.ActionsVisible,"leaving a just-connected card restores confirmed status immediately");
                b.TestHover(true);check(b.ActionsVisible&&!b.StatusText.Visible,"hover replaces idle status with full action set");
                b.ClearPointer();for(int i=0;i<20;i++){b.TestHover(true);b.ClearPointer();b.UpdateActions();}
                check(b.StatusText.Visible&&!b.ActionsVisible&&b.StatusText.Text.Length>0,"repeated hover exits and state updates never leave a blank status slot");
                bool wasExpanded=b.Expanded;
                b.TestHover(true);b.Edit.PerformClick();Pump();
                check(form.Editor!=null&&form.Editor.Parent==form&&form.OwnedForms.Length==0,"edit opens an embedded page without creating an owned window");
                check(form.Editor.LayoutFits&&form.Editor.Back.Visible&&form.Editor.Save.Visible,"embedded edit page provides return and save controls");
                form.Editor.NameInput.Box.Text="未保存名称";form.Editor.Back.PerformClick();Pump();
                check(form.Editor==null&&form.Preferences.Get(b.Target.Name).label==""&&b.Expanded==wasExpanded,"back discards unsaved edits and preserves list expansion");
                form.OpenEditor(b.Target.Name);Pump();form.Editor.CloudUrlInput.Box.Text="http://invalid.example";form.Editor.Save.PerformClick();Pump();
                check(form.Editor!=null,"invalid URL remains on the edit page without starting a process");
                var previousCard=b;
                form.Editor.CloudUrlInput.Box.Text=b.Target.Url;form.Editor.NameInput.Box.Text="我的第二台云电脑";form.Editor.Save.PerformClick();Pump();
                b=form.Cards["preview-b"];
                check(form.Editor==null&&b.Preference.label=="我的第二台云电脑"&&b.Target.State=="connected"&&a.Target.State=="connected","embedded save updates remark and retains both connections");
                check(Object.ReferenceEquals(previousCard,b),"saving presentation keeps the live card and its controls intact");
                form.OpenEditor(b.Target.Name);Pump();
                foreach(var size in new[]{new Size(660,500),new Size(1100,720)}){form.ClientSize=size;Pump();check(form.Editor.LayoutFits,"edit page fits at "+size.Width+"x"+size.Height);}
                form.Editor.Back.PerformClick();Pump();
                var parent=a.Parent;
                parent.Controls.Remove(a);
                try{form.RefreshState();Pump();check(a.Parent==null&&!a.IsDisposed&&b.Parent==parent,"layout reentry never indexes a temporarily detached card");}
                finally{parent.Controls.Add(a);form.RefreshState();Pump();}
                TestEditorResize(form,check,true,false);TestEditorResize(form,check,false,false);
                TestEditorResize(form,check,true,true);TestEditorResize(form,check,false,true);
            }
            string manyFile=CloudCliStore.PathFor(directory);
            var records=Enumerable.Range(0,30).Select(i=>new {name="entry-"+i,url="https://desktop"+i+".invalid",authMode="shared-browser"}).ToArray();
            File.WriteAllText(manyFile,new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(new{schema=1,logins=records}));
            using(var form=new Manager(false,directory)){
                form.ClientSize=new Size(660,500);form.Show();Pump();
                check(form.Cards.Count==30&&form.LayoutFits(),"30 real saved cards stay within narrow list without horizontal overflow");
                form.ScrollOffset=700;Pump();int before=form.ScrollOffset;form.RefreshState();Pump();check(before>0&&form.ScrollOffset==before,"periodic status refresh preserves vertical scroll position");
                form.ScrollOffset=0;
                form.OpenAdd();Pump();form.Editor.ShowSsh();form.Editor.NameInput.Box.Text="Last device";
                form.Editor.HostInput.Box.Text="192.0.2.101";form.Editor.UserInput.Box.Text="fixture";
                form.Editor.Save.PerformClick();Pump();
                var added=form.Cards.Values.SingleOrDefault(card=>card.Caption=="Last device");
                check(form.Editor==null&&added!=null&&added.Bottom<=form.list.ClientSize.Height&&added.Top>=0&&form.Cards.Count==31,
                    "saving the 31st device immediately reveals its collapsed card");
                if(added!=null){
                    form.ScrollOffset=0;
                    bool forced=Motion.Forced;Motion.Forced=true;
                    try{
                        for(int i=0;i<36;i++)SettingsTests.NativeWheel(form.list,-240,false);
                        var clock=System.Diagnostics.Stopwatch.StartNew();
                        while(form.list.Gliding&&clock.ElapsedMilliseconds<2000){Pump();System.Threading.Thread.Sleep(5);}
                    }finally{Motion.Forced=forced;}
                    check(!form.list.Gliding&&form.ScrollOffset==form.list.MaxScrollOffset&&added.Bottom<=form.list.ClientSize.Height
                        &&form.Cards.Values.All(card=>!card.Expanded),"fast wheel input reaches the last card without changing any expansion");
                    check(!GetUpdateRect(added.Handle,IntPtr.Zero,false)&&!GetUpdateRect(added.IconNote.Handle,IntPtr.Zero,false),
                        "the last wheel frame repaints the visible card and its child window");
                    var list=form.list;int last=form.ScrollOffset;
                    var bottomCard=form.Cards.Values.OrderBy(c=>c.Top).Last();
                    list.BeginSort(bottomCard,bottomCard.Top+35);list.MoveSort(1);
                    var travel=System.Diagnostics.Stopwatch.StartNew();
                    while(form.ScrollOffset>0&&travel.ElapsedMilliseconds<20000){Pump();System.Threading.Thread.Sleep(4);}
                    check(form.ScrollOffset==0&&bottomCard.Top==0,"holding the last device at the top edge scrolls to the first slot without more mouse moves, scroll="+form.ScrollOffset+" top="+bottomCard.Top+" sorting="+list.Sorting);
                    list.EndSort(false);list.FinishMotion();Pump();
                    check(bottomCard.Top>list.ClientSize.Height,"cancelling the drag restores the original order");
                    form.ScrollOffset=last;list.BeginSort(bottomCard,bottomCard.Top+35);
                    list.MoveSort(list.ClientSize.Height/2);
                    SettingsTests.NativeWheel(list,120,false);
                    check(form.ScrollOffset<last,"the mouse wheel can scroll while a device is held");
                    list.MoveSort(0);form.ScrollOffset=0;list.EndSort(true);list.FinishMotion();Pump();
                    check(bottomCard.Top==0,"dropping at the top commits the new order");
                    list.BeginSort(bottomCard,35);list.MoveSort(list.ClientSize.Height);
                    travel.Restart();
                    while(form.ScrollOffset<last&&travel.ElapsedMilliseconds<20000){Pump();System.Threading.Thread.Sleep(4);}
                    list.EndSort(true);list.FinishMotion();Pump();
                    check(form.ScrollOffset==last&&bottomCard.Bottom<=list.ClientSize.Height&&bottomCard.Top>=0,"holding at the bottom edge moves the first device back to the end, scroll="+form.ScrollOffset+" top="+bottomCard.Top);
                    bottomCard.SetExpanded(true,false);form.RefreshState();Pump();
                    int anchor=bottomCard.Top;
                    Action<string,MouseButtons,int> mouse=(method,buttons,y)=>{
                        var handler=typeof(TargetCard).GetMethod(method,System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance);
                        handler.Invoke(bottomCard,new object[]{new MouseEventArgs(buttons,1,25,y,0)});
                    };
                    mouse("OnMouseDown",MouseButtons.Left,40);
                    mouse("OnMouseMove",MouseButtons.Left,25);
                    check(list.Sorting&&bottomCard.Capture,"dragging an expanded grip starts pointer capture");
                    mouse("OnMouseMove",MouseButtons.None,25);
                    mouse("OnMouseUp",MouseButtons.Left,25);
                    Pump();
                    check(!list.Sorting&&!list.Moving&&!bottomCard.Capture&&bottomCard.Expanded&&bottomCard.Top==anchor,
                        "a lost release followed by a late mouse-up stops the drag without toggling the card");
                    mouse("OnMouseDown",MouseButtons.Left,40);
                    mouse("OnMouseMove",MouseButtons.Left,25);
                    list.MoveSort(0);bottomCard.Capture=false;Pump();
                    check(!list.Sorting&&!list.Moving&&bottomCard.Top==anchor&&form.ScrollOffset==last,
                        "losing capture at the edge stops scrolling and restores the original slot");
                }
            }
            File.Delete(manyFile);File.Delete(SshStore.PathFor(directory));
            string command=Actions.Command("C:\\app","edit","a'b","https://example.com/'");check(command.Contains("-TargetName 'a''b'")&&command.Contains("-InitialUrl 'https://example.com/'''"),"edit keeps stable ID and escapes both arguments literally");
            bool missing=false;try{Actions.Command("C:\\app","remove","");}catch(ArgumentException){missing=true;}check(missing,"delete cannot dispatch without an explicit target");
            if(File.Exists(UiPreferences.PathFor(directory)))File.Delete(UiPreferences.PathFor(directory));Directory.Delete(directory,false);
            InlineTests(temp,check);
            foreach(bool dark in new[]{false,true})foreach(bool add in new[]{false,true}){
                using(var host=new Form{ClientSize=new Size(660,500)})using(var page=new TargetEditorPage(new Target{Name=add?"":"edit",Url=add?"":"https://example.invalid"},new CardPreference(),Palette.Create(dark))){
                    host.Controls.Add(page);host.Show();Pump();
                    check(!page.viewport.NativeBarsVisible&&page.LayoutFits,"editor hides both native bars in "+(dark?"dark":"light")+" "+(add?"add":"edit"));
                    page.ShowSsh();Pump();page.viewport.Wheel(-360);Pump();check(page.viewport.AutoScrollPosition.Y<0&&!page.viewport.NativeBarsVisible,"hidden editor scrollbar retains wheel scrolling in "+dark+" "+add);
                    page.ShowSsh();Pump();page.viewport.AutoScrollPosition=Point.Empty;page.SshSecretInput.Box.Focus();Pump();
                    check(page.viewport.AutoScrollPosition.Y<0&&!page.viewport.NativeBarsVisible,"keyboard focus still scrolls the password field into view in "+dark+" "+add);
                    host.ClientSize=new Size(1440,850);Pump();host.ClientSize=new Size(700,540);Pump();
                    check(!page.viewport.NativeBarsVisible&&page.LayoutFits&&page.Save.Visible,"editor resize preserves hidden bars and fixed save action in "+dark+" "+add);
                }
            }
            using(var page=new TargetEditorPage(new Target{Name="",Url=""},new CardPreference(),Palette.Create(false))){
                check(!page.CloudRemember.Checked,"new target never enables saved shared login implicitly");
                page.CloudUrlInput.Box.Text="https://auto.invalid";page.CloudRemember.Checked=true;
                check(!page.ValidateFields(),"checked auto login requires a password before launching validation");
                page.CloudPasswordInput.Box.Text=" exact 密码 '$() ";check(page.ValidateFields()&&page.CloudPasswordInput.Box.Text==" exact 密码 '$() ","shared password input preserves exact text and supports explicit auto choice");
            }
            using(var page=new TargetEditorPage(new Target{Name="saved",Url=""},new CardPreference(),Palette.Create(true),null,new CloudCliLogin{name="saved",url="https://auto.invalid",autoLogin=true,secret="saved"})){
                check(page.CloudRemember.Checked&&page.CloudPasswordInput.Box.Text.Length==0,"editing remembered target shows checked option without exposing password");
                check(page.ValidateFields(),"same-origin saved password may be left blank");page.CloudUrlInput.Box.Text="https://other.invalid";
                check(!page.ValidateFields(),"editor never forwards a saved secret to a changed origin");page.CloudRemember.Checked=false;
                check(page.ValidateFields(),"unchecking auto login permits manual shared mode without a secret");
            }
        }
        static void InlineTests(string temp,Action<bool,string> check){
            string state=Path.Combine(temp,"inline"),kit=Path.Combine(state,"kit");Directory.CreateDirectory(kit);
            string targets=Path.Combine(state,"cloudpc-targets.json");
            string sender=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"app","manager-events.ps1");
            string pipeTest=Path.Combine(kit,"pipe.ps1"),completed=Path.Combine(kit,"pipe-completed");
            File.WriteAllText(pipeTest,". '"+sender.Replace("'","''")+"'\r\nStart-Sleep -Milliseconds 500\r\nSend-ManagerEvent 'progress' '管道已关闭也继续操作'\r\n[IO.File]::WriteAllText('"+completed.Replace("'","''")+"','1')\r\n",System.Text.Encoding.UTF8);
            var pipeInfo=new System.Diagnostics.ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"System32","WindowsPowerShell","v1.0","powershell.exe"),"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \""+pipeTest+"\""){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true};
            using(var child=System.Diagnostics.Process.Start(pipeInfo)){child.StandardOutput.Close();if(!child.WaitForExit(10000)){child.Kill();throw new Exception("Closed-pipe fixture timed out");}check(child.ExitCode==0&&File.Exists(completed),"closing progress reader cannot abort the production worker event sender");}
            var logins=new CloudCliStore();
            foreach(var id in new[]{"A","B"})logins.Put(new CloudCliLogin{name=id,url="https://"+id+".invalid"});
            logins.Save(state);
            string utf8="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\r\n";
            File.WriteAllText(Path.Combine(kit,"start.ps1"),"param([string]$TargetName,[long]$RequestTime,[switch]$ManagerMode)\r\n"+utf8+"if(!$ManagerMode -or !$TargetName -or $RequestTime -le 0){exit 9}\r\n[Console]::WriteLine('{\"schema\":1,\"kind\":\"progress\",\"message\":\"正在等待网页登录\"}')\r\n$deadline=[DateTime]::UtcNow.AddSeconds(15)\r\nwhile(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot ('stop-'+($TargetName -replace '^cloudcli:',''))))){if([DateTime]::UtcNow -gt $deadline){exit 8};Start-Sleep -Milliseconds 30}\r\n[Console]::WriteLine('{\"schema\":1,\"kind\":\"error\",\"message\":\"过期进度不应覆盖\"}')\r\n",System.Text.Encoding.UTF8);
            File.WriteAllText(Path.Combine(kit,"stop.ps1"),"param([string]$TargetName,[long]$RequestTime,[switch]$ManagerMode)\r\n"+utf8+"if(!$ManagerMode -or !$TargetName -or $RequestTime -le 0){exit 9}\r\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot ('stop-'+($TargetName -replace '^cloudcli:',''))),'1')\r\n",System.Text.Encoding.UTF8);
            using(var form=new Manager(false,state,kit)){
                form.Show();Pump();var a=form.Cards["A"];var b=form.Cards["B"];
                a.TestHover(true);a.Connect.PerformClick();
                check(a.BusyConnect&&a.Expanded&&a.Details.Stop.Enabled&&form.OwnedForms.Length==0,"real GUI launches hidden inline worker and immediately exposes cancel");
                b.TestHover(true);b.Connect.PerformClick();
                check(Until(()=>a.Connection.Detail=="正在等待网页登录"&&b.Connection.Detail=="正在等待网页登录",form),"Unicode worker progress reaches each card inside the main window");
                a.Details.Stop.PerformClick();
                check(a.BusyStop&&b.BusyConnect&&b.Details.Stop.Enabled,"stop A dispatches immediately while B remains independently cancellable");
                check(Until(()=>!a.BusyStop&&!a.BusyConnect&&a.Connection.Detail=="此台连接已停止。",form)&&b.BusyConnect,"late cancelled progress cannot replace A stop result or stop B");
                b.Details.Stop.PerformClick();check(Until(()=>!b.BusyStop&&!b.BusyConnect,form),"B can also cancel without a confirmation or progress popup");
                string stopFile=Path.Combine(kit,"stop.ps1"),hangFile=Path.Combine(kit,"hang-stop"),ackFile=Path.Combine(kit,"ack-stop"),pidFile=Path.Combine(kit,"stop-pid");
                File.AppendAllText(stopFile,"\r\nif(Test-Path (Join-Path $PSScriptRoot 'hang-stop')){\r\nif(Test-Path (Join-Path $PSScriptRoot 'ack-stop')){[Console]::WriteLine('{\"schema\":1,\"kind\":\"complete\",\"message\":\"此台连接已停止。\"}')}\r\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'stop-pid'),[string]$PID)\r\nStart-Sleep -Seconds 60\r\n}\r\n",System.Text.Encoding.UTF8);
                form.StopActionTimeout=TimeSpan.FromSeconds(3);
                try{foreach(bool acknowledged in new[]{false,true}){
                    File.Delete(Path.Combine(kit,"stop-A"));File.Delete(pidFile);File.WriteAllText(hangFile,"1");if(acknowledged)File.WriteAllText(ackFile,"1");else File.Delete(ackFile);
                    a.Connect.PerformClick();check(Until(()=>a.BusyConnect&&a.Connection.Detail=="正在等待网页登录",form),"restart A before wedged stop fixture "+acknowledged);
                    a.Details.Stop.PerformClick();
                    check(Until(()=>File.Exists(pidFile),form),"wedged stop worker started "+acknowledged);
                    int stopPid=Int32.Parse(File.ReadAllText(pidFile));
                    try{
                        string expected=acknowledged?"连接已停止，但网页窗口未能自动关闭，请手动关闭。":"停止操作等待超时，请查看本机日志。";
                        check(Until(()=>!a.BusyStop&&!a.BusyConnect&&a.Connection.Detail==expected,form),"wedged stop releases the card and preserves acknowledgement result "+acknowledged);
                        bool alive=false;try{using(var observer=System.Diagnostics.Process.GetProcessById(stopPid))alive=!observer.HasExited;}catch(ArgumentException){}
                        check(!alive&&a.Connect.Enabled&&b.Edit.Enabled&&!b.BusyStop,"stop watchdog terminates only its observer and allows retry "+acknowledged);
                    }finally{try{using(var observer=System.Diagnostics.Process.GetProcessById(stopPid)){if(!observer.HasExited)observer.Kill();}}catch(ArgumentException){}}
                }}finally{form.StopActionTimeout=TimeSpan.FromSeconds(40);foreach(string file in new[]{hangFile,ackFile,pidFile})File.Delete(file);}
                form.OpenAdd();form.Editor.CloudUrlInput.Box.Text="https://c.invalid";form.Editor.NameInput.Box.Text="第三台云电脑";form.Editor.CloudRemember.Checked=true;form.Editor.CloudPasswordInput.Box.Text="TESTONLY123";form.Editor.Save.PerformClick();Pump();
                check(form.Editor==null&&!File.ReadAllText(CloudCliStore.PathFor(state)).Contains("TESTONLY123"),"save closes editor and encrypts login");
                check(form.Cards.Values.Count(c=>c.Preference.label=="第三台云电脑"&&c.Cloud.autoLogin&&c.Cloud.secret.Length>0)==1,"add saves one ClaudeWeb profile and card metadata");
                // Check real resize layout and repaint buffers over repeated cycles.
                for(int i=0;i<12;i++){form.ClientSize=new Size(i%2==0?1380:680,650);Pump();}
                check(form.LayoutFits()&&form.Cards.Values.All(c=>c.Left==0),"repeated live resizing retains one fitted card rectangle per target");
                using(var image=new Bitmap(form.list.Width,form.list.Height)){form.list.DrawToBitmap(image,form.list.ClientRectangle);check(image.GetPixel(form.list.ClientSize.Width-2,5).ToArgb()==form.list.BackColor.ToArgb(),"repaint clears the exposed list strip after repeated resizing");}
            }
            File.Delete(Path.Combine(kit,"stop-A"));
            File.WriteAllText(targets,"[{\"name\":\"A\",\"url\":\"https://a.invalid\",\"authMode\":\"shared-browser\"}]");
            using(var startupForm=new Manager(false,state,kit))using(var gate=new System.Threading.ManualResetEventSlim(false)){
                startupForm.Show();Pump();
                var first=startupForm.Cards["A"];
                startupForm.InitializeBackend(()=>{gate.Wait(5000);return true;},null);
                bool interactiveWhileStarting=startupForm.BackendStarting&&startupForm.toolbar.Enabled&&startupForm.list.Enabled;
                first.TestHover(true);first.Connect.PerformClick();
                bool queuedWhileStarting=first.BusyConnect&&first.Expanded;
                gate.Set();
                bool dispatched=Until(()=>!startupForm.BackendStarting&&first.Connection.Detail=="正在等待网页登录",startupForm);
                check(interactiveWhileStarting&&queuedWhileStarting&&dispatched,"main window stays interactive during backend startup and seamlessly dispatches queued card connect");
                first.Details.Stop.PerformClick();Until(()=>!first.BusyStop&&!first.BusyConnect,startupForm);Pump();
            }
            foreach(var file in new[]{"start.ps1","stop.ps1","manager-save.ps1","stop-A","stop-B","pipe.ps1","pipe-completed"})File.Delete(Path.Combine(kit,file));
            Directory.Delete(kit,false);File.Delete(CloudCliStore.PathFor(state));File.Delete(targets);File.Delete(Path.Combine(state,"control-order.txt"));File.Delete(UiPreferences.PathFor(state));Directory.Delete(state,false);
        }
    }
}
