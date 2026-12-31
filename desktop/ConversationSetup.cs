using System;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class MainForm {
    readonly Button conversationButton = new RoundButton { Width = 190 };
    readonly Label conversationLabel = new Label { AutoSize = true, Padding = new Padding(0, 7, 0, 0) };
    Dictionary<string, object> conversationSelection = new Dictionary<string, object> { { "action", "none" } };
    void AddConversationControls(TableLayoutPanel page) {
        var row = Row(); conversationButton.Text = StudioLanguage.Text("对话同步 / 恢复…", "Conversation sync / restore…");
        conversationLabel.Text = StudioLanguage.Text("可选；个人与任务对话分别保存", "Optional; personal and task histories stay separate");
        row.Controls.Add(conversationButton); row.Controls.Add(conversationLabel); page.Controls.Add(row, 0, 6);
        conversationButton.Click += delegate {
            if (project.SelectedIndex < 0) return;
            using (var dialog = new ConversationSetupForm(worker, N.S(projects[project.SelectedIndex], "id"), conversationSelection)) {
                if (dialog.ShowDialog(this) == DialogResult.OK) { conversationSelection = dialog.Selection; conversationLabel.Text = dialog.SelectionLabel; InvalidateConnection(); }
            }
        };
    }
}

sealed class ConversationSetupForm : Form {
    readonly Worker worker; readonly string projectId;
    readonly ComboBox action = Pick(), scope = Pick(), task = Pick(), saved = Pick(), format = Pick();
    readonly TextBox source = new TextBox { ReadOnly = true, Width = 480 };
    readonly CheckBox watch = new CheckBox { Checked = true, AutoSize = true };
    readonly Button browse = new RoundButton(), done = new RoundButton { Primary = true };
    readonly Label status = new Label { AutoSize = true, MaximumSize = new Size(650, 0) };
    readonly FlowLayoutPanel taskRow, savedRow, sourceRow;
    bool changing; int generation; string failure;
    internal Dictionary<string, object> Selection { get; private set; }
    internal string SelectionLabel { get; private set; }
    static ComboBox Pick() { return new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 440 }; }
    static string Value(ComboBox box) { return box.SelectedItem is Choice ? ((Choice)box.SelectedItem).Id : ""; }
    static void Select(ComboBox box, string id) { foreach (Choice item in box.Items) if (item.Id == id) { box.SelectedItem = item; return; } if (box.Items.Count > 0) box.SelectedIndex = 0; }
    static FlowLayoutPanel Row(string title, params Control[] controls) { var row = new FlowLayoutPanel { AutoSize = true, WrapContents = true, Width = 660 }; row.Controls.Add(new Label { Text = title, Width = 155, Padding = new Padding(0, 5, 0, 0) }); row.Controls.AddRange(controls); return row; }
    internal ConversationSetupForm(Worker worker, string projectId, Dictionary<string, object> previous) {
        this.worker = worker; this.projectId = projectId; Selection = previous;
        Text = StudioLanguage.Text("对话同步与恢复", "Conversation sync and restore"); Size = new Size(750, 620); MinimumSize = new Size(580, 460); StartPosition = FormStartPosition.CenterParent;
        Font = new Font("Microsoft YaHei UI", 9F); var body = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoScroll = true, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(18) }; Controls.Add(body);
        action.Items.AddRange(new object[] { new Choice("none", StudioLanguage.Text("暂不上传或恢复", "Do not upload or restore")), new Choice("sync", StudioLanguage.Text("上传所选对话，可持续同步", "Upload a selected transcript")), new Choice("restore", StudioLanguage.Text("恢复已保存的对话", "Restore a saved conversation")), new Choice("file", StudioLanguage.Text("从记录文件 / 恢复包恢复", "Restore a transcript or recovery package")) });
        scope.Items.AddRange(new object[] { new Choice("personal", StudioLanguage.Text("我的对话（不绑定任务）", "My conversations (no task)")), new Choice("task", StudioLanguage.Text("任务聊天历史", "Task chat history")) });
        format.Items.AddRange(new object[] { new Choice("package", "AgentSync package"), new Choice("codex", "Codex JSONL"), new Choice("claude", "Claude Code JSONL"), new Choice("agentsync", "Generic Agent JSONL") });
        task.Items.Add(new Choice("", StudioLanguage.Text("请选择任务", "Choose a task"))); saved.Items.Add(new Choice("", StudioLanguage.Text("请选择对话", "Choose a conversation")));
        body.Controls.Add(Row(StudioLanguage.Text("本次处理", "Action"), action)); body.Controls.Add(Row(StudioLanguage.Text("对话归属", "Scope"), scope)); taskRow = Row(StudioLanguage.Text("所属任务", "Task"), task); savedRow = Row(StudioLanguage.Text("已保存的对话", "Saved conversation"), saved); body.Controls.Add(taskRow); body.Controls.Add(savedRow);
        sourceRow = Row(StudioLanguage.Text("来源文件", "Source file"), format, source, browse); body.Controls.Add(sourceRow); browse.Text = StudioLanguage.Text("选择聊天文件", "Choose transcript"); watch.Text = StudioLanguage.Text("持续同步此来源（项目 MCP 运行时）", "Keep syncing while the project MCP runs"); body.Controls.Add(watch); body.Controls.Add(status);
        done.Text = StudioLanguage.Text("使用此选择", "Use this selection"); var cancel = new RoundButton { Text = StudioLanguage.Text("取消", "Cancel"), DialogResult = DialogResult.Cancel }; body.Controls.Add(Row("", done, cancel)); CancelButton = cancel;
        changing = true; Select(action, N.S(previous, "action")); Select(scope, N.S(previous, "scope")); Select(format, N.S(previous, "format")); source.Text = N.S(previous, "sourcePath"); watch.Checked = !previous.ContainsKey("watch") || N.B(previous, "watch"); changing = false;
        Shown += async delegate { await LoadChoices(N.S(previous, "taskId"), N.S(previous, "conversationId")); };
        action.SelectedIndexChanged += async delegate { if (!changing) await LoadChoices("", ""); };
        scope.SelectedIndexChanged += async delegate { if (!changing) await LoadChoices("", ""); };
        task.SelectedIndexChanged += async delegate { if (!changing) await LoadChoices(Value(task), ""); };
        browse.Click += delegate { using (var dialog = new OpenFileDialog { Filter = "Conversation files (*.json;*.jsonl)|*.json;*.jsonl", CheckFileExists = true }) if (dialog.ShowDialog(this) == DialogResult.OK) source.Text = dialog.FileName; };
        done.Click += delegate {
            try {
                if (!String.IsNullOrEmpty(failure)) throw new Exception(failure); string operation = Value(action); var result = new Dictionary<string, object> { { "action", operation } };
                if (operation == "sync" || operation == "restore") { result["scope"] = Value(scope); if (Value(scope) == "task") { if (Value(task) == "") throw new Exception(StudioLanguage.Text("请选择任务", "Choose a task")); result["taskId"] = Value(task); } }
                if (operation == "restore") { if (Value(saved) == "") throw new Exception(StudioLanguage.Text("请选择对话", "Choose a conversation")); result["conversationId"] = Value(saved); }
                if (operation == "sync" || operation == "file") { if (source.Text == "") throw new Exception(StudioLanguage.Text("请选择聊天文件", "Choose a transcript")); if (operation == "sync" && Value(format) == "package") throw new Exception(StudioLanguage.Text("持续同步请选择 JSONL 来源", "Choose a JSONL source for sync")); result["sourcePath"] = source.Text; result["format"] = Value(format); if (operation == "sync") result["watch"] = watch.Checked; }
                Selection = result; SelectionLabel = Convert.ToString(action.SelectedItem) + (operation == "sync" || operation == "restore" ? " · " + scope.SelectedItem : ""); DialogResult = DialogResult.OK;
            } catch (Exception error) { status.Text = error.Message; }
        };
    }
    async Task LoadChoices(string taskId, string conversationId) {
        int request = ++generation; string operation = Value(action), owner = Value(scope); failure = null;
        scope.Enabled = operation == "sync" || operation == "restore"; taskRow.Visible = scope.Enabled && owner == "task"; savedRow.Visible = operation == "restore"; sourceRow.Visible = operation == "sync" || operation == "file"; watch.Visible = operation == "sync";
        if (operation == "sync" && Value(format) == "package") Select(format, "codex");
        if (!scope.Enabled) {
            done.Enabled = true;
            status.Text = operation == "file"
                ? StudioLanguage.Text("只恢复所选文件中的用户问题和每轮最终答复，跳过中间进度、工具调用和输出。", "Restores only your questions and each turn’s final answer, skipping progress updates, tool calls and output.")
                : StudioLanguage.Text("本次接入不上传或恢复对话。", "No conversations will be uploaded or restored.");
            return;
        }
        done.Enabled = false; status.Text = StudioLanguage.Text("正在读取可访问的对话…", "Loading accessible conversations…");
        try {
            int offset = 0; bool first = true;
            do {
                var result = await worker.Call("conversation-options", new { projectId = projectId, scope = owner, taskId = taskId, action = operation, offset = offset }); if (IsDisposed || request != generation) return;
                changing = true;
                if (first) { task.Items.Clear(); task.Items.Add(new Choice("", StudioLanguage.Text("请选择任务", "Choose a task"))); foreach (var item in N.Rows(result["tasks"])) task.Items.Add(new Choice(N.S(item, "id"), N.S(item, "title"))); Select(task, taskId); saved.Items.Clear(); saved.Items.Add(new Choice("", StudioLanguage.Text("请选择对话", "Choose a conversation"))); }
                foreach (var item in N.Rows(result["conversations"])) saved.Items.Add(new Choice(N.S(item, "id"), N.S(item, "title") + " · " + N.S(item, "agent")));
                Select(saved, conversationId); changing = false; first = false; offset = result["nextOffset"] == null ? -1 : Convert.ToInt32(result["nextOffset"]);
            } while (offset >= 0);
            status.Text = StudioLanguage.Text("个人与任务记录分开保存。同步和恢复只保留用户问题和每轮最终答复，跳过中间进度、工具调用和输出。", "Personal and task histories stay separate. Sync and restore keep your questions and each turn’s final answer, skipping progress updates, tool calls and output.");
        } catch (Exception error) { if (request == generation) { failure = error.Message; status.Text = failure; } }
        finally { changing = false; if (!IsDisposed && request == generation) done.Enabled = true; }
    }
}
