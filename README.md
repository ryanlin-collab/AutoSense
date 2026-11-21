# AutoSense
AI assisted car diagnostics for new car owners

## Mobile app

The React Native app lives in [`mobile/`](./mobile) and uses Expo.

### Run on Windows

1. Install the current Node.js LTS release.
2. In PowerShell, go to the `mobile` folder and run `npm install` (the lockfile is committed).
3. Install **Expo Go** on your Android or iPhone, or install Android Studio to use its Android emulator.
4. Run `npx expo start`. Scan the QR code with Expo Go, or press `a` to open the Android emulator. Keep your computer and phone on the same Wi-Fi network. If your network blocks local connections, run `npx expo start --tunnel` instead.

The iOS Simulator requires macOS. On Windows, use a physical iPhone with Expo Go for iOS testing.

### Engine bay scanner

Open the **Engine bay** tab and choose a photo, or open the live camera and capture a frame. The scan labels visible parts and draws approximate boxes around them.

The scanner uses OpenRouter's `google/gemini-3.8-flash` vision model. Put your key in `mobile/.env.local` as `EXPO_PUBLIC_OPENROUTER_API_KEY=...`, then restart Expo. `.env.local` is ignored by Git. Expo embeds `EXPO_PUBLIC_` variables in the app bundle, so this is suitable for a personal class demo but not for a released app.
