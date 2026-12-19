# AgentSync Studio

**简体中文** · [English](README.en.md)

**AgentSync Studio 是一个可自行部署的 AI 编程协作工具。** 它把任务要求、代码仓库、AI 助手的执行记录和验收结果放在同一处。个人开发者换个对话就能接着做，团队换人接手时也能查到上次改了什么、验证了什么、还差哪一步。

[下载 Windows 客户端和后端](https://github.com/oldliufirst/AgentSync-Studio/releases/latest) · [快速开始](#快速开始) · [MIT 开源许可](LICENSE)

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

### 通过 MCP 管理任务回收站

平台管理员和项目管理员可在有管理权限的项目中使用以下工具。升级服务端后，重新加载 MCP 连接即可刷新工具列表。请从 `list_tasks` 或回收站查询结果中复制任务的完整 ID 和标题。

| 工具 | 必填参数 | 效果 |
| --- | --- | --- |
| `delete_task` | `projectId`、`taskId`、`confirm` | 将任务和尚未删除的子任务移入回收站。 |
| `list_recycled_tasks` | `projectId` | 返回 `tasks`，包含任务 ID、编号、标题、父任务 ID、负责人、状态和删除时间。 |
| `restore_task` | `projectId`、`taskId` | 恢复任务及同批删除的子任务。若父任务仍在回收站，请先恢复父任务。 |

永久删除请由管理员在回收站中单独确认。MCP 仅支持移入回收站，要求 `confirm` 与当前完整任务标题完全一致。继续处理已有任务请用 `resume_task`。

## 0.0.8 升级注意事项

先升级团队后台，再更新 Windows 客户端。后台重启后成员需要重新登录。项目管理员可以在「流程与任务 → 流程导图」中编辑节点和连线，其他成员可查看导图。已有任务会保留，可在节点下点击「指定任务」建立关联。

左键拖动空白处框选，右键平移，滚轮缩放。按 Ctrl+C、Ctrl+V 可复制选中节点及其内部连线，任务仍关联原节点。按 Del 并确认后删除所选节点和相关连线，任务保留。按 Ctrl+Z 可撤销最近一次编辑。

「标记完成」会把节点变为绿色，不会更改任务状态。下游节点有进行中的任务时，连线沿箭头方向流动。两端都已标记完成时，连线保持静止。

Windows 本机 MCP 凭据由当前 Windows 用户的 DPAPI 保护。默认私有目录的旧凭据在新版首次读取时迁移。请先更新共用同一凭据的客户端，再重新加载 MCP。修改密码会撤销原 MCP 令牌。调用 `edit_task` 前请从 `list_tasks` 读取最新版本，在 data 中传入 editVersion 并将 assignmentVersion 填入 expectedAssignmentVersion。管理员跳过审核直接关闭任务时需说明原因。

新版更新脚本在升级已有数据库前生成 `artifacts/server-update-*/previous-data`。快照包括 SQLite 数据和引用的上传文件，不包括工作区、远端仓库、安装包和外部配置。请在限制访问的目录保管备份，另存离线副本。失败时保留的 .partial-* 目录不可用于恢复。

在服务端根目录运行以下命令。目标父目录需已存在，目标目录必须是新目录。

```powershell
node scripts/data-backup.mjs backup data ../studio-backup
node scripts/data-backup.mjs verify ../studio-backup
node scripts/data-backup.mjs restore ../studio-backup ../studio-recovered
```

升级前暂停写入。恢复时先隔离旧服务，把恢复目录作为匹配版本后端的 data 目录，在本机核验登录、任务和附件。恢复会回到快照时的权限及凭据状态，重新核对并撤销失效授权后再开放访问。升级脚本会在独立副本上演练恢复和启动。演练失败或新进程在监听前退出时，脚本尝试恢复原程序和原运行状态。Git 部署回退至原提交的分离 HEAD。若新版可能已接收写入，脚本保留现场并停止，请人工核对增量数据再恢复。

## 快速开始

Windows x64 客户端用于管理项目、账号和任务。Node.js 后端提供 API、MCP 和数据存储，可运行在本机或可信局域网内的独立电脑上。

从 [GitHub Releases](https://github.com/oldliufirst/AgentSync-Studio/releases) 下载后端 ZIP 和 Windows x64 安装包，核对 SHA256SUMS.txt。将 ZIP 完整解压至可写目录，无需运行 npm install。

## 切换语言

安装程序、登录页和工作台侧栏都可以选择 **简体中文** 或 **English**。切换前请保存编辑内容，客户端会记住本机选择。Agent 项目面板也可单独切换语言。项目名称、任务正文、资料和文件路径保留原文。

后端终端默认跟随系统语言。在 PowerShell 中先运行 `$env:AGENTSYNC_LANG='en'` 或 `$env:AGENTSYNC_LANG='zh-CN'`，再启动后端即可指定语言。API 请求可通过 `Accept-Language` 指定语言。

## 启动后端

需要 Node.js 24 或以上版本。在后端解压目录或仓库根目录运行以下命令，保持终端打开。

~~~powershell
npm start
~~~

也可以直接运行 node server.mjs 或双击 Start Backend.cmd。默认监听 127.0.0.1:4310。按 Ctrl+C 停止后端。关闭客户端不会停止后端。

~~~powershell
Invoke-RestMethod http://127.0.0.1:4310/api/health
~~~

返回 ok 为 true 表示后端就绪。浏览器访问根路径返回 404 是预期行为。数据库和附件位于本机 data 目录，升级前请备份。仓库中没有用户数据。

首次初始化空数据库时，管理员账号为 `admin`。随机密码只在启动终端的 `Initial password` 行显示一次，请安全保存并在登录后修改。不要分享终端截图或记录首次启动日志。自动部署时可通过密钥管理工具向启动进程注入 `AGENTSYNC_ADMIN_PASSWORD`（8–128 位），此时不会打印密码。已有数据库不会重设密码。服务仅供本机和可信局域网使用。

## 更新服务端与团队客户端

客户端只向当前连接的服务端检查更新。GitHub 发布新版后，管理员可以决定团队何时升级。请在服务端根目录用 PowerShell 7 运行以下命令。

每次升级前先备份 `data`。首次从早期版本接入时，ZIP 用户可从目标版本发布页下载并校验新版 `Update-Server.ps1`，放在原服务端根目录。Git 用户请确认工作区干净并快进到发布页标明的修订提交。然后在原目录运行 `./Update-Server.ps1 -Version 0.0.8`。已安装原版 0.0.4 的 ZIP 用户如需完整的平滑停止支持，请先停服，再用修订版后端包覆盖程序文件，保留原 `data` 和 `artifacts`。

~~~powershell
# 仅检查正式版，可在服务运行时执行
./Update-Server.ps1 -Check

# 更新至最新正式版，自动重启运行中的 Windows 后端
./Update-Server.ps1
~~~

要统一到指定版本，可用 `./Update-Server.ps1 -Version 0.0.8` 代替第二条命令。自定义监听端口时加上 `-Port 端口号`，默认检查 4310。脚本会拒绝降级。

- Git 源码部署要求工作区干净，按官方版本标签快进。解压包部署会先在 `artifacts/server-update-*/previous` 备份即将覆盖的文件。两种方式都保留 `data`。
- 脚本校验 GitHub 正式版附件的 SHA256，将同版本 Windows 安装包放到服务端。版本已一致时也能补齐缺失的安装包。
- Windows 下，脚本会核对当前目录、监听进程和运行版本。文件更新成功或进程仍在运行旧版时，会按原来的本机或局域网模式在后台重启，并校验服务版本和客户端安装包。重复执行不会重启已同步的服务。重启会短暂中断连接，请在维护窗口操作。进程号和日志位于 `data/deployment`。
- 如果旧版以相对路径启动且没有进程记录，或无法核实服务身份，请先手动停服。非 Windows 系统也请先停服。原先未运行的服务不会自动启动，请按原方式执行 `node server.mjs` 或 `node scripts/serve-team.mjs 局域网IPv4地址`。服务就绪后，旧客户端重新打开「本机设置 → 工具与更新」，点击「在线更新」。

## 桌面客户端

管理员登录后自动进入管理后台，项目管理员和普通成员进入项目工作台。使用维护者发布的 Windows x64 安装包，安装后打开 AgentSync.exe。默认连接本机服务，其他电脑可在登录页选择“更换服务器”。团队模式由后端管理员单独运行 npm run start:lan，不能与本机模式同时占用同一个端口。

本地构建需要 Windows x64、.NET Framework 4.x 编译器、Node.js 24 和 desktop/vendor 中的 WebView2 依赖。

~~~powershell
npm run build:desktop
~~~

安装包和 SHA256 回执生成在 artifacts/desktop-0.0.8/。服务端从该位置读取安装包，提供 /api/client/desktop-release 和 /api/client/desktop-download。没有安装包时，其他业务 API 仍可使用。

## 目录与验证

- server.mjs 和 lib/ 提供服务、权限校验及任务逻辑。
- desktop/ 和 public/ 是 EXE 外壳与内嵌界面源码。WebView2 在 EXE 内加载资源。
- agent-plugin/ 和 client/ 包含项目技能、本机连接和 MCP 面板。
- [桌面接入](docs/桌面EXE接入说明.md) · [插件指南](docs/AgentSync插件使用指南.html) · [仓库集成](docs/repository-hooks.md)

## 发布

从 Git 工作区执行 npm run build:backend 和 npm run build:desktop，产物位于 artifacts。每次发布递增版本号，使用对应的 Git 标签。不要上传 data、个人项目、令牌、日志、备份或测试配置。旧内部预览版版本号可能较高，请先备份并在独立目录验证，安装程序会阻止覆盖降级。

## 许可

本项目采用 [MIT 许可证](LICENSE)，允许个人和企业免费使用、修改、分发、闭源集成及商业销售。复制或分发软件或其重要部分时，请保留版权和许可声明。

第三方组件仍适用[各自的许可](THIRD_PARTY_NOTICES.md)。
