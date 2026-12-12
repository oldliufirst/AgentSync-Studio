using System;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;

static class NativeLayout {
    internal static void Clamp(Form form) { var area = Screen.FromControl(form).WorkingArea; form.MinimumSize = new Size(Math.Min(form.MinimumSize.Width, area.Width - 24), Math.Min(form.MinimumSize.Height, area.Height - 24)); form.Size = new Size(Math.Min(form.Width, area.Width - 24), Math.Min(form.Height, area.Height - 24)); }
    internal static void Fit(Control root, int width) {
        width = Math.Max(100, width); root.SuspendLayout(); try {
            root.Width = width; var flow = root as FlowLayoutPanel; if (flow != null) flow.MaximumSize = new Size(width, 0);
            var fold = root as NativeDisclosure; if (fold != null) { fold.SetWidth(width); Fit(fold.Body, width - 20); return; }
            bool horizontal = flow != null && flow.FlowDirection == FlowDirection.LeftToRight;
            foreach (Control child in root.Controls) {
                int available = Math.Max(90, width - root.Padding.Horizontal - child.Margin.Horizontal); if (horizontal && !(child is Label)) available = Math.Min(available, Math.Max(90, child.Width));
                if (horizontal && child is FlowLayoutPanel && width < 720 && N.S(child.Tag) != "field-group") available = Math.Max(90, width - root.Padding.Horizontal - child.Margin.Horizontal);
                var label = child as Label; if (label != null) { label.MaximumSize = new Size(available, 0); if (!label.AutoSize) label.Width = available; continue; }
                if (child is Button || child is CheckBox || child is RadioButton) { if (child.Width > available) child.Width = available; if (child is CheckBox || child is RadioButton) { child.AutoSize = true; child.MaximumSize = new Size(available, 0); } continue; }
                var tabs = child as TabControl; if (tabs != null) { tabs.Width = available; var window = root.FindForm(); if (window != null) tabs.Height = Math.Max(240, window.ClientSize.Height - 230); foreach (TabPage tab in tabs.TabPages) foreach (Control body in tab.Controls) Fit(body, Math.Max(100, tabs.Width - 60)); continue; }
                if (child is FlowLayoutPanel || child is Surface || child is NativeDisclosure) Fit(child, available);
                else { child.Width = available; var text = child as NativeText; if (text != null && root.FindForm() != null) text.Height = Math.Max(160, Math.Min(500, root.FindForm().ClientSize.Height - 220)); }
            }
        } finally { root.ResumeLayout(true); if (root.AutoSize) root.Height = root.GetPreferredSize(new Size(width, 0)).Height; }
    }
    internal static void Reflow(Control root) { for (Control item = root; item != null; item = item.Parent) { item.PerformLayout(); if (item.AutoSize && (item is FlowLayoutPanel || item is Surface)) item.Height = item.GetPreferredSize(new Size(item.Width, 0)).Height; } }
    internal static NativeDisclosure Text(FlowLayoutPanel parent, string title, string text, int width, bool expanded = false) { var fold = new NativeDisclosure(title, width, expanded); fold.Body.Controls.Add(Theme.Text(text, 10, false, Theme.Ink, Math.Max(100, width - 28))); parent.Controls.Add(fold); return fold; }
}

sealed class NativeDisclosure : BufferedFlowPanel {
    readonly RoundButton header; internal readonly FlowLayoutPanel Body = Theme.Column(); internal bool Expanded { get { return expanded; } set { expanded = value; Body.Visible = value; header.Text = (value ? "▼  " : "▶  ") + title; NativeLayout.Reflow(this); } } readonly string title; bool expanded;
    internal NativeDisclosure(string title, int width, bool expanded = false) { this.title = title; this.expanded = expanded; AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; FlowDirection = FlowDirection.TopDown; WrapContents = false; Margin = new Padding(0, 0, 0, 12); header = Theme.Button((expanded ? "▼  " : "▶  ") + title, () => Expanded = !Expanded); header.Height = 42; header.Margin = new Padding(0); header.TextAlign = ContentAlignment.MiddleLeft; header.AccessibleName = title; Body.Padding = new Padding(10); Body.Margin = Padding.Empty; Body.Visible = expanded; Controls.Add(header); Controls.Add(Body); SetWidth(width); }
    internal void SetWidth(int width) { Width = width; MinimumSize = new Size(width, 0); MaximumSize = new Size(width, 0); header.Width = width; Body.Width = Math.Max(100, width - 20); }
}

sealed partial class NativeStudioForm {
    Size shellSize;
    void LayoutShell() {
        if (shellSize == ClientSize && sidebar.Width > 0) return; shellSize = ClientSize; SuspendLayout();
        sidebar.Width = ClientSize.Width < 1150 ? 190 : 236; main.PerformLayout(); bool narrow = main.ClientSize.Width < 960;
        top.SuspendLayout(); top.Height = narrow ? 104 : 76; breadcrumb.Dock = narrow ? DockStyle.Top : DockStyle.Left; breadcrumb.Height = 38; breadcrumb.Width = narrow ? main.ClientSize.Width : 300; breadcrumb.Padding = new Padding(narrow ? 18 : 36, narrow ? 12 : 25, 0, 0);
        topActions.Dock = narrow ? DockStyle.Fill : DockStyle.Right; topActions.Width = 540; topActions.Padding = narrow ? new Padding(18, 4, 12, 0) : new Padding(8, 18, 20, 0); top.ResumeLayout(true);
        foreach (var button in menu.Controls.OfType<RoundButton>()) { button.Width = sidebar.Width - 64 - button.Margin.Left; button.Height = sidebar.Width < 210 ? 46 : 38; }
        ResumeLayout(true); main.PerformLayout(); pageHost.PerformLayout();
    }
}



