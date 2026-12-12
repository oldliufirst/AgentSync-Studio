using System;
using System.Linq;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class NativeStudioForm {
    List<Dictionary<string, object>> NodeRecords(Dictionary<string, object> task) {
        var records = N.Rows(task, "nodes").Select(item => new Dictionary<string, object>(item)).ToList();
        foreach (string kind in new[] { "reports", "outputs" }) foreach (var item in N.Rows(task, kind)) { string id = N.S(item, "nodeId"); if (id.Length == 0) id = N.S(item, "id"); var record = records.FirstOrDefault(node => N.S(node, "id") == id); if (record == null) { record = N.D("id", id, "authorId", N.Get(item, "authorId"), "createdAt", N.Get(item, "at")); records.Add(record); } if (!record.ContainsKey(kind)) record[kind] = new List<Dictionary<string, object>>(); ((List<Dictionary<string, object>>)record[kind]).Add(item); }
        return records;
    }
    void TaskNodes(NativeWindow window, FlowLayoutPanel body, Dictionary<string, object> task) {
        bool owner = N.S(task, "ownerId") == UserId; string target = Base + "/tasks/" + N.S(task, "id"); var actions = Theme.Row();
        if (owner) { actions.Controls.Add(window.Command("连接本机节点", async () => await LocalNodes(task), true)); actions.Controls.Add(window.Command("添加节点记录", async () => { var input = Edit("添加节点记录", "保存节点说明，可附加后台文件；版本提交仍需人员审核。", new Field("name", "节点标题", "", "text", null, true), new Field("description", "节点说明", "", "area", null, true), new Field("path", "成果相对路径（可选）") { Group = "关联仓库文件或版本（仅文字记录）" }, new Field("revision", "已有版本号（可选）") { Group = "关联仓库文件或版本（仅文字记录）" }, new Field("attachments", "保存后添加附件", false, "bool")); if (input == null) return; bool attachments = N.B(input, "attachments"); input.Remove("attachments"); var result = await Api(target + "/outputs", "POST", input); if (attachments) await UploadFiles(target + "/outputs/upload?nodeId=" + Uri.EscapeDataString(N.S(result, "nodeId")) + "&kind=files"); await Refresh(); Render(); window.Close(); })); actions.Controls.Add(window.Command("步骤总结", async () => { var input = Edit("添加步骤总结", "记录完成内容、验证结果和下一步。", new Field("markdown", "总结正文", "", "area", null, true)); if (input != null) { await Change(target + "/reports", "POST", input); window.Close(); } })); }
        body.Controls.Add(actions);
        foreach (var record in NodeRecords(task).AsEnumerable().Reverse()) { var node = record; var card = new NativeDisclosure(N.S(record, "summary.title").Length > 0 ? N.S(record, "summary.title") : "阶段节点 · " + Person(N.S(record, "authorId")), 1000); var column = card.Body; column.Width = 950; var summary = N.Obj(N.Get(node, "summary")); string title = N.S(summary, "title"); if (title.Length == 0) title = N.Rows(node, "outputs").Select(output => N.S(output, "name")).FirstOrDefault() ?? "步骤总结";
            column.Controls.Add(Theme.Text(title, 14, true)); column.Controls.Add(Theme.Text(Person(N.S(node, "authorId")) + " · " + N.Date(N.Get(node, "createdAt")) + " · " + N.S(node, "startDate") + " → " + N.S(node, "endDate"), 9, false, Theme.Muted));
            var parts = Theme.Row(); var document = Theme.Column(); document.Width = 455; var version = Theme.Column(); version.Width = 455; parts.Controls.Add(document); parts.Controls.Add(version); column.Controls.Add(parts); document.Controls.Add(Theme.Text("后台总结与附件", 12, true)); document.Controls.Add(Theme.Text(FormatObject(summary), 10, false, Theme.Ink, 440)); foreach (var report in N.Rows(node, "reports")) document.Controls.Add(Theme.Text(N.S(report, "markdown"), 10, false, Theme.Ink, 440));
            foreach (var entry in N.Rows(node, "outputs")) { var output = entry; document.Controls.Add(Theme.Text(N.S(output, "name") + "\n" + N.S(output, "description"), 10, false, Theme.Ink, 440)); var row = Theme.Row(); if (N.Get(output, "blobId") != null || N.S(output, "kind") == "file" || N.S(output, "kind") == "image") row.Controls.Add(window.Command("查看附件", async () => { OpenResource(output, target + "/outputs/" + N.S(output, "id")); await Task.FromResult(0); })); if (Admin || owner) row.Controls.Add(window.Command("删除附件", async () => { await Remove(target + "/outputs/" + N.S(output, "id"), N.S(output, "name")); window.Close(); }, false, true)); document.Controls.Add(row); }
            version.Controls.Add(Theme.Text("版本库项目文件", 12, true)); var vcs = N.Get(node, "version") ?? N.Get(node, "p4"); version.Controls.Add(Theme.Text(vcs == null ? "尚无版本库提交回执。" : FormatObject(vcs), 10, false, Theme.Ink, 440));
            if (Admin || owner) column.Controls.Add(window.Command("删除此节点记录", async () => { await Remove(target + "/nodes/" + N.S(node, "id"), title, "删除后台记录和关联附件，已有版本库提交及项目文件保留。"); window.Close(); }, false, true)); body.Controls.Add(card);
        }
    }
    async Task LocalNodes(Dictionary<string, object> task) {
        var copies = N.Rows(state, "checkouts").Where(copy => N.S(copy, "projectId") == N.S(Project, "id") && N.S(copy, "ownerId") == UserId && N.S(copy, "deviceId") == N.S(state, "desktopDevice.deviceId") && !N.B(copy, "projectDeleted") && N.B(copy, "projectAccessible")).ToList();
        if (copies.Count == 0) { Notice("请先一键接入当前项目，再连接本机节点。"); ShowPage("onboarding"); return; }
        var input = Edit("连接本机节点", "读取当前账号、当前电脑上已登记的项目目录。", new Field("checkoutId", "本机项目副本", N.Get(copies[0], "id"), "select", copies.Select(copy => new Choice(N.Get(copy, "id"), N.S(copy, "localPath"))).ToList(), true)); if (input == null) return; var selectedCopy = copies.First(copy => N.S(copy, "id") == N.S(input, "checkoutId"));
        var response = await worker.Call("connect-review", new { projectId = N.S(Project, "id"), taskId = N.S(task, "id"), checkoutId = N.S(selectedCopy, "id"), localPath = N.S(selectedCopy, "localPath") }); string reviewId = N.S(response, "reviewId");
        using (var window = new NativeWindow("本机节点审核 · " + N.S(task, "title"), 1250, 900)) {
            window.Body.Controls.Add(Theme.Text("本机节点审核", 21, true)); window.Body.Controls.Add(Theme.Text("仅上报总结与后台附件。实际项目文件由人员在任务结束后使用 P4V/Git/SVN 手动提交。", 10, false, Theme.Muted, 1120));
            var grid = Theme.Grid("选择", "节点标题", "文档状态", "版本状态", "创建时间"); grid.ReadOnly = false; grid.Columns[0].CellTemplate = new DataGridViewCheckBoxCell(); foreach (DataGridViewColumn column in grid.Columns) column.ReadOnly = column.Index != 0; grid.Dock = DockStyle.None; grid.Width = 1120; grid.Height = 260; window.Body.Controls.Add(grid); var preview = new NativeText("") { Dock = DockStyle.None, Width = 1120, Height = 340 }; var actions = Theme.Row(); window.Body.Controls.Add(actions); window.Body.Controls.Add(preview);
            List<Dictionary<string, object>> nodes = N.Rows(response, "nodes"); Action fill = () => { grid.Rows.Clear(); foreach (var node in nodes) { int index = grid.Rows.Add(false, N.S(node, "summary.title"), N.S(node, "documentState") + N.S(node, "backendState"), N.S(node, "versionState"), N.Date(N.Get(node, "createdAt"))); grid.Rows[index].Tag = node; } if (nodes.Count == 0) preview.Text = "当前任务没有本机节点。通过 Agent 完成阶段工作并生成节点后刷新。"; };
            Func<string[]> ids = () => { grid.EndEdit(); var result = grid.Rows.Cast<DataGridViewRow>().Where(row => Convert.ToBoolean(row.Cells[0].Value ?? false)).Select(row => N.S(row.Tag, "id")).ToArray(); if (result.Length == 0) throw new Exception("请勾选节点。"); return result; };
            grid.CellClick += delegate(object sender, DataGridViewCellEventArgs e) { if (e.RowIndex >= 0) { var node = N.Obj(grid.Rows[e.RowIndex].Tag); preview.Text = "后台总结与附件\n" + FormatObject(N.Get(node, "summary")) + "\n" + FormatObject(N.Get(node, "serverFiles")) + "\n\n版本库项目文件\n" + FormatObject(N.Get(node, "version") ?? N.Get(node, "p4") ?? N.Get(node, "projectFiles")) + "\n\n检查结果\n" + FormatObject(N.Get(node, "quality")) + "\n" + FormatObject(N.Get(node, "repositoryCheck")) + "\n" + N.S(node, "versionError"); } };
            Func<string, string[], Dictionary<string, object>, Task> operate = async (operation, selected, extra) => { extra["reviewId"] = reviewId; extra["operation"] = operation; extra["ids"] = selected; Exception failure = null; try { var result = await worker.Call("review-operation", extra); nodes = N.Rows(result, "nodes"); } catch (Exception error) { failure = error; } if (failure != null) { var current = await worker.Call("review-operation", new { reviewId = reviewId, operation = "list" }); nodes = N.Rows(current, "nodes"); } fill(); await Refresh(); Render(); if (failure != null) throw failure; };
            actions.Controls.Add(window.Command("刷新", async () => await operate("list", new string[0], N.D())));
            actions.Controls.Add(window.Command("提交总结与后台附件", async () => { var selected = ids(); if (Confirm("确认上报所选 " + selected.Length + " 个节点的总结与后台附件？")) await operate("submit", selected, N.D("submission", N.D("document", true, "version", false))); }, true));
            actions.Controls.Add(window.Command("合并总结文档", async () => { var selected = ids(); if (selected.Length < 2) throw new Exception("请选择至少两个节点。"); if (Confirm("合并所选节点的总结文档？已有版本记录保留。")) await operate("merge", selected, N.D()); }));
            actions.Controls.Add(window.Command("节点日期", async () => { var selected = ids(); if (selected.Length != 1) throw new Exception("请逐个保存节点日期。"); var node = nodes.First(item => N.S(item, "id") == selected[0]); var values = Edit("节点日期", "保留实际阶段起止时间。", new Field("startDate", "开始日期", N.Get(node, "startDate"), "date"), new Field("endDate", "结束日期", N.Get(node, "endDate"), "date")); if (values != null) await operate("dates", selected, N.D("dates", values)); }));
            foreach (string kind in new[] { "delete-document" }) { string operation = kind; string label = kind == "delete-document" ? "移除待交文档" : kind == "delete-version" ? "移除待交版本" : "移除待交节点"; actions.Controls.Add(window.Command(label, async () => { var selected = ids(); if (Confirm(label + "？已提交的回执、版本和项目文件保留。")) await operate(operation, selected, N.D()); }, false, true)); }
            fill(); window.ShowDialog(this);
        }
        await worker.Call("review-operation", new { reviewId = reviewId, operation = "close" });
    }
}





