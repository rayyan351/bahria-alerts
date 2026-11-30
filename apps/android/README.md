# Bahria Alerts for Android

A small native app whose job is the **home-screen widget**: today's classes, whether each was
marked (Present ✓ / Absent ✗ / Not marked), and hours left to miss. Kotlin, Jetpack Glance and
WorkManager, about 1 MB. Not on the Play Store: students install the APK from the web app
(Settings → Home screen widget), so there is no store fee.

## How it works

1. In the web app, Settings → **Connect the widget** makes a read-only **widget key**
   (`POST /api/widget-keys`; only its SHA-256 is stored) and shows an Android intent link:
   `intent://connect?key=…&origin=…#Intent;scheme=bahriaalerts;package=pk.bahriaalerts.app;…`.
2. Tapping it opens `MainActivity`, which accepts the link only when `origin` is
   `BuildConfig.APP_ORIGIN` and the key looks like `bawk_` + 43 characters. The key is kept in
   app-private storage; backups are off.
3. `RefreshWorker` fetches `GET /api/widget/today` with `Authorization: Bearer <key>` about every
   30 minutes (WorkManager, needs a network) and when the refresh arrow is tapped, then redraws
   `TodayWidget`. A 401 means the key was revoked: the widget asks to connect again.
4. The card arrives already worded in Karachi time (`apps/web/src/server/widget.ts`); the phone
   only decides "on now / done / later" from the start and end times, and never shows a card
   fetched on an earlier Karachi day as today. Each fetch also books a redraw (no fetch) at every
   class start and end left today (`RedrawWorker`), so "On now" and "Next class" follow the clock.
5. A key counts as connected (and shows in Settings) only once the app has fetched with it. Each
   new Connect tap drops keys that were never used, and keys silent for 30 days. When the app is
   disconnected, or a new link replaces its key, it tells the server to forget the old key
   (`DELETE /api/widget/key`, `RevokeWorker`, retried until online).
6. The widget draws from `Store.state` (a StateFlow), not from values read when it started:
   a Glance widget already on screen only redraws from state it watches.

Keep `applicationId` (`app/build.gradle.kts`) and `ANDROID_PACKAGE` (`apps/web/src/server/widget.ts`)
the same, or the connect link opens nothing.

## Design (v1.4, 30 Nov 2026)

The widget follows the web app's light, phone-first design (`apps/web/DESIGN.md`): white cards on the
warm off-white page, the violet hero for the class on now (else the next one), a black circle refresh
button, a lemon chip for hours left, one status chip per class (Present, Absent, On now, Not marked;
none for classes still to come). Dark-mode phones get our own dark version (`drawable-night`, the
`night` colours in `TodayWidget.kt`). Times are clock times, never countdowns: the widget only redraws
on a fetch or a class start or end. By height: under 150 dp the hero alone, under 270 dp the hero and
the day, taller adds a "Today" header. `layout/widget_preview.xml` is the Android 12+ picker preview.
Rounded surfaces are drawables so they stay rounded on Android 8 to 11.

## Instant refresh (Firebase)

When the checker finds an attendance mark it sends the phone a silent Firebase Cloud Messaging
message (`{t: "refresh"}`, nothing else) and `PushService` fetches the card at once. The app sends
its token to `PUT /api/widget/push-token` (`Push.ensureRegistered`, after each successful refresh,
once per key and token).

- `app/google-services.json` (from the Firebase console, gitignored) is read by `app/build.gradle.kts`
  into `BuildConfig.FCM_*`. Without it the app builds without Firebase settings and simply refreshes
  every 30 minutes.
- The worker needs `FCM_SERVICE_ACCOUNT` (the service account JSON, base64 on one line) in
  `apps/worker/.env`, then `neon deploy`.

## Build (Windows, PowerShell)

The tools live in `C:\Users\hp\android-dev` (no admin rights; delete the folder to remove them):
Microsoft OpenJDK 17, the Android command-line tools with platform 35 and build-tools 35, Gradle 8.11.1.

```
$env:JAVA_HOME = "C:\Users\hp\android-dev\jdk\jdk-17.0.21.0.2+1"
$env:ANDROID_HOME = "C:\Users\hp\android-dev\sdk"
cd apps\android
.\gradlew.bat assembleRelease      # signed APK: app\build\outputs\apk\release\app-release.apk
```

`local.properties` (gitignored) holds `sdk.dir=C:/Users/hp/android-dev/sdk`.

## Releasing an update

1. Raise `versionCode` (and `versionName`) in `app/build.gradle.kts`. Android only installs an
   update over the old app when the version code is higher **and** it is signed with the same key.
2. `.\gradlew.bat assembleRelease`
3. `copy app\build\outputs\apk\release\app-release.apk ..\web\public\downloads\bahria-alerts.apk`
4. Deploy the web app (`npx vercel@65.16.0 deploy --prod` from the repo root). The APK is
   gitignored on purpose and is uploaded with the deploy.

## The signing key: back it up

`bahria-alerts-release.jks` and `keystore.properties` (its passwords) are in this folder and are
**never committed**. Copy **both** somewhere safe off this laptop (a private Google Drive folder,
a USB stick). If they are lost, no update can be installed over the app students already have:
everyone would have to uninstall and install again.
