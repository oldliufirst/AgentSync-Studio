# AgentSync Studio

[简体中文](README.md) · **English**

**AgentSync Studio is a self-hosted workspace for developers and AI coding agents.** Keep task requirements, repository access, progress reports and review decisions together. Start a new conversation or hand work to a teammate without losing the last verified result.

[Quick start](#quick-start) · [Team upgrades](#team-upgrades) · [Using and troubleshooting MCP](#using-and-troubleshooting-mcp) · [MIT license](LICENSE)

## [v0.0.15 release notes](https://github.com/oldliufirst/AgentSync-Studio/releases/tag/v0.0.15)

[Windows x64 installer](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.15/AgentSyncSetup-0.0.15-win-x64.exe) · [Backend ZIP](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.15/AgentSync-Backend-0.0.15.zip) · [Update script](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.15/Update-Server.ps1) · [SHA-256 checksums](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.15/SHA256SUMS.txt)

- Separate personal and task conversation libraries support selected uploads, visible execution records, individual deletion, export and recovery on another computer.
- Project setup can sync or restore conversations. Codex, Claude Code and DeepSeek Harness support native history import; other supported tools receive recovery packages.
- Ask your Agent to list local conversations by title and upload your selection. Update project plugins and reload MCP after upgrading.

## Quick start

The same installer and backend support English and Simplified Chinese. For an existing installation, see [Team upgrades](#team-upgrades).

### Install and start the backend

Install **Node.js 24 or later** on the server. Download the installer, backend ZIP and checksums above. Run these commands in the download folder and compare the hash for each filename. Extract the ZIP into a writable directory. You can skip `npm install`.

~~~powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'AgentSync-Backend-0.0.15.zip','AgentSyncSetup-0.0.15-win-x64.exe'
Get-Content -LiteralPath 'SHA256SUMS.txt'
~~~

Choose one command in the extracted folder and keep the terminal open.

| Access | Start command | Address |
| --- | --- | --- |
| This computer only | `node server.mjs` | `http://127.0.0.1:4310` |
| Trusted LAN | `npm start` or double-click `Start Backend.cmd` | Localhost and the team URL shown in the terminal, restricted to the same subnet |

With multiple private interfaces, choose one with `npm start -- <LAN-IPv4>`. Keep the service off the public internet. Press Ctrl+C to stop the backend. Closing the client leaves it running.

~~~powershell
Invoke-RestMethod http://127.0.0.1:4310/api/health
~~~

The server is ready when `ok` is `true`. The root URL returns 404 by design. The database and attachments live in the server’s `data` directory.

When a new database is initialized, the terminal shows the **admin** password once. Save it securely, sign in and change it. Do not share terminal logs or screenshots. For unattended setup, inject `AGENTSYNC_ADMIN_PASSWORD` (8–128 characters) from a secret manager. A supplied password is not printed. Existing databases retain their credentials.

### Install the client and connect a project

1. Run the Windows x64 installer and open `AgentSync.exe`. The client connects to localhost by default. On other computers, choose **Change server** at sign-in and enter the team URL from the server terminal.
2. Platform administrators enter the admin console. Project administrators and members enter the workspace. A running backend can serve multiple clients.
3. Use **Connect project** to choose the project, working folder and a signed-in agent. Reopen the agent in the bound folder. See the [plugin guide](docs/Plugin-guide.en.md).

### Connect DeepSeek Harness

1. In the Windows client, open **Connect project** and select **DeepSeek Harness** under **Agent Tools**. If AgentSync cannot find the app, go to **Settings and updates → Tools and updates**, choose **Configure Program** next to DeepSeek Harness and select `DeepSeek Harness.exe`.
2. Confirm the project and folder. Leave the option to open the agent after setup enabled. Start a new Harness session in the bound folder and run the [read-only check](#using-and-troubleshooting-mcp). The project’s MCP tools load only within that folder.
3. If the project or its tools are missing after the first setup or a reload, quit Harness completely and restart it. In the workspace list, open the **Agent Working directory** shown on the setup completion screen and start a new session.

### Language

Choose **English** or **简体中文** in the installer, on the sign-in screen or in the sidebar. Save edits before switching. The client remembers the choice on this computer. The MCP panel also has its own language button. Project content and file paths stay in their original language.

For an English server terminal, run `$env:AGENTSYNC_LANG='en'` in PowerShell before starting the server. Use `zh-CN` for Simplified Chinese. API clients can request a language using `Accept-Language`.

## What you can do

| Workflow | How AgentSync helps |
| --- | --- |
| Plan work | Split tasks, assign owners, set priorities, choose working directories and define acceptance criteria. |
| Track progress | Switch between the flowchart and task board, link tasks to nodes, and follow active branches. |
| Start an agent | Connect a project once, then type `@task name` or `@task ID` in a supported agent to load the current requirements and project guidelines. |
| Resume or hand off | Record completed work, checks, blockers and next steps in a checkpoint. The next conversation or assignee can pick up from that record. |
| Control access | Connect Git, Subversion (SVN) or Perforce (P4) and assign access by project, repository and directory. |
| Review changes | Inspect results and attachments. The assignee can opt into automatic commits per task. Acceptance remains a separate decision. |

### Resume a task in chat

Create a task called “Rendering performance” with a frame rate target and permitted directories. Connect the project in the desktop app. Open the task, copy its @ command and add your instructions in agent chat.

> @DEMO-001 Continue the rendering work. Check the last test results, identify the cause of the frame rate drop and record the change and verification results.

You can also type `@Rendering performance`. Use the short ID shown below the task title if two tasks have the same name. Recording progress does not commit code by default.

### Sync chat history

Name the conversation in a connected agent to list candidates and upload the selected session without typing a file path. `list_agent_conversations` and `upload_agent_conversation` support local Codex, Claude Code and Harness records, with separate personal and task destinations. They save the current persisted visible snapshot. Other agents explicitly report when their own history-read interface or an export is required.

**My conversations** is a private account library with no required task. Upload explicitly selected Codex, Claude Code or generic Agent transcripts, or an AgentSync recovery package. Read messages, visible progress updates and tool calls/results; other accounts cannot read them through the personal-library API.

**Connect project** also offers conversation sync and restoration: upload a selected file into your personal library or assigned task, restore saved history, or restore a recovery package. The default does not process conversations. Results report the actual history operation and continuation entry, without requiring manual MCP calls.

Sign in to the same backend on another computer to restore, or export a complete recovery package and choose a new working directory on the destination. Connected agents can use `sync_my_conversation`, `import_my_conversation` and `import_conversation_file` without selecting a task. Restoration preserves tool history as text and does not replay commands or recover running processes.

Bind an explicitly selected Codex, Claude Code or generic Agent JSONL transcript to a task. The local MCP syncs new visible messages while running and retries after reconnecting. A new conversation or agent can use `resume_task` to read recent messages and page through the complete stored history. The task's **Chat history** tab supports viewing and JSONL export. See the [setup and supported formats](docs/conversation-sync.md).

**Import to agent** covers all six catalog entries: native sessions for Codex, Claude Code and DeepSeek Harness; complete transcript packages for ChatGPT, local models and custom clients. Use the desktop app or local MCP `import_task_conversation` for native imports. Repeating a snapshot reuses its session; changed history creates another session and preserves local continuation.

### Edit the flowchart

Project administrators can edit nodes and links under **Flow & tasks → Flowchart**. Other members can view the chart. Use **Assign tasks** under a node to link existing tasks.

Left-drag on empty space to select nodes, right-drag to pan, and scroll to zoom. Ctrl+C and Ctrl+V copy the selection and its internal links. Tasks stay on the original nodes. Press Delete and confirm to remove selected nodes and their links while keeping the tasks. Use Ctrl+Z to undo the last edit.

Admins can drag horizontal segments up or down and vertical segments left or right. Dragging a straight link adds bends. Release to save the route with the chart or press Esc to cancel. Click a link, check **Restore automatic routing** and save to clear the manual route. Changing either connection side also resets the route.

**Animate flow** shows motion toward the arrow, with brighter pulses on links leading to active tasks. Links between two completed nodes stay still. **Mark complete** turns a node green without changing task status. If your system requests reduced motion, animation starts off. You can turn it on in the toolbar.

### Check AI activity on the flowchart

With 0.0.12 or newer, update the backend and desktop app, refresh the project plugin and reload MCP. AI indicators appear on the flowchart, task board, task list and details alongside the workflow status. Collapse a node to see counts or open the list of unlinked tasks. Tasks without a report have no AI indicator.

| Indicator | Meaning |
| --- | --- |
| AI running | Local MCP prepared the workspace successfully or the assignee reported a start. Selecting, viewing or resuming a task alone does not start reporting. |
| AI disconnected | The MCP connection closed or the backend missed heartbeats for 45 seconds. A valid heartbeat can restore a timed-out run. |
| AI stopped | The agent stopped, switched tasks in the same context, or created a checkpoint. Moving a task to blocked, review or done also stops reporting. |

If any conversation on a task is still running, the task shows as running. Incoming animation pauses when AI stops or disconnects and the node has no other active work. These signals leave task status and acceptance unchanged.

Local MCP starts sending heartbeats every 15 seconds when `prepare_task_workspace` returns `ready=true`. For long runs call `report_task_execution` every four minutes with `taskId`, `contextId` and `action="heartbeat"`. Use `action="stop"` when pausing or cancelling. Prepare the workspace again to resume. A forced cancellation without a stop signal can only be inferred as a disconnect. If the local MCP process stays open, it stops sending heartbeats after five minutes without execution activity or explicit renewal. Read-only refreshes do not renew the run.

Direct HTTP MCP clients supply `projectId`, `taskId`, `assignmentVersion` and `policyVersion` to `report_task_execution`. Send `action="start"`, then use the returned `executionId` for `heartbeat` every 15 seconds and for `stop` or `disconnect`. The `aiExecution` field in `list_tasks` and `get_task_flow` contains only the status and timestamps.

## Using and troubleshooting MCP

Codex starts the bundled Node executable through the workspace `.codex/config.toml`. The plugin supplies skills without registering a duplicate MCP server. Open a new conversation in the bound folder and try a read-only check.

> Use AgentSync MCP to check my account and projects with get_identity and list_projects. Call get_task_flow to list the current project's nodes. Leave the tasks unchanged.

If tools are missing, confirm that the current folder is connected. Check the backend, client and plugin versions, then reload MCP or open a new conversation. For permission errors, check project roles and the current assignee. The AgentSync skill prioritizes MCP. If a tool is unavailable, the agent should explain the gap and switch to desktop control only on explicit request.

### Publish tasks, upload inputs and manage the flowchart over MCP

1. Admins publish via `create_task` with `title` and `description` in `data`. Keep the returned `id` as `taskId`. Both `create_task` and `edit_task` reject unsupported fields such as `resources`, `resourceIds` and `flowNode`.
2. Admins and the current assignee can call `upload_task_resource` with `projectId`, `taskId`, filename `name` and exactly one source. Provide UTF-8 `content` or standard `contentBase64`. The updated local MCP also accepts an account-relative `localPath` such as `AIStructure/ai-documents/<source-task-id>/notes.md` with the original filename. The file limit is 2 MiB and the JSON request limit is 3 MiB. Older local connections have a smaller line limit.
3. Verify names, byte sizes and SHA-256 via `list_task_resources` with `projectId` and `taskId`. Retry only missing files. A matching upload by the same author with the same name and bytes returns `duplicate: true`.
4. Members can read a project's graph and tasks via `get_task_flow` with `projectId`. Admins call `update_task_flow` with `projectId`, `expectedVersion` from the returned `version`, and the complete `nodes` and `edges` arrays. Nodes support `completed` and links support `fromSide` and `toSide`. Preserve the `lanes` coordinate array on manual links. Omitting it restores automatic routing. Include the IDs of all live tasks detached by node removal in `expectedRemovedTasks`.
5. Admins call `set_task_flow_assignments` with `projectId`, `expectedVersion` and `changes`. For example, `[{"id":"full-task-id","expected":null,"node":"login"}]` links a task with no existing node to Login. Match `expected` to the current `flowNode`. Set `node` to `null` to detach. A conflict rejects the whole batch. Read the graph again before retrying.

### Manage other members’ tasks and handle edit conflicts

For unassigned tasks or other assignees, administrators can use `query_task_context`, `get_task_summary` and `set_task_status` with the target project and task IDs. Omit the personal `contextId`. Execution, checkpoints and receipts remain assignee-only.

For `edit_task`, copy `editVersion` and `assignmentVersion` from `list_tasks` to `data.editVersion` and `data.expectedAssignmentVersion`, respectively. Admins must give a reason to close a task outside review.

### Manage the task recycle bin over MCP

Platform and project administrators can use the following tools in projects they manage. Reload the MCP connection after updating the server. Use the full task ID and title from `list_tasks` or the recycle bin.

| Tool | Required arguments | Effect |
| --- | --- | --- |
| `delete_task` | `projectId`, `taskId`, `confirm` | Move a task and its remaining descendants to the recycle bin. |
| `list_recycled_tasks` | `projectId` | Return `tasks` with IDs, numbers, titles, parent IDs, owners, statuses and deletion times. |
| `restore_task` | `projectId`, `taskId` | Restore a task and descendants deleted with it. Restore a deleted parent first. |

Permanent deletion requires separate confirmation in the admin recycle bin. Moving a task to the bin requires the exact current task title in `confirm`. To continue working on an existing task, use `resume_task`.

## Team upgrades

Clients check the connected server for updates. The administrator decides when to offer a new release to the team.

1. Pause writes and [back up the data](#backup-and-recovery). Save external configuration and `data/deployment/p4-receipt-imports.json` separately.
2. Upgrade the backend first. If your ZIP deployment lacks the updater, download and verify `Update-Server.ps1` above and place it in the existing server root. Keep Git checkouts clean. Run the following commands from the server root in **PowerShell 7**.
3. Sign in again after a restart. Choose **Settings and updates → Online update** on each client. Refresh the project plugin with `update_agent_plugin`, reload MCP and run the [read-only check](#using-and-troubleshooting-mcp).

~~~powershell
# Check the latest stable release
./Update-Server.ps1 -Check

# Install the specified version and restart a running Windows backend if needed
./Update-Server.ps1 -Version 0.0.15
~~~

Omit `-Version 0.0.15` to install the latest stable release. Use `-Port 4310` to specify the listener to check. Downgrades are rejected. Some early internal preview builds have higher versions. Test them in a separate folder. If you already installed the initial 0.0.4 ZIP, stop the server and overlay the revised backend ZIP once for graceful shutdown support. Preserve `data` and `artifacts`.

A clean Git checkout fast-forwards to the official tag. ZIP deployments keep copies of replaced files in `artifacts/server-update-*/previous`. Both preserve `data` and verify downloaded assets against GitHub SHA256 digests. Running the command again can restore a missing installer.

On Windows the updater verifies the listener, project path and running version. After an update, or if the running version is stale, it restarts the server in the background in its original local or LAN mode and verifies both the service and the desktop installer. A synchronized server stays running. Allow for a brief interruption. See `data/deployment` for logs and the process ID.

Stop the server manually on other platforms or if its identity cannot be verified, such as older versions started with a relative path and no process record. A stopped server stays stopped. Start it manually in local or LAN mode.

For manual deployment, place `AgentSyncSetup-0.0.15-win-x64.exe` in `artifacts/desktop-0.0.15/` under the server root. Check version and digest at `/api/client/desktop-release` and download the installer at `/api/client/desktop-download`. Other APIs work without an installer.

The Windows client protects local MCP credentials with current-user DPAPI. Update clients sharing a credential before its first read migrates it in the private directory. Password changes revoke MCP tokens.

### P4 cross-stream receipts

For P4 cross-stream receipts the backend administrator must confirm the explicit writable subtree imports in `p4 stream -o` and put the approved rules in `data/deployment/p4-receipt-imports.json`. Keep one entry per repository and refresh it after stream changes. Missing settings block cross-stream receipts. The client also verifies the live stream, submitter, client, unique mapping and authorized task paths. Keep credentials out of this file.

```json
[{
  "projectId": "project-id",
  "repositoryId": "repository-id",
  "port": "p4.example:1666",
  "stream": "//demo/main",
  "paths": ["import+ src/shared/... //vendor/assets/..."]
}]
```

### Backup and recovery

Pause writes before upgrading. The new updater snapshots SQLite and referenced uploads into `artifacts/server-update-*/previous-data` when upgrading an existing database. Store backups privately and keep an offline copy. Back up external configuration, workspaces and repositories separately.

```powershell
node scripts/data-backup.mjs backup data ../studio-backup
node scripts/data-backup.mjs verify ../studio-backup
node scripts/data-backup.mjs restore ../studio-backup ../studio-recovered
```

Use new destination directories under existing parents. Never restore from a partial directory. The updater rehearses startup on a restored copy. It attempts rollback on rehearsal failure or exit before listening. Git rollback keeps the updated branch and checks out the previous revision in detached HEAD mode. If the new server might have accepted writes, the updater preserves the current data for manual reconciliation. Verify sign-in, tasks and files in isolation. Recheck permissions and revoke obsolete credentials before reopening access.

## Build from source

Use a Git checkout. The Windows build requires Windows x64, a .NET Framework 4.x C# compiler, Node.js 24+ and the WebView2 files in desktop/vendor.

```sh
npm test
npm run build:backend
npm run build:desktop
```

Build outputs appear in `artifacts/`. The server and permissions live in server.mjs and lib/. The desktop shell and embedded UI live in desktop/ and public/. The agent skills, local connection and MCP panel live in agent-plugin/ and client/. Never publish data directories, credentials, project copies or logs.

[Plugin guide](docs/Plugin-guide.en.md) · [Repository integration](docs/repository-hooks.md)

## License

The [MIT license](LICENSE) permits personal and commercial use, modification, redistribution and integration into proprietary products. Include the copyright and license notice in copies or substantial portions. [Third-party licenses](THIRD_PARTY_NOTICES.md) still apply.
