# AGENTS.md

## Language

- All repository text is written in **English**: commit messages, PR/Issue titles and bodies, review comments, code comments, XML doc comments and documentation.
- Exception: the UI strings of the Zepp settings page (`app/setting/`, `app/shared/view.js`) are intentionally Japanese.

## Overview

Sends the latest automatic heart rate measurement of an Amazfit watch (verified on the Bip 6; other supported devices are listed in `README.md` and are unverified) to a PC once a minute and forwards it to VRChat over OSC (`/avatar/parameters/HR`, Int). Flow: watch (App Service) → Zepp app on the phone (Side Service) → HTTP POST → PC relay → OSC. See [`README.md`](README.md) for setup.

## Development commands

Mini program (run in `app/`; Node.js version in `app/.node-version`, pnpm):

- Install: `pnpm install`
- Lint (also checks `relay/*.js` formatting): `pnpm run lint`; auto-fix: `pnpm run fix`
- Test (includes `relay/relay.test.js`): `pnpm test`
- Build: `pnpm run build`

C# relay (run at the repository root, .NET 10 SDK):

- Build: `dotnet build ZeppHeartRateOsc.slnx -c Release`
- Test: `dotnet test ZeppHeartRateOsc.slnx`
- Format check (enforced by CI): `dotnet format ZeppHeartRateOsc.slnx --verify-no-changes --severity warn`

## Architecture

- `app/app-service/hr.js`: background service on the watch that reads the latest heart rate every minute and sends it to the phone.
- `app/app-side/index.js`: Side Service on the phone that POSTs the value to the relay.
- `app/page/`: Start/Stop screen on the watch. `app/setting/`: settings page on the phone.
- `app/shared/`: code shared between the above. `app/test/`: tests with doubles of the Zepp OS runtime.
- `relay/ZeppHeartRateOsc.Relay/`: C# relay, shipped in releases. `relay/ZeppHeartRateOsc.Relay.Tests/`: xUnit tests.
- `relay/relay.js`: dependency-free Node.js relay.

## Project constraints

- Keep `@zeppos/zml` pinned at `0.0.43`: newer releases break the QuickJS compiler bundled with zeus. `pnpm run build` is the check that catches such compile errors, so run it after changing app code or dependencies.
- In the Zepp App Service, timers may not run, and only the `get*` APIs of `@zos/app` are usable.
- `relay/relay.js` and the C# relay must keep the same behavior until the C# one is verified on real hardware. Change both together.
- Never put real LAN addresses or machine names in code or docs. Use the `192.0.2.x` documentation addresses.
- Do not run `zeus login` or handle Zepp credentials.

## Coding conventions

- C#: StyleCop.Analyzers is enabled and every member, including private ones, needs an accurate XML `///` doc comment.
- JavaScript: ESLint (`@book000/eslint-config`) and Prettier.

## Git and releases

- The default branch is `master`; PRs are squash merged.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/). The Release workflow derives the version and changelog from the commit types.
- Every push to `master` is tagged and released automatically. The repository keeps the placeholder version `0.0.0`: the relay version is injected from the tag at release time, and `app/scripts/zeus.mjs` (used by `pnpm run build` and `pnpm run preview`) applies the latest tag to `app.json` for the duration of the build. Do not bump versions by hand.
