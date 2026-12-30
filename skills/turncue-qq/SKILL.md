---
name: turncue-qq
description: 排查 TurnCue 的漏回、延迟、轮次合并、记忆隔离、好友权限、识图查证和回执问题，用合成事件复现并验证修复。
---

# 对话运行时维护

在 TurnCue 仓库根目录工作。先用模拟时钟、假网关和内存收件箱复现。不要用真实消息、密钥或聊天导出做测试材料。

## 顺着事件排查

使用 `turncue.mjs qq` 时，先看 `src/starter/`，跑 `node --test test/starter/start.test.mjs`。以下媒体、账本和自动恢复检查只用于对应的扩展模块。

1. **确认入口。** 区分私聊和群聊，检查心跳、绑定、来源、重复事件、撤回、真实 @ 与同会话引用。聊天资格和管理权限分开核对。
2. **画出时间线。** 列出首条、末条、开始生成、收到补充、取消、提交、回执。改口更新未发草稿，独立问题保留顺序。补图不能抹掉已确认的话题，停聊优先。
3. **定位延迟。** 用 `src/core/metrics.mjs` 区分输入跨度、排队、授权、模型响应头和正文、媒体、发送与回执。报告样本数和观测窗口。没有计时数据时，列出缺少的证据。
4. **核对外部调用。** 看请求是否必要、材料是否超出授权、费用是否先预留。普通问候可本地完成。搜索只用获准的公开词，不外传整段私聊或 OCR。模型拒答不改投。
5. **核对提交。** 检查同一会话的等待间隔、临发有效性、人工接管、撤权和回执。结果不明时停下，避免自动重发。重连不恢复旧草稿。
6. **检查副作用。** 查看两个虚构联系人的收件箱和记忆。回执只确认对应来源，停聊和关闭记忆独立。把问题压缩成一个先失败的测试，修复后再跑相邻模块。

## 选择回归范围

```sh
# 改口、独立问题、等待与取消
node --test test/core/rounds.test.mjs test/core/outbox.test.mjs test/private/relay.test.mjs

# 引用、好友隔离、撤回与恢复
node --test test/shadow/conversation-social.test.mjs test/bridge/friends.test.mjs test/memory/receipts.test.mjs test/bridge/recovery.test.mjs

# 图片、公开查询、故障转移与预算
node --test test/bridge/group-media.test.mjs test/private/search.test.mjs test/spend/gateway-failover.test.mjs test/spend/group-budget.test.mjs
```

比较后端时用同一组合成输入，分开记录漏答、重复、语气、耗时和费用。假网关可以验证次数和材料，不能测出真实服务延迟。交付时写清触发条件、改动位置、测试结果、是否改变权限，以及哪些外部行为尚未核验。
