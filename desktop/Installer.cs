using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Drawing;
using System.Diagnostics;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Windows.Forms;
using Microsoft.Win32;

static class DesktopInstaller {
    internal const string AppId = "AgentSync.Studio.Desktop";
    internal const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentSyncStudio";
    internal static string Profile { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgentSyncDesktop"); } }
    static string DefaultLocation { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "AgentSync Studio"); } }
    internal static bool Same(string first, string second) { return String.Equals(Path.GetFullPath(first).TrimEnd('\\'), Path.GetFullPath(second).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); }
    internal static string InstalledLocation(string keyPath = RegistryPath) { using (var key = Registry.CurrentUser.OpenSubKey(keyPath)) return key == null ? null : key.GetValue("InstallLocation") as string; }
    static string InstalledVersion(string keyPath = RegistryPath) { using (var key = Registry.CurrentUser.OpenSubKey(keyPath)) return key == null ? null : key.GetValue("DisplayVersion") as string; }
    static bool Has(string[] args, string value) { return Array.IndexOf(args, value) >= 0; }
    static void WaitForPrevious(string[] args) { int index = Array.IndexOf(args, "--wait-pid"), pid; if (index >= 0 && index + 1 < args.Length && Int32.TryParse(args[index + 1], out pid)) { try { using (var process = Process.GetProcessById(pid)) if (!process.WaitForExit(30000)) throw new IOException(StudioLanguage.Text("原程序尚未退出，请关闭后重试。","The original application has not been withdrawn, please try again after closing.")); } catch (ArgumentException) { } } }
    internal static int Start(string[] args) {
        if (Has(args, "--uninstall-worker")) { WaitForPrevious(args); string root = InstalledLocation(); if (String.IsNullOrEmpty(root) || args.Length < 2 || !Same(root, args[1])) throw new IOException(StudioLanguage.Text("卸载路径与安装登记不一致。","The unmounted path does not match the installation registration.")); Remove(root, Profile, RegistryPath, true); MessageBox.Show(StudioLanguage.Text("AgentSync Studio 已卸载。\n项目文件与本机账号配置已保留。","AgentSync Studio Unmounted.\nThe project document and this machine account configuration are maintained."), StudioLanguage.Text("卸载完成","Uninstall complete"), MessageBoxButtons.OK, MessageBoxIcon.Information); return 0; }
        string installed = InstalledLocation(), source = Assembly.GetExecutingAssembly().Location;
        if (Has(args, "--uninstall")) { if (String.IsNullOrEmpty(installed)) throw new IOException(StudioLanguage.Text("未找到已安装的 AgentSync Studio。","AgentSyncStudio was not found.")); using (var form = new UninstallForm(installed)) if (form.ShowDialog() == DialogResult.OK) { EnsureNoActiveOperations(Profile, installed); string helper = Path.Combine(Path.GetTempPath(), "AgentSyncUninstall-" + Guid.NewGuid().ToString("N") + ".exe"); File.Copy(source, helper); Process.Start(new ProcessStartInfo(helper, "--uninstall-worker " + Program.Quote(installed) + " --wait-pid " + Process.GetCurrentProcess().Id) { UseShellExecute = true, WindowStyle = ProcessWindowStyle.Normal }); } return 0; }
        if (args.Length == 2 && args[0] == "--install-dir") {
            if (!Path.IsPathRooted(args[1])) throw new IOException(StudioLanguage.Text("请指定完整的安装目录。","Please specify a complete installation directory."));
            InstallTo(args[1], Profile, RegistryPath, true);
            return 0;
        }
        if (Has(args, "--update")) { WaitForPrevious(args); var result = InstallTo(installed ?? DefaultLocation, Profile, RegistryPath, true); Launch(result); return 0; }
        if (!String.IsNullOrEmpty(installed) && Same(source, Path.Combine(installed, "AgentSync.exe"))) return Program.RunInstalled(Profile, installed);
        while (true) {
            using (var form = new InstallForm(installed ?? DefaultLocation, installed != null, InstalledVersion())) {
                var choice = form.ShowDialog();
                if (choice == DialogResult.Retry) continue;
                if (choice == DialogResult.OK && form.LaunchWhenDone) Launch(form.InstalledPath);
                return 0;
            }
        }
    }
    static void Launch(string root) { Process.Start(new ProcessStartInfo(Path.Combine(root, "AgentSync.exe")) { UseShellExecute = true, WorkingDirectory = root, WindowStyle = ProcessWindowStyle.Normal }); }
    static void CheckRoot(string root, bool mustBeOwned = false) {
        if (!Path.IsPathRooted(root)) throw new IOException(StudioLanguage.Text("请选择完整的安装路径。","Please select the full installation path.")); root = Path.GetFullPath(root); Program.NoLinks(root); if (Same(root, Path.GetPathRoot(root)) || Same(root, Environment.GetFolderPath(Environment.SpecialFolder.UserProfile))) throw new IOException(StudioLanguage.Text("请选择独立的程序安装目录。","Please select a separate program installation directory."));
        string marker = Path.Combine(root, ".agentsync-install.json"); bool owned = false;
        if (File.Exists(marker)) { var data = Program.Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(marker, Encoding.UTF8)); owned = N.S(data, "applicationId") == AppId; }
        if (mustBeOwned && !owned || !owned && Directory.Exists(root) && Directory.EnumerateFileSystemEntries(root).Any()) throw new IOException(StudioLanguage.Text("目录中已有其他文件，请选择空文件夹；已有安装会自动使用登记路径。","There are other files in the directory. Please select an empty folder; already installed you will automatically use the registration path."));
    }
    internal static void EnsureNoActiveOperations(string profile, string root) {
        string directory = Path.Combine(profile, "profile", "active-operations"); if (!Directory.Exists(directory)) return; Program.NoLinks(directory);
        foreach (string file in Directory.GetFiles(directory, "*.json")) { Program.NoLinks(file); try { var data = Program.Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file)); int pid = Convert.ToInt32(data["pid"]); using (var process = Process.GetProcessById(pid)) { string executable = process.MainModule.FileName; if (Path.GetFullPath(executable).StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException(StudioLanguage.Text("仍有项目或 Agent 操作正在执行，请完成任务后再更新或卸载。","There are still projects or Agent operations in progress. Please update or unmount them after the completion of the task.")); } } catch (ArgumentException) { } catch (System.ComponentModel.Win32Exception) { throw new IOException(StudioLanguage.Text("无法核验当前项目进程，请先关闭 Agent 连接后重试。","Could not close temporary folder: %s")); } }
    }
    internal static string InstallTo(string requested, string profile, string keyPath, bool desktopShortcut) {
        using (var mutex = new Mutex(false, @"Local\AgentSyncStudioInstaller")) { if (!mutex.WaitOne(30000)) throw new IOException(StudioLanguage.Text("另一个安装或更新正在进行，请稍后重试。","Another installation or upgrade is in progress, and please try again later.")); try {
            string registered = InstalledLocation(keyPath), root = Path.GetFullPath(registered ?? requested); CheckRoot(root); EnsureNoActiveOperations(profile, root);
            Version current, next = new Version(BuildInfo.Version); if (Version.TryParse(InstalledVersion(keyPath), out current) && current > next) throw new IOException(StudioLanguage.Text("已安装更新版本，不允许旧安装包覆盖。","An updated version has been installed and the old package is not allowed."));
            Directory.CreateDirectory(root); Program.Install(root, true); string executable = Path.Combine(root, "AgentSync.exe"), temporary = Path.Combine(root, ".AgentSync-update-" + Guid.NewGuid().ToString("N") + ".exe");
            try { File.Copy(Assembly.GetExecutingAssembly().Location, temporary); if (File.Exists(executable)) File.Replace(temporary, executable, null); else File.Move(temporary, executable); } finally { if (File.Exists(temporary)) File.Delete(temporary); }
            File.WriteAllText(Path.Combine(root, ".agentsync-install.json"), Program.Json.Serialize(new { applicationId = AppId, version = BuildInfo.Version, payloadHash = BuildInfo.PayloadHash }), new UTF8Encoding(false));
            using (var key = Registry.CurrentUser.CreateSubKey(keyPath)) { key.SetValue("DisplayName", "AgentSync Studio"); key.SetValue("DisplayVersion", BuildInfo.Version); key.SetValue("Publisher", "AgentSync Studio"); key.SetValue("InstallLocation", root); key.SetValue("DisplayIcon", executable + ",0"); key.SetValue("UninstallString", Program.Quote(executable) + " --uninstall"); key.SetValue("NoModify", 1, RegistryValueKind.DWord); key.SetValue("NoRepair", 1, RegistryValueKind.DWord); key.SetValue("PayloadHash", BuildInfo.PayloadHash); key.SetValue("DesktopShortcut", desktopShortcut ? 1 : 0, RegistryValueKind.DWord); }
            if (keyPath == RegistryPath) { Program.Shortcut(executable); if (desktopShortcut) Link(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "AgentSync Studio.lnk"), executable); }
            return root;
        } finally { mutex.ReleaseMutex(); } }
    }
    static void Link(string path, string executable) { dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")); dynamic link = shell.CreateShortcut(path); link.TargetPath = executable; link.WorkingDirectory = Path.GetDirectoryName(executable); link.IconLocation = executable + ",0"; link.Description = "AgentSync Studio"; link.Save(); }
    static void RemoveLink(string file, string executable) { if (!File.Exists(file)) return; dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")); dynamic link = shell.CreateShortcut(file); if (Same((string)link.TargetPath, executable)) File.Delete(file); }
    static void RemoveEmpty(string root) { Program.NoLinks(root); foreach (string directory in Directory.GetDirectories(root)) { if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0) continue; RemoveEmpty(directory); } if (!Directory.EnumerateFileSystemEntries(root).Any()) Directory.Delete(root); }
    internal static void Remove(string root, string profile, string keyPath, bool stopProcesses) {
        using (var mutex = new Mutex(false, @"Local\AgentSyncStudioInstaller")) { if (!mutex.WaitOne(30000)) throw new IOException(StudioLanguage.Text("安装或更新正在进行。","Installation or upgrading is ongoing.")); try {
            if (!Same(InstalledLocation(keyPath), root)) throw new IOException(StudioLanguage.Text("卸载登记已变化，未删除文件。","The unmounting of the registration has changed and the document has not been deleted.")); CheckRoot(root, true); EnsureNoActiveOperations(profile, root);
            if (stopProcesses) foreach (var process in Process.GetProcesses()) { using (process) { try { if (process.Id == Process.GetCurrentProcess().Id) continue; string file = process.MainModule.FileName; if (!Path.GetFullPath(file).StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) continue; if (process.MainWindowHandle != IntPtr.Zero) { process.CloseMainWindow(); if (!process.WaitForExit(5000)) throw new IOException(StudioLanguage.Text("请先退出正在运行的 AgentSync Studio。","Please exit the running AgentSyncStudio first.")); } else { process.Kill(); process.WaitForExit(5000); } } catch (System.ComponentModel.Win32Exception) { } catch (InvalidOperationException) { } } }
            string runtime = Path.Combine(root, "runtime"); if (Directory.Exists(runtime)) foreach (string directory in Directory.GetDirectories(runtime)) { if (!System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(directory), @"^[0-9]+[.][0-9]+[.][0-9]+-[a-f0-9]{12}(?:[.]damaged-[a-f0-9]{32})?$")) continue; Program.NoLinks(directory); string manifest = Path.Combine(directory, "payload-manifest.json"); if (!File.Exists(manifest)) continue; var entries = Program.Json.Deserialize<Dictionary<string, string>>(File.ReadAllText(manifest)); foreach (string name in entries.Keys) { string file = Program.Target(directory, name); Program.NoLinks(file); if (File.Exists(file)) File.Delete(file); } File.Delete(manifest); RemoveEmpty(directory); }
            string executable = Path.Combine(root, "AgentSync.exe"); if (keyPath == RegistryPath) { RemoveLink(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs", "AgentSync Studio.lnk"), executable); RemoveLink(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "AgentSync Studio.lnk"), executable); }
            if (File.Exists(executable)) File.Delete(executable); File.Delete(Path.Combine(root, ".agentsync-install.json")); Registry.CurrentUser.DeleteSubKeyTree(keyPath, false); if (Directory.Exists(runtime) && !Directory.EnumerateFileSystemEntries(runtime).Any()) Directory.Delete(runtime); if (!Directory.EnumerateFileSystemEntries(root).Any()) Directory.Delete(root);
        } finally { mutex.ReleaseMutex(); } }
    }
}

sealed class InstallForm : Form {
    readonly TextBox location = new TextBox(); readonly CheckBox desktop = new CheckBox { Text = StudioLanguage.Text("创建桌面快捷方式","Create desktop shortcut"), Checked = true, AutoSize = true }, launch = new CheckBox { Text = StudioLanguage.Text("安装完成后启动","Launch after installation"), Checked = true, AutoSize = true }; readonly Label status = new Label { AutoSize = true }; readonly Button install = new RoundButton { Primary = true }; bool busy;
    internal string InstalledPath; internal bool LaunchWhenDone { get { return launch.Checked; } }
    internal InstallForm(string path, bool installed, string version) {
        Text = StudioLanguage.Text("安装 AgentSync Studio","Install AgentSync Studio"); Icon = Program.AppIcon(); Size = new Size(720, 470); MinimumSize = new Size(600, 430); StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi; Font = new Font("Microsoft YaHei UI", 10F); BackColor = Color.FromArgb(245, 247, 251);
        var body = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(30), ColumnCount = 1, RowCount = 7 }; body.RowStyles.Add(new RowStyle(SizeType.Absolute, 60)); body.RowStyles.Add(new RowStyle(SizeType.Absolute, 54)); body.RowStyles.Add(new RowStyle(SizeType.Absolute, 28)); body.RowStyles.Add(new RowStyle(SizeType.Absolute, 46)); body.RowStyles.Add(new RowStyle(SizeType.Absolute, 44)); body.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); body.RowStyles.Add(new RowStyle(SizeType.Absolute, 48)); Controls.Add(body);
        var title = new Label { Text = "AgentSync Studio", AutoSize = true, Font = new Font(Font.FontFamily, 23F, FontStyle.Bold), ForeColor = Color.FromArgb(32, 45, 66) }; body.Controls.Add(title); body.Controls.Add(new Label { Text = installed ? StudioLanguage.Text("已安装 ","Installed ") + version + StudioLanguage.Text("。本次会更新或修复原位置，项目和账号配置保留。",". Update or repair in place without changing your projects or account settings.") : StudioLanguage.Text("项目协作与 Agent 工作台\n安装到当前 Windows 账号，无需管理员权限。","Project and AI agent workspace\nInstalls for this Windows user without administrator privileges."), AutoSize = true, ForeColor = Color.FromArgb(113, 128, 151) }); body.Controls.Add(new Label { Text = StudioLanguage.Text("安装位置","Install location"), AutoSize = true });
        var row = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2 }; row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); row.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 100)); location.Text = path; location.ReadOnly = installed; location.Dock = DockStyle.Fill; var browse = new RoundButton { Text = StudioLanguage.Text("选择目录","Browse"), Dock = DockStyle.Fill, Enabled = !installed }; row.Controls.Add(location); row.Controls.Add(browse); body.Controls.Add(row);
        var choices = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true }; choices.Controls.Add(desktop); choices.Controls.Add(launch); body.Controls.Add(choices); status.ForeColor = Color.FromArgb(113, 128, 151); status.MaximumSize = new Size(620, 0); body.Controls.Add(status);
        var footer = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft }; install.Text = installed ? StudioLanguage.Text("更新 / 修复安装","Update or repair") : StudioLanguage.Text("立即安装","Install"); install.Width = 170; install.Height = 42; var cancel = new RoundButton { Text = StudioLanguage.Text("取消","Cancel"), Width = 90, Height = 42 }; footer.Controls.Add(install); footer.Controls.Add(cancel);
        var language = new RoundButton { Text = StudioLanguage.Text("English", "简体中文"), Width = 114, Height = 42 };
        language.Click += delegate { if (busy) return; StudioLanguage.Select(StudioLanguage.Text("en", "zh-CN")); DialogResult = DialogResult.Retry; Close(); };
        footer.Controls.Add(language); body.Controls.Add(footer); cancel.Click += delegate { Close(); }; browse.Click += delegate { using (var dialog = new FolderBrowserDialog { Description = StudioLanguage.Text("选择空的程序安装目录","Select an empty installation folder"), ShowNewFolderButton = true }) if (dialog.ShowDialog(this) == DialogResult.OK) location.Text = dialog.SelectedPath; };
        install.Click += async delegate { if (busy) return; busy = true; install.Enabled = cancel.Enabled = browse.Enabled = false; status.Text = StudioLanguage.Text("正在校验并安装，请稍候…","Verifying and installing…"); try { string selected = location.Text; bool shortcut = desktop.Checked; InstalledPath = await Task.Run(() => DesktopInstaller.InstallTo(selected, DesktopInstaller.Profile, DesktopInstaller.RegistryPath, shortcut)); DialogResult = DialogResult.OK; Close(); } catch (Exception error) { status.Text = error.Message; } finally { busy = false; install.Enabled = cancel.Enabled = true; browse.Enabled = !installed; } }; FormClosing += delegate(object sender, FormClosingEventArgs e) { if (busy && DialogResult != DialogResult.OK) e.Cancel = true; };
    }
}
sealed class UninstallForm : Form {
    internal UninstallForm(string path) { Text = StudioLanguage.Text("卸载 AgentSync Studio","Uninstall AgentSync Studio"); Icon = Program.AppIcon(); Size = new Size(620, 300); StartPosition = FormStartPosition.CenterScreen; Font = new Font("Microsoft YaHei UI", 10F); var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(24), FlowDirection = FlowDirection.TopDown, WrapContents = false }; Controls.Add(panel); panel.Controls.Add(new Label { Text = StudioLanguage.Text("卸载 AgentSync Studio","Uninstall AgentSync Studio"), Font = new Font(Font, FontStyle.Bold), AutoSize = true }); panel.Controls.Add(new Label { Text = StudioLanguage.Text("将关闭本程序与本机 MCP 连接，并删除安装文件。\n项目文件与账号配置会保留。请先完成正在执行的任务。\n\n安装位置：","This application will be closed to connect to this machine MCP and remove the installed file.\nThe project document and account configuration will be maintained. Please complete the task you are working on.\n\nOrganisation") + path, MaximumSize = new Size(540, 0), AutoSize = true, Margin = new Padding(0, 16, 0, 20) }); var row = new FlowLayoutPanel { AutoSize = true }; var remove = new RoundButton { Text = StudioLanguage.Text("确认卸载","Uninstall"), Primary = true, Width = 130, Height = 42 }; var cancel = new RoundButton { Text = StudioLanguage.Text("取消","Cancel"), Width = 100, Height = 42 }; row.Controls.Add(remove); row.Controls.Add(cancel); panel.Controls.Add(row); remove.Click += delegate { DialogResult = DialogResult.OK; Close(); }; cancel.Click += delegate { Close(); }; }
}
