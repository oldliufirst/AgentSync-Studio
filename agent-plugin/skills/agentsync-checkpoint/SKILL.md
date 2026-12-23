---
name: agentsync-checkpoint
description: Report or retry a stage checkpoint for a bound AgentSync task. 仅在已绑定任务阶段结束或明确要求补传时使用。普通进度询问或仅起草总结时不上传。
---

# 阶段总结与节点上报

仅在 EXE 绑定的本人项目目录或已接入的 GPT 主项目中使用。核对 `.agentsync-projects/active.json` 或本人入口 `.agentsync/plugin/enabled.json` 的项目、账号和路径；不要读取凭证。先 `resume_task` 检查负责人、授权与分配版本，必要时重新 `select_task`。没有明确 taskId 时不创建节点。

仅起草或查询进度时不创建、不上传。已有失败节点时直接按下文重试。新阶段结束时用用户语言按实际工作整理一条节点，调用本机 `create_task_node`，传入自己的 contextId、taskId 和 summary：

- title、completed：阶段目标与实际完成内容。
- validation：实际验证方法与结果，未验证时如实记录。
- nextSteps、blockers：后续事项和阻塞。
- filesChanged：相对于工具返回工作目录的具体项目文件，必须位于任务授权目录。自动提交开启时，MCP 只提交这些文件，不得省略实际成果或混入其他任务。
- serverFiles：后台验收需要的截图、报告或交付包，没有附件时留空。不要把整个工程、源代码目录、工具、脚本或凭证默认上传。
- fileKinds：项目交付文档标记 project，AI 进度与辅助说明标记 auxiliary；MD 默认是辅助文档。

AI 进度与辅助 MD 保存在本人账号 `AIStructure/ai-documents/任务ID/`。实际代码、场景和资产保留在已映射主项目的授权目录，不能移动到元数据目录。总结应可读，不粘贴完整对话、代码、终端输出或令牌。

先读取任务 autoSubmit 设置。开关只由当前负责人在任务面板控制，Agent 不得修改。开启后，create_task_node 会核验权限、冻结明确文件、提交版本，成功取得 P4 Changelist / Git commit / SVN revision 后，才上报节点与回执。关闭时只上报总结和附件，版本由人员手动提交。不要另外执行版本命令、合并或创建 PR。检查真实结果，不把节点成功说成任务已验收。

分别报告本机 nodeId、uploaded、backendState 和适用的版本回执。提交或上传失败且节点已保存在本机时，使用原 nodeId 调用 retry_task_node，不重复创建或提交。结果未知时先核实节点状态，无法确认则报告不确定性。删除节点时，负责人或有版本库权限的项目管理员可在 EXE 选择先反向提交；该操作只由人员在删除面板发起，Agent 不得自动执行。原始历史保留，撤回成功后才删除节点。后台删除的节点不得恢复；更新不批量上传历史草稿。

新建节点后，本机 MCP 会自动上报停止执行。如果返回 `executionError`，先检查节点自身的上传结果。连接恢复后，可用原 taskId 和 contextId 调用 `report_task_execution`，传入 action=`stop`。仅停止信号失败时不要重建或补传节点。

## English

Use only inside the account's connected project. Verify the project, path and account marker without reading credentials. Call `resume_task`, reselect if needed and stop unless the owner, permissions, assignment revision and task ID are clear. Write summaries in the user's language.

Creating a checkpoint automatically reports a stop. If `executionError` is present, check the upload result separately. Retry `report_task_execution` with action `stop` and the original taskId and contextId when reconnected. Never recreate or resend an uploaded checkpoint just to retry a stop.

Call local `create_task_node` with your contextId, taskId and a factual summary covering title, completed work, verification, blockers and next steps. Identify changed files and classify project deliverables separately from auxiliary notes. Keep code and assets in the authorized project directories. Never include full conversations, terminal logs, secrets or code in the summary.

Read autoSubmit and never change it. Only local MCP may commit when enabled. Otherwise report the summary and attachments and leave commits to a person. Check uploaded, backendState and the receipt. Use `retry_task_node` with the original nodeId after failure. Never duplicate or reverse a commit, merge, open a PR, restore deleted checkpoints or bulk upload drafts. Reporting a checkpoint does not mean the task was accepted.
