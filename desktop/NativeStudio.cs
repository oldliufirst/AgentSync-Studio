using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class NativeStudioForm : Form {
    readonly string home; readonly MainForm onboarding; readonly Worker worker;
    readonly Panel sidebar = new BufferedPanel(), main = new BufferedPanel(), top = new BufferedPanel(), pageHost = new BufferedPanel();
    readonly FlowLayoutPanel menu = new BufferedFlowPanel(); readonly Label status = new Label(), breadcrumb = new Label(); readonly FlowLayoutPanel topActions = Theme.Row();
    Dictionary<string, object> state = N.D(); string origin = BuildInfo.Server, page = "overview", projectId, taskFilter = "all", taskSearch = ""; bool backOffice, busy;
    FlowLayoutPanel content;
    readonly Timer resizeTimer = new Timer { Interval = 180 };
    Dictionary<string, object> User { get { return N.Obj(N.Get(state, "user")); } }
    string UserId { get { return N.S(User, "id"); } }
    bool GlobalAdmin { get { return N.S(User, "accountType") == "admin"; } }
    Dictionary<string, object> Project { get { return N.Rows(state, "projects").FirstOrDefault(item => N.S(item, "id") == projectId) ?? Projects.FirstOrDefault() ?? N.D(); } }
    bool Admin { get { return N.B(Project, "admin"); } }
    List<Dictionary<string, object>> Projects { get { return N.Rows(state, "projects").Where(item => backOffice || N.Rows(item, "members").Any(member => N.S(member, "userId") == UserId)).ToList(); } }
    internal NativeStudioForm(string home) {
        this.home = home; Icon = Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location); Text = "AgentSync Studio · " + BuildInfo.Version + " · 原生 Windows"; Font = Theme.Font(); BackColor = Theme.Background; Size = new Size(1440, 980); MinimumSize = new Size(760, 560); StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi;
        onboarding = new MainForm(home, true) { MinimumSize = Size.Empty, TopLevel = false, FormBorderStyle = FormBorderStyle.None, Dock = DockStyle.Fill }; worker = onboarding.NativeWorker; Theme.Apply(onboarding);
        onboarding.Connected += async delegate { try { await Refresh(); } catch (Exception error) { Notice(error.Message); } };
        worker.Progress += message => { if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(() => status.Text = message)); };
        onboarding.DownloadRequested += async delegate { await Safe(async () => { var version = await worker.Call("maintenance", null); if (!N.B(version, "updateAvailable")) { Notice("当前没有较新的桌面安装包。"); return; } await Download("/client/desktop-download", "AgentSyncSetup-" + N.S(version, "serverVersion") + "-win-x64.exe"); }); };
        Shown += delegate { NativeLayout.Clamp(this); ShowLogin(); };
        SizeChanged += delegate { if (N.Get(state, "user") != null && WindowState != FormWindowState.Minimized) { resizeTimer.Stop(); resizeTimer.Start(); } };
        resizeTimer.Tick += delegate { resizeTimer.Stop(); if (N.Get(state, "user") != null) Render(); };
        ResizeEnd += delegate { resizeTimer.Stop(); if (N.Get(state, "user") != null) Render(); };
        FormClosed += delegate { resizeTimer.Dispose(); onboarding.Close(); onboarding.Dispose(); };
    }
    async Task Safe(Func<Task> action) { if (busy) return; busy = true; UseWaitCursor = true; try { await action(); } catch (Exception error) { status.Text = error.Message; MessageBox.Show(this, error.Message, "操作未完成", MessageBoxButtons.OK, MessageBoxIcon.Information); } finally { busy = false; UseWaitCursor = false; } }
    Task<Dictionary<string, object>> Api(string path, string method = "GET", object input = null) { return worker.Call("api", new { path = "/api" + path, method = method, input = input }); }
    string Base { get { return "/projects/" + N.S(Project, "id"); } }
    new async Task Refresh() { state = await worker.Call("state", null); viewRevision++; if (!N.Rows(state, "projects").Any(item => N.S(item, "id") == projectId)) projectId = Projects.Select(item => N.S(item, "id")).FirstOrDefault(); }
    string Person(string id) { var item = N.Rows(state, "users").FirstOrDefault(user => N.S(user, "id") == id); return item == null ? String.IsNullOrEmpty(id) ? "未分配" : N.S(state, "historicalPeople." + id + ".name").Length > 0 ? N.S(state, "historicalPeople." + id + ".name") : id : N.S(item, "name"); }
    List<Choice> People(Dictionary<string, object> project, bool empty = false) { var result = N.Rows(project, "members").Select(member => new Choice(N.S(member, "userId"), Person(N.S(member, "userId")))).ToList(); if (empty) result.Insert(0, new Choice("", "暂不分配")); return result; }
    List<Choice> Repositories(Dictionary<string, object> project, bool empty = true) { var result = N.Rows(project, "repositories").Select(item => new Choice(N.S(item, "id"), N.S(item, "name") + " · " + N.S(item, "vcs").ToUpperInvariant())).ToList(); if (empty) result.Insert(0, new Choice("", "暂不连接版本库")); return result; }
    List<Choice> Roles(Dictionary<string, object> project) { return N.Rows(project, "roleTypes").Select(item => new Choice(N.S(item, "id"), N.S(item, "name"))).ToList(); }
    static List<Choice> Choices(params string[] values) { var result = new List<Choice>(); for (int i = 0; i < values.Length; i += 2) result.Add(new Choice(values[i], values[i + 1])); return result; }
    void Notice(string message) { status.Text = message; }
    void ClearContainer(Control container, Control preserve = null) { foreach (Control child in container.Controls.Cast<Control>().ToArray()) { container.Controls.Remove(child); if (child != preserve) child.Dispose(); } }
    void ResetRoot() { foreach (Control child in Controls.Cast<Control>().ToArray()) { Controls.Remove(child); if (child != main && child != sidebar) child.Dispose(); } }
    void ShowNativeWindow(NativeWindow window, string screenshot) { window.ShowDialog(this); }
    bool Confirm(string text) { return MessageBox.Show(this, text, "请确认", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes; }
    Dictionary<string, object> Edit(string title, string description, params Field[] fields) { return NativeEditor.Edit(this, title, description, fields); }
    async Task Change(string path, string method, object input = null) { await Api(path, method, input); await Refresh(); Render(); Notice("已保存，项目资料已更新。"); }
    async Task Remove(string path, string title, string detail = "记录移除后，已有提交与其他项目文件保留。") { if (Confirm("删除“" + title + "”？\n" + detail)) await Change(path, "DELETE", N.D()); }
    void ShowLogin() {
        ResetViews(); ResetRoot(); var panel = new BufferedPanel { Dock = DockStyle.Fill, BackColor = Theme.Background }; Controls.Add(panel); var card = Theme.Card(520); card.AutoSize = false; card.Size = new Size(520, 525); panel.Controls.Add(card);
        var column = Theme.Column(); column.Width = 460; card.Controls.Add(column); column.Controls.Add(Theme.Text("AgentSync Studio", 25, true)); column.Controls.Add(Theme.Text("多人、多 Agent 项目协作", 11, false, Theme.Muted));
        var server = new TextBox { Text = origin, Width = 460, Font = Theme.Font() }; var user = new TextBox { Width = 460, Font = Theme.Font() }; var password = new TextBox { Width = 460, Font = Theme.Font(), UseSystemPasswordChar = true };
        foreach (var entry in new[] { new { Label = "服务器地址", Input = server }, new { Label = "账号", Input = user }, new { Label = "密码", Input = password } }) { column.Controls.Add(Theme.Text(entry.Label, 10, true)); entry.Input.Margin = new Padding(0, 0, 0, 18); column.Controls.Add(entry.Input); }
        var login = Theme.Button("登录", () => { var ignored = Safe(async () => { origin = server.Text.Trim(); var result = await worker.Call("login", new { serverUrl = origin, username = user.Text.Trim(), password = password.Text }); password.Clear(); backOffice = N.S(result, "user.accountType") == "admin"; page = backOffice ? "admin" : "overview"; await Refresh(); BuildShell(); Render(); }); }, true); login.Width = 460; column.Controls.Add(login); AcceptButton = login;
        column.Controls.Add(Theme.Text("原生 Windows 客户端 · " + BuildInfo.Version, 9, false, Theme.Muted)); panel.Resize += delegate { card.Location = new Point(Math.Max(20, (panel.Width - card.Width) / 2), Math.Max(20, (panel.Height - card.Height) / 2)); }; card.Location = new Point((ClientSize.Width - card.Width) / 2, (ClientSize.Height - card.Height) / 2);
    }
    void BuildShell() {
        AcceptButton = null; shellSize = Size.Empty; ResetViews(); ResetRoot(); ClearContainer(sidebar, menu); main.Controls.Clear(); top.Controls.Clear(); ClearContainer(menu); ClearContainer(pageHost, onboarding);
        sidebar.Dock = DockStyle.Left; sidebar.Width = 236; sidebar.BackColor = Theme.Nav; main.Dock = DockStyle.Fill; main.BackColor = Theme.Background; Controls.Add(main); Controls.Add(sidebar);
        var brand = new Panel { Dock = DockStyle.Top, Height = 105, BackColor = Theme.Nav }; brand.Paint += delegate(object sender, PaintEventArgs e) { e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; using (var shape = Theme.Round(new Rectangle(26, 28, 35, 35), 10)) using (var brush = new SolidBrush(Theme.Blue)) e.Graphics.FillPath(brush, shape); TextRenderer.DrawText(e.Graphics, "A", Theme.Font(18, true), new Rectangle(26, 28, 35, 35), Color.White, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter); TextRenderer.DrawText(e.Graphics, "AgentSync", Theme.Font(13, true), new Point(72, 36), Color.White); if (brand.Width >= 224) TextRenderer.DrawText(e.Graphics, "Studio", Theme.Font(9), new Point(178, 40), Color.FromArgb(133, 149, 179)); };
        var footer = new Panel { Dock = DockStyle.Bottom, Height = 126, BackColor = Theme.Nav, Padding = new Padding(20) }; footer.Controls.Add(Theme.Text(Person(UserId) + "\n" + N.Account(N.S(User, "accountType")), 10, false, Color.FromArgb(191, 203, 226))); var logout = Theme.Button("退出登录", () => { var ignored = Safe(async () => { await worker.Call("logout", null); state = N.D(); ShowLogin(); }); }); logout.Width = 100; logout.Top = 64; logout.Left = 20; footer.Controls.Add(logout);
        menu.Dock = DockStyle.Fill; menu.FlowDirection = FlowDirection.TopDown; menu.WrapContents = false; menu.AutoScroll = true; menu.Padding = new Padding(16, 0, 10, 0); menu.BackColor = Theme.Nav; sidebar.Controls.Add(menu); sidebar.Controls.Add(footer); sidebar.Controls.Add(brand);
        top.Dock = DockStyle.Top; top.Height = 76; top.BackColor = Color.White; breadcrumb.Dock = DockStyle.Left; breadcrumb.Width = 500; breadcrumb.Padding = new Padding(36, 25, 0, 0); breadcrumb.Font = Theme.Font(10); breadcrumb.ForeColor = Theme.Muted;
        topActions.AutoSize = false; topActions.Dock = DockStyle.Right; topActions.Width = 540; topActions.Padding = new Padding(8, 18, 20, 0); top.Controls.Add(topActions); top.Controls.Add(breadcrumb);
        status.Dock = DockStyle.Bottom; status.Height = 28; status.Padding = new Padding(36, 5, 10, 0); status.Font = Theme.Font(9); status.ForeColor = Theme.Muted; status.BackColor = Theme.Background;
        pageHost.Dock = DockStyle.Fill; pageHost.AutoScroll = false; pageHost.BackColor = Theme.Background; pageHost.Padding = Padding.Empty; main.Controls.Add(pageHost); main.Controls.Add(status); main.Controls.Add(top); BuildMenu();
    }
    void MenuItem(string key, string text, string glyph = "document", int indent = 0) { var button = new RoundButton { Text = text, Tag = key, Glyph = glyph, Navigation = true, Selected = page == key, Width = sidebar.Width - 64 - (sidebar.Width < 210 ? Math.Min(indent, 6) : indent), Height = sidebar.Width < 210 ? 46 : 38, Indent = sidebar.Width < 210 ? 0 : indent > 0 ? 10 : 0, Margin = new Padding(sidebar.Width < 210 ? Math.Min(indent, 6) : indent, 0, 0, 5) }; button.Click += delegate { ShowPage(key); }; menu.Controls.Add(button); }
    void BuildMenu() {
        string structure = MenuStructure(); if (structure == menuStructure && menu.Controls.Count > 0) { UpdateMenuSelection(); return; } menuStructure = structure; menu.SuspendLayout();
        ClearContainer(menu); var label = Theme.Text(backOffice ? "管理后台" : "项目工作台", 9, false, Color.FromArgb(127, 146, 181)); label.Margin = new Padding(14, 15, 0, 18); menu.Controls.Add(label);
        if (backOffice) { MenuItem("admin", "项目管理", "folder"); MenuItem("accounts", "账号管理", "users"); MenuItem("recycle", "回收站", "folder"); }
        else { MenuItem("overview", "项目总览", "grid"); if (Project.Count > 0 && new[] { "dashboard", "tasks", "team", "agents", "discussions", "materials", "tools", "settings", "members", "roles", "permissions", "integrations", "rules", "workflow", "archive", "project-recycle" }.Contains(page)) { var title = Theme.Text(N.S(Project, "name"), 9.5F, false, Color.FromArgb(185, 204, 239), sidebar.Width - 70); title.Margin = new Padding(24, 13, 0, 14); menu.Controls.Add(title); foreach (var entry in new[] { "dashboard|项目概况|grid", "tasks|任务看板|document", "team|项目人员|users", "agents|Agent 接入|document", "discussions|人员交接|users", "materials|项目资料|folder", "tools|共用工具|document" }) { var parts = entry.Split('|'); MenuItem(parts[0], parts[1], parts[2], 14); } if (Admin) MenuItem("settings", "项目设置", "document", 14); } }
        MenuItem("all-tasks", "总任务"); MenuItem("onboarding", "本机接入与设置", "folder"); MenuItem("guide", "使用指南"); MenuItem("account", "账号设置"); menu.ResumeLayout(true);
    }
    void ShowPage(string value) { page = value; Render(); }
    void GoProject(string id, string destination = "dashboard") { projectId = id; backOffice = false; ShowPage(destination); }
    void Render() { RenderView(); }
    async Task BindOnboarding() { try { var projects = await worker.Call("projects", null); onboarding.BindAccount(origin, projects, projectId); } catch (Exception error) { Notice(error.Message); } }
    static string PageName(string key) { var names = N.D("admin", "项目管理", "accounts", "账号管理", "recycle", "回收站", "overview", "项目总览", "all-tasks", "总任务", "dashboard", "项目概况", "tasks", "任务看板", "team", "项目人员", "agents", "Agent 接入", "discussions", "人员交接", "materials", "项目资料", "tools", "共用工具", "settings", "项目设置", "permissions", "版本库授权", "members", "项目人员", "roles", "职责角色", "integrations", "版本库连接", "rules", "规范与文档", "workflow", "工作流", "archive", "文档保留", "project-recycle", "任务回收站", "guide", "使用指南", "account", "账号设置", "onboarding", "本机接入与设置"); return names.ContainsKey(key) ? N.S(names[key]) : key; }
    void Title(string title, string description, params Control[] actions) { content.Controls.Add(Theme.Text(title, 22, true)); if (description.Length > 0) content.Controls.Add(Theme.Text(description, 10, false, Theme.Muted, content.Width)); if (actions.Length > 0) { var row = Theme.Row(); row.Controls.AddRange(actions); content.Controls.Add(row); } }
    void Empty(string text) { var card = Theme.Card(content.Width - 20); card.Controls.Add(Theme.Text(text, 11, false, Theme.Muted, content.Width - 70)); content.Controls.Add(card); }
    Surface Section(string title, string text = "") { var card = Theme.Card(content.Width - 20); var column = Theme.Column(); column.Width = content.Width - 65; column.Controls.Add(Theme.Text(title, 14, true)); if (text.Length > 0) column.Controls.Add(Theme.Text(text, 10.5F, false, Theme.Ink, column.Width)); card.Controls.Add(column); content.Controls.Add(card); return card; }
    FlowLayoutPanel SectionBody(string title, string text = "") { return (FlowLayoutPanel)Section(title, text).Controls[0]; }
    DataGridView Table(string[] columns, IEnumerable<Dictionary<string, object>> rows, Func<Dictionary<string, object>, object[]> values, Action<Dictionary<string, object>> open = null, int height = 420) { var grid = Theme.Grid(columns); grid.Dock = DockStyle.None; grid.Width = content.Width - 24; grid.Height = height; foreach (var row in rows) { int index = grid.Rows.Add(values(row)); grid.Rows[index].Tag = row; } if (open != null) grid.CellDoubleClick += delegate(object sender, DataGridViewCellEventArgs e) { if (e.RowIndex >= 0) open((Dictionary<string, object>)grid.Rows[e.RowIndex].Tag); }; content.Controls.Add(grid); return grid; }
    static Dictionary<string, object> Selected(DataGridView table) { return table.CurrentRow == null ? null : table.CurrentRow.Tag as Dictionary<string, object>; }
    async Task UploadFiles(string path, string query = "name") { using (var picker = new OpenFileDialog { Multiselect = true, Title = "选择上传附件", Filter = "所有文件|*.*" }) if (picker.ShowDialog(this) == DialogResult.OK) foreach (string file in picker.FileNames) { Notice("正在上传 " + Path.GetFileName(file)); await worker.Call("upload", new { path = "/api" + path + (path.Contains("?") ? "&" : "?") + query + "=" + Uri.EscapeDataString(Path.GetFileName(file)), file = file }); } }
    async Task Download(string path, string name) { foreach (char character in Path.GetInvalidFileNameChars()) name = name.Replace(character, '_'); using (var picker = new SaveFileDialog { FileName = name, OverwritePrompt = true, Filter = "所有文件|*.*" }) if (picker.ShowDialog(this) == DialogResult.OK) { await worker.Call("download", new { path = "/api" + path, file = picker.FileName }); Notice("已保存：" + picker.FileName); } }
}









