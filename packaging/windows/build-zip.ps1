# Builds Trackr-windows-x86_64.zip and trackr-server-windows-x86_64.zip in build\dist\ (run on Windows).
$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Dist = Join-Path $Root "build\dist"
$Stage = Join-Path $Root "build\stage-win"

New-Item -ItemType Directory -Force -Path $Dist | Out-Null
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "Trackr") | Out-Null

$DesktopExe = Join-Path $Root "build\trackr-desktop.exe"
$ServerExe = Join-Path $Root "build\trackr.exe"
if (!(Test-Path $DesktopExe)) { throw "build\trackr-desktop.exe missing" }
if (!(Test-Path $ServerExe)) { throw "build\trackr.exe missing" }

Copy-Item $DesktopExe (Join-Path $Stage "Trackr\trackr-desktop.exe")
Copy-Item $ServerExe (Join-Path $Stage "Trackr\trackr.exe")
Copy-Item (Join-Path $Root "desktop\assets\trackr.ico") (Join-Path $Stage "Trackr\trackr.ico")
$BridgeDll = Join-Path $Root "build\trackr_webview.dll"
if (Test-Path $BridgeDll) { Copy-Item $BridgeDll (Join-Path $Stage "Trackr\trackr_webview.dll") }
$SqliteDll = Join-Path $Root "build\sqlite3.dll"
if (Test-Path $SqliteDll) { Copy-Item $SqliteDll (Join-Path $Stage "Trackr\sqlite3.dll") }

# Fetch Microsoft.Web.WebView2 loader DLL (x64) so native WebView2 works out of the box.
$LoaderDll = Join-Path $Root "build\WebView2Loader.dll"
if (!(Test-Path $LoaderDll)) {
  $PkgZip = Join-Path $Stage "webview2.zip"
  $PkgDir = Join-Path $Stage "webview2"
  Invoke-WebRequest -Uri "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40" -OutFile $PkgZip
  Expand-Archive -Path $PkgZip -DestinationPath $PkgDir -Force
  $Found = Join-Path $PkgDir "build\native\x64\WebView2Loader.dll"
  if (Test-Path $Found) { Copy-Item $Found $LoaderDll }
}
if (Test-Path $LoaderDll) {
  Copy-Item $LoaderDll (Join-Path $Stage "Trackr\WebView2Loader.dll")
}

$DesktopZip = Join-Path $Dist "Trackr-windows-x86_64.zip"
if (Test-Path $DesktopZip) { Remove-Item -Force $DesktopZip }
Compress-Archive -Path (Join-Path $Stage "Trackr") -DestinationPath $DesktopZip
Write-Host "wrote $DesktopZip"

$ServerStage = Join-Path $Stage "trackr-server"
New-Item -ItemType Directory -Force -Path $ServerStage | Out-Null
Copy-Item $ServerExe (Join-Path $ServerStage "trackr.exe")
if (Test-Path $SqliteDll) { Copy-Item $SqliteDll (Join-Path $ServerStage "sqlite3.dll") }
$ServerZip = Join-Path $Dist "trackr-server-windows-x86_64.zip"
if (Test-Path $ServerZip) { Remove-Item -Force $ServerZip }
Compress-Archive -Path (Join-Path $ServerStage "*") -DestinationPath $ServerZip
Write-Host "wrote $ServerZip"
