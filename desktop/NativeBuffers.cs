using System;
using System.Drawing;
using System.Windows.Forms;

class BufferedPanel : Panel {
    internal BufferedPanel() { DoubleBuffered = true; SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); }
}
class BufferedFlowPanel : FlowLayoutPanel {
    internal BufferedFlowPanel() { DoubleBuffered = true; SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); }
    protected override void OnParentChanged(EventArgs e) { base.OnParentChanged(e); BackColor = Theme.Behind(Parent); }
    protected override void OnParentBackColorChanged(EventArgs e) { base.OnParentBackColorChanged(e); BackColor = Theme.Behind(Parent); }
}
sealed class BufferedGrid : DataGridView { internal BufferedGrid() { DoubleBuffered = true; } }
sealed class NativeLabel : Label {
    protected override void OnParentChanged(EventArgs e) { base.OnParentChanged(e); BackColor = Theme.Behind(Parent); }
    protected override void OnParentBackColorChanged(EventArgs e) { base.OnParentBackColorChanged(e); BackColor = Theme.Behind(Parent); }
}

