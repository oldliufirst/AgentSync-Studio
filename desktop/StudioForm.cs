using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Drawing;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class StudioForm : Form {
    readonly string home;
    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    readonly MainForm onboarding;
    readonly Dictionary<string, string> conversationFiles = new Dictionary<string, string>();
    string origin, serverAddress; bool bridgeBusy, updating;
    internal StudioForm(string home) {
        this.home = home; onboarding = new MainForm(home, true);
        Text = "AgentSync Studio · " + BuildInfo.Version; Icon = Program.AppIcon(); ShowIcon = true; ShowInTaskbar = true;
        Size = new Size(1380, 920); MinimumSize = new Size(600, 480); StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi;
        BackColor = Color.FromArgb(245, 247, 251); web.DefaultBackgroundColor = BackColor;
        serverAddress = BuildInfo.Server; string saved = Path.Combine(home, "server-url.txt"); if (File.Exists(saved)) serverAddress = File.ReadAllText(saved, Encoding.UTF8);
        Controls.Add(web);
        onboarding.NativeWorker.Progress += message => { if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(async () => { if (web.CoreWebView2 != null) await web.CoreWebView2.ExecuteScriptAsync("window.desktopProgress?.(" + Program.Json.Serialize(message) + ")"); })); };
        onboarding.Connected += async delegate { if (web.CoreWebView2 != null) await web.CoreWebView2.ExecuteScriptAsync("refresh().catch(e=>toast(e.message))"); };
        onboarding.DownloadRequested += delegate { if (web.CoreWebView2 != null) web.CoreWebView2.Navigate(origin + "/api/client/desktop-download"); };
        FormClosed += delegate { onboarding.NativeWorker.Dispose(); onboarding.Dispose(); web.Dispose(); };
        Shown += async delegate { try { await Initialize(); } catch (Exception e) { Report(e); } };
    }
    void Report(Exception error) { if (web.CoreWebView2 != null) web.CoreWebView2.ExecuteScriptAsync("if(typeof toast==='function')toast(" + Program.Json.Serialize(error.Message) + ")"); else MessageBox.Show(this, error.Message, "AgentSync Studio", MessageBoxButtons.OK, MessageBoxIcon.Information); }
    async Task Initialize() {
        bool missing = false; try { CoreWebView2Environment.GetAvailableBrowserVersionString(); } catch (WebView2RuntimeNotFoundException) { missing = true; }
        if (missing) { var start = new ProcessStartInfo(Path.Combine(Program.Runtime, "MicrosoftEdgeWebview2Setup.exe"), "/silent /install") { UseShellExecute = false, CreateNoWindow = true }; using (var process = Process.Start(start)) await Task.Run(() => process.WaitForExit()); }
        var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, "webview")); await web.EnsureCoreWebView2Async(environment);
        web.CoreWebView2.Settings.IsStatusBarEnabled = false; web.CoreWebView2.Settings.AreDevToolsEnabled = false;
        web.CoreWebView2.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        web.CoreWebView2.WebResourceRequested += LocalAsset;
        web.CoreWebView2.WebMessageReceived += Bridge;
        web.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) { Uri target; if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target)) return; if (target.Scheme == "about") return; if (target.GetLeftPart(UriPartial.Authority) == origin) return; e.Cancel = true; if (e.IsUserInitiated && (target.Scheme == "http" || target.Scheme == "https")) Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true }); };
        web.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; Uri target; if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target)) return; if (target.GetLeftPart(UriPartial.Authority) == origin) web.CoreWebView2.Navigate(e.Uri); else if (e.IsUserInitiated && (target.Scheme == "http" || target.Scheme == "https")) Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true }); };
        await web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.studioNativeLanguage=" + Program.Json.Serialize(StudioLanguage.Current));
        await NavigateServer();
    }
    async Task NavigateServer() {
        var valid = await onboarding.NativeWorker.Call("validate-origin", new { serverUrl = serverAddress }); origin = N.S(valid, "origin"); serverAddress = origin;
        File.WriteAllText(Path.Combine(home, "server-url.txt"), origin, new UTF8Encoding(false)); web.CoreWebView2.Navigate(origin + "/workspace");
    }
    void LocalAsset(object sender, CoreWebView2WebResourceRequestedEventArgs e) {
        var uri = new Uri(e.Request.Uri); if (uri.GetLeftPart(UriPartial.Authority) != origin || e.Request.Method != "GET") return;
        string name = uri.AbsolutePath, type;
        if (name == "/" || name == "/admin" || name == "/workspace" || name == "/login" || name == "/join") { name = name == "/workspace" ? "workspace.html" : name == "/admin" ? "admin.html" : "index.html"; type = "text/html"; }
        else { name = name.TrimStart('/'); if (!new[] { "style.css", "locale.js", "english.js", "app.js", "personal-conversations.js", "task-flow.js", "auto-submit.js", "projects.js", "deliveries.js", "work-nodes.js", "agent-plugin.js", "p4.js", "updates.js", "favicon.svg", "desktop.js", "desktop.css", "desktop-integration.js", "desktop-conversations.js", "conversation-browser.js", "desktop-conversation-browser.js" }.Contains(name)) return; type = name.EndsWith(".js") ? "text/javascript" : name.EndsWith(".css") ? "text/css" : "image/svg+xml"; }
        string file = Path.Combine(Program.Runtime, name == "conversation-browser.js" ? "client/conversation-browser.js" : name == "desktop-conversation-browser.js" ? "desktop/conversation-browser.js" : name == "desktop.js" ? "desktop/frontend.js" : name == "desktop.css" ? "desktop/frontend.css" : name == "desktop-conversations.js" ? "desktop/conversation-setup.js" : name == "desktop-integration.js" ? "desktop/integration-ui.js" : "public/" + name);
        byte[] bytes = File.ReadAllBytes(file); if (type == "text/html") bytes = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(bytes).Replace("</head>", "<link rel=\"stylesheet\" href=\"/desktop.css\"><script src=\"/conversation-browser.js\" defer></script><script src=\"/desktop-conversation-browser.js\" defer></script><script src=\"/desktop-conversations.js\" defer></script><script src=\"/desktop-integration.js\" defer></script><script src=\"/desktop.js\" defer></script></head>"));
        e.Response = web.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(bytes), 200, "OK", "Content-Type: " + type + "; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
    }
    async Task<Dictionary<string, object>> Attach(string projectId) {
        var cookies = await web.CoreWebView2.CookieManager.GetCookiesAsync(origin); var cookie = cookies.FirstOrDefault(item => item.Name == "studio_session"); if (cookie == null) throw new Exception(StudioLanguage.Text("请先在工作台登录账号。","Sign in to the workspace first."));
        var result = await onboarding.NativeWorker.Call("attach", new { serverUrl = origin, cookie = cookie.Name + "=" + cookie.Value }); onboarding.BindAccount(origin, result, projectId); return result;
    }
    async Task ShowOnboarding(string projectId, string workspace, int tab) {
        await Attach(projectId); if (tab >= 0) { onboarding.ShowSettings(tab); return; }
        if (!String.IsNullOrEmpty(workspace)) await onboarding.SelectExisting(workspace);
        if (onboarding.Visible) { onboarding.Activate(); return; }
        onboarding.ShowDialog(this);
    }
    async void Bridge(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        Uri source; if (!Uri.TryCreate(e.Source, UriKind.Absolute, out source) || source.GetLeftPart(UriPartial.Authority) != origin) return;
        Dictionary<string, object> message; try { message = Program.Json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson); } catch { return; }
        string kind = N.S(message, "kind"), bridgeError = null; bool ownsBusy = false; object id = message.ContainsKey("id") ? message["id"] : null;
        try {
            if (kind == "language") { StudioLanguage.Select(N.S(message, "language")); return; }
            if (updating) throw new Exception(StudioLanguage.Text("正在更新桌面程序，请稍候。","Updating the desktop app…"));
            if (kind == "update") {
                if (bridgeBusy || onboarding.NativeWorker.IsBusy) throw new Exception(StudioLanguage.Text("请等待当前本机操作完成后再更新。","Please wait for the current in-house operation to be completed before updating."));
                updating = true;
                try {
                    await Attach(null); var staged = await onboarding.NativeWorker.Call("stage-update", new { }); string file = Path.GetFullPath(N.S(staged, "path")), allowed = Path.GetFullPath(Path.Combine(home, "profile", "updates")) + Path.DirectorySeparatorChar;
                    if (!file.StartsWith(allowed, StringComparison.OrdinalIgnoreCase) || !file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) throw new Exception(StudioLanguage.Text("更新程序路径无效，当前版本已保留。","The path of the update program is invalid and the current version is retained."));
                    string actual; using (var stream = File.OpenRead(file)) using (var hash = System.Security.Cryptography.SHA256.Create()) actual = BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                    if (actual != N.S(staged, "sha256")) throw new Exception(StudioLanguage.Text("更新文件已变化，当前版本已保留。","Update document changed and current version retained."));
                    await Reply(id, new { updating = true, version = N.S(staged, "version") }, null);
                    string installedLocation = DesktopInstaller.InstalledLocation(); if (!String.IsNullOrEmpty(installedLocation)) DesktopInstaller.EnsureNoActiveOperations(home, installedLocation);
                    Process.Start(new ProcessStartInfo(file, "--update --wait-pid " + Process.GetCurrentProcess().Id) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(file), WindowStyle = ProcessWindowStyle.Normal }); Close(); return;
                } finally { updating = false; }
            }
            if (kind == "server") {
                var valid = await onboarding.NativeWorker.Call("change-origin", new { previous = origin, serverUrl = N.S(N.Obj(message["input"]), "serverUrl") });
                serverAddress = N.S(valid, "origin");
                if (Convert.ToInt32(valid["failed"]) > 0) MessageBox.Show(this, StudioLanguage.Text("部分本机副本无法更新地址，请登录后重新绑定已有项目。", "Some local copies could not be updated. Bind those projects again after signing in."));
                await Reply(id, valid, null); await NavigateServer(); return;
            }
            if (kind == "choose-conversations") {
                using (var dialog = new OpenFileDialog { Title = StudioLanguage.Text("选择聊天记录或恢复包", "Choose transcripts or recovery packages"), Filter = "Conversation files (*.json;*.jsonl)|*.json;*.jsonl", CheckFileExists = true, Multiselect = true }) {
                    conversationFiles.Clear();
                    if (dialog.ShowDialog(this) == DialogResult.OK)
                        foreach (var file in dialog.FileNames) conversationFiles.Add(Guid.NewGuid().ToString(), file);
                    await Reply(id, new { files = conversationFiles.Select(pair => new { selectionId = pair.Key, name = Path.GetFileName(pair.Value) }).ToArray() }, null);
                }
                return;
            }
            if (kind == "upload-conversation-file") {
                var input = (Dictionary<string, object>)message["input"];
                string path;
                if (!conversationFiles.TryGetValue(N.S(input, "selectionId"), out path)) throw new Exception(StudioLanguage.Text("请重新选择会话文件", "Choose the files again"));
                input["sourcePath"] = path;
                await Attach(null);
                await Reply(id, await onboarding.NativeWorker.Call(kind, input), null);
                return;
            }
            if (kind == "rpc") {
                string action = N.S(message, "action"); if (!new[] { "identity", "connect-review", "review-operation", "local-action", "revert-node-version", "projects", "plan", "describe", "setup", "open", "tools", "maintenance", "connections", "create-connection", "revoke-connection", "configure-tool", "import-conversation", "import-personal-conversation", "import-conversation-file", "conversation-options", "conversation-browser-options", "list-local-conversations", "upload-local-conversation", "preview-checkout-removal", "delete-local-checkout", "forget-local-checkout" }.Contains(action)) throw new Exception(StudioLanguage.Text("桌面操作无效","Desktop operation is invalid"));
                await Attach(null); var result = await onboarding.NativeWorker.Call(action, message.ContainsKey("input") ? message["input"] : new { }); await Reply(id, result, null); return;
            }
            if (kind == "choose-folder") { using (var dialog = new FolderBrowserDialog { Description = StudioLanguage.Text("选择已有项目目录","Select an existing project folder"), ShowNewFolderButton = true }) { await Reply(id, new { path = dialog.ShowDialog(this) == DialogResult.OK ? dialog.SelectedPath : "" }, null); } return; }
            if (kind == "choose-conversation") { using (var dialog = new OpenFileDialog { Title = StudioLanguage.Text("选择聊天记录或恢复包", "Choose a transcript or recovery package"), Filter = "Conversation files (*.json;*.jsonl)|*.json;*.jsonl", CheckFileExists = true, Multiselect = false }) { await Reply(id, new { path = dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : "" }, null); } return; }
            if (bridgeBusy) throw new Exception(StudioLanguage.Text("请先完成当前本机操作。","Please complete the current operation.")); bridgeBusy = true; ownsBusy = true;
            if (kind == "onboarding") await ShowOnboarding(N.S(message, "projectId"), N.S(message, "workspace"), -1);
            else if (kind == "settings") await ShowOnboarding(null, null, message.ContainsKey("tab") ? Convert.ToInt32(message["tab"]) : 0);
            else if (kind == "protocol") { await Attach(null); await onboarding.NativeWorker.Call("protocol", new { url = N.S(message, "url") }); }
            else throw new Exception(StudioLanguage.Text("桌面操作无效","Desktop operation is invalid"));
        } catch (Exception error) { bridgeError = error.Message; }
        finally { if (ownsBusy) bridgeBusy = false; }
        if (bridgeError != null) { if (id != null) await Reply(id, null, bridgeError); else Report(new Exception(bridgeError)); }
    }
    async Task Reply(object id, object result, string error) { if (!IsDisposed && web.CoreWebView2 != null) await web.CoreWebView2.ExecuteScriptAsync("window.desktopResult(" + Program.Json.Serialize(new { id = id, result = result, error = error }) + ")"); }
}
