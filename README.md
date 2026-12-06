# SA05 для Windows 11

Десктопный функциональный аналог Android-клиента [sa05](https://github.com/i3sey/sa05) (без БС-туннеля) на базе **Tauri v2 (Rust)** и **Fluent UI 2 (Windows 11 Mica)**.

## Возможности

- **Подписки**: HTTPS-подписки (JSON-массив полных конфигов Xray без перезаписи маршрутизации), диплинк `sa05://add/<percent-encoded-https-url>`, кэширование и ручное обновление.
- **Режимы VPN**:
  - **TUN (`Wintun` + `tun2socks.exe`)**: системный VPN для всего трафика (требуются права администратора).
  - **Системный прокси**: без прав администратора, через `Internet Settings` в реестре Windows.
- **Исключения приложений**: выбор запущенных `.exe` процессов или ручное добавление для прямого трафика (Split Tunneling через Xray routing).
- **Диагностика**: последовательная проверка Google, Ya.ru, Discord, BBC, Signal, YouTube и Telegram.
- **Хосты (Пинг)**: реальный HTTPS-пинг каждого outbound через временный процесс Xray.
- **Автообновление**: проверка и установка релизов из GitHub Releases.

## Необходимые бинарники

`geoip.dat` и `geosite.dat` уже скопированы в `src-tauri/resources/`. Перед сборкой дистрибутива поместите в `src-tauri/resources/`:

- `xray.exe` — [XTLS/Xray-core](https://github.com/XTLS/Xray-core/releases) для Windows x86_64
- `tun2socks.exe` — [xjasonlyu/tun2socks](https://github.com/xjasonlyu/tun2socks/releases) для Windows amd64
- `wintun.dll` — [wintun.net](https://www.wintun.net/) (amd64)

## Сборка

Требуются **Node.js 22+**, **Rust (rustup)** и **Visual Studio C++ Build Tools**.

```powershell
npm install
npm run build
npm run tauri dev
```

Для релизной сборки установщика (`.exe` / `.msi`):

```powershell
npm run tauri build
```
