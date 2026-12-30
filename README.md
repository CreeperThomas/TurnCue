# Polyphony · 初华

一个用 Node.js 和 SQLite 写的中文对话运行时。初华是其中的 AI 角色，Polyphony 负责管理她能看到什么、什么时候可以回复，以及哪一条回复还能发出去。

> **对方**　周六戴什么帽子？
>
> **对方**　不对，改成周日了
>
> **初华**　周日戴橙色呀

这段[回归测试](test/private/relay.test.mjs)故意让模型写完两份答案。第一份说「周六戴蓝色」，第二份才是上面那句。即使第一份先返回，收件箱也只能出现第二份。**让已经写好的回复及时作废**，是这套 harness 最重要的工作之一。

[开发复盘](docs/PROCESS.md) · [Harness 设计](docs/HARNESS.md) · [项目 Skills](skills/README.md) · [初华人设卡](personas/chuhua-v1/初华-人设卡.md)

## 先跑一次

使用 Node.js 24.18.0，无需安装 npm 包、登录 QQ 或提供模型密钥。

```sh
node demo.mjs
```

演示用虚拟时钟、内存 SQLite 和固定回答。观察最后几行，两个本来可能发出去的回复都被拦下了。

```text
等待时收到「别开玩笑」 → 取消过期玩笑，发送 0 条
甲群回复误标乙群 → 拒绝，发送 0 条
收件箱共 1 条｜甲群 +1000 毫秒：先拼四个角吧。
```

想动手改条件，可以生成一份本地网页，直接用浏览器打开生成的 `index.html`。

```sh
node lab/chuhua/build.mjs index.html
```

在「要不要插话」里依次选择「向全群提问」「话还没说完」「两人已约好」。再勾选「本人要求停聊」，点「试发到本页」，观察判断和理由怎样变化。页面使用预写场景，模型名称只是路由示意。刷新后重置。

## 读代码的三条路径

| 想看什么 | 从这里开始 | 用什么验证 |
| --- | --- | --- |
| 为什么改口后只回一句 | [分轮规则](src/core/rounds.mjs) → [私聊会话](src/private/session.mjs) → [发送队列](src/core/outbox.mjs) | [改口与独立问题](test/private/relay.test.mjs) |
| 同一个人在不同会话里能被记住什么 | [群内记忆](src/memory/member.mjs) · [好友隔离](src/bridge/friends.mjs) · [私聊记忆](src/private/memories.mjs) | [来源与撤回](test/memory/receipts.test.mjs) |
| 怎样限制工具与模型的权限 | [能力入口](src/harness/runtime.mjs) · [网关](src/spend/gateway.mjs) · [账本](src/spend/ledger.mjs) | [工作室](test/harness) · [并发预算](test/spend/group-budget.test.mjs) |

## 验证

```sh
# 只看开头的案例
node --test --test-name-pattern='千问仅写已选中轮次' test/private/relay.test.mjs

# 运行完整测试
node --test
```

测试使用合成事件、临时数据库、模拟模型和本机回环连接。完整验证环境为 macOS，媒体测试用到 Swift 编译器和系统语音，视频样本可由本机 FFmpeg 生成。依赖 macOS 的部分在其他平台会跳过。

## 公开版范围

这里收录对话核心、QQ 事件适配、模型网关、角色文字设定、记忆、预算、离线排练室、模板工作室和回归测试。两个 [Skills](skills/README.md) 提供可直接阅读和复用的维护流程。

仓库不包含登录宿主、桌面部署环境、真实会话、账号配置或个人媒体。桥接和模型适配器保留了网络调用代码，文中的演示无需外部服务。请用虚构输入复现问题，不要在 Issue 中贴聊天截图或凭据。

排练室内嵌的 Figtree 字体随附 [SIL Open Font License](lab/chuhua/OFL.txt)。
