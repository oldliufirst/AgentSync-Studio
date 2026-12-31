# AgentSync Studio

**简体中文** · [English](README.en.md)

**AgentSync Studio 是一个可自行部署的 AI 编程协作工具。** 它把任务要求、代码仓库、AI 助手的执行记录和验收结果放在同一处。个人开发者换个对话就能接着做，团队换人接手时也能查到上次改了什么、验证了什么、还差哪一步。

[快速开始](#快速开始) · [团队升级](#团队升级) · [MCP 使用与排查](#mcp-使用与排查) · [MIT 许可](LICENSE)

## [v0.0.24 发布说明](https://github.com/oldliufirst/AgentSync-Studio/releases/tag/v0.0.24)

[Windows x64 安装包](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.24/AgentSyncSetup-0.0.24-win-x64.exe) · [后端 ZIP](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.24/AgentSync-Backend-0.0.24.zip) · [更新脚本](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.24/Update-Server.ps1) · [SHA-256 校验值](https://github.com/oldliufirst/AgentSync-Studio/releases/download/v0.0.24/SHA256SUMS.txt)

- 从“我的对话”将 Codex 对话恢复到 DeepSeek Harness，或将 DeepSeek 对话恢复到 Codex。历史工具调用和结果以文字保留。
- 修复 DeepSeek 本机列表的标题读取和搜索。新恢复的对话会登记到项目历史并缓存标题，多次迁移只保留一个 AgentSync 后缀。
- 升级后在“读取本机对话”中选择 DeepSeek Harness 并刷新一次，再完全退出并重新打开 Harness 以加载新版插件。

## 快速开始

Windows 客户端和后端都支持简体中文和英文。已有团队请先看[升级步骤](#团队升级)。

### 安装与启动后端

在服务器上安装 **Node.js 24 或以上版本**。下载上方安装包、后端 ZIP 和校验文件。在下载目录运行以下命令，逐项比对文件名和 SHA-256，再将 ZIP 完整解压到可写目录。无需运行 `npm install`。

~~~powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'AgentSync-Backend-0.0.24.zip','AgentSyncSetup-0.0.24-win-x64.exe'
Get-Content -LiteralPath 'SHA256SUMS.txt'
~~~

在解压目录选择一种启动方式，并保持终端打开。

| 使用范围 | 启动命令 | 访问地址 |
| --- | --- | --- |
| 仅本机 | `node server.mjs` | `http://127.0.0.1:4310` |
| 可信局域网 | `npm start` 或双击 `Start Backend.cmd` | 本机和终端显示的团队地址，限同一子网 |

多块私网网卡时，用 `npm start -- <本机局域网IPv4>` 指定网卡。不要将服务暴露到公网。按 Ctrl+C 可停止后端，关闭客户端不会停止后端。

~~~powershell
Invoke-RestMethod http://127.0.0.1:4310/api/health
~~~

返回 `ok` 为 `true` 表示后端就绪。浏览器访问根路径返回 404 是预期行为。数据库和附件位于后端 `data` 目录，升级前请备份。仓库中没有用户数据。

首次初始化空数据库时，管理员账号为 `admin`。随机密码只在启动终端的 `Initial password` 行显示一次，请安全保存并在登录后修改。不要分享终端截图或记录首次启动日志。自动部署时可通过密钥管理工具向启动进程注入 `AGENTSYNC_ADMIN_PASSWORD`（8–128 位），此时不会打印密码。已有数据库不会重设密码。服务仅供本机和可信局域网使用。

### 安装客户端并接入项目

1. 运行 Windows x64 安装包，打开 `AgentSync.exe`。客户端默认连接本机，其他电脑在登录页选择「更换服务器」，填写终端显示的团队地址。
2. 平台管理员登录后进入管理后台，项目管理员和成员进入项目工作台。已有后台无需重复启动。
3. 点击「一键项目接入」，选择项目、日常工作目录和已登录的 Agent。在绑定目录重新打开 Agent。详见[插件指南](docs/AgentSync插件使用指南.html)。

### 接入 DeepSeek Harness

1. 在 Windows 客户端的「一键项目接入」中，将「Agent 工具」设为 **DeepSeek Harness**。若提示「需要配置」，在「设置与更新 → 工具与更新」中点击对应的「配置程序」，选择 `DeepSeek Harness.exe`。
2. 确认项目和目录，保留「更多选项 → 完成后打开 Agent」的勾选。接入后，在绑定目录中新建 Harness 会话，按[只读示例](#mcp-使用与排查)验证连接。项目 MCP 仅在绑定目录内加载。
3. 如果首次接入或重载后没有打开项目或看不到工具，请完全退出并重启 Harness，在工作区列表中打开接入完成页显示的「Agent 工作目录」，再新建会话。

### 切换语言

安装程序、登录页和工作台侧栏都可以选择 **简体中文** 或 **English**。切换前请保存编辑内容，客户端会记住本机选择。Agent 项目面板也可单独切换语言。项目名称、任务正文、资料和文件路径保留原文。

后端终端默认跟随系统语言。在 PowerShell 中先运行 `$env:AGENTSYNC_LANG='en'` 或 `$env:AGENTSYNC_LANG='zh-CN'`，再启动后端即可指定语言。API 请求可通过 `Accept-Language` 指定语言。

## 用它能做什么

| 场景 | 功能 |
| --- | --- |
| 分配开发任务 | 拆分任务，指定负责人、优先级、执行目录和验收要求，集中查看进度与讨论。 |
| 查看流程进度 | 在「流程与任务」中切换流程导图和任务看板，把任务关联到节点，沿连线查看正在推进的分支。 |
| 让 AI 接手任务 | 一键接入项目后，在支持插件的 Agent 中用 `@任务编号` 或 `@任务名称` 选中任务，读取最新要求和项目规范。 |
| 保存进度与交接 | 按阶段记录工作总结、验证结果和后续计划。新对话或新负责人可以从已有记录继续。 |
| 管理代码和权限 | 对接 Git、SVN 和 Perforce（P4），按项目、版本库和目录分配权限，控制哪些成员可以访问和提交代码。 |
| 审查与验收 | 查看阶段成果和变更记录，按任务设置是否自动提交版本，由团队成员确认验收结果。 |

### 示例　让 AI 继续昨天的任务

在桌面端创建「渲染优化」任务，填写目标帧率和允许修改的目录。负责人完成一键项目接入后，在 Agent 对话里粘贴从任务详情复制的 @指令，再写明本次目标。

> @DEMO-001 继续渲染优化。先检查上次的测试结果，再定位帧率下降的原因，完成后记录修改和验证结果。

也可以输入 `@渲染优化`。遇到同名任务时，用任务详情顶部的短 ID 指定具体任务。阶段记录与代码提交分开管理，记录进度不会默认提交代码。

### 同步完整聊天历史

在已接入的 Agent 中直接指定对话标题，即可先列出候选再上传选定项，无需手填路径。`list_agent_conversations` 与 `upload_agent_conversation` 支持 Codex、Claude Code 和 Harness 的本机记录；个人库与任务历史分别选择，原文和可见过程按本次快照保存。其他 Agent 没有读取接口时明确提示导出要求。

侧边栏「我的对话」提供独立个人对话库，不强制绑定任务。选择 Codex、Claude Code 或通用 Agent 的记录文件上传后，可查看问答、可见过程说明和工具调用结果；也可导入 AgentSync 恢复包。记录归当前登录账号，其他账号无法通过个人库接口查看。

「一键项目接入」也提供对话同步与恢复选项：选择文件上传到个人库或本人任务、恢复已保存对话、从恢复包搬迁；默认不处理对话。接入结果显示实际同步状态与恢复入口，无需在 Agent 中手工输入工具调用。

换电脑连接同一后端、登录同一账号即可选择恢复；也可导出完整恢复包搬迁，在新电脑选择新的工作目录。已接入 Agent 可用 `sync_my_conversation` 持续同步明确的来源文件，用 `import_my_conversation` 或 `import_conversation_file` 恢复，无需选择任务。

在已接入的 Agent 中指定任务及会话 JSONL 文件，即可增量保存可见聊天原文。支持 Codex、Claude Code 和通用 Agent 格式；新对话通过 `resume_task` 读取最近原文，再按需查询完整历史。任务详情「聊天历史」可查看和导出。首次需绑定明确的会话来源；MCP 运行期间持续同步，断网后重试不重复。详见[聊天同步与续接](docs/conversation-sync.md)。

「导入到 Agent」覆盖项目的六类工具：Codex、Claude Code、DeepSeek Harness 创建原生历史会话；ChatGPT、本地模型、自定义生成完整记录包和接续说明。原生导入通过桌面端或本机 MCP `import_task_conversation` 执行。相同快照复用结果，新增历史另建会话，保留目标里已继续的聊天。

### 编辑流程导图

项目管理员可以在「流程与任务 → 流程导图」中编辑节点和连线，其他成员可查看导图。已有任务会保留，可在节点下点击「指定任务」建立关联。

左键拖动空白处框选，右键平移，滚轮缩放。按 Ctrl+C、Ctrl+V 可复制选中节点及其内部连线，任务仍关联原节点。按 Del 并确认后删除所选节点和相关连线，任务保留。按 Ctrl+Z 可撤销最近一次编辑。

管理员可直接拖动线段，横线可上下移动，竖线可左右移动。拖动直线会自动增加折角，松开后位置随导图保存。按 Esc 取消拖动。点击连线可以调整出线和进线位置，勾选「恢复自动布线」并保存即可取消手动调整。改变端点方向也会重新布线。

「流向动画」沿箭头方向显示连线流向，下游节点有进行中的任务时会加亮。两端都已标记完成的连线保持静止。「标记完成」会把节点变为绿色，不会更改任务状态。系统开启减少动态效果时，动画默认关闭，可在工具栏手动开启。

### 在导图上查看 AI 执行状态

从 0.0.12 起，先更新后端和桌面端，再更新项目插件并重新加载 MCP。导图、任务看板、总任务和详情会在原任务状态旁显示 AI 标记。收起节点可看各状态数量，点击「未关联节点的任务」可查看还没放进导图的任务。未上报过的任务没有标记。

| 导图标记 | 何时显示 |
| --- | --- |
| AI 执行中 | 本机 MCP 成功准备工作区，或负责人通过 MCP 上报开始。仅查看、选择或恢复任务不会触发。 |
| AI 已断开 | MCP 连接关闭或后台 45 秒未收到心跳。超时后，原执行仍有效时收到新心跳会恢复。 |
| AI 已停止 | 主动停止、在同一对话切换任务、创建阶段节点，或任务转入阻塞、待审核、已完成。 |

同一任务有多个对话时，只要还有一个在运行，导图就显示执行中。停止或断开后，若节点内没有其他进行中的任务，入线动画暂停。这些信号不会改变任务状态或验收结果。

本机 `prepare_task_workspace` 返回 `ready=true` 后自动上报，正常每 15 秒发一次心跳。长任务请按插件提示每 4 分钟调用一次 `report_task_execution`，传入当前 `taskId`、`contextId` 和 `action="heartbeat"`。主动暂停或取消时传 `action="stop"`，继续时重新准备工作区。AI 客户端强制中断且没有发送停止信号时，后台只能根据心跳判断断开。如果 MCP 进程仍在运行，连续 5 分钟没有执行操作或主动续期后，它会停止自动发送心跳。只读刷新不续期。

直接连接 HTTP MCP 时，`report_task_execution` 需要 `projectId`、`taskId`、`assignmentVersion` 和 `policyVersion`。先发 `action="start"`，随后用返回的 `executionId` 每 15 秒发送 `heartbeat`，结束时发送 `stop` 或 `disconnect`。`list_tasks` 和 `get_task_flow` 的 `aiExecution` 只返回状态和时间。

## MCP 使用与排查

Codex 通过工作区 `.codex/config.toml` 启动客户端自带的 Node，插件负责提供技能，避免重复注册 MCP。 在绑定的工作目录打开新对话，先做一次只读检查。

> 请通过 AgentSync MCP 调用 get_identity 和 list_projects 核对账号和项目，再用 get_task_flow 列出当前项目的节点。不要修改任务。

如果没有发现工具，先确认当前目录已完成项目接入，再核对后台、客户端和插件版本，重新加载 MCP 或新建对话。已连接但提示权限不足时，核对项目角色和任务负责人。使用 AgentSync 技能时优先调用 MCP，缺少工具应先说明原因，仅在用户明确要求时切换到电脑操作。

### 通过 MCP 发布任务、上传附件和维护流程导图

1. 管理员用 `create_task` 发布任务，在 `data` 中填写 `title` 和 `description` 等任务字段。保留返回的 `id` 作为 `taskId`。`create_task` 和 `edit_task` 会拒绝 `resources`、`resourceIds` 和 `flowNode` 等不支持的字段。
2. 管理员或当前负责人用 `upload_task_resource` 为任务添加输入附件。传入 `projectId`、`taskId`、文件名 `name` 和一项文件来源。文本用 `content`，二进制用 `contentBase64`，更新后的本机 MCP 也可用相对当前账号的 `localPath`，例如 `AIStructure/ai-documents/<来源任务ID>/需求.md`，文件名须一致。单文件最多 2 MiB，JSON 请求最多 3 MiB。旧版本机连接还受单行长度限制。
3. 用 `list_task_resources` 按 `projectId` 和 `taskId` 核对名称、字节数和 SHA-256。上传失败只补传缺失附件。同一上传人再次上传同名同内容的文件时，已有匹配记录会返回 `duplicate: true`。
4. 项目成员用 `get_task_flow` 读取 `projectId` 对应的导图和任务。管理员用 `update_task_flow` 传入 `projectId`、`expectedVersion`（读取的 `version`）、完整 `nodes` 和 `edges`。节点支持 `completed`，连线支持 `fromSide` 和 `toSide`。请保留手动连线的 `lanes` 坐标数组，省略该字段会恢复自动布线。删除节点前，在 `expectedRemovedTasks` 中列出会解除关联的全部有效任务 ID。
5. 管理员用 `set_task_flow_assignments` 传入 `projectId`、`expectedVersion` 和 `changes` 批量调整任务。示例 `[{"id":"任务完整ID","expected":null,"node":"login"}]` 将未关联的任务移到登录节点。`expected` 必须匹配原 `flowNode`，目标 `node` 为 `null` 时解除关联。出现冲突先重新读取导图，整批修改均不会生效。

### 管理他人任务与编辑冲突

管理员处理他人或未分配的任务时，`query_task_context`、`get_task_summary`、`set_task_status` 传目标项目和任务 ID，不传个人 `contextId`。执行任务、记录进度节点和提交版本回执仍需由当前负责人完成。

调用 `edit_task` 前请从 `list_tasks` 读取最新版本，将 `editVersion` 和 `assignmentVersion` 分别填入 `data.editVersion` 和 `data.expectedAssignmentVersion`。管理员跳过审核直接关闭任务时需说明原因。

### 通过 MCP 管理任务回收站

平台管理员和项目管理员可在有管理权限的项目中使用以下工具。升级服务端后，重新加载 MCP 连接即可刷新工具列表。请从 `list_tasks` 或回收站查询结果中复制任务的完整 ID 和标题。

| 工具 | 必填参数 | 效果 |
| --- | --- | --- |
| `delete_task` | `projectId`、`taskId`、`confirm` | 将任务和尚未删除的子任务移入回收站。 |
| `list_recycled_tasks` | `projectId` | 返回 `tasks`，包含任务 ID、编号、标题、父任务 ID、负责人、状态和删除时间。 |
| `restore_task` | `projectId`、`taskId` | 恢复任务及同批删除的子任务。若父任务仍在回收站，请先恢复父任务。 |

永久删除请由管理员在回收站中单独确认。MCP 仅支持移入回收站，要求 `confirm` 与当前完整任务标题完全一致。继续处理已有任务请用 `resume_task`。

## 团队升级

客户端从当前连接的后台检查更新。由管理员决定何时向团队提供新版。

1. 暂停写入并[备份数据](#备份与恢复)。另行保存外部配置和 `data/deployment/p4-receipt-imports.json`。
2. 先升级后台。ZIP 部署若缺少更新脚本，请下载并校验本页的 `Update-Server.ps1`，放到原后端根目录。Git 部署请保持工作区干净。用 **PowerShell 7** 在后端根目录运行以下命令。
3. 后台重启后重新登录。客户端在「设置与更新 → 在线更新」升级。更新项目插件（可在对话中请求 `update_agent_plugin`），重新加载 MCP，再按[只读示例](#mcp-使用与排查)核对。

~~~powershell
# 检查最新正式版
./Update-Server.ps1 -Check

# 更新到指定版本，按需重启运行中的 Windows 后端
./Update-Server.ps1 -Version 0.0.24
~~~

省略 `-Version 0.0.24` 可升级到最新正式版，自定义端口时加 `-Port 端口号`。脚本默认检查 4310，拒绝降级。较早的内部预览版可能版本号更高，请在独立目录验证。原版 0.0.4 ZIP 用户需先停服，用修订版后端包覆盖程序文件，保留 `data` 和 `artifacts`，以支持平滑停止。

- Git 源码部署要求工作区干净，按官方版本标签快进。解压包部署会先在 `artifacts/server-update-*/previous` 备份即将覆盖的文件。两种方式都保留 `data`。
- 脚本校验 GitHub 正式版附件的 SHA256，将同版本 Windows 安装包放到服务端。版本已一致时也能补齐缺失的安装包。
- Windows 下，脚本会核对当前目录、监听进程和运行版本。文件更新成功或进程仍在运行旧版时，会按原来的本机或局域网模式在后台重启，并校验服务版本和客户端安装包。重复执行不会重启已同步的服务。重启会短暂中断连接，请在维护窗口操作。进程号和日志位于 `data/deployment`。
- 如果旧版以相对路径启动且没有进程记录，或无法核实服务身份，请先手动停服。非 Windows 系统也请先停服。原先未运行的服务不会自动启动，请按原方式执行 `node server.mjs` 或 `node scripts/serve-team.mjs 局域网IPv4地址`。

手动部署时，将 `AgentSyncSetup-0.0.24-win-x64.exe` 放到后端的 `artifacts/desktop-0.0.24/` 下。通过 `/api/client/desktop-release` 查看安装包版本和摘要，通过 `/api/client/desktop-download` 下载安装包。缺少安装包时，其他业务 API 仍可使用。

Windows 本机 MCP 凭据由当前 Windows 用户的 DPAPI 保护。默认私有目录的旧凭据在新版首次读取时迁移。请先更新共用同一凭据的客户端，再重新加载 MCP。修改密码会撤销原 MCP 令牌。

### P4 跨 Stream 回执

P4 跨 Stream 回执只接受明确的 `import+` 目录映射。后台管理员核对 `p4 stream -o` 中的 Paths 后，把批准的映射写入 `data/deployment/p4-receipt-imports.json`。同一仓库的映射放在同一条记录中，Stream 调整后同步更新。文件缺失时拒绝跨 Stream 回执。客户端还会核对当前 Stream、提交人、Client、唯一工作区映射和任务授权目录。文件不需要密码或票据。

```json
[{
  "projectId": "project-id",
  "repositoryId": "repository-id",
  "port": "p4.example:1666",
  "stream": "//demo/main",
  "paths": ["import+ src/shared/... //vendor/assets/..."]
}]
```

### 备份与恢复

新版更新脚本在升级已有数据库前生成 `artifacts/server-update-*/previous-data`。快照包括 SQLite 数据和引用的上传文件，不包括工作区、远端仓库、安装包和外部配置。请在限制访问的目录保管备份，另存离线副本。失败时保留的 `.partial-*` 目录不可用于恢复。

在服务端根目录运行以下命令。目标父目录需已存在，目标目录必须是新目录。

```powershell
node scripts/data-backup.mjs backup data ../studio-backup
node scripts/data-backup.mjs verify ../studio-backup
node scripts/data-backup.mjs restore ../studio-backup ../studio-recovered
```

升级前暂停写入。恢复时先隔离旧服务，把恢复目录作为匹配版本后端的 data 目录，在本机核验登录、任务和附件。恢复会回到快照时的权限及凭据状态，重新核对并撤销失效授权后再开放访问。升级脚本会在独立副本上演练恢复和启动。演练失败或新进程在监听前退出时，脚本尝试恢复原程序和原运行状态。Git 部署回退至原提交的分离 HEAD。若新版可能已接收写入，脚本保留现场并停止，请人工核对增量数据再恢复。

## 从源码构建

本地构建需要 Windows x64、.NET Framework 4.x 编译器、Node.js 24 和 `desktop/vendor` 中的 WebView2 依赖。

~~~powershell
npm test
npm run build:backend
npm run build:desktop
~~~

- server.mjs 和 lib/ 提供服务、权限校验及任务逻辑。
- desktop/ 和 public/ 是 EXE 外壳与内嵌界面源码。WebView2 在 EXE 内加载资源。
- agent-plugin/ 和 client/ 包含项目技能、本机连接和 MCP 面板。
- [桌面接入](docs/桌面EXE接入说明.md) · [插件指南](docs/AgentSync插件使用指南.html) · [仓库集成](docs/repository-hooks.md)

构建产物位于 `artifacts/`。每次发布递增版本号，使用对应的 Git 标签。不要上传 data、个人项目、令牌、日志、备份或测试配置。

## 许可

本项目采用 [MIT 许可证](LICENSE)，允许个人和企业免费使用、修改、分发、闭源集成及商业销售。复制或分发软件或其重要部分时，请保留版权和许可声明。

第三方组件仍适用[各自的许可](THIRD_PARTY_NOTICES.md)。
