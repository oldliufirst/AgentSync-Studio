using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class NativeStudioForm {
    void TaskBoard() {
        var actions = new List<Control> { Do("更新工作区任务", async () => await Local("sync", "tasks")) }; if (Admin) actions.Add(Do("＋ 发布任务", async () => await TaskEditor(null, null), true));
        Title("任务看板", "新分配、转交给我的任务和任务附件统一更新到本机账号目录。", actions.ToArray());
        var filters = Theme.Row(); foreach (string item in new[] { "all", "mine" }) { string key = item; filters.Controls.Add(Theme.Button(item == "all" ? "全部任务" : "我的任务", () => { taskFilter = key; Render(); }, taskFilter == item)); }
        var search = new TextBox { Text = taskSearch, Width = 310, Font = Theme.Font(), Margin = new Padding(12, 6, 10, 0) }; filters.Controls.Add(search); filters.Controls.Add(Theme.Button("搜索", () => { taskSearch = search.Text.Trim(); Render(); })); content.Controls.Add(filters);
        var list = N.Rows(Project, "tasks").Where(task => (taskFilter != "mine" || N.S(task, "ownerId") == UserId) && (taskSearch.Length == 0 || (N.S(task, "title") + N.S(task, "description") + Person(N.S(task, "ownerId"))).IndexOf(taskSearch, StringComparison.OrdinalIgnoreCase) >= 0)).ToList();
        var board = new NativeTaskBoard(list, N.S(Project, "code"), Person, task => NodeRecords(task).Count) { Width = content.Width - 20, Height = Math.Max(380, pageHost.ClientSize.Height - 270), Margin = new Padding(0, 0, 0, 14) }; board.OpenTask += OpenTask; content.Controls.Add(board);
    }
    void AllTasks() { Title("总任务", "按项目查看负责人、日期、状态与节点记录。"); foreach (var project in Projects) { var source = project; content.Controls.Add(Theme.Text(N.S(project, "name"), 14, true)); Table(new[] { "任务", "负责人", "状态", "起止日期", "节点记录" }, N.Rows(project, "tasks"), task => new object[] { N.S(task, "title"), Person(N.S(task, "ownerId")), N.State(N.S(task, "status")), N.S(task, "startDate") + " → " + N.S(task, "endDate"), NodeRecords(task).Count }, task => { GoProject(N.S(source, "id"), "tasks"); OpenTask(task); }, 270); } }
    async Task TaskEditor(Dictionary<string, object> task, Dictionary<string, object> parent) {
        var source = task ?? parent ?? N.D(); var fields = new List<Field> { new Field("title", "任务标题", task == null ? "" : N.Get(task, "title"), "text", null, true), new Field("workType", "当前任务类型 / 工作内容", N.Get(source, "workType"), "area"), new Field("description", "任务说明与验收标准", N.Get(task, "description"), "area", null, true), new Field("repositoryId", "所属版本库（可选）", N.Get(source, "repositoryId"), "select", Repositories(Project)), new Field("priority", "优先级", N.Get(source, "priority") ?? "P1", "select", Choices("P0", "P0 · 紧急", "P1", "P1 · 标准", "P2", "P2 · 低")), new Field("startDate", "开始日期", N.Get(task, "startDate"), "date"), new Field("endDate", "结束日期", N.Get(task, "endDate"), "date"), new Field("executionMode", "执行方式", N.Get(task, "executionMode") ?? "document", "select", Choices("document", "AI 根据项目文档定位目录", "manual", "固定执行目录（兼容旧任务）")), new Field("paths", "固定执行目录（仅固定目录模式使用）", N.Get(source, "paths"), "lines") };
        foreach (var field in fields.Where(item => new[] { "executionMode", "paths" }.Contains(item.Key))) field.Group = "高级：执行方式与固定目录";
        if (task == null) { fields.Insert(1, new Field("ownerId", "负责人（可选）", N.Get(source, "ownerId"), "select", People(Project, true))); fields.Add(new Field("attachments", "发布后添加资料文件", false, "bool")); }
        var input = Edit(task != null ? "编辑任务" : parent != null ? "拆分子任务" : "发布任务", "已有资料、原作者与历史保留。文档定位模式由 AI 结合项目规范确定目录。", fields.ToArray()); if (input == null) return;
        if (task != null) { input["editVersion"] = N.Get(task, "editVersion"); input["expectedAssignmentVersion"] = N.Get(task, "assignmentVersion"); await Change(Base + "/tasks/" + N.S(task, "id") + "/definition", "PATCH", input); }
        else { bool attachments = N.B(input, "attachments"); input.Remove("attachments"); if (parent != null) input["parentId"] = N.Get(parent, "id"); var result = await Api(Base + "/tasks", "POST", input); if (attachments) await UploadFiles(Base + "/tasks/" + N.S(result, "id") + "/resources/upload"); await Refresh(); Render(); }
    }
    async Task TaskStatus(Dictionary<string, object> task) {
        string current = N.S(task, "status"); var allowed = Admin ? new[] { "todo", "active", "blocked", "review", "done" } : current == "todo" || current == "blocked" || current == "review" || current == "done" ? new[] { "active" } : new[] { "blocked", "review" };
        var input = Edit("更新任务状态", "完成任务需要管理人员验收；阻塞和重新开启请留下原因。", new Field("status", "状态", current, "select", allowed.Select(value => new Choice(value, N.State(value))).ToList()), new Field("reason", "变更原因", "", "area")); if (input != null) await Change(Base + "/tasks/" + N.S(task, "id"), "PATCH", input);
    }
    NativeWindow BuildTaskWindow(Dictionary<string, object> task) {
        var window = new NativeWindow(N.S(task, "title"), 1200, 880); string target = Base + "/tasks/" + N.S(task, "id"); bool owner = N.S(task, "ownerId") == UserId;
        window.Body.Controls.Add(Theme.Text(N.S(task, "title"), 22, true)); window.Body.Controls.Add(Theme.Text(N.S(Project, "code") + "-" + N.S(task, "number").PadLeft(3, '0') + " · " + Person(N.S(task, "ownerId")) + " · " + N.State(N.S(task, "status")) + " · " + N.S(task, "priority"), 10, false, Theme.Muted)); var actions = Theme.Row();
        if (owner || Admin) actions.Controls.Add(window.Command("更新状态", async () => { await TaskStatus(task); window.Close(); }));
        if (owner) actions.Controls.Add(Theme.Button("Agent 接入", () => { window.Close(); ShowPage("onboarding"); }, true));
        if (Admin) { actions.Controls.Add(window.Command("编辑任务", async () => { await TaskEditor(task, null); window.Close(); })); actions.Controls.Add(window.Command("拆分任务", async () => { await TaskEditor(null, task); window.Close(); })); actions.Controls.Add(window.Command("重新分配", async () => { var input = Edit("分配任务负责人", "资料、成果和历史随任务移交，旧 Agent 上下文立即失效。", new Field("ownerId", "接收人", N.Get(task, "ownerId"), "select", People(Project), true)); if (input != null) { await Change(target, "PATCH", input); window.Close(); } })); actions.Controls.Add(window.Command("删除任务", async () => { await Remove(target, N.S(task, "title"), "任务与子任务进入回收站，历史可恢复。"); window.Close(); }, false, true)); }
        actions.Controls.Add(window.Command("导出 MD", async () => await Download(target + "/export", N.S(Project, "code") + "-" + N.S(task, "number") + ".md"))); window.Body.Controls.Add(actions);
        var tabs = new TabControl { Multiline = true, Width = 1090, Height = 620, Font = Theme.Font(), Padding = new Point(18, 10) }; window.Body.Controls.Add(tabs); var pages = new List<FlowLayoutPanel>(); foreach (string title in new[] { "任务详情", "输入资料", "节点记录", "任务讨论", "交接", "历史" }) { var tab = new TabPage(title) { BackColor = Color.White, AutoScroll = true, Padding = new Padding(20) }; var body = Theme.Column(); body.Width = 1010; tab.Controls.Add(body); tabs.TabPages.Add(tab); pages.Add(body); }
        pages[0].Controls.Add(Theme.Text("要求与验收", 14, true)); pages[0].Controls.Add(Theme.Text(N.S(task, "description"), 11, false, Theme.Ink, 1000)); pages[0].Controls.Add(Theme.Text("开始日期：" + N.S(task, "startDate") + "　结束日期：" + N.S(task, "endDate") + "\n任务类型：" + N.S(task, "workType") + "\n执行目录：" + String.Join("、", N.Strings(N.Get(task, "paths"))) + "\n文档依据：" + N.S(task, "executionPlan.basis") + "\nAgent：" + N.S(task, "tool") + " · " + N.S(task, "model") + "\n分配版本：v" + N.S(task, "assignmentVersion"), 10, false, Theme.Muted, 1000));
        if (owner) pages[0].Controls.Add(window.Command("选择工具与模型", async () => { var input = Edit("任务 Agent 配置", "工具和模型由当前负责人选择，配置变更后重新读取上下文。", new Field("tool", "Agent 工具", N.Get(task, "tool"), "select", Choices("ChatGPT", "ChatGPT", "Codex", "Codex", "Claude Code", "Claude Code", "DeepSeek Harness", "DeepSeek Harness", "本地模型", "本地模型", "自定义", "自定义")), new Field("model", "模型", N.Get(task, "model"), "text", null, true)); if (input != null) { await Change(target, "PATCH", input); window.Close(); } }));
        if (Admin && N.S(task, "status") == "review") pages[0].Controls.Add(window.Command("要求返工", async () => { var input = Edit("要求返工", "退回进行中并记录本轮验收原因。", new Field("reason", "返工原因", "", "area", null, true)); if (input != null) { input["requestId"] = Guid.NewGuid().ToString(); await Change(target + "/rework", "POST", input); window.Close(); } }, false, true));
        foreach (var entry in N.Rows(Project, "tasks").Where(item => N.S(item, "parentId") == N.S(task, "id"))) { var child = entry; pages[0].Controls.Add(Theme.Button("子任务：" + N.S(child, "title"), () => { window.Close(); OpenTask(child); })); }
        if (owner || Admin) { var resources = Theme.Row(); resources.Controls.Add(window.Command("追加说明 / MD", async () => { var input = Edit("追加任务资料", "新资料会使旧 Agent 上下文失效。", new Field("name", "资料名称", "", "text", null, true), new Field("content", "资料内容", "", "area", null, true)); if (input != null) { await Change(target + "/resources", "POST", input); window.Close(); } })); resources.Controls.Add(window.Command("上传资料文件", async () => { await UploadFiles(target + "/resources/upload"); await Refresh(); Render(); window.Close(); })); pages[1].Controls.Add(resources); }
        foreach (var entry in N.Rows(task, "resources")) { var resource = entry; pages[1].Controls.Add(Theme.Text(N.S(resource, "name") + " · " + Person(N.S(resource, "authorId")), 12, true)); if (N.S(resource, "content").Length > 0) NativeLayout.Text(pages[1], "展开 / 收起资料内容", N.S(resource, "content"), 1000); var row = Theme.Row(); if (N.S(resource, "kind") == "file") row.Controls.Add(window.Command("查看 / 下载", async () => { OpenResource(resource, target + "/resources/" + N.S(resource, "id")); await Task.FromResult(0); })); if (owner || Admin) row.Controls.Add(window.Command("删除资料", async () => { await Remove(target + "/resources/" + N.S(resource, "id"), N.S(resource, "name")); window.Close(); }, false, true)); pages[1].Controls.Add(row); }
        TaskNodes(window, pages[2], task);
        pages[3].Controls.Add(window.Command("添加讨论", async () => { await NewDiscussion(N.S(task, "id")); window.Close(); }, true)); foreach (var entry in N.Rows(Project, "discussions").Where(item => N.S(item, "taskId") == N.S(task, "id"))) { var discussion = entry; pages[3].Controls.Add(Theme.Text(Person(N.S(discussion, "authorId")) + " · " + N.Date(N.Get(discussion, "at")) + "\n" + N.S(discussion, "markdown"), 10, false, Theme.Ink, 1000)); if (Admin || N.S(discussion, "authorId") == UserId) pages[3].Controls.Add(window.Command("删除讨论", async () => { await Remove(Base + "/discussions/" + N.S(discussion, "id"), "任务讨论"); window.Close(); }, false, true)); }
        foreach (var handoff in N.Rows(task, "handoffs")) pages[4].Controls.Add(Theme.Text(Person(N.S(handoff, "from")) + " → " + Person(N.S(handoff, "to")) + " · " + N.Date(N.Get(handoff, "at")) + "\n" + N.S(handoff, "markdown"), 11, false, Theme.Ink, 1000));
        foreach (var entry in N.Rows(Project, "events").Where(item => N.S(item, "taskId") == N.S(task, "id")).AsEnumerable().Reverse()) pages[5].Controls.Add(Theme.Text(N.Date(N.Get(entry, "at")) + " · " + Person(N.S(entry, "userId")) + " · " + N.S(entry, "type") + "\n" + N.S(entry, "detail"), 10, false, Theme.Ink, 1000)); foreach (var edit in N.Rows(task, "edits").AsEnumerable().Reverse()) NativeLayout.Text(pages[5], "任务编辑 · " + N.Date(N.Get(edit, "at")), "修改前\n" + FormatObject(N.Get(edit, "before")) + "\n修改后\n" + FormatObject(N.Get(edit, "after")), 1000);
        return window;
    }
    void OpenTask(Dictionary<string, object> task) { using (var window = BuildTaskWindow(task)) window.ShowDialog(this); }
}








