using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class NativeStudioForm {
    void RenderPage() {
        switch (page) {
            case "admin": AdminProjects(); break; case "accounts": Accounts(); break; case "recycle": Recycle(); break;
            case "overview": Overview(); break; case "dashboard": Dashboard(); break; case "tasks": TaskBoard(); break; case "all-tasks": AllTasks(); break;
            case "team": case "members": Team(); break; case "materials": Materials(); break; case "tools": Tools(); break; case "discussions": Deliveries(); break;
            case "settings": Settings(); break; case "roles": RoleSettings(); break; case "permissions": Team(); break; case "integrations": Integrations(); break;
            case "rules": Rules(); break; case "workflow": Workflow(); break; case "archive": Retention(); break; case "project-recycle": ProjectRecycle(); break;
            case "agents": Agents(); break; case "account": Account(); break; case "guide": Guide(); break;
            default: Empty("请选择项目和功能。"); break;
        }
    }
    RoundButton Do(string text, Func<Task> action, bool primary = false, bool danger = false) { return Theme.Button(text, () => { var ignored = Safe(action); }, primary, danger); }
    void AdminProjects() {
        DataGridView table = null;
        Title("项目管理", "选择项目后进入任务、成员与项目设置。", Do("＋ 创建项目", NewProject, true), Theme.Button("进入所选项目", () => { var row = Selected(table); if (row != null) GoProject(N.S(row, "id")); }), Do("分配管理员", async () => { var row = Selected(table); if (row != null) await AssignManagers(row); }), Do("删除项目", async () => { var row = Selected(table); if (row != null) await Remove("/projects/" + N.S(row, "id"), N.S(row, "name"), "项目进入回收站，任务、资料和远端仓库保留。"); }, false, true));
        table = Table(new[] { "项目名称", "项目代号", "项目管理员", "成员", "任务" }, N.Rows(state, "management.projects").Where(item => N.Get(item, "deletedAt") == null), row => new object[] { N.S(row, "name"), N.S(row, "code"), String.Join("、", N.Rows(row, "managers").Select(item => N.S(item, "name"))), N.Get(row, "members"), N.Rows(row, "tasks").Count }, row => GoProject(N.S(row, "id")));
    }
    async Task NewProject() {
        var values = Edit("创建项目", "先创建项目和规范，版本库可稍后设置。", new Field("name", "项目名称", "", "text", null, true), new Field("code", "项目代号", "", "text", null, true), new Field("description", "项目说明", "", "area", null, true), new Field("rules", "项目规范", "# 项目规范\n", "area", null, true), new Field("vcs", "版本管理", "", "select", Choices("", "暂不设置", "git", "Git / Gitee", "p4", "P4", "svn", "SVN")), new Field("repositoryName", "版本库名称", "主仓库"), new Field("repository", "仓库地址 / P4 服务地址"), new Field("branch", "分支 / 完整 P4 Stream", "main"));
        if (values == null) return; if (N.S(values, "vcs") == "") values["vcs"] = null; var result = await Api("/projects", "POST", values); projectId = N.S(result, "id"); await Refresh(); GoProject(projectId, "materials");
    }
    async Task AssignManagers(Dictionary<string, object> project) {
        var choices = N.Rows(state, "users").Where(user => !N.B(user, "disabled") && N.Get(user, "deletedAt") == null && new[] { "admin", "projectAdmin" }.Contains(N.S(user, "accountType"))).Select(user => new Choice(N.S(user, "id"), N.S(user, "name") + " · " + N.S(user, "username"))).ToList();
        var input = Edit("分配项目管理员", "可选择多位已启用的平台管理员或项目管理员。", new Field("userIds", "项目管理员", N.Rows(project, "managers").Select(user => N.S(user, "id")).ToArray(), "multi", choices)); if (input != null) await Change("/projects/" + N.S(project, "id") + "/assign-manager", "POST", input);
    }
    void Accounts() {
        DataGridView table = null;
        Title("账号管理", "维护平台账号、账号类型和启用状态。", Do("＋ 新建账号", async () => await EditAccount(null), true), Do("编辑账号", async () => { var row = Selected(table); if (row != null) await EditAccount(row); }), Do("重置密码", async () => { var row = Selected(table); if (row != null && Confirm("重置“" + N.S(row, "username") + "”的密码为默认密码？")) await Change("/admin/accounts/" + N.S(row, "id") + "/reset-password", "POST", N.D()); }), Do("启用 / 停用", async () => { var row = Selected(table); if (row != null) await Change("/admin/accounts/" + N.S(row, "id"), "PATCH", N.D("disabled", !N.B(row, "disabled"))); }), Do("删除账号", async () => { var row = Selected(table); if (row != null) await Remove("/admin/accounts/" + N.S(row, "id"), N.S(row, "name"), "账号进入回收站，项目、任务和历史署名保留。"); }, false, true));
        table = Table(new[] { "姓名", "账号", "账号类型", "状态", "已加入项目", "未完成任务" }, N.Rows(state, "management.accounts").Where(row => N.Get(row, "deletedAt") == null), row => new object[] { N.S(row, "name"), N.S(row, "username"), N.Account(N.S(row, "accountType")), N.B(row, "disabled") ? "已停用" : "已启用", String.Join("、", N.Strings(N.Get(row, "projects"))), N.Get(row, "pendingTasks") }, row => { var ignored = Safe(async () => await EditAccount(row)); });
    }
    async Task EditAccount(Dictionary<string, object> account) {
        var input = Edit(account == null ? "新建账号" : "编辑账号", "账号类型决定平台管理权限，职责角色在项目内设置。", new Field("name", "姓名", N.S(account, "name"), "text", null, true), new Field("username", "账号", N.S(account, "username"), "text", null, true), new Field("accountType", "账号类型", account == null ? "member" : N.S(account, "accountType"), "select", Choices("member", "普通", "projectAdmin", "项目管理员", "admin", "管理员")), new Field("password", "初始密码（新账号必填）", "", "password"));
        if (input == null) return; if (account != null) { input.Remove("username"); input.Remove("password"); } await Change("/admin/accounts" + (account == null ? "" : "/" + N.S(account, "id")), account == null ? "POST" : "PATCH", input);
    }
    void Recycle() {
        Title("回收站", "恢复已删除的项目和账号，或在核对后彻底删除。任务回收站位于对应项目设置。 ");
        var rows = N.Rows(state, "management.projects").Where(row => N.Get(row, "deletedAt") != null).Select(row => { var copy = N.D("id", N.Get(row, "id"), "name", N.Get(row, "name"), "confirm", N.Get(row, "code"), "kind", "projects", "at", N.Get(row, "deletedAt")); return copy; }).Concat(N.Rows(state, "management.accounts").Where(row => N.Get(row, "deletedAt") != null).Select(row => N.D("id", N.Get(row, "id"), "name", N.Get(row, "name"), "confirm", N.Get(row, "username"), "kind", "accounts", "at", N.Get(row, "deletedAt")))).ToList();
        DataGridView grid = null; var controls = Theme.Row(); controls.Controls.Add(Do("恢复所选记录", async () => { var row = Selected(grid); if (row == null) return; await Change((N.S(row, "kind") == "projects" ? "/projects/" : "/admin/accounts/") + N.S(row, "id") + "/restore", "POST", N.D()); })); controls.Controls.Add(Do("彻底删除", async () => { var row = Selected(grid); if (row != null) await Purge((N.S(row, "kind") == "projects" ? "/projects/" : "/admin/accounts/") + N.S(row, "id") + "/purge", N.S(row, "confirm")); }, false, true)); content.Controls.Add(controls);
        grid = Table(new[] { "名称", "类型", "删除时间" }, rows, row => new object[] { N.S(row, "name"), N.S(row, "kind") == "projects" ? "项目" : "账号", N.Date(N.Get(row, "at")) });
    }
    async Task Purge(string path, string name) { var input = Edit("彻底删除", "此操作不可恢复。请输入“" + name + "”确认。", new Field("confirm", "确认名称", "", "text", null, true)); if (input != null) await Change(path, "DELETE", input); }
    void Overview() {
        Title("项目总览", "只显示我加入的项目。同一项目可接入多台电脑、多个目录。", Theme.Button("一键项目接入", () => ShowPage("onboarding"), true));
        var row = Theme.Row(); row.MaximumSize = new Size(content.Width, 0); foreach (var project in Projects) { var card = Theme.Card(content.Width < 760 ? content.Width - 24 : (content.Width - 55) / 2); var column = Theme.Column(); column.Width = card.Width - 42; column.Controls.Add(Theme.Text(N.S(project, "name"), 17, true)); column.Controls.Add(Theme.Text(N.S(project, "code"), 9, false, Theme.Blue)); column.Controls.Add(Theme.Text(N.S(project, "description"), 10, false, Theme.Muted, column.Width)); column.Controls.Add(Theme.Text(N.Rows(project, "tasks").Count + " 个任务  ·  " + N.Rows(project, "members").Count + " 位成员", 10, false, Theme.Muted)); var target = N.S(project, "id"); column.Controls.Add(Theme.Button("进入项目", () => GoProject(target), true)); card.Controls.Add(column); row.Controls.Add(card); } content.Controls.Add(row); if (!Projects.Any()) Empty("当前尚未加入项目，请联系项目管理员。"); CheckoutCopies(false);
    }
    void Dashboard() {
        Title(N.S(Project, "name"), N.S(Project, "description"), Theme.Button("任务看板", () => ShowPage("tasks"), true), Theme.Button("一键接入当前项目", () => ShowPage("onboarding")));
        var row = Theme.Row(); var tasks = N.Rows(Project, "tasks"); foreach (var item in new[] { new { Count = tasks.Count, Name = "项目任务" }, new { Count = tasks.Count(task => N.S(task, "status") == "active"), Name = "进行中" }, new { Count = tasks.Count(task => N.S(task, "status") == "review"), Name = "等待验收" }, new { Count = N.Rows(Project, "members").Count, Name = "项目成员" } }) { var card = Theme.Card((content.Width - 70) / (content.Width < 760 ? 2 : 4)); var column = Theme.Column(); column.Controls.Add(Theme.Text(item.Count.ToString(), 28, true, Theme.Blue)); column.Controls.Add(Theme.Text(item.Name, 10, false, Theme.Muted)); card.Controls.Add(column); row.Controls.Add(card); } content.Controls.Add(row);
        Section("项目规范", N.S(Project, "rules")); var latest = SectionBody("近期动态"); foreach (var item in N.Rows(Project, "events").AsEnumerable().Reverse().Take(8)) latest.Controls.Add(Theme.Text(N.Date(N.Get(item, "at")) + "  " + N.S(item, "type") + "  " + N.S(item, "detail"), 10, false, Theme.Muted, latest.Width)); CheckoutCopies(true);
    }
    void Settings() {
        Title("项目设置", "人员、角色、版本库、规范和工作流设置集中在这里。 "); var row = Theme.Row(); row.MaximumSize = new Size(content.Width, 0); foreach (string key in new[] { "members", "permissions", "roles", "integrations", "rules", "workflow", "archive", "project-recycle" }) { string target = key; var card = Theme.Card(280); card.Controls.Add(Theme.Button(PageName(target), () => ShowPage(target))); row.Controls.Add(card); } content.Controls.Add(row);
    }
    void Account() {
        Title("账号设置", "维护本人账号和登录安全。", Do("修改密码", async () => { var input = Edit("修改密码", "请输入当前密码，并核对两次新密码。", new Field("oldPassword", "当前密码", "", "password", null, true), new Field("newPassword", "新密码", "", "password", null, true), new Field("confirmPassword", "确认新密码", "", "password", null, true)); if (input == null) return; if (N.S(input, "newPassword") != N.S(input, "confirmPassword")) throw new Exception("两次输入的新密码不一致"); await Api("/account/password", "POST", input); Notice("密码已更新，请重新登录。"); state = N.D(); ShowLogin(); }, true));
        Section("账号信息", "姓名：" + Person(UserId) + "\n账号：" + N.S(User, "username") + "\n账号类型：" + N.Account(N.S(User, "accountType")) + "\n服务器：" + origin + "\n桌面版本：" + BuildInfo.Version);
    }
    void Guide() { Title("使用指南", "原生 Windows 客户端，全部业务操作直接连接团队后台。"); Section("一键项目接入", "登录后选择本机接入与设置，指定项目、目录和 Agent，一键完成拉取或绑定、项目级 MCP、插件与两个技能安装、自检，并请求打开 Agent。首次信任项目及已有对话重新加载按客户端提示完成。"); Section("任务与节点", "在任务看板查看任务、输入资料、节点和历史。AI 节点自动上报后台；版本库提交仍需人员准备、核对并确认。人员交接由接收人明确接收，原作者保留。"); Section("管理与设置", "平台管理员管理账号和项目；项目管理员管理成员、角色、版本库授权、规范及工作流。权限始终由后台检查，本机配置不授予额外权限。"); }
    void Agents() { Title("Agent 接入", "本机运行环境与项目上下文由桌面客户端管理。", Theme.Button("一键接入 / 更新并安装", () => ShowPage("onboarding"), true), Theme.Button("本机设置与软件更新", () => { ShowPage("onboarding"); onboarding.ShowSettings(1); }), Do("权限申请与集成", Collaboration)); var owned = N.Rows(Project, "tasks").Where(task => N.S(task, "ownerId") == UserId).ToList(); Table(new[] { "本人任务", "状态", "Agent", "模型" }, owned, task => new object[] { N.S(task, "title"), N.State(N.S(task, "status")), N.S(task, "tool"), N.S(task, "model") }, task => OpenTask(task)); }
}



