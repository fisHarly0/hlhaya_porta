[CmdletBinding()]
param(
  [string]$CacheRoot,
  [string]$TargetDir,
  [switch]$Fetch
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (!$CacheRoot) {
  $CacheRoot = if ($env:HLHAYA_PORTA_CACHE_ROOT) { $env:HLHAYA_PORTA_CACHE_ROOT } else { Join-Path $repo '.cache' }
}
$CacheRoot = [IO.Path]::GetFullPath($CacheRoot)
if (!$TargetDir) {
  $TargetDir = Join-Path $CacheRoot 'release-tools\portable-ffmpeg'
}
$TargetDir = [IO.Path]::GetFullPath($TargetDir)

$ffmpegLock = @(
  @(
    'release-tools\ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip',
    '6A8AF335105D39A89A4314B03D913E5E2D37A54301BA3C88E9D4A02B04FDCED7',
    'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip'
  ),
  @(
    'release-tools\ffmpeg-source-b19b76de55.tar.gz',
    'B30715DE98B108997445A9B8E44C86150B5F41234B160BD529EA6CCEB9494845',
    'https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/b19b76de55'
  )
)

foreach ($entry in $ffmpegLock) {
  $file = Join-Path $CacheRoot $entry[0]
  if (!(Test-Path -LiteralPath $file)) {
    if (!$Fetch) { throw "Missing verified LGPL FFmpeg archive: $file. Pass -Fetch to populate cache." }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file)) | Out-Null
    $tmp = "$file.$([guid]::NewGuid().ToString('n')).tmp"
    try {
      & curl.exe --fail --location --silent --show-error --retry 2 --output $tmp $entry[2]
      if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $tmp).Hash -ne $entry[1]) {
        throw "SHA-256 verification failed for downloaded archive: $file"
      }
      [IO.File]::Move($tmp, $file)
    } finally {
      if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
    }
  }
  if ((Get-FileHash -LiteralPath $file).Hash -ne $entry[1]) {
    throw "Cached LGPL FFmpeg digest mismatch: $file"
  }
}

$ffmpegExe = Join-Path $TargetDir 'bin\ffmpeg.exe'
$ffprobeExe = Join-Path $TargetDir 'bin\ffprobe.exe'
if (!(Test-Path -LiteralPath $ffmpegExe) -or !(Test-Path -LiteralPath $ffprobeExe)) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zipPath = Join-Path $CacheRoot $ffmpegLock[0][0]
  $extractTmp = Join-Path ([IO.Path]::GetDirectoryName($TargetDir)) ("ffmpeg-extract-" + [guid]::NewGuid().ToString('n'))
  try {
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $extractTmp)
    $innerRoot = Get-ChildItem -LiteralPath $extractTmp -Directory | Select-Object -First 1
    if (!$innerRoot) { throw 'Unexpected FFmpeg archive structure' }
    [IO.Directory]::CreateDirectory((Join-Path $TargetDir 'bin')) | Out-Null
    Copy-Item -LiteralPath (Join-Path $innerRoot.FullName 'LICENSE.txt') -Destination (Join-Path $TargetDir 'LICENSE.txt') -Force
    Get-ChildItem -LiteralPath (Join-Path $innerRoot.FullName 'bin') -File | Where-Object {
      $_.Name -in @('ffmpeg.exe', 'ffprobe.exe') -or $_.Extension -ieq '.dll'
    } | ForEach-Object {
      Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $TargetDir "bin\$($_.Name)") -Force
    }
  } finally {
    if (Test-Path -LiteralPath $extractTmp) { Remove-Item -LiteralPath $extractTmp -Recurse -Force }
  }
}

$verOut = (& $ffmpegExe -version 2>&1) -join "`n"
if ($LASTEXITCODE -ne 0) { throw "Bundled ffmpeg.exe failed to execute: $ffmpegExe" }
if ($verOut -match '--enable-gpl\b|--enable-nonfree\b') {
  throw "License violation: bundled FFmpeg contains GPL or nonfree flags!"
}
Write-Output $TargetDir
