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

## Design (v1.5, 30 Nov 2026)

The widget is one card (28dp corners), no scrolling: a violet section (the web app's hero gradient)
with "Now" / "Next" / "Tomorrow", the course and "time · room", and a refresh circle; under it a white
"Today's attendance" section with up to 3 of today's classes and a chip each (Present, Absent, Not
marked yet), then "+N more". Too short for rows, it shows one summary chip in the violet section.
Times are clock times, never countdowns: the widget redraws on a fetch or a class start or end.
`layout/widget_preview.xml` is the Android 12+ picker preview. The app screen uses the web tokens and
DM Sans (`res/font/dm_sans.ttf`, variable font, licence in `assets/DMSans-OFL.txt`).

## Customize widget (v1.6, fixed in v1.7, 4 Dec 2026)

`CustomizeActivity` (from the app, and from a long press on the widget on Android 12+, where it is the
widget's `configure` activity with `reconfigurable|configuration_optional`; Android 8 to 11 open it when
the widget is added, and backing out still adds it). One style for all widgets (`WidgetStyle`, JSON in
app prefs; anything unreadable falls back to the default):

- Layout: Full (class + attendance), Next class (large; today's summary at the bottom), Attendance (up to
  6 classes under a thin band). `WidgetGeometry` decides, for a widget's height, how each layout is laid
  out and how many rows fit (Full on a short widget, under 190 dp, uses a compact two-line backdrop so it
  keeps its classes). The widget and the preview both use it, so the preview shows what the widget will.
- Background: six themes, two custom colours (swatches or hex), or a photo with a darkening slider
  (20-80%). Light custom colours get dark text and dark see-through chips (WCAG luminance).
- Under the class: Light, Dark or Glass; corners Round/Soft/Square; larger text; show room, refresh
  button, last-checked time.
- The background is one bitmap (`WidgetArt`): gradient or photo, sheet and corners, sized to stay under
  about 640 KB (bitmaps cross to the launcher in one Binder transaction). Under a solid sheet the photo is
  fitted to the backdrop part; under glass it fills the card.
- Photos come from the system picker (no storage permission), are size-checked before decoding,
  decoded small, re-encoded as JPEG (drops location and other metadata) into app-private storage as a
  *pending* photo: Save makes it the widget's, leaving without Save drops it, and saving another
  background deletes it.
- **v1.6 bug, fixed in v1.7:** the Layout, Under the class and Corners buttons are made in code with
  `RadioButton(context, null, 0, R.style.Segment)`, which applies no default style, so they were not
  clickable and ignored every tap (only the colour circles, which have their own click listeners, worked).
  `Segment` now sets clickable/focusable. The preview also drew its bitmap with a paint whose alpha the
  chips had changed. Unit tests: `.\gradlew.bat testDebugUnitTest` (`WidgetGeometryTest`, `WidgetStyleTest`).
- Checking without a phone: an Android 15 emulator (`sdkmanager "emulator" "system-images;android-35;google_apis;x86_64"`,
  AVD `ba_pixel` in `android-dev/avd`, WHPX works on this laptop), `assembleDebug`, then a sample day
  copied with `adb shell run-as pk.bahriaalerts.app` into `shared_prefs/bahria_alerts.xml` (key, card,
  fetchedAt), with the emulator in airplane mode so the app never calls the server with the fake key.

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
3. Publish it as a GitHub release. The file itself must be named `bahria-alerts.apk` (gh's
   `file#label` only sets a display label, not the name), so copy it first:
   ```
   copy app\build\outputs\apk\release\app-release.apk app\build\outputs\apk\release\bahria-alerts.apk
   gh release create v1.7 app\build\outputs\apk\release\bahria-alerts.apk --prerelease --title "App v1.7 (testing)" --notes "What changed"
   ```
   Test it on a phone from `https://github.com/rayyan351/bahria-alerts/releases/download/v1.7/bahria-alerts.apk`,
   then make it the download everyone gets: `gh release edit v1.7 --prerelease=false --latest`.
   The web app's `/downloads/bahria-alerts.apk` redirects to the latest full release (never a
   pre-release), so no web deploy is needed. The APK is never committed.

## The signing key: back it up

`bahria-alerts-release.jks` and `keystore.properties` (its passwords) are in this folder and are
**never committed**. Copy **both** somewhere safe off this laptop (a private Google Drive folder,
a USB stick). If they are lost, no update can be installed over the app students already have:
everyone would have to uninstall and install again.
