[CmdletBinding()]
param([string]$CacheRoot)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (!$CacheRoot) {
  $CacheRoot = if ($env:HLHAYA_PORTA_CACHE_ROOT) { $env:HLHAYA_PORTA_CACHE_ROOT } else { Join-Path $repo '.cache' }
}
$CacheRoot=[IO.Path]::GetFullPath($CacheRoot)
function Get-RuntimeDigest([string]$FilePath) {
  $algorithm=[Security.Cryptography.SHA256]::Create()
  $stream=[IO.File]::OpenRead($FilePath)
  try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
  finally { $stream.Dispose(); $algorithm.Dispose() }
}
$version='45.6.0'
$digest='DB3D574A51CCEDC5B113002B364A9F5D89DEF2764DC42F9C3BBCF4FB49759CE9'
$dir=Join-Path $CacheRoot "electron-$version"
[IO.Directory]::CreateDirectory($dir) | Out-Null
$zip=Join-Path $dir "electron-v$version-win32-x64.zip"
if (!(Test-Path -LiteralPath $zip)) {
  $tmp=$zip+'.'+[guid]::NewGuid().ToString('n')+'.partial'
  try {
    & curl.exe --fail --location --silent --show-error --retry 2 --output $tmp "https://github.com/electron/electron/releases/download/v$version/electron-v$version-win32-x64.zip"
    if($LASTEXITCODE -ne 0 -or (Get-RuntimeDigest $tmp) -ne $digest){throw 'Electron download or digest check failed'}
    [IO.File]::Move($tmp,$zip)
  } finally {if(Test-Path -LiteralPath $tmp){[IO.File]::Delete($tmp)}}
}
if((Get-RuntimeDigest $zip) -ne $digest){throw 'Electron cache digest mismatch'}
$runtime=Join-Path $dir 'runtime'
if (!(Test-Path -LiteralPath $runtime)) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $stage=Join-Path $dir ('extract-'+[guid]::NewGuid().ToString('n'))
  [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
  [IO.Directory]::Move($stage,$runtime)
}
Write-Output (Join-Path $runtime 'electron.exe')
