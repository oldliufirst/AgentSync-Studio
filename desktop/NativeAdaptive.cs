using System;
using System.Linq;
using System.Drawing;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class NativeStudioForm {
    void CheckBounds(Control root, string context) {
        foreach (Control control in Descendants(root)) { var parent = control.Parent as FlowLayoutPanel; if (parent == null || !control.Visible || control is ScrollBar) continue; if (control.Right > parent.ClientSize.Width + 4) throw new Exception(context + " 横向溢出：" + control.GetType().Name + " / " + control.Text.Substring(0, Math.Min(25, control.Text.Length)) + " / " + control.Right + ">" + parent.ClientSize.Width); }
    }
    async Task<Dictionary<string, object>> CheckAdaptive() {
        Size original = Size; int checkedPages = 0; var sizes = new[] { new Size(900, 640), new Size(1130, 780), new Size(1440, 980) };
        foreach (var size in sizes) { Size = size; PerformLayout();
            foreach (string key in new[] { "admin", "accounts", "recycle", "overview", "dashboard", "tasks", "all-tasks", "team", "materials", "tools", "discussions", "settings", "roles", "permissions", "integrations", "rules", "workflow", "archive", "project-recycle", "agents", "account", "guide", "onboarding" }) {
                backOffice = new[] { "admin", "accounts", "recycle" }.Contains(key); page = key; Render(); if (key == "onboarding") await BindOnboarding(); PerformLayout(); Application.DoEvents(); CheckBounds(activeView.Root, key + " " + size.Width); checkedPages++; if (size.Width == 900 && new[] { "tasks", "onboarding", "workflow" }.Contains(key)) CaptureNative(this, "adaptive-900-" + key);
            }
        }
        backOffice = false; var task = N.Rows(Project, "tasks").First(); using (var window = BuildTaskWindow(task)) { window.ShowInTaskbar = false; window.StartPosition = FormStartPosition.Manual; window.Location = new Point(-20000, -20000); window.Show(this); window.Size = new Size(620, 520); var tabs = Descendants(window).OfType<TabControl>().Single(); foreach (TabPage tab in tabs.TabPages) { tabs.SelectedTab = tab; NativeLayout.Fit(window.Body, Math.Max(200, window.ClientSize.Width - 80)); Application.DoEvents(); CheckBounds(window.Body, "任务详情 " + tab.Text); } tabs.SelectedIndex = 0; Application.DoEvents(); CaptureNative(window, "adaptive-task-detail"); window.Close(); }
        using (var editor = new NativeEditor("自适应与折叠验证", "长内容在窄窗口内换行，表单和折叠内容随窗口调整。", new[] { new Field("title", "任务标题", "测试"), new Field("description", "说明", "可伸缩的原生表单", "area"), new Field("paths", "固定目录", "src", "lines") { Group = "高级选项" } })) { editor.ShowInTaskbar = false; editor.StartPosition = FormStartPosition.Manual; editor.Location = new Point(-20000, -20000); editor.Show(this); editor.Size = new Size(560, 480); Application.DoEvents(); var fold = Descendants(editor).OfType<NativeDisclosure>().Single(); int closed = fold.Height; fold.Expanded = true; Application.DoEvents(); int opened = fold.Height; CheckBounds(editor, "折叠表单"); if (opened <= closed) throw new Exception("折叠区没有展开"); fold.Expanded = false; Application.DoEvents(); if (fold.Height >= opened) throw new Exception("折叠区没有收起"); editor.Height = 620; Application.DoEvents(); CaptureNative(editor, "adaptive-editor"); editor.Close(); }
        using (var window = new DesktopSettingsForm(worker, () => {}, 0)) { window.ShowInTaskbar = false; window.StartPosition = FormStartPosition.Manual; window.Location = new Point(-20000, -20000); window.Show(this); window.Size = new Size(620, 480); for (int i = 0; i < 100 && !window.Ready; i++) await Task.Delay(50); Application.DoEvents(); CheckBounds(window, "本机设置"); CaptureNative(window, "adaptive-local-settings"); window.Close(); }
        Size = original; shellSize = Size.Empty; page = "tasks"; Render(); return N.D("checkedPages", checkedPages, "sizes", sizes.Select(size => size.Width + "x" + size.Height).ToArray(), "details", true, "editor", true, "collapse", true, "localSettings", true);
    }
}

