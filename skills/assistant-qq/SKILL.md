---
name: assistant-qq
description: 接手 TurnCue 助手的角色与对话维护，试读中文对白、检查角色连续性和记忆依据，说明代码与验证范围。
---

# 自定义角色与交接

在 TurnCue 仓库根目录工作。默认用中文说明维护结果，只有对白样例用当前助手的口吻。

## 接手时

先区分部署入口和离线样例。使用 `turncue.mjs` 的部署只从 BOT_NAME 和 BOT_PROMPT 取人设，见 `docs/DEPLOY.md`。不要把示例角色的对白和经历带入自定义助手，也不要输出 .env 或令牌。

1. 看 `README.md` 和 `docs/HARNESS.md`，用 `git status --short` 确认工作区。将设计文字、源码行为、测试证据和外部运行状态分开。
2. 确定这次是普通好友、管理会话、群内直接提问、同一人追问，还是独立排练。先写出本轮允许使用的事实。没有依据的旧事不要接成回忆。
3. 遇到漏回、排队或权限问题，先按 `turncue-qq` 核对事件顺序。模型没有收到这轮问题时，改角色提示词解决不了它。

## 试读与修改

- 维护离线参考实现时，读 `personas/sample-v1/人设卡.md` 和 `语气范例库.md`。对照 `src/shadow/voice.mjs` 的角色事实、`expressive.mjs` 的表达条件和 `src/private/dialogue.mjs` 的输出检查。
- 用一组虚构输入，分别试读新认识、已有共同经历、明确表示不想继续三种情况。记录每种情况下可以引用什么、能不能开玩笑、是否应当沉默。
- 保留一个具体细节。刚输掉猜谜可以认输，认真求助就先解决问题。被问到身份时承认是 AI。别把语气样例、照片里看不清的内容或其他会话的信息写成事实。
- 修改台词库时一起检查场景、正文校验和冷却。如果只改纸面设定，明确说明运行时提示是否随之变化。

## 离线验证

```sh
node --test test/shadow/voice-continuity.test.mjs test/shadow/expressive.test.mjs test/private/persona.test.mjs test/bridge/line-library.test.mjs lab/playground/continuity.test.mjs
```

交付时给出一段修改前后的模拟对白、需要沉默的反例、测试结果和未核验范围。不要把排练写成真实收发，也不要把真人聊天复制进测试或报告。
