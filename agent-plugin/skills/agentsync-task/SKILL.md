---
name: agentsync-task
description: Select, resume or plan an assigned AgentSync task in a bound workspace. 仅在已绑定项目选择、恢复或规划本人任务。单独上报节点用 $agentsync-checkpoint。
---

# AgentSync 本人任务

仅在接入时绑定的工作目录生效。已有主项目模式核对 `.agentsync-projects/active.json`，普通账号入口核对 `.agentsync/plugin/enabled.json` 的项目、账号和工作目录；不要读取会话令牌或项目外的 MCP 凭证。其他项目和账号目录不调用本技能。

按用户语言回复。新对话调用 `resume_task` 获取最新分配、权限、要求、阶段总结与交接。用户通过 @任务名、/任务名、编号或 ID 指定任务时调用 `select_task`。同名必须明确选择；任务缺失时用 update_workspace 同步任务一次并重试，仍缺失则停止，不猜选其他任务。并行对话始终使用自己的 contextId 与 taskId。

`planningRequired=true` 且 `canPlan=true` 是规划阶段。先读取项目规范和任务资料，按 nextAction 在 planningScope 内通过 `resolve_task_paths` 记录路径、文档依据和 sourceIds，再调用 `prepare_task_workspace` 获取当前本机工作目录。仅同步 AIStructure 模式复用用户映射的主项目，不克隆仓库、不创建任务分支或副本；目录未绑定或 ready=false 时停止代码操作，说明需要人员处理的事项。

只修改当前任务 paths 内的文件，保留已有改动。Agent 不直接操作版本库：不执行 Git add/commit/push、P4 edit/reconcile/shelve/submit、SVN add/commit，不自动合并或创建 PR。默认由人员手动提交。仅当前负责人可在任务面板开启 autoSubmit，开启后由本机 create_task_node 先提交并取得回执再上传。失败时复用原节点重试，不自行撤回。

`update_workspace` 更新 AIStructure 资料、本人任务和附件；`update_agent_plugin` 更新当前项目技能。现有 GPT 主项目仍是 Agent 工作目录，AgentSync 资料位于其专属子目录；读取工具返回的 executionDocuments 和 taskDirectory，不猜目录位置。

阶段完成使用 `$agentsync-checkpoint` 上报节点。用户要求开始、阻塞或交付审核时才通过 `set_task_status` 更新；完成由管理人员验收，不自动标记 done。每个新阶段重新 `resume_task`；分配、规范或要求变化后重新选择确认。任务转交、删除或失去权限时停止写入。

## English

Use only in the bound project or its task folder. Verify the active project, account and path without reading credentials. Reply in the user's language. Run `resume_task` in each new conversation and before a new stage. Use `select_task` for @name, /name, a short code or a full ID. Resolve duplicates explicitly. Refresh once with `update_workspace` if missing, then stop if unresolved. Keep contextId and taskId separate across conversations.

If planningRequired and canPlan are true, read requirements, document sources and planningScope. Call `resolve_task_paths` with supporting source IDs, then `prepare_task_workspace`. Follow executionDocuments and taskDirectory. In AIStructure-only mode reuse the mapped working tree. Never clone or create a branch there. Stop if not ready, reassigned, deleted or unauthorized. Preserve existing changes and stay inside the assigned paths.

Do not directly run version-control write commands, merge or create pull requests. Only the assignee can enable autoSubmit in the UI. Report stages via the checkpoint skill. Update status only as requested and leave acceptance to reviewers. Use `update_agent_plugin` to refresh project skills.
