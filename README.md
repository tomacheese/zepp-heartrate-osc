# zepp-heartrate-osc

Sends the heart rate recorded by the automatic monitoring of an Amazfit watch (verified on the Bip 6) to a PC once a minute while VRChat is running, and forwards it to VRChat over OSC as `/avatar/parameters/HR` (Int).

```text
Watch (App Service) → Zepp app on the phone (Side Service) → HTTP POST → PC (relay) → OSC 127.0.0.1:9000
```

This repository contains the mini program for the watch and the phone (`app/`) and the relay for the PC (`relay/`).

## Supported devices

| Device                     | Screen | Status                    |
| -------------------------- | ------ | ------------------------- |
| Amazfit Bip 6              | Square | Verified on real hardware |
| Amazfit Active             | Square | Unverified                |
| Amazfit Active 2 (Square)  | Square | Unverified                |
| Amazfit Bip 5 Unity        | Square | Unverified                |
| Amazfit Bip Max            | Square | Unverified                |
| Amazfit Cheetah (Square)   | Square | Unverified                |
| Amazfit GTS 4              | Square | Unverified                |
| Amazfit Active 2 (Round)   | Round  | Unverified                |
| Amazfit Active 3 Premium   | Round  | Unverified                |
| Amazfit Active Edge        | Round  | Unverified                |
| Amazfit Active Max         | Round  | Unverified                |
| Amazfit Balance            | Round  | Unverified                |
| Amazfit Balance 2          | Round  | Unverified                |
| Amazfit Balance 3          | Round  | Unverified                |
| Amazfit Balance Ultra      | Round  | Unverified                |
| Amazfit Cheetah (Round)    | Round  | Unverified                |
| Amazfit Cheetah 2 Pro      | Round  | Unverified                |
| Amazfit Cheetah 2 Ultra    | Round  | Unverified                |
| Amazfit Cheetah Pro        | Round  | Unverified                |
| Amazfit Falcon             | Round  | Unverified                |
| Amazfit GTR 4              | Round  | Unverified                |
| Amazfit T-Rex 3            | Round  | Unverified                |
| Amazfit T-Rex 3 Pro (44mm) | Round  | Unverified                |
| Amazfit T-Rex 3 Pro (48mm) | Round  | Unverified                |
| Amazfit T-Rex Ultra        | Round  | Unverified                |
| Amazfit T-Rex Ultra 2      | Round  | Unverified                |

The unverified devices are included because the [official device list](https://docs.zepp.com/docs/reference/related-resources/device-list/) gives them API_LEVEL 3.0 or higher. Nothing has been run on them: whether the background service works and whether the watch screen fits, especially on round screens, is unconfirmed. The `deviceSource` IDs are in `app/app.json`.

## Requirements

- A supported watch paired with the Zepp app
- A phone and a PC on the same LAN
- Node.js (see `app/.node-version`) and pnpm, to install the mini program
- A Zepp developer account

## Known limitations

- With a made-up `appId`, the watch did not open the app's screen while the background service ran. Use your own (step 3 of the setup).
- After VRChat starts, it can take up to 10 minutes until the heart rate appears.
- The watch can end the background service at any time. The alarm then starts it again within about 3 minutes; the screen lights up while it does.
- The sensor gives no time of measurement. A removed watch is detected from its wear status; otherwise a value counts as stale only after 10 minutes without a new measurement. The relay sends `0` 150 seconds after the last value. This has not been verified on real hardware.
- The relay speaks plain HTTP without authentication and is meant for use inside your LAN only. Anyone on the LAN can send values to it. Do not expose it to the internet.

## Setup

### 1. Run the relay on the PC

Download `ZeppHeartRateOsc.Relay.zip` from the Releases page and run `ZeppHeartRateOsc.Relay.exe`. It is a self-contained single file, so no .NET installation is needed. The relay prints the URL candidates to enter on the phone.

| Environment variable | Default     | Meaning                                                                                            |
| -------------------- | ----------- | -------------------------------------------------------------------------------------------------- |
| `PORT`               | `8787`      | HTTP port                                                                                          |
| `OSC_HOST`           | `127.0.0.1` | OSC destination host                                                                               |
| `OSC_PORT`           | `9000`      | OSC destination port                                                                               |
| `ALERT_WEBHOOK`      |             | URL told when the watch goes silent, other than after Stop, and when it is back (Discord or Slack) |
| `LOST_MINUTES`       | `25`        | Silence before the alert                                                                           |

Stop other software that sends the same `HR` parameter, otherwise the values get mixed.

On Linux, build it yourself with the .NET 10 SDK:

```bash
dotnet publish relay/ZeppHeartRateOsc.Relay -c Release -r linux-x64 -o publish
./publish/ZeppHeartRateOsc.Relay
```

### 2. Allow the relay through the firewall

Open `http://<PC IP address>:8787/health` from another device on the LAN, such as the phone's browser. It must show `{"ok":true,...}`, with `"vrchat":true` while VRChat is running. Opening it on the PC itself does not prove that the LAN can reach it.

If it does not open on Windows:

1. Remove or disable inbound block rules for the relay. Cancelling the firewall prompt leaves a block rule that overrides allow rules.
2. Add an allow rule in an administrator PowerShell:

   ```powershell
   New-NetFirewallRule -DisplayName "zepp-heartrate-osc relay" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow -Profile Private -RemoteAddress LocalSubnet
   ```

3. The rule applies to private networks only. If `Get-NetConnectionProfile` reports your home LAN as `Public`, change it to `Private`.

### 3. Use your own appId

`app/app.json` contains the author's `appId`. Replace it with your own; with a made-up `appId`, the app could not be opened on a Bip 6 while it was sending:

1. Sign in to the [Zepp developer console](https://console.zepp.com/) and create a mini program.
2. Copy the appId that is assigned to it.
3. Set it as `app.appId` in `app/app.json`.

### 4. Install the mini program

```bash
cd app
pnpm install
pnpm exec zeus login
pnpm run preview
```

Choose your watch. A QR code appears in the terminal. Enable developer mode in the Zepp app (Profile → Settings → About → tap the Zepp icon 7 times), then open the connected device, choose developer mode at the bottom, and scan the QR code. The menu names may differ between versions of the Zepp app.

### 5. Configure

1. In the Zepp app, open the settings of the "HR OSC" mini program, tap `Edit URL`, and enter `http://<PC IP address>:8787/hr`.
2. Tap `Test the connection to the PC`. The result shows `OK` or `Failed`.
3. Set the automatic heart rate monitoring interval of the watch to 1 minute.
4. Turn off battery optimization for the Zepp app on the phone.

### 6. Start and stop

Open "HR OSC" on the watch and press **Start**. Allow the background service when asked. You can close the screen afterwards. While the watch is measuring, the relay prints a line such as `hr=72 ts=...` every minute.

To end it, tap `Stop sending` in the settings of the mini program on the phone; the watch stops with its next send, within a minute, or within 10 minutes while there is nothing to send. The **Stop** button on the watch does the same. After Start, the service moves an alarm 3 minutes ahead every 2 minutes, so the alarm does not fire while the service runs. Once the watch has ended the service, the alarm opens the screen for a moment and starts it again (seen on a Bip 6 with firmware 4.6.0.3). After reinstalling the mini program, press Start.

## Only while VRChat is running

The relay looks for the `VRChat` process on its own PC and says so in every reply. Without it, or after 3 sends in a row could not reach the PC, the watch keeps the background service running but sends only every 10 minutes, except in the first 10 minutes after you started it. With `OSC_HOST` set to another machine the relay cannot see VRChat, so it always asks the watch to send.

## When there is no current reading

Nothing is sent when the watch is not worn, or when there has been no new measurement for 10 minutes (set automatic monitoring to 1 minute). While there is no reading, the watch reports to the phone only every 10 minutes, and sends again within a minute of a new reading. Nothing is sent while the phone is disconnected. When the relay has received nothing for 150 seconds, it sends `HR` = `0` once, so that the avatar does not stay on an old value. A lost connection is retried every minute, or every 10 minutes once the watch has slowed down.

The relay's lines end with `run=HH:MM:SS`, when the watch service that sent them started, and `missed=N`, the minutes before that message in which nothing arrived from it. The same `run` before and after a gap means that the service did not end.

## Status and troubleshooting

The watch screen shows the current heart rate and one of these states:

| Watch screen                 | Meaning and what to check                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `Sending`                    | Readings reach the PC                                                                                     |
| `Connecting`                 | The service is waiting for its first reply from the phone                                                 |
| `Not measuring`              | No recent measurement: wear the watch and check automatic monitoring                                      |
| `Phone not connected`        | The Bluetooth connection, whether the Zepp app is running, and battery restrictions                       |
| `PC not reachable`           | The URL, whether the relay is running, the firewall, and whether the phone and the PC are on the same LAN |
| `Waiting for VRChat`         | VRChat is not running on the PC, or the PC does not answer                                                |
| `Stopped. Press Start`       | Start has not been pressed, or Stop was                                                                   |
| `Started HH:MM`              | The service was just started and has recorded nothing yet                                                 |
| `Not sending since HH:MM`    | Nothing was recorded for 2 minutes. The alarm restarts a service that has ended                           |
| `Not sending. No report yet` | The service has recorded nothing that can be read                                                         |

The top of the screen shows the time and the installed version. The state comes from what the background service last saved, which the watch allows only while the screen is off, so `Not sending since` does not prove that it stopped. The settings page shows `Not started`, `Waiting for VRChat`, `Stopped`, `Ended by the watch`, `Lost contact`, `Not measuring`, `Sending` or `Connected` in its `Watch` row.

The settings page on the phone shows the last heart rate, when the watch was last heard from, and the result of the last send. It refreshes when something new arrives, so reopen it to see whether the watch has gone silent.

Sending is not announced with notifications. The watch notifies only of errors in the service and of a missing measurement.

### Debug mode

Turn on `Debug mode` at the bottom of the settings page to investigate a problem. It reaches the watch with the next reply, which can take up to 10 minutes while there is nothing to send. It adds records of stops, restarts and each send to the settings page, and sensor details to the watch screen. Nothing is recorded while it is off.

The records keep more than a day: every reading with the raw sensor values and why it was or was not sent, every send, and every stop with whether Stop had been pressed. `Save the records on the PC` writes them to `watch-records.log` next to the relay. `Show the records as text` puts them in a text field to copy them from.

## Versions

Releases are tagged automatically. The repository holds the placeholder version `0.0.0`: the relay gets the tag's version when the release is built, and `pnpm run preview` and `pnpm run build` take it from the latest tag of your checkout (`app.json` is restored afterwards). Any other commit than the tagged release is built as a beta of the next patch version, such as `0.1.1-beta.3` for 3 commits after `v0.1.0`; its version code is that of `0.1.1`. Run them in a git clone that has the tags; a downloaded ZIP of the sources builds as `0.0.0`.

## Development

```bash
cd app
pnpm install
pnpm run lint
pnpm test
pnpm run build

cd ..
dotnet test ZeppHeartRateOsc.slnx
```

`@zeppos/zml` is pinned because newer releases use syntax that the compiler bundled with zeus rejects.

## License

[MIT](LICENSE)
