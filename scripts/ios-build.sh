#!/usr/bin/env bash
set -euo pipefail
command -v xcodegen >/dev/null || { echo 'Install xcodegen on macOS'; exit 1; }
command -v xcodebuild >/dev/null || { echo 'Xcode required on macOS'; exit 1; }
cd "$(dirname "$0")/../apps/mobile/iSaveCloudApp/ios-r6/sample-host"
xcodegen generate
xcodebuild -project iSaveCloudR6.xcodeproj -scheme iSaveCloudR6 -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
