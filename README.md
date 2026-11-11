# Tasbihoon Rahma

Dhikr and dua for the people you love who have passed away, and a personal zikr counter.

Version 1 for Android works fully offline: My Zikr (categories, own zikr, combos), Remember them, duas, Friday surahs and badges. Everything is saved on the phone. There is no account, and nothing is sent anywhere. Family sharing and public chains are planned for a later version.

## Download

Every push to `main` builds the app (see `.github/workflows/android-apk.yml`) and publishes it on the **Releases** page:

- `tasbihoon-rahma-1.0.N-playstore.aab`: upload this to Google Play Console.
- `tasbihoon-rahma-1.0.N.apk`: install directly on an Android phone to test. The first time, Android asks you to allow installs from your browser or files app.

Until the signing secrets are added, only a test APK is built.

## iPhone (TestFlight)

`.github/workflows/ios-testflight.yml` builds the iPhone app on a GitHub Mac and uploads it to App Store Connect, where it appears under TestFlight. It runs only after these secrets are added: `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64` (an App Store Connect API key with the App Manager role). The app record with bundle ID `com.tasbihoon.rahma` must exist in App Store Connect first.

## Signing (Google Play upload key)

The workflow reads these repository secrets: `UPLOAD_KEYSTORE_BASE64`, `UPLOAD_STORE_PASSWORD`, `UPLOAD_KEY_ALIAS`, `UPLOAD_KEY_PASSWORD`. The keystore itself is never committed.

## Privacy policy

`docs/privacy.html`, published with GitHub Pages at https://amontahsin.github.io/tasbihoon-rahma/privacy.html

## Files

- `prototype.html`: the app source (one file; also works as the clickable prototype in a browser).
- `tools/build-www.mjs`: builds `www/index.html`, the full-screen offline app version.
- `android/`: the Android project (Capacitor).
- `resources/icon-1024.png`: the app icon.

## Build on your own computer

Needs Node 22, Java 21 and Android Studio.

```
npm install
npm run sync
cd android && ./gradlew assembleDebug
```
