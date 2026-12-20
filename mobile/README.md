# Domino phone app

The same online game as the website, as an Android/iPhone app (Expo / React Native). It talks to the
same game server, so app and website players sit at the same tables.

It has its own packages and doesn't touch the website: Render and Docker never build it. It reads the
game rules from `../packages/engine` and the board layout from `../packages/client/src/board/layout.ts`.

## Try it on your phone

1. Install **Expo Go** from the Play Store.
2. On the computer:

   ```powershell
   cd mobile
   npm install
   npx expo start
   ```

3. Scan the QR code with Expo Go (phone and computer on the same Wi-Fi).

The app plays on `https://domino-p60p.onrender.com` by default. Tap the server line at the bottom
of the home screen to use your own server instead (for example `http://192.168.100.3:3001` at home).

## Build an APK to send to friends

```powershell
cd mobile
npx eas-cli@latest build --platform android --profile preview
```

(Needs a free Expo account. The first time, it asks to set the project up.)

## Not in this version yet

Voice chat (it needs a custom build, not Expo Go) and practice against bots offline.
