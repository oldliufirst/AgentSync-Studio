using System;
using System.Linq;
using System.Collections.Generic;
using System.Windows.Forms;

sealed partial class NativeStudioForm {
    void CheckoutCopies(bool projectOnly) {
        var copies = N.Rows(state, "checkouts").Where(copy => N.Get(copy, "deletedAt") == null && (!projectOnly || N.S(copy, "projectId") == N.S(Project, "id"))).ToList(); if (copies.Count == 0) return;
        content.Controls.Add(Theme.Text("我拉取的项目副本", 14, true)); DataGridView grid = null; var actions = Theme.Row(); actions.Controls.Add(Theme.Button("打开 / 更新所选副本", () => { var copy = Selected(grid); if (copy == null) return; if (N.S(copy, "deviceId") != N.S(state, "desktopDevice.deviceId")) { Notice("请在副本所属电脑打开或更新。"); return; } GoProject(N.S(copy, "projectId"), "onboarding"); var ignored = BindCopy(copy); })); actions.Controls.Add(Do("移除副本记录", async () => { var copy = Selected(grid); if (copy != null && Confirm("从列表移除“" + N.S(copy, "localPath") + "”？\n本机文件保留。")) await Change("/checkouts/" + N.S(copy, "id"), "DELETE", N.D()); })); actions.Controls.Add(Do("删除本机副本", async () => { var copy = Selected(grid); if (copy == null) return; if (N.S(copy, "deviceId") != N.S(state, "desktopDevice.deviceId")) throw new Exception("请在副本所属电脑删除。"); var input = Edit("删除本机副本", N.S(copy, "localPath") + "\n仅删除本人账号内平台管理的副本；外部绑定的已有项目保留。请输入项目代号“" + N.S(copy, "projectCode") + "”确认。", new Field("confirm", "项目代号", "", "text", null, true), new Field("discardChanges", "同时删除平台管理副本内未提交的文件", false, "bool")); if (input == null) return; var result = await Api("/checkouts/" + N.S(copy, "id") + "/remove-invite", "POST", input); await worker.Call("protocol", new { url = "agentsync://remove?server=" + Uri.EscapeDataString(origin) + "&token=" + Uri.EscapeDataString(N.S(result, "token")) }); await Refresh(); Render(); }, false, true)); content.Controls.Add(actions);
        grid = Table(new[] { "项目 / 设备", "本地目录", "状态", "说明" }, copies, copy => new object[] { N.S(copy, "projectName") + " · " + N.S(copy, "deviceName"), N.S(copy, "localPath"), N.S(copy, "status"), N.S(copy, "message") }, null, 230);
    }
    async System.Threading.Tasks.Task BindCopy(Dictionary<string, object> copy) { try { await BindOnboarding(); await onboarding.SelectExisting(N.S(copy, "localPath")); } catch (Exception error) { Notice(error.Message); } }
}
