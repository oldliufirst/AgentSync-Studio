using System;
using System.IO;
using System.Linq;
using System.IO.Compression;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Runtime.InteropServices;

static class Program {
    internal static JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
    internal static string Runtime;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool SetDllDirectory(string path);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
    internal static Icon AppIcon() { using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("AgentSync.ico")) return new Icon(stream, 64, 64); }
    [STAThread] static int Main(string[] args) {
        SetCurrentProcessExplicitAppUserModelID("AgentSync.Studio.Desktop");
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        try {
            return DesktopInstaller.Start(args);
        } catch (Exception error) {
            MessageBox.Show(error.Message, StudioLanguage.Text("AgentSync 启动失败","AgentSync Start Failed"), MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)] static void RunShell(string home) { Application.Run(new StudioForm(home)); }
    internal static string Quote(string value) { return "\"" + value.Replace("\"", "\\\"").TrimEnd('\\') + "\""; }
    internal static void NoLinks(string path) {
        for (var item = new DirectoryInfo(Path.GetFullPath(path)); item != null; item = item.Parent)
            if (item.Exists && (item.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException(StudioLanguage.Text("安装路径包含目录联接或符号链接，请使用普通文件夹。","The installation path contains a directory link or a symbol link, using the normal folder."));
    }
    static string Hash(Stream stream) { using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant(); }
    static bool Verify(string root) {
        string manifest = Path.Combine(root, "payload-manifest.json"); if (!File.Exists(manifest)) return false;
        using (var stream = File.OpenRead(manifest)) if (Hash(stream) != BuildInfo.ManifestHash) return false;
        var entries = Json.Deserialize<Dictionary<string, string>>(File.ReadAllText(manifest, Encoding.UTF8));
        foreach (var entry in entries) {
            string target = Target(root, entry.Key); NoLinks(target);
            if (!File.Exists(target)) return false;
            using (var stream = File.OpenRead(target)) if (Hash(stream) != entry.Value) return false;
        }
        return true;
    }
    internal static string Target(string root, string name) {
        if (name.Contains(":") || name.Contains("\\") || name.StartsWith("/") || name.Contains("../")) throw new IOException(StudioLanguage.Text("安装包路径无效。","The installation package path is invalid."));
        string target = Path.GetFullPath(Path.Combine(root, name.Replace('/', Path.DirectorySeparatorChar)));
        if (!target.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException(StudioLanguage.Text("安装包路径越界。","The installation package path crosses the border."));
        return target;
    }
    internal static string Install(string home, bool repair = false) {
        NoLinks(home); string root = Path.Combine(home, "runtime", BuildInfo.Version + "-" + BuildInfo.PayloadHash.Substring(0, 12));
        using (var mutex = new Mutex(false, "Local\\AgentSyncDesktopInstall-" + BuildInfo.PayloadHash.Substring(0, 12))) {
            if (!mutex.WaitOne(60000)) throw new IOException(StudioLanguage.Text("另一个安装进程正在运行，请稍后重试。","Another installation process is running, please try again later."));
            try {
                NoLinks(root);
                if (Directory.Exists(root)) { if (Verify(root)) return root; if (!repair) throw new IOException(StudioLanguage.Text("本机运行组件校验失败，请重新运行安装包修复：","The validation of the components of the operation failed, and please restart the installation package to fix:") + root); Directory.Move(root, root + ".damaged-" + Guid.NewGuid().ToString("N")); }
                string stage = root + ".stage-" + Guid.NewGuid().ToString("N"); NoLinks(stage); Directory.CreateDirectory(stage);
                using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.gz")) {
                    if (Hash(resource) != BuildInfo.PayloadHash) throw new IOException(StudioLanguage.Text("EXE 内置安装包校验失败。","EXE Internal installation package verification failed.")); resource.Position = 0;
                    using (var zip = new MemoryStream()) {
                        using (var gzip = new GZipStream(resource, CompressionMode.Decompress, true)) gzip.CopyTo(zip);
                        zip.Position = 0;
                        using (var archive = new ZipArchive(zip, ZipArchiveMode.Read)) foreach (var entry in archive.Entries) {
                            string target = Target(stage, entry.FullName); NoLinks(target); Directory.CreateDirectory(Path.GetDirectoryName(target));
                            using (var input = entry.Open()) using (var output = new FileStream(target, FileMode.CreateNew)) input.CopyTo(output);
                        }
                    }
                }
                if (!Verify(stage)) throw new IOException(StudioLanguage.Text("安装文件完整性校验失败，已有版本未修改。","Installing the file integrity check failed and the version was not modified."));
                Directory.Move(stage, root); return root;
            } finally { mutex.ReleaseMutex(); }
        }
    }
    internal static void Shortcut(string executable) {
        try {
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic link = shell.CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs", "AgentSync Studio.lnk"));
            link.TargetPath = executable; link.WorkingDirectory = Path.GetDirectoryName(executable); link.IconLocation = executable + ",0"; link.Description = StudioLanguage.Text("AgentSync Studio 协作工作台、管理后台与 MCP 项目接入","AgentSync Studio Collaborative workstations, management backstages and MCP project access"); link.Save();
        } catch { /* The application also works without a Start Menu shortcut. */ }
    }
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr handle, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    internal static int RunInstalled(string home, string installLocation) {
        bool created; using (var mutex = new Mutex(true, @"Local\AgentSyncStudioDesktopApp", out created)) {
            if (!created) { foreach (var process in Process.GetProcessesByName("AgentSync")) using (process) { try { if (process.Id != Process.GetCurrentProcess().Id && process.MainWindowHandle != IntPtr.Zero && DesktopInstaller.Same(process.MainModule.FileName, Path.Combine(installLocation, "AgentSync.exe"))) { ShowWindowAsync(process.MainWindowHandle, 9); SetForegroundWindow(process.MainWindowHandle); break; } } catch (System.ComponentModel.Win32Exception) { } } return 0; }
            try { Runtime = Install(installLocation); Directory.CreateDirectory(home); SetDllDirectory(Runtime); AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e) { string file = Path.Combine(Runtime, new AssemblyName(e.Name).Name + ".dll"); return File.Exists(file) ? Assembly.LoadFrom(file) : null; }; RunShell(home); return 0; } finally { mutex.ReleaseMutex(); }
        }
    }
}

sealed class Worker : IDisposable {
    readonly Process process; readonly StreamWriter input; int sequence;
    readonly Dictionary<int, TaskCompletionSource<Dictionary<string, object>>> waiting = new Dictionary<int, TaskCompletionSource<Dictionary<string, object>>>();
    internal event Action<string> Progress;
    internal bool IsBusy { get { lock (waiting) return waiting.Count > 0; } }
    internal Worker(string home) {
        var start = new ProcessStartInfo(Path.Combine(Program.Runtime, "node.exe"), Program.Quote(Path.Combine(Program.Runtime, "desktop", "host.mjs"))) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = Program.Runtime, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
        start.EnvironmentVariables["AGENTSYNC_HOME"] = Path.Combine(home, "profile");
        start.EnvironmentVariables["PATH"] = Program.Runtime + ";" + Environment.GetEnvironmentVariable("PATH");
        process = new Process { StartInfo = start, EnableRaisingEvents = true };
        process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (e.Data == null) return;
            try {
                var message = Program.Json.Deserialize<Dictionary<string, object>>(e.Data);
                if (message.ContainsKey("progress")) { if (Progress != null) Progress(Convert.ToString(message["progress"])); return; }
                int key = Convert.ToInt32(message["id"]); TaskCompletionSource<Dictionary<string, object>> completion;
                lock (waiting) { if (!waiting.TryGetValue(key, out completion)) return; waiting.Remove(key); }
                if (message.ContainsKey("error")) completion.TrySetException(new Exception(Convert.ToString(message["error"])));
                else { var result = message["result"] as Dictionary<string, object>; completion.TrySetResult(result ?? new Dictionary<string, object> { { "items", message["result"] } }); }
            } catch { Fail(StudioLanguage.Text("本机组件返回格式异常，请重新打开软件。","This module returns an abnormal format, and please re-open the software.")); }
        };
        process.ErrorDataReceived += delegate { };
        process.Exited += delegate { Fail(StudioLanguage.Text("本机组件已退出，请重新打开软件。已拉取的文件会保留。","This module has been withdrawn, please reopen the software. The drawn file will be preserved.")); };
        process.Start(); input = new StreamWriter(process.StandardInput.BaseStream, new UTF8Encoding(false)) { AutoFlush = true };
        process.BeginOutputReadLine(); process.BeginErrorReadLine();
    }
    void Fail(string message) { lock (waiting) { foreach (var completion in waiting.Values) completion.TrySetException(new Exception(message)); waiting.Clear(); } }
    internal Task<Dictionary<string, object>> Call(string action, object value) {
        var completion = new TaskCompletionSource<Dictionary<string, object>>(); int key = Interlocked.Increment(ref sequence);
        lock (waiting) waiting.Add(key, completion);
        try { input.WriteLine(Program.Json.Serialize(new { id = key, action = action, input = value, language = StudioLanguage.Current })); } catch { Fail(StudioLanguage.Text("本机组件不可用，请重新打开软件。","This module is not available, please re-open the software.")); }
        return completion.Task;
    }
    public void Dispose() { try { input.Close(); } catch { } /* EOF lets an in-flight checkout finish safely. */ }
}

sealed partial class MainForm : Form {
    readonly Worker worker;
    readonly TextBox server = new TextBox(), username = new TextBox(), password = new TextBox(), folder = new TextBox(), status = new TextBox();
    readonly ComboBox project = new ComboBox(), tool = new ComboBox(), workingRepository = new ComboBox(); readonly CheckBox structureOnly = new CheckBox { Text = StudioLanguage.Text("仅同步 AIStructure（不拉取版本库）","Sync only AIStructure (do not draw the repository)"), Checked = true, Width = 350 };
    readonly RadioButton fresh = new RadioButton(), existing = new RadioButton();
    readonly DataGridView repositories = new BufferedGrid();
    readonly Button login = new RoundButton(), connect = new RoundButton { Primary = true }, detect = new RoundButton(), browse = new RoundButton(), repoBrowse = new RoundButton(), open = new RoundButton(), settings = new RoundButton(), refresh = new RoundButton();
    List<Dictionary<string, object>> projects = new List<Dictionary<string, object>>();
    string accountId, currentRoot; bool loggedIn, busy, configured;
    internal event Action DownloadRequested;
    internal event Action Connected;
    internal Worker NativeWorker { get { return worker; } }
    internal bool HasSession { get { return loggedIn; } }
    internal async Task SelectExisting(string workspace) { var info = await worker.Call("describe", new { workspace = workspace }); structureOnly.Checked = N.B(info, "structureOnly"); existing.Checked = true; folder.Text = N.S(info, "agentDirectory"); FillRepositories(); foreach (Choice option in workingRepository.Items) if (option.Id == N.S(info, "workingRepositoryId")) workingRepository.SelectedItem = option; ApplyPlan(await worker.Call("plan", Input(false))); }
    internal void BindAccount(string origin, Dictionary<string, object> result, string projectId) {
        string next = Convert.ToString(((Dictionary<string, object>)result["user"])["id"]);
        if (loggedIn && server.Text == origin && accountId == next && (String.IsNullOrEmpty(projectId) || projects.Any(item => Convert.ToString(item["id"]) == projectId))) { for (int index = 0; index < projects.Count; index++) if (Convert.ToString(projects[index]["id"]) == projectId && project.SelectedIndex != index) project.SelectedIndex = index; UpdateControls(); return; }
        folder.Clear(); password.Clear(); fresh.Checked = true;
        LoadProjects(result); loggedIn = true; server.Text = origin; username.Text = Convert.ToString(((Dictionary<string, object>)result["user"])["username"]);
        if (!String.IsNullOrEmpty(projectId)) for (int index = 0; index < projects.Count; index++) if (Convert.ToString(projects[index]["id"]) == projectId) project.SelectedIndex = index;
        UpdateControls(); Log(StudioLanguage.Text("已使用工作台登录账号，选择目录后即可一键接入。","A desk login account is used to access the directory once you have selected."));
    }
    internal void ShowSettings(int tab) { if (!loggedIn) { Log(StudioLanguage.Text("请先在工作台登录账号。","Sign in to the workspace first.")); return; } using (var form = new DesktopSettingsForm(worker, () => { if (DownloadRequested != null) DownloadRequested(); }, tab)) form.ShowDialog(this); }
    internal async Task AttachSession(string origin, string cookie, string projectId, string workspace) {
        await Run(async () => { var result = await worker.Call("attach", new { serverUrl = origin, cookie = cookie }); LoadProjects(result); loggedIn = true; server.Text = origin; username.Text = Convert.ToString(((Dictionary<string, object>)result["user"])["username"]);
            if (!String.IsNullOrEmpty(projectId)) for (int index = 0; index < projects.Count; index++) if ((string)projects[index]["id"] == projectId) project.SelectedIndex = index;
            if (!String.IsNullOrEmpty(workspace)) { existing.Checked = true; folder.Text = workspace; FillRepositories(); ApplyPlan(await worker.Call("plan", Input(false))); }
            Log(StudioLanguage.Text("已使用工作台登录账号。选择项目目录后接入即可。","A desktop login account is already in use."));
        });
    }
    internal MainForm(string home, bool sharedAccount = false) {
        Icon = Program.AppIcon(); Text = StudioLanguage.Text("AgentSync 项目接入 · ","AgentSync Project access. ") + BuildInfo.Version; Font = new Font("Microsoft YaHei UI", 9F); Size = new Size(1130, 820); MinimumSize = new Size(600, 440); StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi;
        worker = new Worker(home); worker.Progress += message => { if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(() => Log(message))); };
        var page = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(22), ColumnCount = 1, RowCount = 9, AutoScroll = true };
        foreach (int height in new int[] { 56, 42, 46, 46, 46 }) page.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
        page.RowStyles.Add(new RowStyle(SizeType.Absolute, 180)); page.RowStyles.Add(new RowStyle(SizeType.Absolute, 52)); page.RowStyles.Add(new RowStyle(SizeType.Absolute, 112)); page.RowStyles.Add(new RowStyle(SizeType.Absolute, 38)); Controls.Add(page);
        var heading = new Panel { Dock = DockStyle.Fill }; heading.Controls.Add(Theme.Text(StudioLanguage.Text("一键项目接入","Connect project"), 22, true)); var subtitle = Theme.Text(StudioLanguage.Text("选择主项目目录，接入 AIStructure、MCP 和任务技能。版本按任务设置提交。","Select the main project directory, access the AIScructure, MCP and task skills. Versions are submitted according to the task set."), 10, false, Theme.Muted); subtitle.Top = 43; heading.Controls.Add(subtitle); page.Controls.Add(heading, 0, 0); page.RowStyles[0].Height = 92;
        var auth = Row(); server.Width = 290; server.Text = BuildInfo.Server; username.Width = 130; password.Width = 140; password.UseSystemPasswordChar = true;
        login.Text = StudioLanguage.Text("登录","Sign in"); login.Width = 95; auth.Controls.AddRange(new Control[] { Label(StudioLanguage.Text("服务器","Server")), server, Label(StudioLanguage.Text("账号","Username")), username, Label(StudioLanguage.Text("密码","Password")), password, login }); page.Controls.Add(auth, 0, 1);
        if (sharedAccount) { BackColor = Theme.Background; page.BackColor = Theme.Background; auth.Visible = false; page.RowStyles[1].Height = 0; }
        var selection = Row(); project.DropDownStyle = ComboBoxStyle.DropDownList; project.Width = 380; tool.DropDownStyle = ComboBoxStyle.DropDownList; tool.Items.AddRange(new object[] { "Codex", "Claude Code", "ChatGPT", "DeepSeek Harness", StudioLanguage.Text("本地模型","Local model"), StudioLanguage.Text("自定义","Custom") }); tool.SelectedIndex = 0; tool.Width = 150; refresh.Text = StudioLanguage.Text("刷新项目","Refresh project");
        workingRepository.DropDownStyle = ComboBoxStyle.DropDownList; workingRepository.Width = 260; selection.Controls.AddRange(new Control[] { InputGroup(StudioLanguage.Text("项目","Project"), project, 380), InputGroup("Agent", tool, 150), refresh, InputGroup(StudioLanguage.Text("当前主项目对应版本库","Current master project corresponding repository"), workingRepository, 280) }); page.Controls.Add(selection, 0, 2);
        var path = Row(); fresh.Text = StudioLanguage.Text("新拉取项目","New Pull project"); fresh.Checked = true; fresh.Width = 115; existing.Text = StudioLanguage.Text("绑定已有项目","Bind Existing Items"); existing.Width = 130; folder.Width = 460; folder.ReadOnly = true; browse.Text = StudioLanguage.Text("选择目录","Browse"); path.Controls.AddRange(new Control[] { structureOnly, fresh, existing, folder, browse }); page.Controls.Add(path, 0, 3);
        var caption = Row(); detect.Text = StudioLanguage.Text("检测目录","Check folder"); repoBrowse.Text = StudioLanguage.Text("选择所选仓库目录","Select the selected repository directory"); repoBrowse.Width = 155; caption.Controls.AddRange(new Control[] { detect, repoBrowse, new Label { Text = StudioLanguage.Text("仅同步模式不拉取版本库。请选择当前主项目对应的版本库；资料保存在其 .agentsync-projects 子目录。","Only sync mode does not remove the repository. Please select the repository corresponding to the current main project; the information is saved in its.AGentsync-projects subdirectories."), Width = 590, AutoSize = true } }); page.Controls.Add(caption, 0, 4);
        repositories.Dock = DockStyle.Fill; repositories.AllowUserToAddRows = false; repositories.AllowUserToDeleteRows = false; repositories.RowHeadersVisible = false; repositories.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill; repositories.SelectionMode = DataGridViewSelectionMode.FullRowSelect; repositories.MultiSelect = false; repositories.BackgroundColor = Color.White;
        foreach (string name in new string[] { StudioLanguage.Text("仓库","Warehouse"), StudioLanguage.Text("类型","Type"), StudioLanguage.Text("本地目录","Local Directory"), StudioLanguage.Text("P4 用户","P4 User"), "P4 Client", StudioLanguage.Text("Stream / 分支","Stream / Branch") }) repositories.Columns.Add(name, name);
        repositories.Columns[0].ReadOnly = true; repositories.Columns[1].ReadOnly = true; repositories.Columns[2].FillWeight = 270; repositories.Columns[5].ReadOnly = true;
        page.Controls.Add(repositories, 0, 5); AddConversationControls(page);
        var operations = Row(); connect.Text = StudioLanguage.Text("一键接入 / 更新并安装","Connect / Update and install"); connect.Width = 230; open.Text = StudioLanguage.Text("重新打开 Agent","Reopen Agent"); open.Width = 170; settings.Text = StudioLanguage.Text("本机设置与软件更新","This setup and software update"); settings.Width = 200; operations.Controls.AddRange(new Control[] { connect, open, settings }); operations.Padding = new Padding(22, 6, 12, 6); Controls.Add(operations); operations.Dock = DockStyle.Bottom;
        status.Multiline = true; status.ReadOnly = true; status.ScrollBars = ScrollBars.Vertical; status.Dock = DockStyle.Fill; status.BackColor = Color.White; page.Controls.Add(status, 0, 7);
        page.Controls.Add(new Label { Text = StudioLanguage.Text("项目 MCP 和技能仅用于本人账号工作区；首次信任与新技能加载按 Agent 客户端提示完成。","The MCP project and skills are used only for the workspace of the individual account; the first trust and new skills load was completed by the Agent client."), Dock = DockStyle.Fill, ForeColor = Color.DimGray, Padding = new Padding(0, 8, 0, 0) }, 0, 8);
        login.Click += async delegate { await Run(async () => { if (loggedIn) { await worker.Call("logout", null); loggedIn = false; projects.Clear(); project.Items.Clear(); repositories.Rows.Clear(); accountId = null; InvalidateConnection(); Log(StudioLanguage.Text("已退出账号。","Quits account.")); return; } var result = await worker.Call("login", new { serverUrl = server.Text.Trim(), username = username.Text.Trim(), password = password.Text }); password.Clear(); LoadProjects(result); loggedIn = true; Log(StudioLanguage.Text("登录成功。选择项目和目录后，点击接入。","Login successfully. Click to access after selecting items and directories.")); }); };
        refresh.Click += async delegate { await Run(async () => LoadProjects(await worker.Call("projects", null))); };
        browse.Click += async delegate { using (var dialog = new FolderBrowserDialog { Description = StudioLanguage.Text("选择项目根目录；新拉取可新建空文件夹","Select the root directory of the project; new folder to create new empty folders"), ShowNewFolderButton = true }) if (dialog.ShowDialog(this) == DialogResult.OK) { folder.Text = dialog.SelectedPath; InvalidateConnection(); FillRepositories(); await Run(async () => ApplyPlan(await worker.Call("plan", Input(false)))); } };
        repoBrowse.Click += delegate { if (repositories.CurrentRow == null) return; using (var dialog = new FolderBrowserDialog { Description = StudioLanguage.Text("选择所选仓库目录（应位于项目根目录内）","Select the selected repository directory (should be located in the root directory)"), ShowNewFolderButton = fresh.Checked }) if (dialog.ShowDialog(this) == DialogResult.OK) { repositories.CurrentRow.Cells[2].Value = dialog.SelectedPath; InvalidateConnection(); } };
        project.SelectedIndexChanged += delegate { conversationSelection = new Dictionary<string, object> { { "action", "none" } }; conversationLabel.Text = StudioLanguage.Text("未选择对话处理", "No conversation action selected"); InvalidateConnection(); FillRepositories(); }; fresh.CheckedChanged += delegate { InvalidateConnection(); FillRepositories(); };
        tool.SelectedIndexChanged += delegate { InvalidateConnection(); }; repositories.CellValueChanged += delegate { InvalidateConnection(); };
        detect.Click += async delegate { await Run(async () => { ApplyPlan(await worker.Call("plan", Input(false))); Log(StudioLanguage.Text("目录结构已检测。点击接入时将核对每个仓库的真实身份。","The directory structure is tested. Clicking on access will check the true identity of each warehouse.")); }); };
        connect.Click += async delegate { await Run(async () => { InvalidateConnection(); var result = await worker.Call("setup", Input()); configured = true; currentRoot = result.ContainsKey("agentDirectory") ? N.S(result, "agentDirectory") : N.S(result, "accountRoot"); Log(Convert.ToString(result["message"]) + StudioLanguage.Text("\r\n插件版本：","\r\nPlugin version:") + Convert.ToString(result["pluginVersion"]) + StudioLanguage.Text("\r\nAgent 工作区：","\r\nAgent Workspace:") + currentRoot + "\r\n" + N.S(N.Get(result, "conversation"), "resumeCommand") + "\r\n" + N.S(N.Get(result, "conversation"), "recoveryFile")); if (Connected != null) Connected(); }); };
        open.Click += async delegate { await Run(async () => { var result = await worker.Call("open", null); Log(Convert.ToString(result["message"]) + StudioLanguage.Text("\r\n工作区：","\r\nWorkspace:") + currentRoot); }); };
        settings.Click += delegate { ShowSettings(0); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) { if (sharedAccount) { if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); } return; } if (busy && MessageBox.Show(StudioLanguage.Text("当前操作仍在进行。关闭窗口后操作会继续完成，是否关闭？","The operation is still in progress. The operation will continue after closing the window, will it be closed?"), "AgentSync", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) e.Cancel = true; };
        for (int row = 1; row <= 8; row++) if (row != 5 && row != 7 && !(sharedAccount && row == 1)) page.RowStyles[row].SizeType = SizeType.AutoSize; page.Resize += delegate { int available = Math.Max(260, page.ClientSize.Width - 55); foreach (var flow in page.Controls.OfType<FlowLayoutPanel>()) NativeLayout.Fit(flow, available); subtitle.MaximumSize = new Size(available, 0); page.RowStyles[0].Height = subtitle.Top + subtitle.PreferredHeight + 12; folder.Width = Math.Min(460, Math.Max(190, available - 140)); project.Width = Math.Min(380, Math.Max(190, available - 70)); workingRepository.Width = Math.Min(280, Math.Max(190, available - 100)); page.RowStyles[5].Height = structureOnly.Checked ? 0 : Math.Max(160, page.ClientSize.Height - 500); NativeLayout.Fit(operations, Math.Max(260, ClientSize.Width)); }; Shown += delegate { NativeLayout.Clamp(this); }; structureOnly.CheckedChanged += delegate { InvalidateConnection(); FillRepositories(); }; workingRepository.SelectedIndexChanged += delegate { InvalidateConnection(); }; FormClosed += delegate { if (!sharedAccount) worker.Dispose(); }; UpdateControls();
    }
    static FlowLayoutPanel Row() { return new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = true, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Padding = new Padding(0, 4, 0, 0) }; }
    static FlowLayoutPanel InputGroup(string label, Control input, int width) { var group = Theme.Column(); group.Tag = "field-group"; group.Width = width; group.Margin = new Padding(0, 0, 10, 6); group.Controls.Add(Theme.Text(label, 9, false, Theme.Muted)); group.Controls.Add(input); return group; }
    static Label Label(string text) { return new Label { Text = text, AutoSize = true, Margin = new Padding(3, 5, 5, 0) }; }
    static List<Dictionary<string, object>> Items(object value) { var result = new List<Dictionary<string, object>>(); foreach (object item in (IEnumerable)value) result.Add((Dictionary<string, object>)item); return result; }
    void ApplyPlan(Dictionary<string, object> result) { if (N.B(result, "structureOnly") && N.S(result, "agentDirectory").Length > 0) folder.Text = N.S(result, "agentDirectory"); foreach (var row in Items(result["repositories"])) foreach (DataGridViewRow target in repositories.Rows) if ((string)target.Tag == (string)row["id"]) { target.Cells[2].Value = row["path"]; if (row.ContainsKey("user")) target.Cells[3].Value = row["user"]; if (row.ContainsKey("client")) target.Cells[4].Value = row["client"]; } }
    void LoadProjects(Dictionary<string, object> result) { var user = (Dictionary<string, object>)result["user"]; accountId = Convert.ToString(user["id"]); projects = Items(result["projects"]); project.Items.Clear(); foreach (var item in projects) project.Items.Add(Convert.ToString(item["name"]) + " · " + Convert.ToString(item["code"])); if (project.Items.Count > 0) project.SelectedIndex = 0; InvalidateConnection(); }
    void FillRepositories() {
        repositories.Rows.Clear(); if (project.SelectedIndex < 0 || project.SelectedIndex >= projects.Count) return;
        var rows = Items(projects[project.SelectedIndex]["repositories"]); string selected = workingRepository.SelectedItem is Choice ? ((Choice)workingRepository.SelectedItem).Id : ""; workingRepository.Items.Clear(); workingRepository.Items.Add(new Choice("", StudioLanguage.Text("仅资料与节点，不映射版本库","Information and checkpoints only, no map repository"))); foreach (var repository in rows) workingRepository.Items.Add(new Choice(repository["id"], Convert.ToString(repository["name"]))); workingRepository.SelectedIndex = 0; foreach (Choice option in workingRepository.Items) if (option.Id == selected) workingRepository.SelectedItem = option;
        foreach (var repository in rows) { string root = folder.Text, target = root; if (!String.IsNullOrEmpty(root) && (fresh.Checked || rows.Count > 1)) target = Path.Combine(root, "repo-" + Convert.ToString(repository["id"])); int index = repositories.Rows.Add(repository["name"], repository["vcs"], target, "", "", repository["branch"]); repositories.Rows[index].Tag = repository["id"]; bool p4 = Convert.ToString(repository["vcs"]) == "p4"; repositories.Rows[index].Cells[3].ReadOnly = !p4; repositories.Rows[index].Cells[4].ReadOnly = !p4; }
    }
    object Input(bool usePaths = true) { if (project.SelectedIndex < 0) throw new Exception(StudioLanguage.Text("请选择项目","Choose a project")); if (String.IsNullOrWhiteSpace(folder.Text)) throw new Exception(StudioLanguage.Text("请选择项目目录","Please select a directory of items")); repositories.EndEdit(); var rows = new List<object>(); foreach (DataGridViewRow row in repositories.Rows) rows.Add(new { id = (string)row.Tag, path = usePaths ? Convert.ToString(row.Cells[2].Value) : "", user = Convert.ToString(row.Cells[3].Value), client = Convert.ToString(row.Cells[4].Value), stream = Convert.ToString(row.Cells[5].Value) }); return new { projectId = (string)projects[project.SelectedIndex]["id"], workspace = folder.Text, structureOnly = structureOnly.Checked, workingRepositoryId = workingRepository.SelectedItem is Choice ? ((Choice)workingRepository.SelectedItem).Id : "", mode = existing.Checked ? "bind" : "new", tool = Convert.ToString(tool.SelectedItem), repositories = structureOnly.Checked ? new List<object>() : rows, conversation = conversationSelection }; }
    void InvalidateConnection() { configured = false; currentRoot = null; UpdateControls(); }
    void UpdateControls() { foreach (Control control in new Control[] { login, project, tool, fresh, existing, browse, repoBrowse, connect, detect, refresh, repositories, settings, conversationButton }) control.Enabled = !busy && (control == login || loggedIn); server.ReadOnly = loggedIn || busy; username.ReadOnly = loggedIn || busy; password.Enabled = !loggedIn && !busy; structureOnly.Enabled = !busy && loggedIn; workingRepository.Enabled = !busy && loggedIn && structureOnly.Checked; fresh.Enabled = existing.Enabled = repoBrowse.Enabled = !busy && loggedIn && !structureOnly.Checked; repositories.Enabled = !structureOnly.Checked && !busy && loggedIn; repositories.Visible = fresh.Visible = existing.Visible = repoBrowse.Visible = !structureOnly.Checked; var layout = repositories.Parent as TableLayoutPanel; if (layout != null) layout.RowStyles[5].Height = structureOnly.Checked ? 0 : 180; login.Text = loggedIn ? StudioLanguage.Text("退出账号","Quit Account") : StudioLanguage.Text("登录","Sign in"); open.Enabled = !busy && configured; }
    void Log(string message) { status.Text = message; }
    async Task Run(Func<Task> action) { if (busy) return; busy = true; UpdateControls(); try { await action(); } catch (Exception error) { password.Clear(); Log(StudioLanguage.Text("操作未完成：","Operation not completed:") + error.Message); } finally { busy = false; UpdateControls(); } }
}

sealed class DesktopSettingsForm : Form {
    readonly Worker worker; readonly Action downloadAction;
    readonly DataGridView connections = new BufferedGrid(); readonly TextBox name = new TextBox(), information = new TextBox(); readonly ComboBox tool = new ComboBox();
    readonly Button refresh = new RoundButton(), create = new RoundButton { Primary = true }, revoke = new RoundButton { Danger = true }, inspect = new RoundButton(), configure = new RoundButton(), download = new RoundButton();
    bool busy;
    internal bool Ready { get; private set; }
    internal bool SoftwareUpdateAvailable { get { return download.Enabled; } }
    internal DesktopSettingsForm(Worker worker, Action downloadAction, int selectedTab) {
        Icon = Program.AppIcon(); this.worker = worker; this.downloadAction = downloadAction; Text = StudioLanguage.Text("本机设置与更新","This setup and update"); Font = new Font("Microsoft YaHei UI", 9F); Size = new Size(1000, 650); MinimumSize = new Size(500, 400); StartPosition = FormStartPosition.CenterParent;
        var tabs = new TabControl { Dock = DockStyle.Fill }; var keys = new TabPage(StudioLanguage.Text("连接凭证（高级）","Connection vouchers (advanced)")); var maintenance = new TabPage(StudioLanguage.Text("本机组件、Agent 与软件更新","This machine component, Agent and software update")); tabs.TabPages.Add(keys); tabs.TabPages.Add(maintenance); tabs.SelectedIndex = selectedTab == 1 ? 1 : 0; Controls.Add(tabs);
        var keyPage = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), RowCount = 3, ColumnCount = 1 }; keyPage.RowStyles.Add(new RowStyle(SizeType.Absolute, 50)); keyPage.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); keyPage.RowStyles.Add(new RowStyle(SizeType.AutoSize)); keys.Controls.Add(keyPage);
        keyPage.Controls.Add(new Label { Text = StudioLanguage.Text("一键接入会自动配置项目 MCP，无需手工创建凭证。\n这里管理当前账号的高级连接；删除凭证会断开使用它的连接。","One-click access will automatically configure the MCP project, without creating the voucher manually.\nManages the advanced connection to the current account here; deleting vouchers will disconnect the connection from it."), Dock = DockStyle.Fill });
        connections.Dock = DockStyle.Fill; connections.AllowUserToAddRows = false; connections.AllowUserToDeleteRows = false; connections.ReadOnly = true; connections.RowHeadersVisible = false; connections.SelectionMode = DataGridViewSelectionMode.FullRowSelect; connections.MultiSelect = false; connections.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill;
        foreach (string column in new string[] { StudioLanguage.Text("名称","Name"), StudioLanguage.Text("创建时间","Created"), StudioLanguage.Text("有效期至","Valid until"), StudioLanguage.Text("项目","Project") }) connections.Columns.Add(column, column); keyPage.Controls.Add(connections, 0, 1);
        var commands = new BufferedFlowPanel { Dock = DockStyle.Fill, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink }; refresh.Text = StudioLanguage.Text("刷新连接","Refresh Connection"); revoke.Text = StudioLanguage.Text("删除所选凭证","Remove Selected Certificates"); revoke.Width = 140; name.Width = 220; name.Text = StudioLanguage.Text("桌面高级连接","Desktop Advanced Connections"); create.Text = StudioLanguage.Text("新建高级凭证","New Advanced Certificate"); create.Width = 150; commands.Controls.AddRange(new Control[] { refresh, revoke, name, create }); keyPage.Controls.Add(commands, 0, 2);
        var details = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), RowCount = 3, ColumnCount = 1 }; details.RowStyles.Add(new RowStyle(SizeType.Absolute, 55)); details.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); details.RowStyles.Add(new RowStyle(SizeType.AutoSize)); maintenance.Controls.Add(details);
        details.Controls.Add(new Label { Text = StudioLanguage.Text("当前项目的 MCP、插件与技能更新，使用主界面的“一键接入 / 更新并安装”。\n本机组件随 EXE 更新，不需要额外解压、安装协议启动器。","The current project MCP, plugins and skills updates using the ’ One-key access/ update and installation ’ in the main interface.\nThis module is updated with EXE and does not require additional decompression and protocol starters."), Dock = DockStyle.Fill });
        information.Multiline = true; information.ReadOnly = true; information.ScrollBars = ScrollBars.Vertical; information.Dock = DockStyle.Fill; details.Controls.Add(information, 0, 1);
        var tools = new BufferedFlowPanel { Dock = DockStyle.Fill, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink }; inspect.Text = StudioLanguage.Text("检查软件与工具","Check software and tools"); inspect.Width = 150; download.Text = StudioLanguage.Text("下载新版 EXE","Download New Edit EXE"); download.Width = 150; download.Enabled = false; tool.Width = 190; tool.DropDownStyle = ComboBoxStyle.DropDownList; configure.Text = StudioLanguage.Text("配置所选 Agent","Configure Selected Agent"); configure.Width = 150; tools.Controls.AddRange(new Control[] { inspect, download, tool, configure }); details.Controls.Add(tools, 0, 2);
        refresh.Click += async delegate { await Run(LoadConnections); };
        inspect.Click += async delegate { await Run(LoadMaintenance); };
        create.Click += async delegate { await Run(async () => { var result = await worker.Call("create-connection", new { name = name.Text.Trim() }); ShowCredential(Convert.ToString(result["token"])); await LoadConnections(); }); };
        revoke.Click += async delegate { if (connections.CurrentRow == null) return; if (MessageBox.Show(StudioLanguage.Text("删除该凭证会断开使用它的 MCP 连接，是否删除？","Deleting this voucher will disconnect the MCP connection, will it be deleted?"), StudioLanguage.Text("删除连接凭证","Remove Connection File"), MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return; await Run(async () => { await worker.Call("revoke-connection", new { id = (string)connections.CurrentRow.Tag }); await LoadConnections(); }); };
        configure.Click += async delegate { if (tool.SelectedItem == null) return; await Run(async () => { await worker.Call("configure-tool", new { tool = Convert.ToString(tool.SelectedItem) }); await LoadMaintenance(); }); };
        download.Click += delegate { Close(); downloadAction(); };
        Resize += delegate { NativeLayout.Fit(commands, Math.Max(250, keyPage.ClientSize.Width - 36)); NativeLayout.Fit(tools, Math.Max(250, details.ClientSize.Width - 36)); }; Theme.Apply(this); Shown += async delegate { NativeLayout.Clamp(this); await Run(async () => { await LoadConnections(); await LoadMaintenance(); Ready = true; }); };
    }
    async Task LoadConnections() { var result = await worker.Call("connections", null); connections.Rows.Clear(); foreach (object item in (IEnumerable)result["records"]) { var row = (Dictionary<string, object>)item; int index = connections.Rows.Add(Value(row, "name"), Value(row, "createdAt"), new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(Convert.ToDouble(row["expires"])).ToLocalTime().ToString("yyyy-MM-dd HH:mm"), Value(row, "projectId")); connections.Rows[index].Tag = row["id"]; } }
    async Task LoadMaintenance() { var result = await worker.Call("maintenance", null); var text = new StringBuilder(); text.AppendLine(StudioLanguage.Text("当前桌面版本：","Current desktop version:") + result["clientVersion"]); text.AppendLine(StudioLanguage.Text("服务端组件版本：","Service-end component version:") + result["serverVersion"]); text.AppendLine((bool)result["updateAvailable"] ? StudioLanguage.Text("已有较新的桌面安装包，可下载更新。","A new desktop installation package is available and can be downloaded and updated.") : StudioLanguage.Text("当前服务端没有发布较新的桌面安装包。","No new desktop installation packages were published by the current service.")); text.AppendLine(); tool.Items.Clear(); foreach (object item in (IEnumerable)result["tools"]) { var entry = (Dictionary<string, object>)item; tool.Items.Add(entry["tool"]); text.AppendLine(entry["tool"] + "：" + entry["reason"]); } if (tool.Items.Count > 0) tool.SelectedIndex = 0; information.Text = text.ToString(); download.Enabled = (bool)result["updateAvailable"]; }
    static string Value(Dictionary<string, object> item, string key) { return item.ContainsKey(key) ? Convert.ToString(item[key]) : ""; }
    void ShowCredential(string token) { using (var form = new Form { Text = StudioLanguage.Text("高级凭证（仅显示这一次）","Advanced vouchers (only this time)"), Size = new Size(800, 180), StartPosition = FormStartPosition.CenterParent }) { var value = new TextBox { Text = token, ReadOnly = true, Dock = DockStyle.Top, Multiline = true, Height = 60 }; var button = new Button { Text = StudioLanguage.Text("复制凭证","Copy credential"), Dock = DockStyle.Bottom, Height = 35 }; button.Click += delegate { Clipboard.SetText(token); }; form.Controls.Add(value); form.Controls.Add(button); form.ShowDialog(this); } }
    async Task Run(Func<Task> action) { if (busy) return; busy = true; foreach (Control control in new Control[] { refresh, create, revoke, inspect, configure }) control.Enabled = false; try { await action(); } catch (Exception error) { MessageBox.Show(error.Message, StudioLanguage.Text("操作未完成","Operation not completed"), MessageBoxButtons.OK, MessageBoxIcon.Information); } finally { busy = false; foreach (Control control in new Control[] { refresh, create, revoke, inspect, configure }) control.Enabled = true; } }
}










