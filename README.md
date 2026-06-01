This is a new [**React Native**](https://reactnative.dev) project, bootstrapped using [`@react-native-community/cli`](https://github.com/react-native-community/cli).

# Getting Started

> **Note**: Make sure you have completed the [React Native - Environment Setup](https://reactnative.dev/docs/environment-setup) instructions till "Creating a new application" step, before proceeding.

## Step 1: Start the Metro Server

First, you will need to start **Metro**, the JavaScript _bundler_ that ships _with_ React Native.

To start Metro, run the following command from the _root_ of your React Native project:

```bash
# using npm
npm start

# OR using Yarn
yarn start
```

## Step 2: Start your Application

Let Metro Bundler run in its _own_ terminal. Open a _new_ terminal from the _root_ of your React Native project. Run the following command to start your _Android_ or _iOS_ app:

### For Android

```bash
# using npm
npm run android

# OR using Yarn
yarn android
```

### For iOS

```bash
# using npm
npm run ios

# OR using Yarn
yarn ios
```

If everything is set up _correctly_, you should see your new app running in your _Android Emulator_ or _iOS Simulator_ shortly provided you have set up your emulator/simulator correctly.

This is one way to run your app — you can also run it directly from within Android Studio and Xcode respectively.

### For Desktop Web

```bash
# using npm
npm run web
```

The web app will start on the port defined by `WEB_PORT` in `.env` and render the same `App.tsx` UI used on mobile.

### PostgreSQL Database + API Server

This project now includes a backend server using PostgreSQL.

1. Install and run PostgreSQL locally.
2. Use the values in `.env` (already set):
   - `PGPASSWORD=Etikese1986`
   - `PORT=3800`
   - `TOKEN_TTL_HOURS=24`
   - `ADMIN_EMAIL=admin@isave.local` (optional admin bootstrap)
   - `WEB_PORT=3802`
3. Setup the database and table:

```bash
npm run db:setup
```

4. Start the API server on port `3800`:

```bash
npm run server
```

Core API endpoints:

```text
GET http://localhost:3800/api/health
POST http://localhost:3800/api/auth/register
POST http://localhost:3800/api/auth/login
POST http://localhost:3800/api/auth/logout
GET http://localhost:3800/api/users?page=1&pageSize=8&search=john
PUT http://localhost:3800/api/users/:id
DELETE http://localhost:3800/api/users/:id
PATCH http://localhost:3800/api/users/:id/role
```

Authentication flow:

1. Register or login from the app UI.
2. API returns a bearer token persisted in local storage (web) or AsyncStorage (mobile).
3. Dashboard requests include `Authorization: Bearer <token>`.

Role-based authorization:

1. `user` role: can edit/delete only their own account.
2. `admin` role: can edit/delete any user and change user roles.

Server-side hardening:

1. Input validation for register/login/update (name/email/password rules).
2. Rate limiting for register/login and write-heavy user endpoints.
3. Token expiry enforcement and cleanup.

Dashboard features in `App.tsx`:

1. Login/Register screen
2. Persistent session restore on app restart
3. Search users
4. Pagination
5. Edit user
6. Delete user
7. Admin role toggle (admin -> user, user -> admin)

Client API host mapping used in `App.tsx`:

- Web: `http://<browser-host>:3800`
- iOS simulator: `http://localhost:3800`
- Android emulator: `http://10.0.2.2:3800`

Run order for connected app:

1. `npm run db:setup`
2. `npm run server`
3. `npm run web` or `npm run android` or `npm run ios`

If `WEB_PORT` is already in use, change it in `.env` to another free port and restart `npm run web`.

## Step 3: Modifying your App

Now that you have successfully run the app, let's modify it.

1. Open `App.tsx` in your text editor of choice and edit some lines.
2. For **Android**: Press the <kbd>R</kbd> key twice or select **"Reload"** from the **Developer Menu** (<kbd>Ctrl</kbd> + <kbd>M</kbd> (on Window and Linux) or <kbd>Cmd ⌘</kbd> + <kbd>M</kbd> (on macOS)) to see your changes!

   For **iOS**: Hit <kbd>Cmd ⌘</kbd> + <kbd>R</kbd> in your iOS Simulator to reload the app and see your changes!

## Congratulations! :tada:

You've successfully run and modified your React Native App. :partying_face:

### Now what?

- If you want to add this new React Native code to an existing application, check out the [Integration guide](https://reactnative.dev/docs/integration-with-existing-apps).
- If you're curious to learn more about React Native, check out the [Introduction to React Native](https://reactnative.dev/docs/getting-started).

# Troubleshooting

If you can't get this to work, see the [Troubleshooting](https://reactnative.dev/docs/troubleshooting) page.

# Learn More

To learn more about React Native, take a look at the following resources:

- [React Native Website](https://reactnative.dev) - learn more about React Native.
- [Getting Started](https://reactnative.dev/docs/environment-setup) - an **overview** of React Native and how setup your environment.
- [Learn the Basics](https://reactnative.dev/docs/getting-started) - a **guided tour** of the React Native **basics**.
- [Blog](https://reactnative.dev/blog) - read the latest official React Native **Blog** posts.
- [`@facebook/react-native`](https://github.com/facebook/react-native) - the Open Source; GitHub **repository** for React Native.

## Workspace Launch Commands

### Install dependencies (once)

From project root:

```bash
npm install
```

### Launch Desktop Web (Next.js on port 3800)

From project root:

```bash
npm run -w @isavecloud/web dev
```

Open in browser:

```text
http://localhost:3800/login
```

### Launch Mobile App (Expo)

From project root:

```bash
cd apps/mobile/iSaveCloudApp
npm run start
```

Then choose one:

```bash
npm run android
```

```bash
npm run ios
```

### Optional backend (if needed)

From project root:

```bash
$env:PORT=3801; npm run server
```

Note: Desktop web now runs on `http://localhost:3800`, so run the API on `3801` to avoid port collision during local development.
