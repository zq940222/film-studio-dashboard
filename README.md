**English** | [中文](README.zh-CN.md) | [日本語](README.ja.md)

# film-studio-dashboard

An **observability & orchestration console** for the [film-studio](https://github.com/zq940222/Claude-Code-Film-Studio) workbench — a local web app. Launch it, pick a working directory, and both observe every project graphically (stage progress and approval-gate checkpoints, the shot four-state grid and final-cut playback, the concept-art gallery and style lock, script / review-report previews, and the publish-assets & credits board) and drive claude / codex through every creative stage with one click — scriptwriting, storyboarding, concept art, video generation, final cut, publishing — with gates confirmed right in the task panel.

## Orchestration (new in v0.5)

- **Run buttons**: "run next step" on the project page executes the suggested stage; the stage menu runs any stage; the overview page can create a new project conversationally.
- **Task panel**: live streaming logs (SSE). A normal exit means "turn ended", not "all done" — reply to the engine anytime (gate confirmation, revision notes) or cancel.
- **Engine switch**: toggle between claude / codex in the top bar (affects new tasks only). claude uses the film-studio plugin's full creative workflow; codex is driven by compatibility prompts with lower fidelity.
- **Environment panel**: detects Claude Code / login state / the film-studio plugin / Codex / the dreamina CLI / Node, with one-click install for anything missing (claude login pops a terminal for OAuth).
- **Generation mode**: with the dreamina CLI installed, generation goes through the CLI; without it, the engine automatically falls back to browser automation of the Jimeng web app (manual override available).

## Boundaries (revised in v0.5: from read-only observer to orchestration console)

- **Observation stays read-only**: scanning and previews never modify workspace files.
- **Operations go through engines**: stage execution and gate confirmation happen via claude / codex sessions — the dashboard itself never writes the workspace directly; it is the same mechanism as running `/script` in your terminal. Engines run with bypassPermissions / danger-full-access, equivalent to your own terminal authorization.
- The four approval gates are now confirmed in the task panel (this changes the pre-v0.5 rule that gates were only confirmed inside a Claude Code conversation; the "strictly read-only" clause of the plugin repo's ADR-0001 no longer applies to this repo).
- The server binds `127.0.0.1` only; mutating endpoints have a same-origin check, and the media endpoint has path-traversal protection.
- The file contract with the plugin is unchanged (`project.json` / `shotlist.json` / the directory layout).

## Install & use (desktop installer, no Node required)

Don't want to install Node or type commands? Download an installer and double-click:

- **Windows**: download [FilmStudioDashboard-Setup.exe](https://github.com/zq940222/film-studio-dashboard/releases/latest/download/FilmStudioDashboard-Setup.exe), double-click to install — it launches automatically and puts a "Film Studio Dashboard" icon on your desktop. If SmartScreen pops up on first run, click "More info → Run anyway" (the installer is not code-signed).
- **macOS** (one universal package for Intel / Apple Silicon): download [FilmStudioDashboard.dmg](https://github.com/zq940222/film-studio-dashboard/releases/latest/download/FilmStudioDashboard.dmg) and drag the app into Applications. The app is not notarized by Apple, so on first launch **right-click the icon → Open**; if macOS still says it is "damaged / can't be verified", go to System Settings → Privacy & Security and click "Open Anyway", or run `xattr -cr "/Applications/Film Studio Dashboard.app"` in Terminal and open it again.

The desktop app is functionally identical to the CLI version (same server, same pages — the window is the browser). If the CLI `fsd` is already running, the desktop app reuses that server instead of starting a second one. To update, download and install the new installer over the old one.

## Install & use (command line, all platforms incl. Windows)

Prerequisite: Node ≥ 18 installed. The release ships prebuilt, so installation is quick.

```bash
# Install (from the GitHub release — prebuilt, no npm account needed)
npm i -g https://github.com/zq940222/film-studio-dashboard/releases/latest/download/film-studio-dashboard.tgz
```

Once installed, **the daily launch command is three letters**:

```bash
fsd
```

No arguments needed — it reopens the working directory you used last (remembered in `~/.film-studio-dashboard/config.json`) and opens the browser for you. Pass an argument only to switch directories or do something else:

```bash
fsd "D:/your-workspace"   # switch working directory (optional — you can also pick it in the UI)
fsd update                # update to the latest release (re-pulls the same URL)
fsd version               # print the version
fsd help                  # print help
```

> `fsd` is the short alias of `film-studio-dashboard`, installed alongside it; the two are interchangeable in every command above.

Open <http://127.0.0.1:5799>. Set the `PORT` env var to change the port, or pass `--no-open` to launch without opening the browser.

## Run from source / development

```bash
git clone https://github.com/zq940222/film-studio-dashboard.git
cd film-studio-dashboard
npm install
npm run build        # builds web/dist and server/dist
npm start -- "D:/your-workspace"

npm run dev          # dev mode (no build needed, live compile): server (5799, tsx watch) + web (5173, vite) in parallel; the frontend proxies /api and /media

# Desktop installers (Electron shell lives in desktop/; run the root npm run build first)
npm --prefix desktop install
npm --prefix desktop run dist:win   # Windows installer; use dist:mac on macOS
```

## Tech stack

- Frontend: Vite + React + TypeScript, hand-written CSS (design system in `design-system/`, generated by ui-ux-pro-max).
- Backend: Express + TypeScript. Observation: pure read-only file scanning + mtime/TTL cache, 3s frontend polling; orchestration: spawns headless claude/codex sessions (stream-json / exec --json), SSE streaming, taskkill tree-kill cancellation.
- Shared types: `shared/types.ts` (the workspace file-format contract, in TypeScript).
