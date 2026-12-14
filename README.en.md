# AgentSync Studio

[简体中文](README.md) · **English** · [Download the desktop app and server](https://github.com/oldliufirst/AgentSync-Studio/releases/latest) · [MIT license](LICENSE)

**AgentSync Studio is a self-hosted workspace for developers and AI coding agents.** Keep task requirements, repository access, progress reports and review decisions together. Start a new conversation or hand work to a teammate without losing the last verified result.

## What you can do

| Workflow | How AgentSync helps |
| --- | --- |
| Plan work | Split tasks, assign owners, set priorities, choose working directories and define acceptance criteria. |
| Start an agent | Connect a project once, then type `@task name` or `@task ID` in a supported agent to load the current requirements and project guidelines. |
| Resume or hand off | Record completed work, checks, blockers and next steps in a checkpoint. The next conversation or assignee can pick up from that record. |
| Control access | Connect Git, Subversion (SVN) or Perforce (P4) and assign access by project, repository and directory. |
| Review changes | Inspect results and attachments. The assignee can opt into automatic commits per task. Acceptance remains a separate decision. |

### Resume a task in chat

Create a task called “Rendering performance” with a frame rate target and permitted directories. Connect the project in the desktop app. Open the task, copy its @ command and add your instructions in agent chat.

> @DEMO-001 Continue the rendering work. Check the last test results, identify the cause of the frame rate drop and record the change and verification results.

You can also type `@Rendering performance`. Use the short ID shown below the task title if two tasks have the same name. Recording progress does not commit code by default.

## Quick start

1. Install **Node.js 24 or later** on the server computer. From [Releases](https://github.com/oldliufirst/AgentSync-Studio/releases/latest), download the backend ZIP, Windows x64 installer and SHA256SUMS.txt. Verify both downloads.
2. Extract the backend ZIP into a writable directory. No npm install is required. Run the following command there and keep the terminal open.

```sh
node server.mjs
```

You can also run `npm start` or double-click `Start Backend.cmd`. The server listens on `127.0.0.1:4310`. Check [API health](http://127.0.0.1:4310/api/health). The root URL intentionally returns 404. Press Ctrl+C to stop the server.

3. When a new database is initialized, the terminal shows the **admin** password once. Save it securely, sign in and change it. Do not share terminal logs or screenshots. For unattended setup, inject `AGENTSYNC_ADMIN_PASSWORD` (8–128 characters) from a secret manager. A supplied password is not printed. Existing databases retain their credentials.
4. Run the Windows x64 installer and open AgentSync.exe. Administrators enter the admin console. Project admins and members enter the workspace. The client uses WebView2 and connects to the local server by default. Closing the client leaves the server running.
5. Use **Connect project** to choose your project, working folder and agent. See the [plugin guide](docs/Plugin-guide.en.md).

### Language

Choose **English** or **简体中文** in the installer, on the sign-in screen or in the sidebar. Save edits before switching. The client remembers the choice on this computer. The MCP panel also has its own language button. Project content and file paths stay in their original language.

For an English server terminal, run `$env:AGENTSYNC_LANG='en'` in PowerShell before starting the server. Use `zh-CN` for Simplified Chinese. API clients can request a language using `Accept-Language`.

### Team deployment and updates

Back up the data directory, including the database and attachments, before upgrading. For a trusted LAN, stop the local server first, run `npm run start:lan`, then choose **Change server** on the other computers. Do not expose the service to the public internet.

For in-app updates, place the installer in `artifacts/desktop-0.0.4/AgentSyncSetup-0.0.4-win-x64.exe` under the server directory. Other APIs work without it. Older internal preview builds may have higher version numbers. The installer blocks downgrades.

### Update the server first

Clients check the connected server. Publishing on GitHub alone does not prompt the team to update. In PowerShell 7, run these commands from the server root.

For the first upgrade from 0.0.3 or earlier, stop the server and back up `data`. For ZIP installations, verify and extract the 0.0.4 backend ZIP and copy only `Update-Server.ps1` into the existing server root. For a clean Git checkout, run `git pull --ff-only origin refs/tags/v0.0.4`. Then run `./Update-Server.ps1 -Version 0.0.4` in the original directory to complete the upgrade and fetch the matching installer.

```powershell
# Check the latest stable release while the server is running
./Update-Server.ps1 -Check

# Stop the server and back up data before applying the update
./Update-Server.ps1
```

Use `-Version 0.0.4` to select a release or `-Port 4310` to specify the listener to check. Downgrades are rejected. A clean Git checkout fast-forwards to the official tag. ZIP deployments keep copies of replaced files in `artifacts/server-update-*/previous`. Both preserve `data` and verify downloaded assets against GitHub SHA256 digests. Running the command again can restore a missing installer.

Restart in the usual local or LAN mode. Confirm that `/api/health` and `/api/client/desktop-release` report the same version. Older clients can then reopen the update panel in local settings and install the update.

## Build from source

Use a Git checkout. The Windows build requires Windows x64, a .NET Framework 4.x C# compiler, Node.js 24+ and the WebView2 files in desktop/vendor.

```sh
npm run build:backend
npm run build:desktop
```

Build outputs appear in `artifacts/`. The server and permissions live in server.mjs and lib/. The desktop shell and embedded UI live in desktop/ and public/. The agent skills, local connection and MCP panel live in agent-plugin/ and client/. Never publish data directories, credentials, project copies or logs.

## License

The [MIT license](LICENSE) permits personal and commercial use, modification, redistribution and integration into proprietary products. Include the copyright and license notice in copies or substantial portions. [Third-party licenses](THIRD_PARTY_NOTICES.md) still apply.
