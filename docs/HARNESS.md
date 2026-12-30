# Harness 如何管理一轮对话

> 想运行自己的助手？先看[部署指南](DEPLOY.md)。本文介绍完整参考实现。轻量入口只接入了其中的文字对话能力。

[首页](../README.md) · [开发复盘](PROCESS.md) · [维护技能](../skills/README.md)

在 TurnCue 里，harness 指模型周围的运行程序。它接收事件、准备上下文、决定能调用哪些能力，并负责投递和记录结果。`src/harness/` 这个目录只实现了其中的入口隔离和工作室。要完整追踪一条私聊，还要看 `bridge`、`private`、`spend`、`core` 和 `memory`。

## 按一次改口走一遍

```mermaid
sequenceDiagram
    participant U as 对方
    participant H as 本地会话
    participant M as 写作模型
    participant O as 发送队列
    U->>H: 周六戴什么帽子？
    H->>M: 请求 A
    U->>H: 不对，改成周日了
    H-->>M: 取消 A
    H->>M: 请求 B，带上问题和修正
    M-->>H: A 仍返回周六的答案
    Note over H: A 已失效，丢弃
    M-->>H: B 返回周日的答案
    H->>O: 绑定原目标，附有效性检查
    O->>O: 补足等待，重查有效性
    O->>U: 周日戴橙色呀
    O-->>H: 返回投递结果
```

[对应的测试](../test/private/relay.test.mjs)用可手动完成的 Promise 控制两个请求的先后。取消信号可以节省等待，但后端可能忽略信号。测试让两个请求都返回，然后直接检查最终收件箱。即使旧稿的文本本身合格，它也已经失去了发送资格。

## 每一步谁说了算

| 阶段 | 本地程序负责 | 代码入口 |
| --- | --- | --- |
| 收到事件 | 匹配自己的账号、会话、消息来源与心跳，忽略自己发出的消息，处理重复、撤回和停聊 | [绑定](../src/harness/runtime.mjs) · [私聊入口](../src/private/relay.mjs) · [群聊入口](../src/bridge/trial.mjs) |
| 划分轮次 | 区分补充、改口、追问和独立问题，决定等多久。明确的轻回应可以本地完成 | [分轮](../src/core/rounds.mjs) · [群聊上下文](../src/shadow/conversation.mjs) |
| 准备材料 | 取当前会话可见的近期发言、获准的有限字段和适用的语气提示。引用归属和引用正文分开处理 | [组装请求](../src/shadow/compose.mjs) · [私聊对白](../src/private/dialogue.mjs) |
| 调用能力 | 核验能力、模型、绑定、报价、限流与预算。选定普通写作路径时模型只起草正文，决策路径可返回 `speak / wait / skip` | [授权](../src/bridge/capabilities.mjs) · [网关](../src/spend/gateway.mjs) · [结果格式](../src/shadow/decision.mjs) |
| 提交 | 检查候选与目标，排队，等待后再次确认。宿主负责最终的身份与关系核验 | [发件箱](../src/core/outbox.mjs) · [宿主接口](../src/bridge/channel.mjs) |
| 收到结果 | 明确成功才确认相关互动。结果不明时停止该次发送，恢复连接不重放旧稿 | [群聊记忆](../src/bridge/shared.mjs) · [私聊状态](../src/private/contacts.mjs) · [恢复](../src/bridge/recovery.mjs) |

### 三种时间别混在一起

- **等对方说完。** `roundDelay` 给完整问题和轻回应 400 毫秒、普通短句 1,200 毫秒、明确未完句 3,200 毫秒。这是分轮函数的返回值，各通道另有等待和排队规则。
- **控制发送节奏。** `outbox` 按原会话串行。首段可计入同一时钟下已经花掉的准备时间。同一会话后续消息从上次发送完成起至少间隔 1,000 毫秒。检查条件在等待前后都要成立。
- **避免旧题拖住新题。** 普通私聊任务有 45 秒生命周期，改口沿用原问题的时间起点。断线恢复有独立时钟。允许持续重连时先等 5、15、30 秒，再按分钟复查，等待窗口最长 12 小时。暂停、手动停止和提交结果不明都不能靠重连绕过。

### 四类容易混淆的结果

| 现场 | 应查看的证据 | 应有的结果 |
| --- | --- | --- |
| 生成期间改口 | [两次请求的取消信号与收件箱](../test/private/relay.test.mjs) | 旧请求即便完成也没有旧回复 |
| 合并窗口内撤回 | [调用计数与发送计数](../test/private/continuity.test.mjs) | 本轮两项都为零 |
| 普通文本服务暂时故障 | [故障种类、授权和剩余时间](../test/spend/gateway-failover.test.mjs) | 允许备用且故障符合条件时才可尝试一次。拒答不触发切换 |
| 已经提交却没收到可靠回执 | [发送中标记及重连次数](../test/bridge/recovery.test.mjs) | 结果未知，停止自动重发。不能把缺回执记成确定失败 |

## 记忆、身份和角色

[角色提示词](../personas/sample-v1/角色提示词.txt)供试读。运行时按条件组合[固定设定](../src/shadow/voice.mjs)与[表达规则](../src/shadow/expressive.mjs)。例如示例助手可以喜欢布丁，不能仅凭示例断言某人送过她布丁。预审台词另有[预约和冷却](../src/bridge/line-library.mjs)，未提交可取消，确认后才进入七天冷却。

- [群内记忆](../src/memory/book.mjs)按会话和人区分。离线演示从关闭开始。跨会话关联需要双方授权，偏好共享另有开关。
- [工作室](../src/harness/workbench.mjs)使用两个虚构联系人，可分别批准、停聊、恢复和撤销。[普通好友适配器](../src/bridge/friends.mjs)则为每位好友单独打开会话和数据库。该路径首次批准时[会开启结构化记忆](../src/private/session.mjs)，与工作室默认值不同。`/memory off` 关闭并清理个人记忆，`/memory stop` 控制是否继续回复。
- 管理身份由可信入口绑定。好友资格、称呼、熟悉度、群头衔和模型输出都不能替代绑定。更换会话不继承另一个人的待答内容。

## 模型、媒体和账本

[模型表](../src/core/models.mjs)中的标识是适配器配置。启用相应写作路径时，群聊使用 DeepSeek Flash，普通私聊使用 Qwen Plus Character，Sol 可作文字备用。视觉走 Astra，单独授权的 Grok 路径限制输入范围。演示不请求这些服务，也不验证服务商当前是否提供这些模型。

[搜索模块](../src/spend/search.mjs)从本地公开词表拼出查询，不能把私聊整句、图片地址或 OCR 全文直接拿来搜。查不到证据时可以澄清或明确保留判断。图片有独立的授权和[处理流程](../src/private/media.mjs)，看过某张图不等于可以读取下一张。即使去掉文件元数据，画面本身仍可能包含隐私。

[账本](../src/spend/ledger.mjs)以整数微元记账，按 UTC 计算。当前代码的默认日限额为 15 元，月限额为 200 元，带任务编号的单任务上限为 5 元。群聊另有共享池和单群上限。[限流器](../src/bridge/group-limits.mjs)分别计算请求和发送次数。预算约束的是本地估算值，实际费用以服务商结算为准。

## 工作室为什么单独运行

`bindGroup` 只返回 `accept / snapshot / close`。`createWorkshop` 的调用者则要先选择作品类型、主题和颜色，再取得 60 秒内有效的一次性许可。复制一个内容相同的对象无法通过身份比较。聊天文本、模型建议、文件路径都不能充当这张许可。

[macOS 沙箱](../src/sandbox/run.mjs)只运行固定模板，子进程限时 2 秒。父进程用[可信模板检查器](../src/studio/check.mjs)生成参照，逐字节比对 HTML 和脚本后才返回页面。平台不支持时停止构建。该接口只适用于仓库内的模板，不用于执行任意代码。

```sh
node --test test/harness/*.test.mjs test/sandbox/*.test.mjs test/studio/*.test.mjs
```

## 怎样判断慢在哪里

[计时模块](../src/core/metrics.mjs)按阶段保留最近 128 个有效样本，输出 `[样本数, 中位数, P95]`，单位为毫秒。`sinceFirst` 从首条输入算起，`delivery` 从末条输入算起，`inputSpan` 是两次输入之间的跨度。若首条到回执为 3,400 毫秒，末条到回执为 1,200 毫秒，中间有 2,200 毫秒是用户继续输入的时间。先拆开这三项，再去看模型、队列、发送和回执。各阶段的 P95 不能直接相加。
