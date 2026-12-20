[CmdletBinding()]
param(
  [string]$BuildRoot,
  [string]$OutputRoot,
  [string]$CacheRoot,
  [switch]$Fetch
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (!$BuildRoot) {
  $BuildRoot = if ($env:HLHAYA_PORTA_BUILD_ROOT) { $env:HLHAYA_PORTA_BUILD_ROOT }
               else { Join-Path $repo 'build' }
}
$BuildRoot = [IO.Path]::GetFullPath($BuildRoot)
if (!$OutputRoot) {
  $OutputRoot = Join-Path $BuildRoot 'release'
}
if (!$CacheRoot) {
  $CacheRoot = if ($env:HLHAYA_PORTA_CACHE_ROOT) { $env:HLHAYA_PORTA_CACHE_ROOT }
               else { Join-Path $repo '.cache' }
}
$version = (Get-Content -LiteralPath (Join-Path $repo 'VERSION') -Raw).Trim()
& node (Join-Path $PSScriptRoot 'version.mjs')
if ($LASTEXITCODE) { throw 'Invalid build record' }
$buildNumber = (Get-Content -Raw (Join-Path $repo 'versions.json') | ConvertFrom-Json).desktop[-1].build
$winVersion = "$($version.Split('-')[0]).$buildNumber"
$OutputRoot = [IO.Path]::GetFullPath($OutputRoot)
$CacheRoot = [IO.Path]::GetFullPath($CacheRoot)
foreach ($dir in @($repo, $OutputRoot, $CacheRoot)) {
  if ($dir -match '["$!\r\n]' -or $dir.StartsWith('\\')) { throw "Invalid NSIS build path: $dir" }
}
$output = Join-Path $OutputRoot "hlhaya-porta-$version-win-x64"
if (Test-Path -LiteralPath $output) { throw "Release already exists: $output. Choose another OutputRoot." }
if (!(Test-Path -LiteralPath (Join-Path $BuildRoot 'packages\desktop\dist\main.js'))) { throw 'Run the root build first' }
$cache = Join-Path $CacheRoot 'release-tools'
[IO.Directory]::CreateDirectory($cache) | Out-Null
$inputLock = @(
  @("electron-45.6.0\electron-v45.6.0-win32-x64.zip", 'DB3D574A51CCEDC5B113002B364A9F5D89DEF2764DC42F9C3BBCF4FB49759CE9',
    'https://github.com/electron/electron/releases/download/v45.6.0/electron-v45.6.0-win32-x64.zip'),
  @('release-tools\nsis-3.13.zip', 'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8',
    'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip'),
  @('release-tools\rcedit-x64-2.0.0.exe', '3E7801DB1A5EDBEC91B49A24A094AAD776CB4515488EA5A4CA2289C400EADE2A',
    'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe'),
  @('release-tools\MinGit-2.56.1.2-64-bit.zip', 'E9A9CAD9BE796C049D2BF709AADB728D85615011675B8E0C67548BDA66F30D28',
    'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip'),
  @('release-tools\git-for-windows-v2.56.1.windows.2.tar.gz', '853EB9E041031C896D72939C1C5EBAC5AFB90D2A935214A9F19C962D13C1CBD6',
    'https://codeload.github.com/git-for-windows/git/tar.gz/refs/tags/v2.56.1.windows.2'),
  @('release-tools\ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip', '6A8AF335105D39A89A4314B03D913E5E2D37A54301BA3C88E9D4A02B04FDCED7',
    'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip'),
  @('release-tools\ffmpeg-source-b19b76de55.tar.gz', 'B30715DE98B108997445A9B8E44C86150B5F41234B160BD529EA6CCEB9494845',
    'https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/b19b76de55')
)
foreach ($inputFile in $inputLock) {
  $file = Join-Path $CacheRoot $inputFile[0]
  if (!(Test-Path -LiteralPath $file)) {
    if (!$Fetch) { throw "Missing verified build input $file. Use -Fetch to populate the cache." }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file)) | Out-Null
    $partial = $file + '.' + [guid]::NewGuid().ToString('n') + '.tmp'
    try {
      & curl.exe --fail --location --silent --show-error --retry 2 --output $partial $inputFile[2]
      if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $partial).Hash -ne $inputFile[1]) { throw "Download verification failed: $file" }
      [IO.File]::Move($partial, $file)
    } finally { if ([IO.File]::Exists($partial)) { [IO.File]::Delete($partial) } }
  }
  if ((Get-FileHash -LiteralPath $file).Hash -ne $inputFile[1]) { throw "Cache digest mismatch: $file" }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Directory]::CreateDirectory($OutputRoot) | Out-Null
$nonce = [guid]::NewGuid().ToString('n')
$stage = Join-Path $OutputRoot "build-$nonce"
$temp = Join-Path $cache "build-$nonce"
$portable = Join-Path $stage 'portable'
$installerName = "hlhaya-porta-$version-setup-x64.exe"
$setup = Join-Path $stage $installerName
$brand = Join-Path $repo 'apps\desktop\assets\brand\porta.ico'
$nsis = Join-Path $repo 'apps\desktop\packaging\windows.nsi'
function Remove-PrivateStage([string]$target, [string]$parent) {
  $full = [IO.Path]::GetFullPath($target)
  if ($full -ne [IO.Path]::Combine($parent, "build-$nonce")) { throw 'Unexpected staging path' }
  if (Test-Path -LiteralPath $full) { Remove-Item -LiteralPath $full -Recurse -Force }
}
try {
  [IO.Directory]::CreateDirectory($temp) | Out-Null
  [IO.Directory]::CreateDirectory($stage) | Out-Null
  [IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $CacheRoot $inputLock[0][0]), $portable)
  [IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $CacheRoot $inputLock[1][0]), $temp)
  [IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $CacheRoot $inputLock[3][0]), (Join-Path $portable 'resources\portable-git'))
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'ensure-portable-ffmpeg.ps1') -CacheRoot $CacheRoot -TargetDir (Join-Path $portable 'resources\portable-ffmpeg') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Bundled LGPL FFmpeg provisioning failed' }
  [IO.File]::Delete((Join-Path $portable 'resources\default_app.asar'))
  $exe = Join-Path $portable 'Porta.exe'
  [IO.File]::Move((Join-Path $portable 'electron.exe'), $exe)
  $resources = @('--set-icon',$brand,'--set-file-version',$winVersion,'--set-product-version',$winVersion,
    '--set-version-string','ProductName','hlhaya porta','--set-version-string','FileDescription','hlhaya porta',
    '--set-version-string','ProductVersion',$version,'--set-version-string','CompanyName','hlhaya_porta',
    '--set-version-string','OriginalFilename','Porta.exe','--set-version-string','InternalName','Porta',
    '--set-version-string','LegalCopyright','Copyright (c) 2026 hlhaya_porta. Electron copyright (c) GitHub Inc.')
  & (Join-Path $CacheRoot $inputLock[2][0]) $exe @resources
  if ($LASTEXITCODE -ne 0) { throw 'Executable resource editing failed' }
  $licenses = Join-Path $portable 'sources'
  [IO.Directory]::CreateDirectory($licenses) | Out-Null
  Copy-Item -LiteralPath (Join-Path $CacheRoot $inputLock[4][0]) -Destination $licenses
  Copy-Item -LiteralPath (Join-Path $CacheRoot $inputLock[6][0]) -Destination $licenses
  Copy-Item -LiteralPath (Join-Path $repo 'apps\desktop\packaging\source-notes.txt') -Destination $licenses
  Copy-Item -LiteralPath (Join-Path $temp 'nsis-3.13\COPYING') -Destination (Join-Path $licenses 'NSIS-LICENSE.txt')
  & node (Join-Path $PSScriptRoot 'release-layout.mjs') $BuildRoot $portable $temp
  if ($LASTEXITCODE -ne 0) { throw 'Physical package assembly failed' }
  & (Join-Path $temp 'nsis-3.13\makensis.exe') '/V2' "/DVERSION=$version" "/DWINVERSION=$winVersion" "/DSETUP=$setup" "/DPAYLOAD=$portable" "/DINCLUDES=$temp" "/DICON=$brand" $nsis
  if ($LASTEXITCODE -ne 0) { throw 'NSIS failed to generate the installer' }
  $icons = @(& (Join-Path $repo 'apps\desktop\test\release-icons.ps1') -Icon $brand -Executables @($exe,$setup))
  if ($icons.Count -ne 2 -or $icons -ne 7) { throw 'Installer or executable is missing a product icon size' }
  $hashes = @($installerName, 'portable\Porta.exe', 'portable\release-files.json') | ForEach-Object {
    ((Get-FileHash -LiteralPath (Join-Path $stage $_)).Hash.ToLowerInvariant() + '  ' + $_.Replace('\','/'))
  }
  [IO.File]::WriteAllLines((Join-Path $stage 'SHA256SUMS.txt'), [string[]]$hashes)
  [IO.Directory]::Move($stage, $output)
  Write-Output $output
} finally {
  Remove-PrivateStage $temp $cache
  Remove-PrivateStage $stage $OutputRoot
}
