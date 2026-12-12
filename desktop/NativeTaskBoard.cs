using System;
using System.Linq;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Collections.Generic;
using System.Windows.Forms;

sealed class NativeTaskBoard : BufferedPanel {
    float dpiScale = 1; int offsetX, offsetY, hoverColumn = -1, hoverRow = -1, focusColumn, focusRow; bool arranging, verticalShown, horizontalShown;
    readonly VScrollBar vertical = new VScrollBar { TabStop = false }; readonly HScrollBar horizontal = new HScrollBar { TabStop = false };
    int Px(int value) { return (int)Math.Round(value * dpiScale); }
    int Header { get { return Px(44); } } int CardHeight { get { return Px(260); } } int Step { get { return Px(276); } }
    sealed class Card { internal Dictionary<string, object> Task; internal string Code, Title, Description, Dates, Owner; }
    readonly string[] states = { "todo", "active", "blocked", "review", "done" }; readonly List<Card>[] columns = new List<Card>[5];
    internal int PaintedCards { get; private set; } internal event Action<Dictionary<string, object>> OpenTask;
    internal Point ScrollOffset { get { return new Point(offsetX, offsetY); } set { SetOffset(value.X, value.Y); } }
    internal Rectangle Canvas { get { return new Rectangle(0, 0, Math.Max(1, ClientSize.Width - (verticalShown ? vertical.Width : 0)), Math.Max(1, ClientSize.Height - (horizontalShown ? horizontal.Height : 0))); } }
    int ColumnWidth { get { return Math.Max(Px(190), Canvas.Width / 5); } }
    internal NativeTaskBoard(IEnumerable<Dictionary<string, object>> tasks, string code, Func<string, string> person, Func<Dictionary<string, object>, int> count) {
        Name = "task-board"; BackColor = Theme.Background; AutoScroll = false; TabStop = true; AccessibleRole = AccessibleRole.List; AccessibleName = "任务看板：方向键选择，回车查看详情"; SetStyle(ControlStyles.Selectable, true);
        for(int i=0;i<5;i++) columns[i]=new List<Card>();
        foreach(var task in tasks) { int i=Array.IndexOf(states,N.S(task,"status")); if(i<0)continue; string description=N.S(task,"description"); columns[i].Add(new Card {Task=task,Code=code+"-"+N.S(task,"number").PadLeft(3,'0')+"    "+N.S(task,"priority"),Title=N.S(task,"title"),Description=description.Length>85?description.Substring(0,85)+"…":description,Dates="开始："+N.S(task,"startDate")+"\n结束："+N.S(task,"endDate"),Owner=person(N.S(task,"ownerId"))+" · "+count(task)+" 条节点"}); }
        Controls.Add(vertical); Controls.Add(horizontal); vertical.ValueChanged += delegate { if(!arranging)SetOffset(offsetX,vertical.Value); }; horizontal.ValueChanged += delegate { if(!arranging)SetOffset(horizontal.Value,offsetY); }; Arrange();
    }
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); using(var g=CreateGraphics())dpiScale=g.DpiX/96F; Arrange(); }
    protected override void OnResize(EventArgs e) { base.OnResize(e); if(columns[0]!=null)Arrange(); }
    void Arrange() { if(arranging)return; arranging=true; try {
        int bar=SystemInformation.VerticalScrollBarWidth, h=SystemInformation.HorizontalScrollBarHeight, rows=Math.Max(1,columns.Max(c=>c==null?0:c.Count)); bool v=Header+rows*Step>ClientSize.Height, x=Px(950)>ClientSize.Width-(v?bar:0); v=Header+rows*Step>ClientSize.Height-(x?h:0); x=Px(950)>ClientSize.Width-(v?bar:0);
        verticalShown=v; horizontalShown=x; vertical.Visible=v; horizontal.Visible=x; vertical.SetBounds(Math.Max(0,ClientSize.Width-bar),0,bar,Math.Max(1,ClientSize.Height-(x?h:0))); horizontal.SetBounds(0,Math.Max(0,ClientSize.Height-h),Math.Max(1,ClientSize.Width-(v?bar:0)),h);
        vertical.Minimum=0; vertical.LargeChange=Math.Max(1,Canvas.Height-Header); vertical.Maximum=Math.Max(0,rows*Step-1); vertical.SmallChange=Px(36); horizontal.Minimum=0; horizontal.LargeChange=Canvas.Width; horizontal.Maximum=Math.Max(Px(950),Canvas.Width)-1; horizontal.SmallChange=Px(36);
        offsetX=Math.Max(0,Math.Min(offsetX,Math.Max(0,horizontal.Maximum-horizontal.LargeChange+1))); offsetY=Math.Max(0,Math.Min(offsetY,Math.Max(0,vertical.Maximum-vertical.LargeChange+1))); horizontal.Value=offsetX; vertical.Value=offsetY;
    } finally { arranging=false; } Invalidate(); }
    void SetOffset(int x,int y) { int nx=Math.Max(0,Math.Min(x,Math.Max(0,horizontal.Maximum-horizontal.LargeChange+1))),ny=Math.Max(0,Math.Min(y,Math.Max(0,vertical.Maximum-vertical.LargeChange+1))); if(nx==offsetX&&ny==offsetY)return; offsetX=nx;offsetY=ny;arranging=true;try{horizontal.Value=nx;vertical.Value=ny;}finally{arranging=false;} hoverColumn=hoverRow=-1; Invalidate(Canvas); }
    Rectangle CardBounds(int c,int r) { return new Rectangle(c*ColumnWidth+Px(3)-offsetX,Header+r*Step-offsetY,ColumnWidth-Px(16),CardHeight); }
    const TextFormatFlags Flags=TextFormatFlags.WordBreak|TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix|TextFormatFlags.PreserveGraphicsClipping;
    void TextAt(Graphics g,string text,Font font,int x,int y,int width,int height,Color color,Color background) {TextRenderer.DrawText(g,text,font,new Rectangle(x,y,width,height),color,background,Flags);}
    protected override void OnPaint(PaintEventArgs e) { base.OnPaint(e); var g=e.Graphics; var canvas=Canvas; PaintedCards=0; g.SmoothingMode=SmoothingMode.AntiAlias;
        var all=g.Save();g.SetClip(canvas,CombineMode.Intersect);using(var brush=new SolidBrush(BackColor))g.FillRectangle(brush,canvas);
        var cards=g.Save();g.SetClip(new Rectangle(0,Header,canvas.Width,Math.Max(0,canvas.Height-Header)),CombineMode.Intersect); int first=Math.Max(0,offsetY/Step-1),last=(offsetY+canvas.Height)/Step+1;
        for(int c=0;c<5;c++)for(int r=first;r<=last&&r<columns[c].Count;r++){var b=CardBounds(c,r);if(!b.IntersectsWith(canvas)||b.Bottom<=Header)continue;PaintedCards++;var card=columns[c][r];bool selected=c==hoverColumn&&r==hoverRow||Focused&&c==focusColumn&&r==focusRow;using(var path=Theme.Round(b,Px(12))){using(var brush=new SolidBrush(Color.White))g.FillPath(brush,path);using(var pen=new Pen(selected?Theme.Blue:Theme.Line))g.DrawPath(pen,path);}int left=b.Left+Px(18),width=b.Width-Px(36);
            TextAt(g,card.Code,Theme.Font(9),left,b.Top+Px(17),width,Px(20),Theme.Muted,Color.White);TextAt(g,card.Title,Theme.Font(12,true),left,b.Top+Px(43),width,Px(43),Theme.Ink,Color.White);TextAt(g,card.Description,Theme.Font(9),left,b.Top+Px(92),width,Px(46),Theme.Muted,Color.White);TextAt(g,card.Dates,Theme.Font(9),left,b.Top+Px(145),width,Px(36),Theme.Muted,Color.White);TextAt(g,card.Owner,Theme.Font(9),left,b.Top+Px(185),width,Px(20),Theme.Muted,Color.White);
            var button=new Rectangle(left,b.Top+Px(214),Math.Min(Px(95),width),Px(34));using(var path=Theme.Round(button,Px(8)))using(var pen=new Pen(Theme.Line))g.DrawPath(pen,path);TextRenderer.DrawText(g,"查看任务",Theme.Font(10),button,Theme.Ink,Color.White,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.PreserveGraphicsClipping);
        }g.Restore(cards);using(var brush=new SolidBrush(BackColor))g.FillRectangle(brush,new Rectangle(0,0,canvas.Width,Header));for(int c=0;c<5;c++)TextAt(g,N.State(states[c])+"  "+columns[c].Count,Theme.Font(12,true),c*ColumnWidth+Px(5)-offsetX,Px(4),ColumnWidth-Px(16),Px(30),Theme.Ink,BackColor);g.Restore(all);
    }
    bool Hit(Point p,out int c,out int r){c=(p.X+offsetX)/ColumnWidth;r=(p.Y+offsetY-Header)/Step;return Canvas.Contains(p)&&p.Y>=Header&&c>=0&&c<5&&r>=0&&r<columns[c].Count&&CardBounds(c,r).Contains(p);}
    protected override void OnMouseWheel(MouseEventArgs e){if(vertical.Visible||horizontal.Visible){var handled=e as HandledMouseEventArgs;if(handled!=null)handled.Handled=true;int delta=(int)Math.Round(-e.Delta/120.0*Math.Max(1,SystemInformation.MouseWheelScrollLines)*Px(36));if((ModifierKeys&Keys.Shift)!=0||!vertical.Visible)SetOffset(offsetX+delta,offsetY);else SetOffset(offsetX,offsetY+delta);}else base.OnMouseWheel(e);}
    protected override void OnMouseMove(MouseEventArgs e){base.OnMouseMove(e);int c,r;if(!Hit(e.Location,out c,out r))c=r=-1;if(c==hoverColumn&&r==hoverRow)return;if(hoverColumn>=0)Invalidate(CardBounds(hoverColumn,hoverRow));hoverColumn=c;hoverRow=r;Cursor=c<0?Cursors.Default:Cursors.Hand;if(c>=0)Invalidate(CardBounds(c,r));}
    protected override void OnMouseLeave(EventArgs e){base.OnMouseLeave(e);if(hoverColumn>=0)Invalidate(CardBounds(hoverColumn,hoverRow));hoverColumn=hoverRow=-1;}
    protected override void OnMouseUp(MouseEventArgs e){base.OnMouseUp(e);int c,r;if(e.Button==MouseButtons.Left&&Hit(e.Location,out c,out r)){focusColumn=c;focusRow=r;Focus();Activate(c,r);}}
    void Activate(int c,int r){if(OpenTask!=null&&c>=0&&c<5&&r>=0&&r<columns[c].Count)OpenTask(columns[c][r].Task);}
    protected override bool IsInputKey(Keys keyData){return new[]{Keys.Left,Keys.Right,Keys.Up,Keys.Down,Keys.Enter,Keys.Home,Keys.End,Keys.PageUp,Keys.PageDown}.Contains(keyData&Keys.KeyCode)||base.IsInputKey(keyData);}
    protected override void OnKeyDown(KeyEventArgs e){base.OnKeyDown(e);if(e.KeyCode==Keys.Enter){Activate(focusColumn,focusRow);e.Handled=true;return;}if(e.KeyCode==Keys.PageDown||e.KeyCode==Keys.PageUp){SetOffset(offsetX,offsetY+(e.KeyCode==Keys.PageDown?1:-1)*Math.Max(100,Canvas.Height-Header));e.Handled=true;return;}if(e.KeyCode==Keys.Left)focusColumn=Math.Max(0,focusColumn-1);else if(e.KeyCode==Keys.Right)focusColumn=Math.Min(4,focusColumn+1);else if(e.KeyCode==Keys.Up)focusRow--;else if(e.KeyCode==Keys.Down)focusRow++;else if(e.KeyCode==Keys.Home)focusRow=0;else if(e.KeyCode==Keys.End)focusRow=columns[focusColumn].Count-1;else return;focusRow=Math.Max(0,Math.Min(focusRow,columns[focusColumn].Count-1));var b=CardBounds(focusColumn,focusRow);int x=offsetX,y=offsetY;if(b.Left<0)x=focusColumn*ColumnWidth;else if(b.Right>Canvas.Width)x=focusColumn*ColumnWidth+ColumnWidth-Canvas.Width;if(b.Top<Header)y=focusRow*Step;else if(b.Bottom>Canvas.Height)y=Header+focusRow*Step+CardHeight-Canvas.Height+Px(8);SetOffset(x,y);Invalidate(Canvas);e.Handled=true;}
    protected override void OnGotFocus(EventArgs e){base.OnGotFocus(e);Invalidate(Canvas);}protected override void OnLostFocus(EventArgs e){base.OnLostFocus(e);Invalidate(Canvas);}
    protected override AccessibleObject CreateAccessibilityInstance(){return new BoardAccessibility(this);}
    sealed class BoardAccessibility:ControlAccessibleObject{readonly NativeTaskBoard board;internal BoardAccessibility(NativeTaskBoard b):base(b){board=b;}public override int GetChildCount(){return board.columns.Sum(c=>c.Count);}public override AccessibleObject GetChild(int index){if(index<0)return null;for(int c=0;c<5;c++){if(index<board.columns[c].Count)return new CardAccessibility(board,c,index);index-=board.columns[c].Count;}return null;}}
    sealed class CardAccessibility:AccessibleObject{readonly NativeTaskBoard board;readonly int column,row;internal CardAccessibility(NativeTaskBoard b,int c,int r){board=b;column=c;row=r;}public override string Name{get{var c=board.columns[column][row];return c.Code+" "+c.Title+" "+N.State(board.states[column])+" "+c.Owner;}set{}}public override AccessibleRole Role{get{return AccessibleRole.ListItem;}}public override string DefaultAction{get{return "查看任务";}}public override Rectangle Bounds{get{return board.RectangleToScreen(Rectangle.Intersect(board.Canvas,board.CardBounds(column,row)));}}public override AccessibleObject Parent{get{return board.AccessibilityObject;}}public override void DoDefaultAction(){board.Activate(column,row);}}
}

