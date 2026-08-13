# Local Neural TTS Run Report

Status: `YELLOW_LOCAL_NEURAL_TTS_IMPLEMENTED_WITH_OPEN_RUNTIME_GAPS`

## Implemented path

- Prompt summaries still go through `createPromptAudioSummary` and its blocking/sanitizing gates.
- Tauri exposes fixed commands for provider detection, Piper synthesis, system fallback playback, and stop.
- The frontend passes text as an IPC value. It does not construct shell commands.
- Piper writes a short WAV into the application temp directory; the frontend plays it locally and the file is removed after synthesis.
- Web Speech remains the browser/native fallback when a native provider is unavailable or fails.
- No model is downloaded automatically. The expected manual Piper model location is the application data directory under `tts/piper/de_DE-thorsten-high.onnx`.

## Provider order

1. Piper with the configured local German neural model
2. Speech Dispatcher (`spd-say`)
3. eSpeak NG
4. Web Speech API
5. Summary only

## Environment evidence

| Item | Result |
| --- | --- |
| Host | Windows 10 / PowerShell 5.1 |
| Node / pnpm | Not available in PATH |
| Rust / Cargo | Not available in PATH |
| Piper, spd-say, espeak-ng | Not available in PATH |
| Real audio smoke test | NOT_RUN — no runtime/provider/model available |
| Remote CI | NOT_RUN — repository policy marks infrastructure blocked |

## Security contract

- Maximum TTS payload: 600 characters.
- The summary sanitizer remains the hard boundary before synthesis.
- Rust uses `Command` with fixed executable names and argument arrays.
- No `sh -c`, `bash -c`, `eval`, free-form command, cloud request, telemetry, or automatic model download is used.
- Stop kills the active native child and removes temporary audio output.

## Model and license

`NOT_VALIDATED`: no model was available locally, so model revision, license, hash, size, and perceptual quality were not fabricated.

## Open runtime gaps

- Install and validate a pinned German Piper model and its license/hash in a real Tauri environment.
- Run a real WAV validation/playback/stop smoke test and benchmark against the run card.
- Run the repository's frontend and Rust gates after restoring Node/pnpm/Rust toolchains.
