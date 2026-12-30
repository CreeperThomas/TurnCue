# TurnCue

**部署你自己的 AI 聊天助手，让它知道什么时候接话，什么时候等一等。**

中文 · [English](README.en.md)　｜　[部署指南](docs/DEPLOY.md) · [离线演示](#快速体验) · [Harness 设计](docs/HARNESS.md) · [开发复盘](docs/PROCESS.md) · [Skills](skills/README.md)

模型还在生成，你突然改口了。两份回答先后返回，哪一条能发出去？

TurnCue 是一个用 Node.js 写的对话 Agent Harness。你决定助手叫什么、怎么说话、用哪个模型。TurnCue 负责合并连发、取消过期草稿、隔离会话，并在发消息前再次检查。

**零 npm 依赖 · 支持本地和云端模型 · QQ 默认只预览 · 1,100+ 项自动化测试**

## 部署自己的助手

准备 Node.js 24.18.0，在终端执行下面的命令。

```sh
git clone https://github.com/CreeperThomas/TurnCue.git
cd TurnCue
node turncue.mjs init
node turncue.mjs chat
```

第一次运行会离线回显。输入 `/exit` 退出，在生成的 `.env` 中设置名字、提示词和兼容 Chat Completions 的模型，再运行 `node turncue.mjs chat`。不需要修改源码。

```dotenv
BOT_NAME=Echo
BOT_PROMPT="你是我的英文面试搭档。每次只问一个问题，等我回答后再给建议。"
```

[配置模型并接入 QQ →](docs/DEPLOY.md)　[查看配置模板 →](turncue.env.example)

轻量入口支持终端聊天和 OneBot 11 文字消息。QQ 需要自备已登录的服务，按白名单处理好友私聊和群内真实 @。预览不会发回 QQ，配置模型后仍会调用模型。长期记忆、金额预算、模型切换和媒体处理属于下方的独立参考模块。

## 两份草稿，只发一条

> **你**　周六戴什么帽子？
>
> **你**　不对，改成周日了

助手已经开始写第一份回答。你改口后，TurnCue 取消旧请求，把原问题和修正一起交给模型。现在故意让旧请求先返回。

| 模型返回 | 收件箱 | 原因 |
| --- | --- | --- |
| 周六戴蓝色 | 丢弃 | 这份草稿对应的问题已经变了 |
| 周日戴橙色呀 | **送达** | 新草稿通过了发送前检查 |

这是仓库里[可以单独跑的回归测试](test/private/relay.test.mjs)。即使后端忽略取消信号，收件箱里也只能出现周日那一句。

## 快速体验

想先看一遍发件箱和预算规则，在仓库根目录运行这条命令。无需配置模型或 QQ。

```sh
node demo.mjs
```

演示用虚拟时钟和内存数据库模拟两个会话。下面是部分输出。最后还有一次超出预算的重试，在调用模型前就会被拦下。

```text
等待时收到「别开玩笑」 → 取消过期玩笑，发送 0 条
甲群回复误标乙群 → 拒绝，发送 0 条
收件箱共 1 条｜甲群 +1000 毫秒：先拼四个角吧。
```

**想自己改条件？** 生成离线排练室，用浏览器打开生成的 `index.html`。

```sh
node lab/playground/build.mjs index.html
```

在「要不要插话」里切换「向全群提问」「话还没说完」「两人已约好」。再勾选「本人要求停聊」，点「试发到本页」。比较助手什么时候说、什么时候等、什么时候跳过。网页使用预写场景，刷新后重置。

## 参考实现里的五个设计

| 问题 | TurnCue 怎么处理 | 从这里读起 |
| --- | --- | --- |
| 补充上一问，还是另起一问？ | 改口使旧稿失效，独立问题按顺序保留。 | [分轮规则](src/core/rounds.mjs) · [私聊会话](src/private/session.mjs) |
| 同一个人换了会话，还能记得什么？ | 按会话和成员取用记忆，撤回来源时清理相关记录。 | [群内记忆](src/memory/member.mjs) · [好友隔离](src/bridge/friends.mjs) |
| 发完就断线，还要再发一次吗？ | 回执不明就停止自动重发，避免对方收到两份。 | [发送队列](src/core/outbox.mjs) · [连接恢复](src/bridge/recovery.mjs) |
| 两个请求同时花最后一笔预算呢？ | SQLite 在同一笔事务内检查上限并预留费用。 | [账本](src/spend/ledger.mjs) · [并发测试](test/spend/group-budget.test.mjs) |
| 角色能决定调用什么工具吗？ | 本地程序分配权限。模板工作室只接受固定选项和一次性许可。 | [能力入口](src/harness/runtime.mjs) · [工作室测试](test/harness) |

想设计自己的角色，可以参考示例[人设卡](personas/sample-v1/人设卡.md)和[语气范例](personas/sample-v1/语气范例库.md)。想改运行逻辑，可以从[消息时序图](docs/HARNESS.md)或[两份维护 Skills](skills/README.md)开始。

## 运行测试

```sh
# 重放开头的帽子案例
node --test --test-name-pattern='千问仅写已选中轮次' test/private/relay.test.mjs

# 完整测试
node --test
```

测试使用合成事件、临时数据库、模拟模型和本机回环连接。完整验证环境为 macOS，媒体测试会用到 Swift 编译器和系统语音，视频样本可由本机 FFmpeg 生成。依赖 macOS 的部分在其他平台会跳过。

## 仓库范围

公开版包含对话核心、QQ 事件适配、模型网关、角色文字设定、记忆、预算、离线排练室、模板工作室和回归测试。登录宿主、桌面部署环境、账号配置和个人媒体不随仓库分发。桥接与模型适配器保留网络调用代码，以上演示无需外部服务。

发现新的边界情况，欢迎在 [Issues](https://github.com/CreeperThomas/TurnCue/issues) 里用几条虚构消息复现，注明消息顺序和预期收件箱。如果这个项目对你有帮助，欢迎点个 ⭐ Star。请勿上传聊天截图、真实账号或凭据。

排练室内嵌的 Figtree 字体随附 [SIL Open Font License](lab/playground/OFL.txt)。
