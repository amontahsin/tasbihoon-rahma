# Tasbihoon Rahma

Dhikr and dua for the people you love who have passed away, and a personal zikr counter.

Version 1 for Android and iPhone works fully offline: My Zikr (categories, own zikr, combos), Remember them, duas, Friday surahs and badges. Everything is saved on the phone. There is no account, and nothing is sent anywhere. Family sharing and public chains are planned for a later version.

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
- `tools/build-www.mjs`: builds `www/`, the full-screen offline app: `index.html` plus the fonts, so nothing is loaded from the internet.
- `tools/gen_surahs.py`: rebuilds the surah text inside `prototype.html` from the source dataset (see below). The text is never edited by hand.
- `android/`: the Android project (Capacitor).
- `ios/`: the iPhone project (Capacitor, Swift Package Manager).
- `resources/icon-1024.png`: the app icon.

Phone features come from Capacitor plugins: `@capacitor/haptics` (vibration on each count), `@capacitor-community/keep-awake` (screen stays on while counting), `@capacitor/preferences` (a second copy of the saved data), `@capacitor/share` and `@capacitor/app` (back button, pause and resume).

## Qur'an text, translations and fonts

Al-Fatiha, Ya-Sin, al-Mulk, al-Kahf, al-Kafirun, al-Ikhlas, al-Falaq and an-Nas are included in full and shown unchanged.

| What | Source | Licence |
| --- | --- | --- |
| Arabic text | Tanzil Project, Uthmani text, [tanzil.net](https://tanzil.net) | CC BY 3.0, verbatim copies only |
| English translation | Talal Itani, [ClearQuran.com](https://www.clearquran.com) ("Allah" edition) | CC BY-ND 4.0 |
| Urdu translation | Kanzul Iman, Ahmed Raza Khan | Public domain |
| Fonts | Plus Jakarta Sans, Amiri, Noto Naskh Arabic, Noto Nastaliq Urdu, Share Tech Mono (from the `@fontsource` packages) | SIL Open Font License 1.1; each licence file is copied into `www/fonts/` |

The three texts were taken from the [risan/quran-json](https://github.com/risan/quran-json) dataset (CC BY-SA 4.0), files `data/tanzil/uthmani.json`, `data/extra/english_itani_allah.json` and `data/extra/urdu_kanzuliman.json`. To rebuild the surah block after cloning that dataset:

```
python3 tools/gen_surahs.py <path to quran-json> prototype.html
```

Every zikr and dua in the app shows its own reference and grading. The religious content should be reviewed by a scholar before a public launch.

## Build on your own computer

Needs Node 22, Java 21 and Android Studio.

```
npm install
npm run sync
cd android && ./gradlew assembleDebug
```
