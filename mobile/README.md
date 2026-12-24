# Asset Tracker Mobile

> **Unmaintained.** This app is not built or tested in CI, and parts of it may not work with
> the current server. It does not support accounts with two-factor authentication. Use the
> web app instead.

A React Native app built with [Expo](https://expo.dev/) (SDK 52). It signs in with email and
password, so accounts that only use single sign-on cannot use it.

## Run it

You need Node.js, an iOS Simulator, Android emulator or device, and a running Asset Tracker
server.

```bash
cd mobile
npm install
npx expo start
```

Enter your server's URL on the login screen. No build-time environment variables are needed.

Type check with `npm run typecheck`. There are no working tests.

## Layout

| Path              | Content                          |
| ----------------- | -------------------------------- |
| `App.tsx`         | Entry point                      |
| `src/api/`        | API client                       |
| `src/context/`    | Authentication state             |
| `src/screens/`    | Screens                          |
| `src/components/` | Shared components                |
| `src/hooks/`      | Data and network hooks           |
| `src/services/`   | Local cache, sync, notifications |

`eas.json` holds the [EAS Build](https://docs.expo.dev/build/introduction/) profiles.
