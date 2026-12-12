# AgentSync 版本库 Hook 与提交门禁

此包供版本库管理员审核后安装。默认门禁关闭，下载、解压和网页保存策略均不会安装仓库 Hook、修改远端保护表或已有项目文件。要求 Node.js 24 或更高版本，以及对应版本库 CLI。先在测试仓库验证，再由管理员选择目标仓库启用。

## 私有配置

复制 `hook.example.json` 为服务器上仅服务账号可读的私有 JSON，替换项目/仓库 ID、后台地址、一次性 Hook token、P4 服务账号和 outbox 绝对路径。后台仅保存 token 的 SHA-256；token 只在创建时显示一次，丢失后新建并撤销旧凭证。不要把私有配置提交到版本库。token 不放在命令参数、日志、事件或 outbox 中。P4 使用服务进程已有的本机认证票据，包不收集密码。只支持明确的 localhost 或私有 IP 后台来源；HTTPS 使用正常证书验证。

事件只发送任务 ID、提交编号和相对具体文件路径。远端作者仅作为信息字段保存，后台仍以任务负责人当前权限、任务范围、分配版本和节点墓碑验证归属。Hook 回执不会新增任务、恢复删除节点、修改源文件或代替人工验收。

收件最多保留 20000 条、全部收件 JSON UTF-8 元数据最多 64 MiB（每条仍最多 1000 个具体路径）。达到上限时拒绝新事件并保留现有记录，不自动删除；同 ID 同内容重试及已有收件对账可继续。每项目最多 30 个有效凭证、1000 条凭证历史（含撤销），达到历史上限需管理员处理。

## P4：先检查，再通知

P4 管理员在隔离仓库测试以下触发器模板，替换可执行文件和包路径。以下路径使用无空格目录便于展示；真实配置有空格时按 P4 trigger 命令的引用规则配置。

```text
agentsync-guard change-content //depot/main/... "C:/AgentSyncHooks/node.exe C:/AgentSyncHooks/scripts/repository-guard.mjs --config C:/AgentSyncHooks/private/guard.json --p4-change %change%"
agentsync-notify change-commit //depot/main/... "C:/AgentSyncHooks/node.exe C:/AgentSyncHooks/scripts/repository-hook.mjs --config C:/AgentSyncHooks/private/hook.json --p4-change %change%"
```

门禁在 `change-content` 读取当前 Changelist 的具体文件，通过 `fstat -Ol 文件@=CL` 检查本次提交大小；无法检查返回错误，不使用旧 head 大小冒充。通知只能放在成功提交后的 `change-commit`。检查成功本身不代表提交成功。提交说明需有唯一的 `task 完整任务ID` 行（或 `[TASK:完整任务ID]`）；本机节点流程还会记录 `AgentSync node 完整节点ID`。项目标记若存在必须与配置匹配。

通知先将事件原子写入本机 outbox，再尝试发送。断网或未确认响应保留待补传，服务器按事件编号与规范化内容幂等收件。HTTP 2xx 的 pending、applied 或 quarantined 回执均表示后台已持久收件；隔离原因在后台查看。同 ID 异体冲突需人工对账。

管理员可以在服务维护流程中运行以下补传命令，每次最多处理 20 条；不会自动创建定时任务：

```text
node scripts/repository-hook.mjs --config C:/AgentSyncHooks/private/hook.json --retry
```

显式 `--retry` 也会重试已拒绝事件，便于更新过期凭证后恢复。冲突事件不自动覆盖。尚未登记的节点先隔离；正常客户端完成节点登记后后台可自动重新对账，墓碑和其它冲突仍保留人工核对。

## Git 与通用清单

Git 服务端 `pre-receive` 可把标准输入原样交给以下命令。`guard.json` 配置 `repositoryDirectory` 为裸仓库绝对路径，`executable` 为 Git 路径，并按需启用 policy。脚本检查本次引入的所有新提交及 blob，不仅检查最终树；命令返回 0 才放行。未知对象、输出过大、超时或认证错误均返回错误。仅删除引用可通过。

```sh
#!/bin/sh
exec /usr/bin/node /opt/agentsync-hooks/scripts/repository-guard.mjs --config /etc/agentsync/guard.json --git-pre-receive
```

Git/SVN 通用接入可由管理员的只读适配器生成 `{ "files": [{ "path": "src/a.txt", "size": 12, "action": "edit" }], "message": "task 完整任务ID" }`，调用 `--manifest 清单绝对路径`。`size` 必须来自当前待提交版本，删除项 action 为 `delete`。此基础模式不声称已安装 SVN hook 或核实远端作者。独立事件 JSON 可使用通知 CLI 的 `--event 文件绝对路径` 模式；事件字段与后台私有协议一致。

policy 支持 `enabled`、`maxFileBytes`（0 不限）、`deniedSegments`、`deniedExtensions` 与 `requireTaskId`。后台策略与仓库服务器上的配置需要管理员同步；网页本身不会获得仓库系统的安装权限。客户端权限/锁预检用于提前发现问题，服务器门禁仍需要单独安装。

退出状态：门禁 0=通过或未启用，1=明确不符合规则，2=未能完成检查。通知 0=已持久排队或已收件，2=配置/拒绝/冲突错误；成功排队时断网不会阻断已完成的 P4 提交。

## 官方语义参考

- [P4 提交触发器阶段](https://help.perforce.com/helix-core/server-apps/p4sag/current/Content/P4SAG/scripting.triggers.submits.html)
- [P4 change-content 与 @=change](https://help.perforce.com/helix-core/server-apps/p4sag/2025.1/Content/P4SAG/scripting.triggers.submits.content.html)
- [P4 fstat 的 -Ol、fileSize 与文件版本](https://help.perforce.com/helix-core/server-apps/cmdref/current/Content/CmdRef/p4_fstat.html)
- [P4 describe](https://help.perforce.com/helix-core/server-apps/cmdref/current/Content/CmdRef/p4_describe.html)
- [Git pre-receive 与更新输入协议](https://git-scm.com/docs/githooks)
