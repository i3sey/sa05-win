# SA05 for Windows (`sa05-win`)

## Overview
Windows 11 desktop functional analog of the Android `sa05` Xray VPN client, **excluding BS Tunnel (`yctun`) and Beeline CDN/XHTTP patches**.
Built with **Tauri v2 (Rust backend)** + **React / TypeScript / Fluent UI 2** following **Windows 11 Design Guidelines** (Mica backdrop, Fluent 2 components, system light/dark theme).

## Architecture

### Rust Backend (`src-tauri/src/`)
- `lib.rs` — Tauri v2 entry point, Windows 11 Mica/Acrylic window vibrancy, system tray (`Открыть SA05`, `Выйти`), minimize-to-tray, `sa05://add/...` deep-link listener, and IPC command handlers.
- `models.rs` — Shared serializable models (`SubscriptionProfile`, `SubscriptionState`, `AppSettings`, `VpnMode` (`tun` | `system_proxy`), `VpnRuntimeStatus`, `XrayHost`, `ProcessItem`, `DiagnosticTargetResult`, `DiagnosticsReport`, `AppRelease`).
- `xray_config.rs` — Strict JSON Xray config validation (`socks` inbound on `127.0.0.1`/`localhost`/`0.0.0.0` with `settings.udp = true`), `quiet_runtime`, `ensure_http_inbound` (for System Proxy mode), `inject_process_exclusions` (prepends `process`-based `freedom` routing rules), `extract_hosts`, and `build_ping_config`.
- `subscription.rs` — HTTPS subscription fetcher (max 2 MiB, 15s timeout, `If-None-Match` ETag support, never overwrites cached valid profiles on failure), `sa05://add/<percent-encoded-https-url>` parser, persistence in `%APPDATA%\com.fife.sa05win\data\state.json`.
- `vpn.rs` — Process lifecycle for `xray.exe` and `tun2socks.exe` + `wintun.dll`:
  - **TUN mode**: adds `/32` bypass routes for Xray server IPs via the physical gateway, starts `tun2socks.exe -device tun://sa05-tun`, configures `10.10.10.2/30` via `netsh`, adds `0.0.0.0/1` + `128.0.0.0/1` routes, and tears them down cleanly on disconnect/exit. Requires Administrator privileges.
  - **System Proxy mode**: sets `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (`ProxyEnable`, `ProxyServer`, `ProxyOverride`) without Administrator privileges.
  - **App exclusions**: enumerates running processes via `sysinfo`.
- `ping.rs` — Spawns an isolated temporary `xray.exe` on a free loopback port and measures HTTP/HTTPS TTFB via `reqwest` (`socks5h://`).
- `diagnostics.rs` — Sequential HTTPS probes (`Google`, `Ya.ru`, `Discord`, `BBC`, `Signal`, `YouTube`, `Telegram`) with live `diagnostics://progress` events and diagnosis summary.
- `updater.rs` — GitHub Releases checker and `.exe`/`.msi` installer downloader.

### Frontend (`src/`)
- `App.tsx` — Fluent 2 `FluentProvider` with translucent Mica-compatible surface tokens, left `NavigationView` rail, deep-link listener, and VPN status polling.
- `screens/AuthScreen.tsx` — Subscription login gate.
- `screens/HomeScreen.tsx` — Connection hero card, profile dropdown, subscription refresh, TUN vs System Proxy mode selector.
- `screens/DiagnosticsScreen.tsx` — Live-updating site reachability diagnostics + browser Open action.
- `screens/HostsScreen.tsx` — Per-outbound Xray ping screen.
- `screens/SettingsScreen.tsx` — Subscription URL management, `.exe` process exclusions picker, tray/theme settings, GitHub auto-updater.

## Native Resources (`src-tauri/resources/`)
- `xray.exe` — Official `XTLS/Xray-core` Windows x64 (`v26.11.9`)
- `tun2socks.exe` — `xjasonlyu/tun2socks` Windows amd64 (`v2.7.0`)
- `wintun.dll` — Wintun `0.14.1` amd64
- `geoip.dat`, `geosite.dat` — Xray routing databases

## Build & Verification Commands
```powershell
# Frontend check & build
npm run build

# Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Run desktop app in dev mode (ensure cargo is in PATH)
npm run tauri dev

# Build Windows installer (.exe / .msi)
npm run tauri build
```

## Design & Scope Rules
- Keep UI aligned with **Windows 11 Fluent Design** (Mica translucency, `Segoe UI Variable`, Fluent 2 tokens/controls).
- Do **not** add BS Tunnel (`yctun`) or Beeline CDN/XHTTP patches — those are mobile-only.
- Never overwrite a valid cached subscription on network/parse error.
- Always clean up Windows routes (`teardown_wintun_routes`) and System Proxy registry keys on disconnect or app exit.
