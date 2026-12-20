# Builds Trackr-windows-x86_64.zip and trackr-server-windows-x86_64.zip in build\dist\ (run on Windows).
$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Dist = Join-Path $Root "build\dist"
$Stage = Join-Path $Root "build\stage-win"

New-Item -ItemType Directory -Force -Path $Dist | Out-Null
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
$BinDir = Join-Path $Stage "trackr\bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

$DesktopExe = Join-Path $Root "build\trackr-desktop.exe"
$ServerExe = Join-Path $Root "build\trackr.exe"
if (!(Test-Path $DesktopExe)) { throw "build\trackr-desktop.exe missing" }
if (!(Test-Path $ServerExe)) { throw "build\trackr.exe missing" }

Copy-Item $DesktopExe (Join-Path $BinDir "trackr-desktop.exe")
Copy-Item $ServerExe (Join-Path $BinDir "trackr.exe")
Copy-Item (Join-Path $Root "desktop\assets\trackr.ico") (Join-Path $Stage "trackr\trackr.ico")
$BridgeDll = Join-Path $Root "build\trackr_webview.dll"
if (Test-Path $BridgeDll) { Copy-Item $BridgeDll (Join-Path $BinDir "trackr_webview.dll") }
$SqliteDll = Join-Path $Root "build\sqlite3.dll"
if (Test-Path $SqliteDll) { Copy-Item $SqliteDll (Join-Path $BinDir "sqlite3.dll") }

# Fetch Microsoft.Web.WebView2 loader DLL (x64) so native WebView2 works out of the box.
$LoaderDll = Join-Path $Root "build\WebView2Loader.dll"
if (!(Test-Path $LoaderDll)) {
  $PkgZip = Join-Path $Stage "webview2.zip"
  $PkgDir = Join-Path $Stage "webview2"
  $ExpectedHash = "ef128016dd1e51c59178c827ed5b8aa3322c57afa8675d930f8109505542ad74"
  Invoke-WebRequest -Uri "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40" -OutFile $PkgZip
  $ActualHash = (Get-FileHash -Path $PkgZip -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($ActualHash -ne $ExpectedHash) {
    throw "WebView2 package SHA-256 mismatch: expected $ExpectedHash, got $ActualHash"
  }
  Expand-Archive -Path $PkgZip -DestinationPath $PkgDir -Force
  $Found = Join-Path $PkgDir "build\native\x64\WebView2Loader.dll"
  if (Test-Path $Found) { Copy-Item $Found $LoaderDll }
}
if (Test-Path $LoaderDll) {
  Copy-Item $LoaderDll (Join-Path $BinDir "WebView2Loader.dll")
}

$DesktopZip = Join-Path $Dist "Trackr-windows-x86_64.zip"
if (Test-Path $DesktopZip) { Remove-Item -Force $DesktopZip }
Compress-Archive -Path (Join-Path $Stage "trackr") -DestinationPath $DesktopZip
Write-Host "wrote $DesktopZip"

$ServerStage = Join-Path $Stage "trackr-server"
New-Item -ItemType Directory -Force -Path $ServerStage | Out-Null
Copy-Item $ServerExe (Join-Path $ServerStage "trackr.exe")
if (Test-Path $SqliteDll) { Copy-Item $SqliteDll (Join-Path $ServerStage "sqlite3.dll") }
$ServerZip = Join-Path $Dist "trackr-server-windows-x86_64.zip"
if (Test-Path $ServerZip) { Remove-Item -Force $ServerZip }
Compress-Archive -Path (Join-Path $ServerStage "*") -DestinationPath $ServerZip
Write-Host "wrote $ServerZip"
