# Command line

`opensky-cli` runs Opensky requests from a terminal or a script, without the bar, overlay or Electron. It uses the same model clients, tool contract and batch validation as the app. It controls the desktop it runs on, so run it in a graphical session.

```sh
npm run cli -- "open the downloads folder"
node bin/opensky-cli.js --provider ollama "what is on screen?"
```

Pass a request to run it once and exit. Without a request, the CLI reads one request per line from stdin and runs them in order:

```sh
printf 'scroll down\nwhat changed?\n' | node bin/opensky-cli.js
```

| Option            | Meaning                                                   |
| ----------------- | --------------------------------------------------------- |
| `--provider <id>` | `openrouter`, `vercel`, `custom`, `ollama` or `chatgpt`.  |
| `--model <id>`    | Model ID. Defaults to the app’s default for the provider. |
| `--json`          | Print NDJSON events on stdout instead of plain text.      |
| `--slow`          | Move the pointer slowly.                                  |
| `-h`, `--help`    | Show usage.                                               |

Text requests only. For the built-in `type` command, spaces and tabs after the first separating space are part of the text, including any at the end. Quote the whole request in your shell to keep them.

The videos folder is Movies on a Mac and Videos on Windows. On Linux the CLI looks up Desktop, Downloads, Documents, Pictures and Videos in `$XDG_CONFIG_HOME/user-dirs.dirs`, normally `~/.config/user-dirs.dirs`. If your desktop puts pictures in `~/Bilder`, “open the pictures folder” opens that folder. A missing entry uses the English name. If the configured folder no longer exists, the command stops.

## Choose a provider

The CLI reads keys from the environment only. It never reads the keys saved in the app, which stay in the system key store.

| Provider     | Environment                                                                       | Default model                  |
| ------------ | --------------------------------------------------------------------------------- | ------------------------------ |
| `openrouter` | `OPENROUTER_API_KEY`                                                              | `openai/gpt-6.1-terra`         |
| `vercel`     | `AI_GATEWAY_API_KEY`                                                              | `openai/gpt-6.1-terra`         |
| `custom`     | `OPENSKY_CUSTOM_BASE_URL` and, if the gateway needs one, `OPENSKY_CUSTOM_API_KEY` | none, pass `--model`           |
| `ollama`     | none. Set `OPENSKY_OLLAMA_PORT` for a port other than 11434                       | `qwen3-vl:2b-instruct`         |
| `chatgpt`    | none. Run `codex login` first                                                     | picked from your Codex account |

Without `--provider`, the CLI uses the first provider in the table whose variable is set. Ollama and ChatGPT run only when you choose them.

Like the app, the CLI’s own connections to providers trust the certificates your system trusts, and when a server has more than one address, each connection attempt gets up to a second before the next address is tried. ChatGPT runs through Codex, which uses its own settings.

Built-in commands such as `scroll down` or `open the downloads folder` run on this computer and need no provider. If the CLI finds no provider, or detects a custom gateway from `OPENSKY_CUSTOM_BASE_URL` without a model, only requests that need a model fail with exit code 2. If you explicitly choose `--provider custom`, supply `--model` too. A missing model in that case or an empty `--model` for a custom gateway stops the CLI before any command runs.

## What leaves your computer

Each model turn sends a screenshot to the provider you chose, along with your request:

| Provider     | Receives the screenshots                              |
| ------------ | ----------------------------------------------------- |
| `openrouter` | OpenRouter and the model provider it routes to        |
| `vercel`     | Vercel AI Gateway and the model provider it routes to |
| `custom`     | The server at `OPENSKY_CUSTOM_BASE_URL`               |
| `ollama`     | The Ollama server on this computer only               |
| `chatgpt`    | OpenAI, through the Codex CLI                         |

On X11, the CLI captures the whole root window. With several monitors, that is every display, not just the primary one, so anything open on any screen goes to the provider. Close or move what you don't want to share. On Hyprland, macOS and Windows, only the primary display is captured.

Provider keys stay in the CLI process. They're removed from the environment before any screen helper, input helper or app starts.

On Windows, the CLI reports “Windows security software blocked screen capture.” when PowerShell returns that specific error. The request stops without retrying or printing the helper’s diagnostic output.

## Approve clicks and typing

The app asks before a model-proposed click, typing, or a key that can change something, as described in [How Opensky checks a target](commands.md#how-opensky-checks-a-target). The CLI applies the same rule to each batch before any step runs. Built-in commands such as `scroll down` and marks such as labels don't ask.

The CLI asks on its controlling terminal, `/dev/tty`, and never reads the answer from stdin. It lists every step in the batch, including any text to type, and shows a four-digit code. Quoted text shows hidden characters as escapes. For example, a line separator appears as `\u2028` and a literal backslash before those letters appears as `\\u2028`. This changes only the preview.

Type that code and press Enter to allow the batch. Any other answer cancels it and nothing is sent. A new code each time means keys typed earlier, by you or by the model, can't approve a later batch.

Without a terminal, for example in CI, under a service manager or on Windows, a batch that needs approval is rejected and nothing is sent. Piping `yes` into the CLI doesn't approve anything. Screen questions, labels and other steps that need no approval still work, except that model typing and key presses always need a focused window that can be read, as described below.

Before it asks, the CLI records what the batch applies to:

- the display size and position,
- where each click or scroll lands. A model click without a position uses the pointer's position at that moment, not where the pointer is after you answer,
- a small screenshot around each click or scroll target,
- the focused window, when the batch types or presses keys.

Answering in the terminal moves focus there, and the terminal may cover the target. After you allow a batch, switch back to the window you were working in. The CLI waits up to 15 seconds for the focused window and the target screenshots to match what it recorded, then runs the batch. If they don't match by then, or the display changes, nothing is sent. The CLI checks the display and focused window before each key. In a reviewed batch, it compares the screenshot again after moving to each click or scroll target. If you take over during a check, Opensky pauses before moving the pointer again. A positioned scroll requires the pointer to be exactly on target.

A click or an opened app can move focus or change the screen. If a later key, click or scroll no longer matches what was recorded, the batch stops before that step, and the CLI records the new target and asks about the remaining steps. Answering that prompt works the same way. Before any click or open, a mismatch stops the batch with nothing more sent.

The window you want typed into can't be the terminal running the CLI. If the window that had focus before the prompt still has it when you answer, the typing would go to the CLI's own input, so the batch is rejected and nothing is sent. Run the CLI in one window and work in another.

Screenshots must match exactly. A hover highlight or an animation near the target can keep them from matching until the wait runs out. Then nothing is sent, and you can ask again. A blinking caret usually matches again within the wait. To avoid this, answer the prompt with the keyboard and leave the mouse where it is.

Typing and key presses from the model are bound to the focused window even when the batch needs no approval. Moving the pointer can change focus too, so the focused window is checked again before every key, and the batch stops before any key if it no longer matches.

The focused window can be read on X11 (`xdotool getactivewindow`) and Hyprland (`hyprctl activewindow`). On macOS and Windows it can't be read yet, so any batch from the model that types or presses keys is rejected there and nothing is sent. Batches that only click still work, and so do built-in commands such as `press escape`. Windows has no `/dev/tty`, so batches that need approval never run there, as described above.

## Output

The final answer goes to stdout. Progress, actions and errors go to stderr, so `answer=$(opensky-cli "…")` captures only the answer.

With `--json`, every event is one JSON object per line on stdout:

```json
{"type":"status","text":"Looking…"}
{"type":"action","steps":[{"action":"click","x":512,"y":304}]}
{"type":"mark","action":"label","x":512,"y":304,"text":"Save"}
{"type":"done","text":"Saved the file."}
```

Action events contain the steps exactly as the model proposed them, including any text it types. If the model fills in a password or a message, that text appears on stdout. Treat `--json` output, and logs made from it, as sensitive.

Each request ends with exactly one `done` or `error` event (`{"type":"error","message":"…"}`). With `--json`, provider selection errors such as a missing key also produce one `error` event on stdout. Option parsing errors and failures starting the desktop driver go to stderr.

## Stop a request

Ctrl+C cancels the current request. Opensky stops sending input after the step in progress and the model turn is interrupted. In stdin mode, the next line runs once the cancelled step has finished. Press Ctrl+C again within two seconds, or while no request is running, to exit.

Moving the pointer or typing while the model is working also pauses the request.

| Exit code | Meaning                                          |
| --------- | ------------------------------------------------ |
| 0         | Every request finished.                          |
| 1         | A request failed, was paused or wasn't approved. |
| 2         | Invalid arguments or no provider configured.     |
| 130       | Stopped with Ctrl+C.                             |

## What isn’t supported yet

- Voice input.
- `copy_region` and `record`. A batch that contains them is rejected before any input.
- Workflows and numbered controls. Requests such as `run workflow …`, `show numbers` or `click 2`, including malformed ones, are answered with an error and never sent to the provider.
- Commands for [Opensky’s browser](browser.md). Type them in the bar. The CLI rejects even incomplete browser commands locally. The plain `open browser` shortcut still opens your default browser.
- Labels, boxes and lines aren’t drawn. They’re reported as `mark` events instead.
- Gemini Live, OpenAI Realtime, MonstarX Studio and MiniCPM.
