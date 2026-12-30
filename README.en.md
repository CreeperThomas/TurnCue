# Polyphony · Chuhua

**I built an agent harness that knows when to stay quiet.**

[中文](README.md) · English　｜　[Quick start](#quick-start) · [Harness design](docs/HARNESS.md) · [Build notes](docs/PROCESS.md) · [Skills](skills/README.md)

What happens when a user changes their mind while an LLM is still writing? What if they unsend a message? When the same person starts a different conversation, what should the AI remember?

A prompt alone can’t pull a stale reply out of a delivery queue. That’s why I built **Polyphony**, a Node.js and SQLite agent harness for Chinese-language chat.

- 🧠 Scope memory to each person and conversation, with corrections and deletion
- 💬 Handle rapid messages, follow-ups, corrections, and intentional silence
- 🛡️ Enforce permissions locally and check again before delivery
- 🔀 Route requests across models and allow failover for temporary errors
- 💰 Reserve spending in a SQLite transaction before concurrent requests can overspend
- 🎭 Keep Chuhua’s character consistent across models with a shared voice profile

**1,135 passing tests · Zero npm dependencies · No API key or QQ account required for the offline demo**

The repository includes the runtime, architecture notes, engineering retrospective, and two reusable Agent Skills. If you’re building conversational agents, I’d love to hear about your trickiest edge cases in [Issues](https://github.com/CreeperThomas/Polyphony/issues). Give the project a ⭐ if you find it useful!

## Two drafts, one delivery

> **You**　Which hat should I wear on Saturday?
>
> **You**　Wait, I meant Sunday.

Chuhua, the AI character in Polyphony, already has a reply in progress. The harness cancels that request and sends the original question together with the correction. Now let the old request finish first.

| Draft returned by the model | Outcome | Why |
| --- | --- | --- |
| Wear the blue one on Saturday. | Discarded | The question has changed. |
| Go with orange on Sunday! | **Delivered** | The updated draft passed the final check. |

This is a [runnable regression test](test/private/relay.test.mjs). The fake backend deliberately ignores cancellation. The test checks the recipient’s inbox and expects exactly one answer to the hat question.

## Quick start

Use Node.js 24.18.0. The demo, browser interface, and detailed engineering notes are in Chinese.

```sh
git clone https://github.com/CreeperThomas/Polyphony.git
cd Polyphony
node demo.mjs
```

The demo uses fictional conversations, a virtual clock, and an in-memory SQLite database. A joke gets cancelled while it waits in the queue. A reply with the wrong destination gets rejected. Only one message reaches the inbox. The final example blocks an over-budget retry before the model is called.

**Prefer a browser?** Build the offline playground and open `index.html` locally.

```sh
node lab/chuhua/build.mjs index.html
```

In the first scenario, switch between an open question, an unfinished thought, and two people who have already made plans. Select `本人要求停聊` to simulate a request to stop, then click `试发到本页` to see what changes. The page uses scripted replies and resets on refresh.

## Five decisions worth exploring

| What happens when… | How Polyphony handles it | Start here |
| --- | --- | --- |
| A second message arrives mid-reply | A correction invalidates the draft. An independent question keeps its place in the queue. | [Turn rules](src/core/rounds.mjs) · [Private session](src/private/session.mjs) |
| The same person switches conversations | Memory lookups are scoped to the person and conversation. A recall can remove records derived from that message. | [Member memory](src/memory/member.mjs) · [Contact isolation](src/bridge/friends.mjs) |
| The connection drops after submission | An uncertain receipt stops automatic resends to avoid duplicate delivery. | [Outbox](src/core/outbox.mjs) · [Recovery](src/bridge/recovery.mjs) |
| Two requests compete for the last bit of budget | SQLite checks the limits and reserves the estimated cost in one transaction. | [Ledger](src/spend/ledger.mjs) · [Concurrency tests](test/spend/group-budget.test.mjs) |
| A chat message asks the agent to run a tool | The host grants capabilities. The template workshop accepts fixed choices and a single-use permit. | [Runtime](src/harness/runtime.mjs) · [Workshop tests](test/harness) |

For character design, see [Chuhua’s profile](personas/chuhua-v1/初华-人设卡.md) and [dialogue examples](personas/chuhua-v1/初华-语气范例库.md). For runtime changes, start with the [sequence diagram](docs/HARNESS.md) or the [two maintenance skills](skills/README.md).

## Run the tests

```sh
# Replay the hat example above
node --test --test-name-pattern='千问仅写已选中轮次' test/private/relay.test.mjs

# Run the full suite
node --test
```

Tests use synthetic events, temporary databases, fake models, and local loopback connections. The full suite was verified on macOS. Media tests use the Swift compiler and system speech. Some video fixtures use a local FFmpeg installation. macOS-specific tests are skipped on other platforms.

## Scope

This repository includes the dialogue runtime, QQ event adapters, model gateway, character notes, memory and budgeting modules, offline playground, template workshop, and regression tests. It excludes the login host, desktop deployment setup, account configuration, and personal media. The adapters contain network code. The demos above run offline.

Found an edge case? [Open an issue](https://github.com/CreeperThomas/Polyphony/issues) with a fictional message sequence and the inbox you expected. Please leave out chat screenshots, real account details, and credentials.

The playground embeds Figtree under the [SIL Open Font License](lab/chuhua/OFL.txt).
