using System;
using System.IO;
using System.Linq;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Threading.Tasks;
using System.Windows.Forms;

static class N {
    internal static Dictionary<string, object> Obj(object value) { return value as Dictionary<string, object> ?? new Dictionary<string, object>(); }
    internal static object Get(object value, string path) { foreach (string name in path.Split('.')) { var item = value as Dictionary<string, object>; if (item == null || !item.ContainsKey(name)) return null; value = item[name]; } return value; }
    internal static string S(object value, string key) { return Convert.ToString(Get(value, key)); }
    internal static string S(object value) { return Convert.ToString(value); }
    internal static bool B(object value, string key) { object result = Get(value, key); return result != null && Convert.ToBoolean(result); }
    internal static List<Dictionary<string, object>> Rows(object value) { var rows = value as IEnumerable; return rows == null || value is string ? new List<Dictionary<string, object>>() : rows.Cast<object>().Select(Obj).ToList(); }
    internal static List<Dictionary<string, object>> Rows(object value, string key) { return Rows(Get(value, key)); }
    internal static string[] Strings(object value) { var list = value as IEnumerable; return list == null ? new string[0] : value is string ? Lines((string)value) : list.Cast<object>().Select(S).ToArray(); }
    internal static string[] Lines(string value) { return (value ?? "").Split(new char[] { '\n', '\r', ',', '，' }, StringSplitOptions.RemoveEmptyEntries).Select(item => item.Trim()).Where(item => item.Length > 0).ToArray(); }
    internal static Dictionary<string, object> D(params object[] pairs) { var result = new Dictionary<string, object>(); for (int i = 0; i < pairs.Length; i += 2) result[(string)pairs[i]] = pairs[i + 1]; return result; }
    internal static string Date(object value) { DateTime date; return DateTime.TryParse(S(value), out date) ? date.ToLocalTime().ToString("yyyy-MM-dd HH:mm") : S(value); }
    internal static string State(string value) { var names = D("todo", StudioLanguage.Text("待开始","To do"), "active", StudioLanguage.Text("进行中","In progress"), "review", StudioLanguage.Text("待审核","In review"), "blocked", StudioLanguage.Text("已阻塞","Blocked"), "done", StudioLanguage.Text("已完成","Done"), "draft", StudioLanguage.Text("草稿","Draft"), "pending", StudioLanguage.Text("待接收","Pending"), "accepted", StudioLanguage.Text("已接收","Received"), "rejected", StudioLanguage.Text("已拒绝","Rejected")); return names.ContainsKey(value ?? "") ? S(names[value]) : value; }
    internal static string Account(string value) { return value == "admin" ? StudioLanguage.Text("管理员","Administrator") : value == "projectAdmin" ? StudioLanguage.Text("项目管理员","Project admin") : StudioLanguage.Text("普通","Member"); }
}

static class Theme {
    static readonly Dictionary<string, Font> fonts = new Dictionary<string, Font>();
    internal static readonly Color Background = Color.FromArgb(245, 247, 251), Ink = Color.FromArgb(32, 45, 66), Muted = Color.FromArgb(113, 128, 151), Blue = Color.FromArgb(67, 95, 233), Line = Color.FromArgb(231, 235, 243), Nav = Color.FromArgb(19, 29, 50), Danger = Color.FromArgb(215, 69, 86);
    internal static Font Font(float size = 10.5F, bool bold = false) { string key = size.ToString(System.Globalization.CultureInfo.InvariantCulture) + (bold ? "b" : "r"); Font font; if (!fonts.TryGetValue(key, out font)) fonts[key] = font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Point); return font; }
    internal static GraphicsPath Round(Rectangle rectangle, int radius) { var path = new GraphicsPath(); int d = radius * 2; if (rectangle.Width < d || rectangle.Height < d) { path.AddRectangle(rectangle); return path; } path.AddArc(rectangle.Left, rectangle.Top, d, d, 180, 90); path.AddArc(rectangle.Right - d, rectangle.Top, d, d, 270, 90); path.AddArc(rectangle.Right - d, rectangle.Bottom - d, d, d, 0, 90); path.AddArc(rectangle.Left, rectangle.Bottom - d, d, d, 90, 90); path.CloseFigure(); return path; }
    internal static Label Text(string text, float size = 10.5F, bool bold = false, Color? color = null, int width = 0) { var label = new NativeLabel { Text = text ?? "", Font = Font(size, bold), ForeColor = color ?? Ink, AutoSize = width == 0, Margin = new Padding(0, 0, 0, 8) }; if (width > 0) { label.Width = width; label.AutoSize = true; label.MaximumSize = new Size(width, 0); } return label; }
    internal static Color Behind(Control control) { for (var item = control; item != null; item = item.Parent) if (item.BackColor.A == 255) return item.BackColor; return Background; }
    internal static FlowLayoutPanel Row() { return new BufferedFlowPanel { Size = Size.Empty, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowOnly, WrapContents = true, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 0, 0, 14) }; }
    internal static FlowLayoutPanel Column() { var panel = new BufferedFlowPanel { Size = Size.Empty, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowOnly, WrapContents = false, FlowDirection = FlowDirection.TopDown, Margin = new Padding(0, 0, 0, 16) }; return panel; }
    internal static RoundButton Button(string text, Action action, bool primary = false, bool danger = false) { var button = new RoundButton { Text = text, Primary = primary, Danger = danger, Width = Math.Max(90, TextRenderer.MeasureText(text, Font()).Width + 26), Height = 40, Margin = new Padding(0, 0, 10, 8) }; if (action != null) button.Click += delegate { action(); }; return button; }
    internal static Surface Card(int width = 0) { return new Surface { Size = new Size(width, 0), Padding = new Padding(20), Margin = new Padding(0, 0, 18, 20), AutoSize = true, AutoSizeMode = AutoSizeMode.GrowOnly, BackColor = Color.White }; }
    internal static DataGridView Grid(params string[] columns) { var grid = new BufferedGrid { BackgroundColor = Color.White, BorderStyle = BorderStyle.None, Font = Font(), ReadOnly = true, AllowUserToAddRows = false, AllowUserToDeleteRows = false, RowHeadersVisible = false, MultiSelect = false, SelectionMode = DataGridViewSelectionMode.FullRowSelect, AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill, EnableHeadersVisualStyles = false, CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal, GridColor = Line, ColumnHeadersHeight = 44, RowTemplate = { Height = 48 }, Dock = DockStyle.Fill };
        grid.ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Color.FromArgb(249, 250, 253), ForeColor = Muted, Font = Font(10), Padding = new Padding(12, 0, 0, 0), SelectionBackColor = Color.FromArgb(249, 250, 253) }; grid.ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None;
        grid.DefaultCellStyle = new DataGridViewCellStyle { ForeColor = Ink, BackColor = Color.White, SelectionBackColor = Color.FromArgb(239, 243, 255), SelectionForeColor = Blue, Padding = new Padding(12, 0, 0, 0) }; foreach (string column in columns) { int index = grid.Columns.Add(column, column); grid.Columns[index].MinimumWidth = 85; } return grid;
    }
    internal static void Apply(Control control) { if (!(control is Label) || control.Font.Size < 12) control.Font = Font(); control.ForeColor = Ink; var button = control as Button; if (button is RoundButton) { button.Height = Math.Max(36, button.Height); button.Width = Math.Max(button.Width, TextRenderer.MeasureText(button.Text, button.Font).Width + 26); } if (button != null && !(button is RoundButton)) { button.FlatStyle = FlatStyle.Flat; button.FlatAppearance.BorderColor = Line; button.BackColor = Color.White; button.Height = Math.Max(button.Height, 34); } var grid = control as DataGridView; if (grid != null) { grid.BackgroundColor = Color.White; grid.GridColor = Line; grid.EnableHeadersVisualStyles = false; grid.ColumnHeadersDefaultCellStyle.BackColor = Color.FromArgb(249, 250, 253); grid.ColumnHeadersDefaultCellStyle.ForeColor = Muted; grid.BorderStyle = BorderStyle.None; grid.ColumnHeadersHeight = 40; grid.RowTemplate.Height = 38; grid.ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None; grid.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal; grid.DefaultCellStyle = new DataGridViewCellStyle { BackColor = Color.White, ForeColor = Ink, SelectionBackColor = Color.FromArgb(239,243,255), SelectionForeColor = Blue, Padding = new Padding(8,0,0,0) }; } foreach (Control child in control.Controls) Apply(child); }
}

sealed class Surface : Panel {
    internal int Radius = 12;
    internal Surface() { DoubleBuffered = true; SetStyle(ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true); ControlAdded += delegate(object sender, ControlEventArgs e) { e.Control.Location = new Point(Padding.Left, Padding.Top); }; }
    protected override void OnPaintBackground(PaintEventArgs e) { e.Graphics.Clear(Theme.Behind(Parent)); e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; var bounds = new Rectangle(0, 0, Width - 1, Height - 1); using (var path = Theme.Round(bounds, Radius)) { using (var brush = new SolidBrush(BackColor)) e.Graphics.FillPath(brush, path); using (var pen = new Pen(Theme.Line)) e.Graphics.DrawPath(pen, path); } }
}

sealed class RoundButton : Button {
    internal bool Primary, Danger;
    internal bool Selected { get; set; }
    internal bool Navigation { get; set; }
    internal int Indent { get; set; }
    internal string Glyph = "";
    bool hover;
    internal RoundButton() { FlatStyle = FlatStyle.Flat; FlatAppearance.BorderSize = 0; Font = Theme.Font(); Cursor = Cursors.Hand; SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); }
    protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnPaint(PaintEventArgs e) {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; Color background = Navigation ? Theme.Nav : Theme.Behind(Parent); e.Graphics.Clear(background);
        Color fill = Navigation ? Selected ? Color.FromArgb(43, 61, 116) : hover ? Color.FromArgb(32, 46, 72) : Theme.Nav : Primary ? Theme.Blue : hover ? Color.FromArgb(246, 248, 255) : Color.White;
        Color ink = Navigation ? Selected ? Color.White : Color.FromArgb(177, 190, 214) : Primary ? Color.White : Danger ? Theme.Danger : Theme.Ink; if (!Enabled) { fill = Color.FromArgb(235, 238, 244); ink = Theme.Muted; }
        using (var path = Theme.Round(new Rectangle(0, 0, Width - 1, Height - 1), 8)) { using (var brush = new SolidBrush(fill)) e.Graphics.FillPath(brush, path); if (!Navigation && !Primary) using (var pen = new Pen(Theme.Line)) e.Graphics.DrawPath(pen, path); }
        var text = new Rectangle(Navigation ? 42 + Indent : 8, 0, Width - (Navigation ? 50 + Indent : 16), Height); TextRenderer.DrawText(e.Graphics, Text, Font, text, ink, (Navigation ? TextFormatFlags.Left : TextFormatFlags.HorizontalCenter) | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | (Navigation ? TextFormatFlags.WordBreak : TextFormatFlags.SingleLine));
        if (Navigation && Glyph.Length > 0) { using (var pen = new Pen(ink, 1.5F)) { int x = 15 + Indent, y = Height / 2 - 7; if (Glyph == "folder") { e.Graphics.DrawLines(pen, new Point[] { new Point(x, y + 2), new Point(x + 6, y + 2), new Point(x + 9, y + 5), new Point(x + 16, y + 5), new Point(x + 16, y + 15), new Point(x, y + 15), new Point(x, y + 2) }); } else if (Glyph == "grid") { for (int a = 0; a < 2; a++) for (int b = 0; b < 2; b++) e.Graphics.DrawRectangle(pen, x + a * 9, y + b * 9, 5, 5); } else if (Glyph == "users") { e.Graphics.DrawEllipse(pen, x + 4, y, 7, 7); e.Graphics.DrawArc(pen, x, y + 8, 15, 12, 180, 180); } else { e.Graphics.DrawRectangle(pen, x + 2, y, 12, 16); e.Graphics.DrawLine(pen, x + 5, y + 5, x + 11, y + 5); e.Graphics.DrawLine(pen, x + 5, y + 10, x + 11, y + 10); } } }
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics, new Rectangle(4, 4, Width - 8, Height - 8), ink, fill);
    }
}

sealed class Choice {
    internal string Id, Label;
    internal Choice(object id, string label) { Id = N.S(id); Label = label; }
    public override string ToString() { return Label; }
}

sealed class Field {
    internal string Key, Label, Kind, Hint, Group = ""; internal object Value; internal List<Choice> Choices; internal bool Required;
    internal Field(string key, string label, object value = null, string kind = "text", List<Choice> choices = null, bool required = false, string hint = "") { Key = key; Label = label; Value = value; Kind = kind; Choices = choices ?? new List<Choice>(); Required = required; Hint = hint; }
}

sealed class NativeEditor : Form {
    readonly List<Field> fields; readonly Dictionary<string, Control> inputs = new Dictionary<string, Control>(); readonly Label error;
    internal Dictionary<string, object> Result;
    internal NativeEditor(string title, string description, IEnumerable<Field> source) {
        fields = source.ToList(); Icon = Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location); Text = title; Font = Theme.Font(); BackColor = Color.White; Size = new Size(760, 780); MinimumSize = new Size(480, 380); StartPosition = FormStartPosition.CenterParent; MaximizeBox = false;
        var footer = new Panel { Dock = DockStyle.Bottom, Height = 74, BackColor = Color.White, Padding = new Padding(24, 14, 24, 14) }; var save = Theme.Button(StudioLanguage.Text("保存","Save"), null, true); save.Dock = DockStyle.Right; save.Click += delegate { Save(); }; var cancel = Theme.Button(StudioLanguage.Text("取消","Cancel"), () => { DialogResult = DialogResult.Cancel; Close(); }); cancel.Dock = DockStyle.Right; footer.Controls.Add(cancel); footer.Controls.Add(save); Controls.Add(footer);
        var scroll = new BufferedPanel { Dock = DockStyle.Fill, AutoScroll = true, BackColor = Color.White, Padding = new Padding(26) }; Controls.Add(scroll); scroll.BringToFront(); var column = Theme.Column(); column.Width = 660; column.Location = new Point(26,26); scroll.Controls.Add(column);
        column.Controls.Add(Theme.Text(title, 20, true)); if (description.Length > 0) column.Controls.Add(Theme.Text(description, 10, false, Theme.Muted, 650));
        var groups = new Dictionary<string, NativeDisclosure>(); foreach (var field in fields) { FlowLayoutPanel fieldColumn = column; if (field.Group.Length > 0) { NativeDisclosure group; if (!groups.TryGetValue(field.Group, out group)) { groups[field.Group] = group = new NativeDisclosure(field.Group, 650); column.Controls.Add(group); } fieldColumn = group.Body; }
            fieldColumn.Controls.Add(Theme.Text(field.Label + (field.Required ? " *" : ""), 10.5F, true)); Control input;
            if (field.Kind == "select") { var combo = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 650, Font = Theme.Font(), Margin = new Padding(0, 0, 0, 16) }; foreach (var choice in field.Choices) combo.Items.Add(choice); int selected = field.Choices.FindIndex(choice => choice.Id == N.S(field.Value)); if (combo.Items.Count > 0) combo.SelectedIndex = selected < 0 ? 0 : selected; input = combo; }
            else if (field.Kind == "multi") { var checks = new CheckedListBox { Width = 650, Height = Math.Min(210, Math.Max(90, field.Choices.Count * 25)), CheckOnClick = true, BorderStyle = BorderStyle.FixedSingle, Margin = new Padding(0, 0, 0, 16) }; var values = N.Strings(field.Value); foreach (var choice in field.Choices) checks.Items.Add(choice, values.Contains(choice.Id)); input = checks; }
            else if (field.Kind == "bool") { input = new CheckBox { Text = StudioLanguage.Text("启用","Enable"), Checked = field.Value != null && Convert.ToBoolean(field.Value), AutoSize = true, Margin = new Padding(0, 0, 0, 16) }; }
            else if (field.Kind == "date") { DateTime date; var picker = new DateTimePicker { Format = DateTimePickerFormat.Custom, CustomFormat = "yyyy-MM-dd", ShowCheckBox = true, Width = 650, Checked = DateTime.TryParse(N.S(field.Value), out date), Margin = new Padding(0, 0, 0, 16) }; if (picker.Checked) picker.Value = date; input = picker; }
            else { var box = new TextBox { Text = field.Value is string || field.Value == null ? N.S(field.Value) : field.Kind == "lines" ? String.Join("\r\n", N.Strings(field.Value)) : N.S(field.Value), Width = 650, Font = Theme.Font(), BorderStyle = BorderStyle.FixedSingle, ReadOnly = field.Kind == "readonly" || field.Kind == "readarea", Margin = new Padding(0, 0, 0, 16), UseSystemPasswordChar = field.Kind == "password", Multiline = field.Kind == "area" || field.Kind == "lines" || field.Kind == "readarea", ScrollBars = field.Kind == "area" || field.Kind == "lines" || field.Kind == "readarea" ? ScrollBars.Vertical : ScrollBars.None }; box.Height = box.Multiline ? field.Kind == "readarea" ? 300 : field.Kind == "area" ? 140 : 90 : 32; input = box; }
            input.Name = "field-" + field.Key; inputs[field.Key] = input; fieldColumn.Controls.Add(input); if (field.Hint.Length > 0) fieldColumn.Controls.Add(Theme.Text(field.Hint, 9, false, Theme.Muted, 650));
        }
        error = Theme.Text("", 10, false, Theme.Danger, 650); column.Controls.Add(error); AcceptButton = save; CancelButton = cancel; scroll.Resize += delegate { NativeLayout.Fit(column, Math.Max(200, scroll.ClientSize.Width - 55)); }; Shown += delegate { NativeLayout.Clamp(this); NativeLayout.Fit(column, Math.Max(200, scroll.ClientSize.Width - 55)); };
    }
    void Save() { try { var result = new Dictionary<string, object>(); foreach (var field in fields) { Control input = inputs[field.Key]; object value;
            if (input is ComboBox) { var choice = ((ComboBox)input).SelectedItem as Choice; value = choice == null ? "" : choice.Id; }
            else if (input is CheckedListBox) value = ((CheckedListBox)input).CheckedItems.Cast<Choice>().Select(choice => choice.Id).ToArray();
            else if (input is CheckBox) value = ((CheckBox)input).Checked; else if (input is DateTimePicker) value = ((DateTimePicker)input).Checked ? ((DateTimePicker)input).Value.ToString("yyyy-MM-dd") : "";
            else if (field.Kind == "number" || field.Kind == "decimal") { decimal number; if (!Decimal.TryParse(input.Text, out number)) throw new Exception(StudioLanguage.Text("请检查“","Check it out.") + field.Label + StudioLanguage.Text("”的数值","”Value")); value = field.Kind == "number" ? (object)Convert.ToInt64(number) : number; }
            else value = field.Kind == "lines" ? (object)N.Lines(input.Text) : input.Text.Trim();
            if (field.Required && (value == null || value is string && ((string)value).Length == 0)) throw new Exception(StudioLanguage.Text("请填写“","Please fill in the ’%1’") + field.Label + "”"); result[field.Key] = value;
        } Result = result; DialogResult = DialogResult.OK; Close(); } catch (Exception failure) { error.Text = failure.Message; } }
    internal static Dictionary<string, object> Edit(IWin32Window owner, string title, string description, params Field[] fields) { using (var form = new NativeEditor(title, description, fields)) return form.ShowDialog(owner) == DialogResult.OK ? form.Result : null; }
    internal Control Input(string key) { return inputs[key]; }
}

sealed class NativeWindow : Form {
    internal readonly FlowLayoutPanel Body = Theme.Column(); internal readonly Label Status = Theme.Text("", 9, false, Theme.Muted); bool busy;
    internal NativeWindow(string title, int width = 1100, int height = 820) { Icon = Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location); Text = title; Font = Theme.Font(); BackColor = Theme.Background; Size = new Size(width, height); MinimumSize = new Size(520, 400); StartPosition = FormStartPosition.CenterParent; var panel = new BufferedPanel { Dock = DockStyle.Fill, AutoScroll = true, Padding = new Padding(26), BackColor = Theme.Background }; Body.Width = width - 80; Body.Location = new Point(26,26); panel.Controls.Add(Body); Status.Dock = DockStyle.Bottom; Status.Height = 30; Controls.Add(panel); Controls.Add(Status); panel.Resize += delegate { NativeLayout.Fit(Body, Math.Max(200, panel.ClientSize.Width - 60)); }; Shown += delegate { NativeLayout.Clamp(this); NativeLayout.Fit(Body, Math.Max(200, panel.ClientSize.Width - 60)); }; }
    internal RoundButton Command(string text, Func<Task> action, bool primary = false, bool danger = false) { return Theme.Button(text, () => { var ignored = Run(action); }, primary, danger); }
    internal async Task Run(Func<Task> action) { if (busy) return; busy = true; UseWaitCursor = true; Status.Text = StudioLanguage.Text("正在处理，请稍候…","I'm working on it. Please wait..."); try { await action(); Status.Text = StudioLanguage.Text("操作完成。","Operation complete."); } catch (Exception error) { Status.Text = error.Message; MessageBox.Show(this, error.Message, StudioLanguage.Text("操作未完成","Operation not completed"), MessageBoxButtons.OK, MessageBoxIcon.Information); } finally { UseWaitCursor = false; busy = false; } }
}

sealed class NativeText : RichTextBox {
    internal NativeText(string text) { Text = text ?? ""; ReadOnly = true; BorderStyle = BorderStyle.None; BackColor = Color.White; ForeColor = Theme.Ink; Font = Theme.Font(); DetectUrls = true; WordWrap = true; Dock = DockStyle.Fill; LinkClicked += delegate(object sender, LinkClickedEventArgs e) { Uri url; if (Uri.TryCreate(e.LinkText, UriKind.Absolute, out url) && (url.Scheme == "https" || url.Scheme == "http")) System.Diagnostics.Process.Start(url.AbsoluteUri); }; }
}








