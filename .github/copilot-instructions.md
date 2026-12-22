# Copilot code review instructions

Project overview, commands and constraints are in [`AGENTS.md`](../AGENTS.md). Write review comments in English.

## Review priorities

- **Relay parity**: flag a behavior change in `relay/relay.js` or the C# relay that is not mirrored in the other.
- **App Service limits**: flag new reliance on timers or on non-`get*` APIs of `@zos/app` in `app/app-service/`.
- **Dependencies**: flag any change that moves `@zeppos/zml` off `0.0.43`.
- **Measurement**: the watch must only read the latest automatic measurement; flag anything that starts continuous measurement (e.g. `onCurrentChange`).
- **Privacy and secrets**: flag real LAN addresses, machine names or Zepp credentials; examples use `192.0.2.x`.
- **Documentation**: every C# member, including private ones, needs an accurate XML `///` doc comment.

## Known non-issues (do not flag)

- Japanese UI strings of the Zepp settings page are intentional.
- The relay uses plain HTTP without authentication by design (LAN only).
- A failed POST is not retried: the next minute sends a newer value.
