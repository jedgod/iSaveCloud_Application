# LAN development

The mobile development client can load Metro and the API over Wi-Fi, with or
without a USB cable. Both the computer and phone must be on the same LAN. A
development build with `expo-dev-client` is required; Expo Go is not supported
for this native app's LAN workflow.

1. Start the API on port `4111` and leave it running. The API listens on the
   computer's network interfaces.
2. For the first LAN setup or after changing native dependencies, build and
   install the development client on the Android phone:

       cd apps/mobile/iSaveCloudApp
       npx expo run:android --device

   Select the connected Android device when prompted. Later JS-only changes do
   not need a rebuild. From the repository root, run
   `scripts/mobile-lan-launch.ps1` to start Metro in LAN mode.
3. Open the QR code using the installed iSaveCloud development build on the
   phone. The script selects the computer's Wi-Fi IPv4 address for API calls;
   Metro advertises its LAN address as well.
4. If using USB, no `adb reverse` setup is needed in LAN mode. For a USB-only,
   loopback session, use `npm run start:usb` and the existing USB reverse setup.

On first use, allow Node.js through Windows Firewall on **Private** networks.
The required inbound TCP ports are `8081` (Metro) and `4111` (API). The Android
debug manifest allows local HTTP for development; release builds keep the
platform's normal cleartext restrictions.

The API address can be overridden with `EXPO_PUBLIC_API_BASE_URL` when the
computer has multiple Wi-Fi interfaces or the app is connecting through a
different LAN route.
