using System;
using System.Linq;
using System.Drawing;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Runtime.InteropServices;

sealed partial class NativeStudioForm {
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr handle, uint message, IntPtr parameter, IntPtr position);
    async Task<Dictionary<string, object>> CheckResponsiveness() {
        backOffice = false; var project = Project; var seed = N.Rows(project, "tasks").First(); var tasks = new List<Dictionary<string, object>>(); var states = new[] { "todo", "active", "blocked", "review", "done" };
        for (int index = 0; index < 1000; index++) { var task = new Dictionary<string, object>(seed); task["id"] = "performance-" + index; task["number"] = index + 1; task["title"] = "界面性能验证任务 " + (index + 1); task["description"] = "内存模拟数据：滚动时只绘制可见任务卡片，保留原生界面布局。"; task["status"] = states[index % states.Length]; tasks.Add(task); }
        project["tasks"] = tasks; viewRevision++; ShowPage("tasks"); Application.DoEvents(); var board = Descendants(activeView.Root).OfType<NativeTaskBoard>().Single(); int taskBoardChildControls = board.Controls.Count; var retained = activeView; var header = topActions.Controls[0];
        if (board.Controls.Count != 2 || board.AccessibilityObject.GetChildCount() != 1000) throw new Exception("任务看板未按单个原生视口承载任务");
        board.ScrollOffset = new Point(0, 4000); Point scroll = board.ScrollOffset; if (scroll.Y <= 0) throw new Exception("任务看板没有建立滚动范围");
        int builds = viewBuildCount; var selectedButton = menu.Controls.OfType<RoundButton>().Single(button => N.S(button.Tag) == "tasks"); var timer = Stopwatch.StartNew(); for (int index = 0; index < 50; index++) selectedButton.PerformClick(); timer.Stop(); double samePageMs = timer.Elapsed.TotalMilliseconds / 50;
        int samePageRebuilds = viewBuildCount - builds; if (samePageRebuilds != 0 || activeView != retained || board.ScrollOffset != scroll || topActions.Controls[0] != header || selectedButton.IsDisposed) throw new Exception("重复点击重建了界面或重置滚动位置");
        var toolsButton = menu.Controls.OfType<RoundButton>().Single(button => N.S(button.Tag) == "tools"); toolsButton.PerformClick(); selectedButton.PerformClick(); builds = viewBuildCount; timer.Restart(); for (int index = 0; index < 20; index++) { toolsButton.PerformClick(); selectedButton.PerformClick(); } timer.Stop(); double navigationMs = timer.Elapsed.TotalMilliseconds / 40;
        int navigationRebuilds = viewBuildCount - builds; if (navigationRebuilds != 0 || activeView != retained || board.ScrollOffset != scroll) throw new Exception("返回已打开面板时丢失了缓存或滚动位置");
        Point wheelPoint = board.PointToScreen(new Point(board.Width / 2, board.Height / 2)); int packedPoint = (wheelPoint.X & 65535) | ((wheelPoint.Y & 65535) << 16); for (int index = 0; index < 20; index++) { SendMessage(board.Handle, 0x020A, new IntPtr(-120 << 16), new IntPtr(packedPoint)); Application.DoEvents(); board.Update(); } if (board.ScrollOffset.Y <= scroll.Y || activeView != retained) throw new Exception("原生滚轮没有滚动当前面板，或触发了页面重建");
        var frames = new List<double>(); int painted = 0; using (var bitmap = new Bitmap(board.Width, board.Height)) { for (int index = 0; index < 36; index++) { board.ScrollOffset = new Point(0, index * 1023); timer.Restart(); board.DrawToBitmap(bitmap, new Rectangle(Point.Empty, board.Size)); timer.Stop(); if (index > 1) frames.Add(timer.Elapsed.TotalMilliseconds); painted = Math.Max(painted, board.PaintedCards); } }
        frames.Sort(); double p95 = frames[(int)Math.Ceiling(frames.Count * 0.95) - 1]; if (painted > 30 || frames.Last() > 1000) throw new Exception("滚动绘制超出可见区域或界面长时间阻塞");
        Dictionary<string, object> activated = null; Action<Dictionary<string, object>> record = task => activated = task; board.OpenTask -= OpenTask; board.OpenTask += record; board.AccessibilityObject.GetChild(42).DoDefaultAction(); board.OpenTask -= record; board.OpenTask += OpenTask; if (activated == null || !N.S(activated, "id").StartsWith("performance-")) throw new Exception("任务卡片无法打开对应任务");
        board.ScrollOffset = new Point(0, 4000); scroll = board.ScrollOffset; viewRevision++; Render(); board = Descendants(activeView.Root).OfType<NativeTaskBoard>().Single(); if (board.ScrollOffset != scroll) throw new Exception("数据更新后看板滚动位置丢失");
        foreach (string destination in new[] { "dashboard", "team", "materials", "tools", "discussions", "settings", "agents", "guide" }) ShowPage(destination); if (views.Count > 6) throw new Exception("面板缓存未限制资源数量"); ShowPage("tasks"); board = Descendants(activeView.Root).OfType<NativeTaskBoard>().Single(); if (board.ScrollOffset != scroll) throw new Exception("面板回收后返回丢失滚动位置");
        backOffice = true; ShowPage("accounts"); var grid = Descendants(activeView.Root).OfType<DataGridView>().First(); if (grid.Rows.Count < 2) throw new Exception("账号夹具不足"); grid.CurrentCell = grid.Rows[1].Cells[0]; string selected = N.S(grid.CurrentRow.Tag, "id"); var oldHeader = topActions.Controls[0]; await Refresh(); Render(); grid = Descendants(activeView.Root).OfType<DataGridView>().First(); bool selection = N.S(grid.CurrentRow.Tag, "id") == selected; if (!selection || topActions.Controls[0] != oldHeader) throw new Exception("数据更新重置了表格选择或重建了顶部栏");
        backOffice = false; string originalProject = projectId; var projectIds = Projects.Take(2).Select(item => N.S(item, "id")).ToArray(); if (projectIds.Length != 2) throw new Exception("接入复用夹具不足"); foreach (string id in new[] { projectIds[0], projectIds[1], projectIds[0] }) { projectId = id; ShowPage("onboarding"); await BindOnboarding(); if (onboarding.Parent != activeView.Root || !Descendants(onboarding).OfType<ComboBox>().First().Text.Contains(N.S(Project, "name"))) throw new Exception("项目切换后接入面板为空或绑定项目不一致"); }
        projectId = originalProject; ShowPage("tasks"); Descendants(activeView.Root).OfType<NativeTaskBoard>().Single().ScrollOffset = Point.Empty; var result = N.D("tasks", 1000, "samePageRebuilds", samePageRebuilds, "cachedNavigationRebuilds", navigationRebuilds, "samePageMilliseconds", samePageMs, "cachedNavigationMilliseconds", navigationMs, "scrollPreserved", true, "nativeMouseWheelPassed", true, "dataUpdateScrollPreserved", true, "evictionScrollPreserved", true, "tableSelectionPreserved", selection, "onboardingProjectSwitchPreserved", true, "taskBoardChildControls", taskBoardChildControls, "paintedCardsMaximum", painted, "offscreenFrameP95Milliseconds", p95, "offscreenFrameMaximumMilliseconds", frames.Last());
        FilePerformanceReport(result); return result;
    }
    void FilePerformanceReport(Dictionary<string, object> result) { System.IO.File.WriteAllText(System.IO.Path.Combine(home, "native-performance.json"), Program.Json.Serialize(result)); }
}



