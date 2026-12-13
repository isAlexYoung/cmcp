using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CMCP {
    // Explicit vertical layout avoids FlowLayoutPanel's partial resize paints.
    // Sorting uses short eased translations; preferences change only on drop.
    internal sealed class CardList : EditorViewport {
        [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr window,IntPtr update,IntPtr region,uint flags);
        [DllImport("user32.dll")] static extern IntPtr BeginDeferWindowPos(int count);
        [DllImport("user32.dll")] static extern IntPtr DeferWindowPos(IntPtr batch,IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
        [DllImport("user32.dll")] static extern bool EndDeferWindowPos(IntPtr batch);
        const uint MoveWithoutCopy=0x011D; // NOSIZE | NOZORDER | NOREDRAW | NOACTIVATE | NOCOPYBITS
        readonly Timer motion=new Timer{Interval=15};
        readonly Dictionary<Control,int> destinations=new Dictionary<Control,int>();
        List<TargetCard> order, original;
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
        bool trackPointer;
        FrameClock edgeFrames;
        readonly System.Diagnostics.Stopwatch edgeClock=new System.Diagnostics.Stopwatch();
        int dragY;
        double edgeRemainder;
        TargetCard dragging;
        int dragOffset,scrollOffset,contentHeight;
        internal Action WheelStarted;
        internal event Action<string,string> Sorted;
        internal bool Sorting { get { return dragging!=null; } }
        internal bool IsPointerDragging(TargetCard card){return trackPointer&&dragging==card;}
        internal bool Resizing;
        internal bool Moving { get { return motion.Enabled; } }
        internal CardList():base(true){motion.Tick+=delegate{Advance();};}
        internal int MaxScrollOffset { get { return Math.Max(0,contentHeight-ClientSize.Height); } }
        internal int ScrollOffset { get { return scrollOffset; } set { StopGlide();MoveViewport(value); } }
        protected override int WheelOffset { get { return scrollOffset; } }
        protected override int WheelLimit { get { return MaxScrollOffset; } }
        protected override bool AnimateWheel { get { return Motion.Enabled; } }
        protected override void EndWheel(){
            if(!Visible||Disposing||IsDisposed||Sorting)return;
            foreach(var card in destinations.Keys.OfType<TargetCard>())card.SyncPointer();
        }
        protected override void BeginWheel(){
            if(WheelStarted!=null)WheelStarted();
            foreach(var card in destinations.Keys.OfType<TargetCard>())card.FinishHoverMotion();
        }
        protected override void ScrollWheelTo(int value){MoveViewport(value);}
        protected override void OnSizeChanged(EventArgs e){StopGlide();motion.Stop();base.OnSizeChanged(e);}
        protected override void OnVisibleChanged(EventArgs e){if(!Visible){StopGlide();EndSort(false);}base.OnVisibleChanged(e);}
        internal void CancelWheel(){StopGlide();}
        internal void Reveal(Control control){
            if(!Visible||control.IsDisposed)return;
            var bounds=RectangleToClient(control.RectangleToScreen(control.ClientRectangle));
            int delta=bounds.Top<0?bounds.Top:Math.Max(0,bounds.Top+Math.Min(bounds.Height,ClientSize.Height)-ClientSize.Height);
            if(delta!=0)ScrollOffset=scrollOffset+delta;
        }
        void MoveViewport(int value){
            value=Math.Max(0,Math.Min(MaxScrollOffset,value));
            int delta=value-scrollOffset;if(delta==0)return;
            scrollOffset=value;
            var cards=destinations.Keys.Where(card=>card.Parent==this&&card!=dragging).ToArray();
            var tops=cards.Select(card=>card.Top-delta).ToArray();
            // Default WinForms scrolling copies old pixels before its child HWNDs move.
            // Move the whole list in one batch, then paint the viewport and its children.
            IntPtr batch=IsHandleCreated&&Visible&&cards.All(card=>card.IsHandleCreated)?BeginDeferWindowPos(cards.Length):IntPtr.Zero;
            for(int i=0;batch!=IntPtr.Zero&&i<cards.Length;i++)
                batch=DeferWindowPos(batch,cards[i].Handle,IntPtr.Zero,cards[i].Left,tops[i],0,0,MoveWithoutCopy);
            if(batch==IntPtr.Zero||!EndDeferWindowPos(batch))
                for(int i=0;i<cards.Length;i++)cards[i].Top=tops[i];
            if(Sorting)PositionDrag();
            PaintPositions();
        }
        internal void Place(IList<TargetCard> cards,bool animate){
            if(Sorting)cards=order;
            int y=0,width=Math.Max(420,ClientSize.Width-2);
            if(!animate&&motion.Enabled){
                int expected=0;bool same=cards.Count==destinations.Count;
                foreach(var card in cards){int goal;same&=destinations.TryGetValue(card,out goal)&&goal==expected&&card.Width==width;expected+=card.Height+Palette.Gap;}
                if(same)return;
            }
            bool changed=false;
            destinations.Clear();SuspendLayout();
            try{
                foreach(var card in cards){
                    if(card.Width!=width){card.Width=width;changed=true;}
                    destinations[card]=y;
                    y+=card.Height+Palette.Gap;
                }
                contentHeight=y;
                if(scrollOffset>MaxScrollOffset){StopGlide();scrollOffset=MaxScrollOffset;animate=false;}
                if(animate&&!Resizing&&Visible)motion.Start();
                else{
                    motion.Stop();
                    foreach(var pair in destinations){
                        int top=pair.Value-scrollOffset;
                        if(pair.Key!=dragging&&pair.Key.Top!=top){pair.Key.Top=top;changed=true;}
                    }
                }
            }finally{ResumeLayout(false);}
            if(changed)Invalidate(true);
        }
        void Advance(){
            bool more=false;int scroll=-scrollOffset;
            SuspendLayout();try{foreach(var pair in destinations.ToArray()){
                if(pair.Key.IsDisposed||pair.Key.Parent!=this||pair.Key==dragging)continue;
                int goal=pair.Value+scroll,delta=goal-pair.Key.Top;
                if(delta!=0){int step=Math.Abs(delta)<3?delta:(int)Math.Ceiling(Math.Abs(delta)*.28)*Math.Sign(delta);pair.Key.Top+=step;more|=pair.Key.Top!=goal;}
            }}finally{ResumeLayout(false);}
            PaintPositions();if(!more)motion.Stop();
        }
        void PaintPositions(){
            // Mouse moves can keep WM_PAINT queued while native child windows copy
            // their old pixels across overlapping cards. Finish the parent AND
            // descendant paints before displaying the next drag/animation frame.
            if(IsHandleCreated&&Visible)RedrawWindow(Handle,IntPtr.Zero,IntPtr.Zero,0x0185); // INVALIDATE | ERASE | ALLCHILDREN | UPDATENOW
            else Invalidate(true);
        }
        internal void FinishMotion(){
            if(!motion.Enabled)return;
            motion.Stop();
            SuspendLayout();
            try{
                foreach(var pair in destinations)
                    if(pair.Key!=dragging&&pair.Key.Parent==this)pair.Key.Top=pair.Value-scrollOffset;
            }finally{ResumeLayout(false);}
            PaintPositions();
        }
        internal void BeginSort(TargetCard card,int pointerY,bool mouse=false){
            if(Sorting)return;
            int grip=pointerY-card.Top;
            StopGlide();FinishMotion();original=Controls.OfType<TargetCard>().OrderBy(c=>c.Top).ToList();order=original.ToList();
            dragging=card;dragY=pointerY;dragOffset=grip;trackPointer=mouse;
            card.BringToFront();card.FinishHoverMotion();
            if(trackPointer)UpdateEdgeScroll();
        }
        internal void MoveSort(int pointerY){
            if(!Sorting)return;
            dragY=Math.Max(0,Math.Min(ClientSize.Height,pointerY));
            PositionDrag();
            UpdateEdgeScroll();
            PaintPositions();
        }
        void PositionDrag(){
            // Compare the desired top with the centres of the remaining cards,
            // closing the original gap first. This also works for expanded cards.
            int top=Math.Max(0,Math.Min(contentHeight-dragging.Height,dragY-dragOffset+scrollOffset));
            int y=0,index=0;
            foreach(var item in original){
                if(item==dragging)continue;
                if(top<=y+item.Height/2)break;
                y+=item.Height+Palette.Gap;index++;
            }
            if(order[index]!=dragging){
                order.Remove(dragging);order.Insert(index,dragging);Place(order,true);
            }
            dragging.Top=top-scrollOffset;
        }
        double EdgeSpeed(){
            int band=Math.Min(84,ClientSize.Height/4);
            if(band<=0)return 0;
            int inset=Math.Min(dragY,ClientSize.Height-dragY);
            if(inset>=band)return 0;
            bool up=dragY<band;
            if(up?scrollOffset==0:scrollOffset>=MaxScrollOffset)return 0;
            double depth=1-Math.Max(0,inset)/(double)band;
            return (up?-1:1)*(100+1280*depth*depth);
        }
        void UpdateEdgeScroll(){
            if(!trackPointer&&EdgeSpeed()==0){StopEdgeScroll();return;}
            if(edgeFrames!=null)return;
            edgeClock.Restart();edgeFrames=new FrameClock(this,EdgeTick);edgeFrames.Start();
        }
        void EdgeTick(){
            if(!Sorting||!Visible){EndSort(false);return;}
            int previous=dragY;
            if(trackPointer){
                if(!dragging.Capture){EndSort(false);return;}
                // A release outside the window can arrive late or be lost. Never
                // keep scrolling from the last recorded pointer position.
                if(GetAsyncKeyState(SystemInformation.MouseButtonsSwapped?2:1)>=0){EndSort(true);return;}
                // Sample in viewport coordinates, independent of the moving card.
                dragY=Math.Max(0,Math.Min(ClientSize.Height,PointToClient(Cursor.Position).Y));
            }
            double speed=EdgeSpeed();
            if(speed==0&&!trackPointer){StopEdgeScroll();return;}
            double seconds=Math.Min(.05,edgeClock.Elapsed.TotalSeconds);edgeClock.Restart();
            edgeRemainder=speed==0?0:edgeRemainder+speed*seconds;
            int delta=(int)edgeRemainder;edgeRemainder-=delta;
            if(delta!=0)MoveViewport(scrollOffset+delta);
            else if(previous!=dragY){PositionDrag();PaintPositions();}
        }
        void StopEdgeScroll(){
            if(edgeFrames!=null){edgeFrames.Stop();edgeFrames=null;}
            edgeClock.Stop();edgeRemainder=0;
        }
        internal void CancelPointerSort(){if(trackPointer)EndSort(false);}
        internal void EndSort(bool commit){
            if(!Sorting)return;
            StopEdgeScroll();StopGlide();
            var card=dragging;var next=commit?order:original;dragging=null;
            bool release=trackPointer;trackPointer=false;
            int index=next.IndexOf(card);string before=index+1<next.Count?next[index+1].Target.Name:"";
            bool changed=commit&&original.IndexOf(card)!=index;
            original=order=null;
            if(release)card.ReleaseDrag();
            Place(next,true);
            if(changed&&Sorted!=null)Sorted(card.Target.Name,before);
            FinishMotion();
        }
        protected override void Dispose(bool disposing){if(disposing){StopEdgeScroll();motion.Stop();motion.Dispose();}base.Dispose(disposing);}
    }
}
