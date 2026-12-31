# 聊天历史同步与续接

聊天原文独立保存在后端 SQLite 中，与阶段总结分开。升级后端和本机客户端、更新项目插件并重新加载 MCP 后可用。任务详情新增「聊天历史」，当前负责人和项目管理员可查看并导出 JSONL。

## 直接在界面选择上传

0.0.18 起，对话管理统一放在 **我的对话**。Windows 客户端点击 **我的对话 → 读取本机对话**，选择已接入的本机项目和来源 Agent。侧栏不再单列「Agent 插件」，旧页面链接会打开「我的对话」；插件安装与更新使用顶部「一键项目接入」和「设置与更新」。界面只先读取标题、目录、时间和会话 ID；勾选记录、选择「我的对话」或本人负责的任务，再点击「上传选中对话」。个人库无需绑定任务。

支持按标题搜索、分页、全选已加载项、显式包含其他项目，以及 Codex 归档筛选。同名记录用时间和 ID 区分。批量上传逐项显示结果，失败项保持勾选，重试不会重复保存已成功的记录。切换来源或查询条件会清除旧选择；选择过期后重新读取即可。

支持 MCP Apps 的 Agent 可在现有项目面板展开「本机对话 · 勾选上传」，无需让模型代发上传指令。该入口需要本机项目 MCP；普通 HTTP MCP 无法访问本机历史。不支持交互面板的 Agent，可直接使用上述桌面入口。

Codex、Claude Code、DeepSeek Harness 支持原生读取。其他工具会明确提示使用导出文件；不会以摘要代替原文。任务只接受当前项目的对话，其他项目可上传至个人库。上传保存已经落盘的可见问答与执行过程，附件保留引用。

## 在 Agent 中按标题选择并上传

更新桌面端和后端，再通过「一键接入 / 更新并安装」刷新插件并重载 MCP。可直接说：

> 把 Codex 中标题为“确认历史上下文同步方案”的对话上传到我的个人对话库，保留原文和可见过程。

或：

> 列出这个项目的 Claude Code 对话，我选一条上传到任务 @DEMO-001。

Agent 先用 `list_agent_conversations` 列出标题、所属目录、时间和会话 ID。默认只列当前工作目录，用户明确要求其他项目时才扩展范围。此时不上传正文。同名会话需要用户区分；已明确指定的唯一匹配项可直接继续，无需手填 JSONL 路径。

随后调用 `upload_agent_conversation`：

```json
{"selectionId":"列表返回的选择 ID","destination":"personal"}
```

上传到任务时改为 `destination:"task"` 并提供本人 `taskId`；任务来源须在当前工作目录范围内。个人库不要求任务，其他项目的所选对话可以归入本人名下。选择 ID 有效期 30 分钟，MCP 重启后重新列出。列表分页使用返回的 `nextCursor`；Codex 可通过 `archived:true` 单独列出归档记录。

支持情况：Codex 通过官方会话索引定位所选记录；Claude Code 读取本机项目的会话元数据与选定 JSONL；Harness 通过已安装插件查询索引及只读持久化记录，需更新插件并重启其客户端。ChatGPT 云聊天、本地模型、自定义没有统一接口，工具会明确返回不可直接读取；宿主若提供完整会话读取工具，可读取指定项并按顺序上报，否则仍需导出。

上传保存**本次已落盘的可见快照**，不包含未保存的流式输出、隐藏推理或系统/开发者提示。只有选中项的完整正文被读取和上传。相同原文重试不重复，新增可见内容可再次上传补齐；历史被改写、截短、末行未写完或来源格式不支持时明确失败。删除后的旧 ID 不会复活。持续同步仍通过显式绑定来源文件开启。

接口依据：[Codex 只读会话与分页列表](https://learn.chatgpt.com/docs/app-server#list-threads-with-pagination--filters)、[Claude 会话持久化](https://code.claude.com/docs/en/agent-sdk/sessions)、[Harness 会话存储](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md)。

## 我的对话：无需任务的个人库

### 一键接入时同步或恢复

桌面端 **一键项目接入 → 对话同步与恢复** 可选择：

- **上传所选对话，可持续同步**：明确选择 JSONL 文件及格式，再选择「我的对话」或本人负责的任务。默认勾选持续跟踪；取消勾选则只上传本次内容。
- **恢复已保存的对话到 Agent**：分别浏览本人个人库或有权限的任务历史，选择要恢复的会话。恢复目标就是接入页面上方选择的 Agent。
- **从记录文件 / 恢复包恢复**：选择新电脑上的文件，不依赖原电脑路径，也不会自动把它上传进任务或个人库。

默认「暂不上传或恢复」，不会自动收集其他对话。个人选项不要求任务，但仍沿用现有一键项目接入的项目与工作目录；无需项目的文件恢复入口仍在「我的对话」。接入会安装 MCP 和技能、处理所选对话，再按勾选项打开 Agent。Harness 原生恢复需要其进程运行，勾选打开 Agent 时会先打开工作区，再等待导入回执。仅打开工作区不代表已自动进入指定历史会话；按结果中的恢复命令或客户端历史列表继续。

接入结果单独显示对话处理状态、完整恢复包路径和恢复命令（适用时）。对话处理失败时保留当前选择并明确提示，可用同一选择重试；项目已配置不等于对话已经同步完成。持续同步仅在项目 MCP 运行时生效，桌面接入向导结束后不会声称后台一直运行。

侧边栏 **我的对话 → 选择对话上传到我名下**，选择一个或多个明确的记录文件。支持 Codex JSONL、Claude Code JSONL、通用 Agent JSONL 和 AgentSync 恢复包；其他项目的对话也可选择上传，不要求先创建或绑定任务。界面按会话列出标题、来源和记录数量，可查看完整原文及可见过程、恢复到 Agent、导出恢复包。

归属由当前登录账号确定，文件中的旧账号和路径不能改变归属或授予权限。其他账号（包括管理员账号）无法通过个人库接口查看。个人库不随项目删除而删除；账号停用后不可访问，彻底删除账号时清除。服务端管理员仍能管理数据库文件。

可见过程包括助手的进度说明、工具调用及结果、来源里的附件内容或引用。隐藏推理、系统/开发者提示不导入。附件引用不会自动下载为附件实体。恢复会话不会重放历史命令，也不会重建原电脑的终端、项目文件或运行状态。

**换电脑**：连接同一后端并登录同一账号，在「我的对话」选择 **恢复到 Agent**，指定新电脑的工作目录。无需原电脑目录，也无需任务。Harness 需选择已接入的本机项目副本，以便其插件登记会话，仍不需要任务。

**导出搬迁**：点击 **导出恢复包** 下载 `.json` 文件，包含完整消息结构、过程和内容校验值。新电脑可把包上传到个人库，也可在桌面端通过 **从文件恢复到 Agent** 直接恢复；恢复核心不读取旧后端，但桌面端入口仍需登录。文件校验失败或来源末行尚未写完时拒绝上传，不把残缺文件当作完整备份。每个上传文件和每个账号个人库上限均为 256 MiB。

已接入的本机 MCP 可在没有任务时持续同步所选文件：

```json
{"sourcePath":"D:\\聊天导出\\session.jsonl","format":"codex","watch":true}
```

工具名 `sync_my_conversation`，来源允许是用户明确选择的其他项目对话。来源文件上限 64 MiB；MCP 运行期间每 15 秒增量同步，重连后恢复已有跟踪；传返回的 `conversationId` 重试，`watch:false` 停止跟踪。不要自动扫描其他对话或凭据。其他 Agent 可调用 `append_my_conversation` 按顺序保存可见原文；使用 `list_my_conversations` 和 `get_my_conversation` 查询本人记录。这些个人操作不调用 `select_task`、`resume_task` 或 `prepare_task_workspace`，不产生任务执行上报。

从个人库恢复用 `import_my_conversation`（`conversationId`、`target`）；从文件恢复用 `import_conversation_file`（`sourcePath`、`format`、`target`）。本机 MCP 在当前绑定目录恢复，桌面端可另选目录。支持的六类目标及原生/记录包差异见下表。任务聊天的「导出恢复包」也可用于迁入个人库。

## 分别删除指定对话

任务对话始终属于任务，个人对话始终属于本人；不会自动互相复制或移动。两处列表均有「删除对话」，确认后删除所选会话及消息，操作不可撤销。任务对话允许当前负责人或项目管理员删除；个人对话只能由本人删除。另一处的同名或同 ID 记录不受影响，来源文件、已导出的包和已导入的 Agent 原生会话也保留。

删除后只保留阻止旧同步复活所需的会话 ID 标记，不保留已删除消息。旧绑定收到删除结果后停止跟踪，重启也不能自动补传该 ID。用户明确重新上传文件到个人库时会建立新记录；这是一次新的上传。Agent 只有在用户明确指定删除时才调用 `delete_task_conversation` 或 `delete_my_conversation`，先核对范围与会话，`confirm` 必须等于 `conversationId`。

## 开始同步

在已接入项目的 Agent 对话中指定任务和会话 JSONL 文件，例如：

> @DEMO-001 将当前项目的这份 Codex 会话记录同步到任务：D:\\聊天导出\\session.jsonl。后续继续同步。

Agent 先 `select_task`，再调用本机工具：

```json
{"taskId":"任务ID","contextId":"当前对话上下文ID","sourcePath":"D:\\聊天导出\\session.jsonl","format":"codex"}
```

工具名为 `sync_task_conversation`。`format` 支持 `codex`、`claude` 和 `agentsync`。来源文件必须明确指定；不自动扫描其他会话。Codex/Claude 文件内的会话 ID 和工作目录必须属于当前绑定项目。一个来源会话只能绑定一个任务，跨任务讨论应分别建立会话。换 Agent 后创建新的来源会话，旧会话原文仍可读取。

绑定后，MCP 存活期间每 15 秒、恢复任务和退出时增量同步。后端和 MCP 关闭期间不声称实时同步；原文件需保留，重新连接并恢复任务后补传。使用返回的 `conversationId` 重试同一来源；传 `watch:false` 完成本次同步并停止持续跟踪。失败会返回 `uploaded:false` 和 `error`，保存绑定与已确认位置。来源被截短或历史被改写时停止同步，已有原文不覆盖。末行还未写完时返回 `incomplete:true`，下次补传。

## 通用 Agent 接入

DeepSeek Harness 及其他 MCP Agent 可将可见消息导出为通用 JSONL 后绑定，或直接调用 `append_task_conversation`。MCP 本身不提供读取宿主聊天的能力；没有会话文件、导出或记录接口时，不能宣称已自动采集完整历史。

通用 JSONL 每行一条真实消息：

```jsonl
{"id":"message-1","role":"user","kind":"message","content":"请先检查验收要求。"}
{"id":"message-2","role":"assistant","kind":"message","content":"已检查，下一步验证断网补传。"}
```

角色为 `user`、`assistant` 或 `tool`；类型为 `message`、`tool_call`、`tool_result` 或 `attachment`。可添加 `at`、`name`、`callId`。原文按顺序保存，不以摘要替代；长消息分段保留，`part` 从 0 开始，按 `parts` 合并可还原正文。工具接口每批 1–100 条、最多 1 MiB；单条正文最多 48,000 字符，本机导入会自动分段。单个来源文件最多 64 MiB，每任务聊天存储上限 256 MiB，超限明确失败，不静默删减。

直接上报使用稳定的 `conversationId`、消息 `id`、来源 `agent` 和从 0 开始的 `offset`，以及当前 `assignmentVersion`（本机 MCP 自动补充）。相同内容重试幂等；跳过前序消息、重复 ID 或改写原文会拒绝整批写入。首次 offset 为 0，之后使用返回的 count。

## 换对话、换 Agent

任务详情 → **聊天历史 → 导入到 Agent**，选择目标工具和当前账号的本机项目副本。

| 当前项目支持的工具 | 导入方式 | 继续入口 |
| --- | --- | --- |
| Codex | 官方会话导入接口，核验列表与完整原文 | 对应项目的会话列表，或返回的 `codex resume` 命令 |
| Claude Code | 新建独立 JSONL 会话，保留消息链与标题 | `/resume` 或返回的 `claude --resume` 命令 |
| DeepSeek Harness | 插件通过持久化 API 导入、回读并登记到工作区 | 工作区历史列表；须打开 Harness，更新插件后重启 |
| ChatGPT | 完整记录包和接续说明 | 上传 JSONL / Markdown 到新对话 |
| 本地模型 | 完整记录包和接续说明 | 在客户端读取，或通过 MCP 恢复 |
| 自定义 | 完整记录包和接续说明 | 在客户端读取，或通过 MCP 恢复 |

后三类没有统一的原生历史写入接口，不声称已经出现在其原生聊天列表。ChatGPT 的普通云聊天与 Codex 工作区是不同目标；要截图所示的 Codex 项目列表，请选择 Codex。浏览器版可下载完整记录；原生导入需使用桌面版或本机 MCP。

本机 MCP 也可调用 `import_task_conversation`：

```json
{"taskId":"任务ID","conversationId":"已同步的会话ID","target":"Claude Code"}
```

`target` 可选上表六个名称。导入前重新验证读取权限，分页读取固定快照；原始 JSONL、Markdown 和接续说明保留在本账号 `.agentsync/imports/`。相同快照重试复用原会话；来源新增内容时创建新会话，不追加或覆盖目标里已继续的聊天。导入不发送新提示词，也不产生模型调用。

原生会话保留用户/助手原文；工具调用、结果和附件元数据转换为标注的历史文字，不复原可执行调用、终端或文件检查点。完整原始结构保留在 JSONL。原文过长时仍受目标模型上下文窗口限制，保存完整历史不等于每次推理都能一次读取全部内容。

Codex 只在官方迁移来源目录生成专用暂存文件，导入并回读成功后移除；失败保留供原快照重试，不扫描真实 Claude 聊天。Claude 会话写入成功标记 `written`，客户端显示仍需确认。Harness 收到持久化、原文回读和工作区登记回执后才返回 `verified`，未打开或版本不兼容时明确报错。

接口依据：[Codex 会话导入](https://learn.chatgpt.com/docs/app-server#detect-and-import-external-agent-config)、[Claude 会话恢复](https://code.claude.com/docs/en/agent-sdk/sessions)、[Harness 会话数据](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md)。

在连接同一后端且有该任务权限的新会话中发送：

> @DEMO-001 读取已同步的聊天历史和当前任务要求，继续未完成的工作。

`resume_task` / `select_task` 返回最新任务以及 `conversationHistory`：最近五个会话索引、最新会话末尾原文和查询入口。`list_task_conversations` 可分页列出全部会话；`get_task_conversation` 用 `nextOffset` 顺序读完，可带 `query` 搜索正文，并沿用返回的 `through` 固定快照边界。原文完整保留，不要求一次塞进模型上下文窗口。新会话应核验当前任务要求、工作区与权限，再继续执行。

当前负责人或项目管理员可读取；仅当前负责人可写，不能继续写入其他作者的来源会话。任务重新分配后，新负责人可读旧历史并开启自己的会话，原负责人停止访问。回收站任务不可读写，恢复后保留历史；彻底删除任务或项目时清除对应聊天。聊天不混入一般项目列表、Markdown 镜像或其他账号的同步包。现有数据库备份/恢复包含聊天表。

只同步可见用户/助手正文、工具调用结果，以及来源中的附件内容或引用。不会读取附件引用目标，也不会把附件引用当作已上传二进制文件。不保存隐藏推理、系统/开发者提示；不要向通用接口传入凭据。Codex/Claude 遇到未支持的正文格式会报错，不把缺失内容伪装成完整同步。

格式适配参考 [Codex rollout 格式](https://github.com/openai/codex/blob/main/codex-rs/app-server/tests/common/rollout.rs) 和 [Claude Code 会话记录入口](https://code.claude.com/docs/en/hooks#common-input-fields)。
