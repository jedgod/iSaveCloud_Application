$ErrorActionPreference = 'Stop'
Write-Host 'Root Jest and React Native dependency diagnostics'
node -v
npm -v
npm ls react-native --depth=0 2>&1 | Out-Host
npm ls jest jest-expo --depth=0 2>&1 | Out-Host
Write-Host 'Check package manager and root Jest config before adding dependencies.'
Write-Host 'For npm workspaces, prefer workspace-local Jest config + resolver rather than duplicating react-native at root.'
Write-Host 'If root preset truly requires react-native: npm install -D -W react-native@<version-compatible-with-expo> then commit package-lock.json.'
