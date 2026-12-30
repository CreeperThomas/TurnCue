# TurnCue

**Build your own chat agent that knows when to reply, when to wait, and when to stay quiet.**

[中文](README.md) · English　｜　[Deployment guide](docs/DEPLOY.en.md) · [Offline demo](#quick-start) · [Harness design](docs/HARNESS.md) · [Build notes](docs/PROCESS.md) · [Skills](skills/README.md)

The model is still writing when the user changes their mind. Two drafts come back. Which one should reach the inbox?

TurnCue is a Node.js agent harness for Chinese-language chat. You choose the name, personality, and model. TurnCue handles rapid messages, cancels stale drafts, isolates conversations, and checks each reply before delivery.

**Zero npm dependencies · Local or hosted models · QQ preview by default · 1,100+ automated tests**

## Run your own assistant

Use Node.js 24.18.0.

```sh
git clone https://github.com/CreeperThomas/TurnCue.git
cd TurnCue
node turncue.mjs init
node turncue.mjs chat
```

The first run echoes input offline. Type `/exit`, set the name, prompt, and a Chat Completions-compatible model in the generated `.env`, then run `node turncue.mjs chat` again. No source edits required.

```dotenv
BOT_NAME=Echo
BOT_PROMPT="Practice job interviews with me in English. Ask one question at a time and wait for my answer before giving feedback."
```

[Connect your model and QQ →](docs/DEPLOY.en.md)　[Configuration template →](turncue.env.example)

The starter supports terminal chat and OneBot 11 text messages. QQ requires your own signed-in service. Only allowlisted friends and actual mentions in allowlisted groups are accepted. Preview calls the configured model but never sends messages back to QQ. Persistent memory, spending limits, failover, and media handling are separate reference modules.

## Two drafts, one delivery

> **You**　Which hat should I wear on Saturday?
>
> **You**　Wait, I meant Sunday.

The assistant already has a reply in progress. The harness cancels that request and sends the original question together with the correction. Now let the old request finish first.

| Draft returned by the model | Outcome | Why |
| --- | --- | --- |
| Wear the blue one on Saturday. | Discarded | The question has changed. |
| Go with orange on Sunday! | **Delivered** | The updated draft passed the final check. |

This is a [runnable regression test](test/private/relay.test.mjs). The fake backend deliberately ignores cancellation. The test checks the recipient’s inbox and expects exactly one answer to the hat question.

## Quick start

Run this from the repository root without a model or QQ. The demo, browser interface, and detailed engineering notes are in Chinese.

```sh
node demo.mjs
```

The demo uses fictional conversations, a virtual clock, and an in-memory SQLite database. A joke gets cancelled while it waits in the queue. A reply with the wrong destination gets rejected. Only one message reaches the inbox. The final example blocks an over-budget retry before the model is called.

**Prefer a browser?** Build the offline playground and open `index.html` locally.

```sh
node lab/playground/build.mjs index.html
```

In the first scenario, switch between an open question, an unfinished thought, and two people who have already made plans. Select `本人要求停聊` to simulate a request to stop, then click `试发到本页` to see what changes. The page uses scripted replies and resets on refresh.

## Five design decisions in the reference implementation

| What happens when… | How TurnCue handles it | Start here |
| --- | --- | --- |
| A second message arrives mid-reply | A correction invalidates the draft. An independent question keeps its place in the queue. | [Turn rules](src/core/rounds.mjs) · [Private session](src/private/session.mjs) |
| The same person switches conversations | Memory lookups are scoped to the person and conversation. A recall can remove records derived from that message. | [Member memory](src/memory/member.mjs) · [Contact isolation](src/bridge/friends.mjs) |
| The connection drops after submission | An uncertain receipt stops automatic resends to avoid duplicate delivery. | [Outbox](src/core/outbox.mjs) · [Recovery](src/bridge/recovery.mjs) |
| Two requests compete for the last bit of budget | SQLite checks the limits and reserves the estimated cost in one transaction. | [Ledger](src/spend/ledger.mjs) · [Concurrency tests](test/spend/group-budget.test.mjs) |
| A chat message asks the agent to run a tool | The host grants capabilities. The template workshop accepts fixed choices and a single-use permit. | [Runtime](src/harness/runtime.mjs) · [Workshop tests](test/harness) |

For character design, see [a sample profile](personas/sample-v1/人设卡.md) and [dialogue examples](personas/sample-v1/语气范例库.md). For runtime changes, start with the [sequence diagram](docs/HARNESS.md) or the [two maintenance skills](skills/README.md).

## Run the tests

```sh
# Replay the hat example above
node --test --test-name-pattern='千问仅写已选中轮次' test/private/relay.test.mjs

# Run the full suite
node --test
```

Tests use synthetic events, temporary databases, fake models, and local loopback connections. The full suite was verified on macOS. Media tests use the Swift compiler and system speech. Some video fixtures use a local FFmpeg installation. macOS-specific tests are skipped on other platforms.

## Scope

This repository includes the dialogue runtime, QQ event adapters, model gateway, character notes, memory and budgeting modules, offline playground, template workshop, and regression tests. It excludes the login host, desktop deployment setup, account configuration, and personal media. The adapters contain network code. The offline demo and playground run without external services.

Give the project a ⭐ if it helps. Found an edge case? [Open an issue](https://github.com/CreeperThomas/TurnCue/issues) with a fictional message sequence and the inbox you expected. Please leave out chat screenshots, real account details, and credentials.

The playground embeds Figtree under the [SIL Open Font License](lab/playground/OFL.txt).
