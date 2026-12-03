# GOLD INTELLIGENCE PRO — Android Background Service & Dual Floating BUY/SELL Overlays

Native Kotlin Android application providing dual independent glassmorphism floating panels (`BUY NOW` emerald and `SELL NOW` deep red) over MetaTrader 5 and other Android apps via `SYSTEM_ALERT_WINDOW`, backed by a persistent `ForegroundService` (`dataSync|mediaProjection`) and authenticated real-time WebSocket streaming (`/ws/signals`).

## Core Capabilities
- **Dual Draggable Floating Panels**: Independent `BUY NOW` (`overlay_buy_panel.xml`) and `SELL NOW` (`overlay_sell_panel.xml`) cards showing live XAUUSD mid price, WebSocket/feed status, directional strength `%`, setup score `/10`, projected target pips, minimize, mute voice, close, and tap-to-open dashboard.
- **Authenticated Real-Time WebSocket Client (`SignalWebSocketClient.kt`)**: Connects to `wss://<host>/ws/signals?timeframe=M1` with `Authorization: Bearer <overlayToken>`, 15s heartbeat pings, exponential-backoff auto-reconnect, and duplicate alert LRU filtering.
- **Signal Expiry & Non-Fabrication**: Every confirmed BUY/SELL signal carries an ISO `expiresAt` TTL timestamp. Expired signals revert to `WAIT` locally and block `TRADING_MODE` initiation.
- **Trading Mode 2-Step Confirmation**: When `TRADING_MODE` is enabled, confirmed panels expose `INITIATE BUY/SELL` -> `CONFIRM ORDER` (`POST /api/overlay/order` with scoped `mobile-agent:control` Bearer token) + `EMERGENCY STOP`.
- **Voice, Sound, Vibration & Notifications**: Native `TextToSpeech` supporting `QUICK` vs `DETAILED` scripts in English & Kiswahili, quiet hours, `ToneGenerator` sound alerts, `Vibrator`/`VibratorManager` alerts, and high-priority confirmed signal notifications (`gip_signal_alerts`).

## Security Architecture
- Enforces HTTPS/WSS (`usesCleartextTraffic="false"`).
- Stores only the HTTPS backend URL, scoped Bearer tokens, and local display/voice preferences in Android Keystore-backed `EncryptedSharedPreferences`.
- Never stores Exness MT5 passwords, `GROQ_API_KEY`, `HF_TOKEN`, `GEMINI_API_KEY`, or `MT5_EA_BRIDGE_SECRET` on the mobile device.

## Known Android OS Constraints
- If the user taps **Force Stop** in Android App Info, Android halts all background services and `BOOT_COMPLETED` receivers until the user manually reopens the app.
- Aggressive OEM battery savers (Xiaomi MIUI, Huawei EMUI, Samsung Sleeping Apps, Oppo ColorOS) may restrict background sockets unless **Battery Optimization Exemption** (`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) is granted.
- `MediaProjection` consent grants are ephemeral per Android OS security rules and require re-authorization after process restarts or reboot.

## Build APK (External Android Studio / Gradle Environment)
> Note: The web sandbox container does not include JDK/Gradle/Android SDK. Build and test the APK in Android Studio or a CI runner with Android SDK 35:
1. Open `/android` in Android Studio Ladybug+ (JDK 17, Android SDK 35) or run `./gradlew assembleDebug` in an initialized Gradle environment.
2. Install onto a physical Android 12–15 (`minSdk 26`) device alongside MetaTrader 5.
3. Pair via **Settings -> Android Floating Overlay & Admin Controls** (`POST /api/overlay/token` and optionally `POST /api/mobile-agent/token`), grant **Display over other apps**, **Notifications**, and **Battery optimization exemption**, then tap **START OVERLAYS**.
