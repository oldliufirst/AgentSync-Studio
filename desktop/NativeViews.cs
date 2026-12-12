using System;
using System.Linq;
using System.Drawing;
using System.Collections.Generic;
using System.Windows.Forms;

sealed partial class NativeStudioForm {
    sealed class PageView {
        internal string Key; internal int Revision, Width, Height; internal long Used; internal BufferedPanel Root; internal FlowLayoutPanel Content;
    }
    readonly Dictionary<string, PageView> views = new Dictionary<string, PageView>();
    readonly Dictionary<string, ViewPosition> positions = new Dictionary<string, ViewPosition>();
    PageView activeView; int viewRevision, viewBuildCount; long viewUse; string menuStructure, headerStructure;
    static IEnumerable<Control> Descendants(Control root) { yield return root; foreach (Control child in root.Controls) foreach (Control item in Descendants(child)) yield return item; }
    sealed class ViewPosition {
        sealed class GridPosition { internal string Selected; internal int Row, Column, Top, Horizontal; }
        readonly List<Point> boards = new List<Point>(); readonly List<Point> scrolls = new List<Point>(); readonly List<GridPosition> grids = new List<GridPosition>();
        internal ViewPosition(Control root) { foreach (Control control in Descendants(root)) {
            var board = control as NativeTaskBoard; if (board != null) boards.Add(board.ScrollOffset); var scroll = control as ScrollableControl; if (scroll != null && scroll.AutoScroll) scrolls.Add(new Point(-scroll.AutoScrollPosition.X, -scroll.AutoScrollPosition.Y));
            var grid = control as DataGridView; if (grid != null) grids.Add(new GridPosition { Selected = grid.CurrentRow == null ? "" : N.S(grid.CurrentRow.Tag, "id"), Row = grid.CurrentCell == null ? 0 : grid.CurrentCell.RowIndex, Column = grid.CurrentCell == null ? 0 : grid.CurrentCell.ColumnIndex, Top = grid.FirstDisplayedScrollingRowIndex, Horizontal = grid.HorizontalScrollingOffset });
        } }
        internal void Restore(Control root) { int scrollIndex = 0, gridIndex = 0; foreach (Control control in Descendants(root)) {
            var grid = control as DataGridView; if (grid != null && gridIndex < grids.Count) { var saved = grids[gridIndex++]; if (grid.Rows.Count > 0 && grid.Columns.Count > 0) { var selected = saved.Selected.Length == 0 ? null : grid.Rows.Cast<DataGridViewRow>().FirstOrDefault(candidate => N.S(candidate.Tag, "id") == saved.Selected); int row = selected == null ? Math.Min(saved.Row, grid.Rows.Count - 1) : selected.Index; grid.CurrentCell = grid.Rows[Math.Max(0, row)].Cells[Math.Min(saved.Column, grid.Columns.Count - 1)]; if (saved.Top >= 0) grid.FirstDisplayedScrollingRowIndex = Math.Min(saved.Top, grid.Rows.Count - 1); grid.HorizontalScrollingOffset = saved.Horizontal; } }
        }
        int boardIndex = 0; foreach (var board in Descendants(root).OfType<NativeTaskBoard>()) if (boardIndex < boards.Count) board.ScrollOffset = boards[boardIndex++]; foreach (var scroll in Descendants(root).OfType<ScrollableControl>().Where(control => control.AutoScroll)) if (scrollIndex < scrolls.Count) scroll.AutoScrollPosition = scrolls[scrollIndex++]; }
    }
    void DisposeView(PageView view) { if (onboarding.Parent == view.Root) view.Root.Controls.Remove(onboarding); pageHost.Controls.Remove(view.Root); view.Root.Dispose(); }
    void ResetViews() { foreach (var view in views.Values.ToArray()) DisposeView(view); views.Clear(); positions.Clear(); activeView = null; menuStructure = null; headerStructure = null; }
    void UpdateMenuSelection() { foreach (var button in menu.Controls.OfType<RoundButton>()) { bool selected = N.S(button.Tag) == page; if (button.Selected != selected) { button.Selected = selected; button.Invalidate(); } } }
    string MenuStructure() { bool projectMenu = new[] { "dashboard", "tasks", "team", "agents", "discussions", "materials", "tools", "settings", "members", "roles", "permissions", "integrations", "rules", "workflow", "archive", "project-recycle" }.Contains(page); return backOffice + "|" + (projectMenu ? N.S(Project, "id") + "|" + N.S(Project, "name") + "|" + Admin : ""); }
    void UpdateHeader() {
        string key = UserId + "|" + backOffice + "|" + GlobalAdmin; if (headerStructure != key) { headerStructure = key; topActions.SuspendLayout(); ClearContainer(topActions);
            topActions.Controls.Add(Theme.Button("刷新", () => { var ignored = Safe(async () => { await Refresh(); Render(); }); })); topActions.Controls.Add(Theme.Button("一键项目接入", () => ShowPage("onboarding"), true)); topActions.ResumeLayout(true);
        }
        breadcrumb.Text = (backOffice ? "管理后台" : "项目工作台") + "  ›  " + PageName(page);
    }
    void RenderView() {
        if (N.Get(state, "user") == null) { ShowLogin(); return; }
        LayoutShell(); int width = Math.Max(280, main.ClientSize.Width - (main.ClientSize.Width < 800 ? 56 : 96)); string key = backOffice + "|" + (projectId ?? "") + "|" + page + (page == "tasks" ? "|" + taskFilter + "|" + taskSearch : ""); PageView next;
        bool exists = views.TryGetValue(key, out next), valid = exists && next.Revision == viewRevision && next.Width == width && next.Height == pageHost.ClientSize.Height;
        if (valid && next == activeView) return;
        if (activeView != null) positions[activeView.Key] = new ViewPosition(activeView.Root);
        BuildMenu(); UpdateHeader();
        if (!valid) {
            var root = new BufferedPanel { Name = "page-scroll", Dock = DockStyle.Fill, AutoScroll = page != "onboarding", BackColor = Theme.Background, Visible = false, Padding = new Padding(page == "onboarding" ? 10 : 36, page == "onboarding" ? 10 : 30, 28, 24) };
            next = new PageView { Key = key, Revision = viewRevision, Width = width, Height = pageHost.ClientSize.Height, Root = root }; root.SuspendLayout(); pageHost.Controls.Add(root);
            try {
                if (page == "onboarding") { root.Controls.Add(onboarding); onboarding.Show(); }
                else { content = Theme.Column(); content.Width = width; content.Location = new Point(main.ClientSize.Width < 800 ? 18 : 36, 24); next.Content = content; content.SuspendLayout(); root.Controls.Add(content); try { RenderPage(); NativeLayout.Fit(content, width); } finally { content.ResumeLayout(true); } }
            } catch { root.Dispose(); throw; } finally { root.ResumeLayout(true); }
            if (page == "tasks") { var board = Descendants(next.Root).OfType<NativeTaskBoard>().Single(); board.Height = Math.Max(120, next.Root.ClientSize.Height - next.Content.Top - board.Top - 32); NativeLayout.Reflow(next.Content); } viewBuildCount++; if (exists) { DisposeView(views[key]); } views[key] = next;
        }
        pageHost.SuspendLayout(); try { if (page == "onboarding" && onboarding.Parent != next.Root) next.Root.Controls.Add(onboarding); next.Root.Visible = true; next.Root.BringToFront(); if (activeView != null && activeView != next && !activeView.Root.IsDisposed) activeView.Root.Visible = false; activeView = next; content = next.Content; next.Used = ++viewUse; ViewPosition saved; if (!valid && positions.TryGetValue(key, out saved)) saved.Restore(next.Root); } finally { pageHost.ResumeLayout(true); }
        while (views.Count > 6) { var oldest = views.Values.Where(view => view != activeView).OrderBy(view => view.Used).First(); positions[oldest.Key] = new ViewPosition(oldest.Root); views.Remove(oldest.Key); DisposeView(oldest); }
        while (positions.Count > 32) positions.Remove(positions.Keys.First(item => item != key));
        if (page == "onboarding") { onboarding.Show(); var ignored = BindOnboarding(); }
    }
}




