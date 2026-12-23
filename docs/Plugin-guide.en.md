# Connect an agent to a project

[简体中文](AgentSync插件使用指南.html) · [English README](../README.en.md)

1. Sign in to the Windows desktop app. Ask a project administrator to add your account and assign a task if your list is empty.
2. Choose **Connect project**. Select the project and an installed agent you have already signed in to. Pick the folder you normally open. For an existing checkout, use **Sync AIStructure only** to keep the original code and repository metadata in place.
3. Complete setup and reopen the agent in the bound folder. Reload the MCP connection or start a new conversation after updating skills.
4. In **All tasks**, open the task and copy the short ID under the title. Send one of these messages, substituting your own name or ID.

> @DEMO-001

> @Rendering performance Check the latest requirements and show me a plan before editing files.

> Call get_workspace_overview and show my current project, account and assigned tasks.

A unique match can start work immediately. If a name matches more than one task, select the exact ID. Use the original task name even if it is in Chinese. The agent checks the latest assignment and permissions before continuing.

## Resume and report

Open **Flow & tasks → Flowchart** to see AI activity. A ready workspace starts reporting. An explicit stop or a new checkpoint ends the run. Closing the connection or missing heartbeats for 45 seconds marks it disconnected. These indicators leave the task's workflow status unchanged.

- The agentsync-task skill uses `resume_task` and `select_task`. For missing tasks, use `update_workspace`, then check the assignee and project. Never switch silently to a different task.
- The agentsync-checkpoint skill uses local MCP to capture completed work, verification, blockers and next steps. HTTP MCP cannot read local files.
- Automatic commits are off by default. Only the current assignee controls the task switch. If a checkpoint fails, fix the cause and retry the original checkpoint with `retry_task_node`. Do not duplicate a commit.
- For handoffs, record what changed and what remains, then reassign the task. The recipient should check the latest scope in a new conversation.

Use **Settings and updates** to check tools and software updates. Run `update_agent_plugin` to refresh project skills. Do not paste credentials in chat.
