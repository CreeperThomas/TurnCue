# Deploy your own assistant

[Home](../README.en.md) · [中文](DEPLOY.md) · [Configuration template](../turncue.env.example)

Use Node.js 24.18.0. Start in the repository root. You can use the terminal without QQ. The optional QQ adapter requires your own signed-in OneBot 11 service.

## 1. Start offline

```sh
node turncue.mjs init
node turncue.mjs chat
```

The first command creates a Git-ignored `.env` and refuses to overwrite an existing file. Enter `hello` to see `[offline] hello`. This checks the CLI without calling a model. Type `/exit` to quit.

## 2. Choose a name, a voice, and a model

Edit the existing fields in `.env`. For example, an interview coach could use these settings.

```dotenv
BOT_NAME=Echo
BOT_PROMPT="Run a practice interview in English. Ask one question at a time. After each answer, suggest one concrete improvement."
MODEL_BASE_URL=http://127.0.0.1:8080/v1
MODEL_ID=your-model-id
MODEL_API_KEY=
MAX_CALLS_PER_HOUR=30
```

The example assumes a local Chat Completions server listening at this address. Replace the model ID with one your server offers. TurnCue does not install model weights. For a remote provider, set its HTTPS base URL and key. TurnCue appends `/chat/completions`. Never put keys in URLs, prompts, screenshots, or issues.

Process environment variables override the file. Restart to apply changes. Leave all three `MODEL_` fields empty to return to offline echo mode.

Run `node turncue.mjs chat` again. Try “Start the interview.” The CLI handles one line at a time. Use `/reset` to clear context. The writer receives the configured identity, the last four exchanges at most, and the new text. It does not load the sample persona or send QQ routing metadata. Personal details typed into a message can still reach the provider.

## 3. Optional QQ preview

Configure a local [OneBot 11 forward WebSocket](https://github.com/botuniverse/onebot-11/blob/master/communication/ws.md) with the universal `/` endpoint, bearer authentication, and array-format messages. Bind it to `127.0.0.1` only. This repository does not include a QQ login client.

| Setting | Value |
| --- | --- |
| `QQ_PORT` | Local WebSocket port, default 6700 |
| `QQ_TOKEN` | The same random token as OneBot, at least 16 printable ASCII characters without spaces |
| `QQ_SELF_ID` | The signed-in bot account ID |
| `QQ_GROUPS` | Comma-separated group IDs, or blank to disable groups |
| `QQ_FRIENDS` | Comma-separated friend IDs, or blank to disable private chat |
| `QQ_MODE` | Start with `preview`. Only `live` can send messages |

Set at least one allowlist. Use only conversations you have permission to connect. Tell participants about the assistant and how their data is handled. **Preview prints drafts locally. If a model is configured, preview still sends eligible text to it and can incur charges.** Start with offline echo if needed.

```sh
node turncue.mjs check
node turncue.mjs qq
```

The check validates configuration without connecting. Wait for `OneBot ready · preview`. Send a text message from a listed friend or a real mention plus text in a listed group. Typed names alone, quoted messages, forwarded content, media, and temporary sessions are ignored.

## 4. Enable delivery

Try a question followed by a correction while the first draft is pending. Mention the bot in both group messages. Check the updated draft. Stop with Ctrl+C, verify the allowlists, configure a real model, set `QQ_MODE=live`, and run `node turncue.mjs qq` again. Keep one process running per account.

`Delivered` means a valid receipt arrived. A disconnect or uncertain receipt ends the process. Verify delivery before restarting manually. TurnCue does not automatically resend.

## Operational limits

- QQ context is isolated by conversation and sender. Corrections invalidate pending drafts. Independent questions queue. A recall clears pending work and short-term context for that sender in that conversation. Local cancellation cannot retract data already submitted.
- Send `/stop` to pause, `/resume` to continue, or `/reset` to clear context. Group commands also require a real mention. Pause state lasts for this process only. Remove an ID from the allowlist for a lasting exclusion.
- Ordinary QQ context expires after about five idle minutes. State and the rolling hourly model call counter reset on restart. Set monetary limits with your provider.
- The [text starter](../src/starter) uses in-memory context. The [reference implementation](HARNESS.md) separately demonstrates SQLite memory, cost reservations, model failover, media, and the workshop. Run `node --test test/starter/start.test.mjs` without real credentials.
