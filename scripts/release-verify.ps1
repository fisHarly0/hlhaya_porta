#requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$ReleaseDir,
      [string]$EvidenceRoot = 'F:\dev\cache\hlhaya_porta\release-benchmarks',
      [ValidateRange(1,5)][int]$Samples = 3,
      [switch]$InstallOnly)
$ErrorActionPreference = 'Stop'
$ReleaseDir = (Resolve-Path -LiteralPath $ReleaseDir).Path
$EvidenceRoot = [IO.Path]::GetFullPath($EvidenceRoot)
if ([IO.Path]::GetPathRoot($EvidenceRoot) -ne 'F:\') { throw 'Release verification requires an isolated F: evidence root' }
$nonce = [guid]::NewGuid().ToString('n')
$work = Join-Path $EvidenceRoot "files-$nonce"
$evidence = Join-Path $EvidenceRoot "report-$nonce"
[IO.Directory]::CreateDirectory($work) | Out-Null
[IO.Directory]::CreateDirectory($evidence) | Out-Null
$dest = Join-Path $work 'installed porta'
$isolatedTemp = Join-Path $work 'installer-temp'
[IO.Directory]::CreateDirectory($isolatedTemp) | Out-Null
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
$env:TEMP = $isolatedTemp
$env:TMP = $isolatedTemp
$previousIdentity = @{}
$identity = Join-Path $work 'identity'
foreach ($key in 'HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CODEX_HOME','XDG_CONFIG_HOME') {
  $previousIdentity[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
  $suffix = switch ($key) {
    'HOME' { 'home' } 'USERPROFILE' { 'home' } 'APPDATA' { 'home\AppData\Roaming' }
    'LOCALAPPDATA' { 'home\AppData\Local' } 'CODEX_HOME' { 'home\.codex' } 'XDG_CONFIG_HOME' { 'home\.config' }
  }
  $private = Join-Path $identity $suffix
  [IO.Directory]::CreateDirectory($private) | Out-Null
  [Environment]::SetEnvironmentVariable($key,$private,'Process')
}
$portable = Join-Path $ReleaseDir 'portable'
$manifestFile = Join-Path $portable 'release-files.json'
$manifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
if ($manifest.version -ne '2.0.0') { throw 'The 024 acceptance gate requires the 2.0.0 package' }
$setup = Join-Path $ReleaseDir "hlhaya-porta-$($manifest.version)-setup-x64.exe"
$shellSnapshot = Join-Path $PSScriptRoot '..\apps\desktop\test\release-registration.ps1'
$registrationBefore = & $shellSnapshot -Version $manifest.version
function Invoke-Installer([string]$file, [string]$arguments, [int]$expected = 0) {
  $p = Start-Process -FilePath $file -ArgumentList $arguments -WindowStyle Hidden -PassThru -Wait
  if ($p.ExitCode -ne $expected) { throw "Installer expected $expected, returned $($p.ExitCode)" }
}
function Test-Layout([string]$root) {
  $root = (Resolve-Path -LiteralPath $root).Path
  $expected = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($f in $manifest.files) {
    $p = [IO.Path]::GetFullPath((Join-Path $root $f.path))
    if (!$p.StartsWith(($root+'\'),[StringComparison]::OrdinalIgnoreCase) -or !$expected.Add($p)) { throw 'Invalid release inventory' }
    $item = Get-Item -LiteralPath $p
    if ($item.Length -ne $f.bytes -or (Get-FileHash -LiteralPath $p).Hash -ne $f.sha256) { throw "Checksum mismatch: $($f.path)" }
  }
  [void]$expected.Add((Join-Path $root 'release-files.json'))
  if ($root -ne $portable) {
    [void]$expected.Add((Join-Path $root 'Uninstall.exe'))
    [void]$expected.Add((Join-Path $root 'porta-install.ini'))
  }
  $todo = [Collections.Generic.Stack[string]]::new()
  $todo.Push($root)
  while ($todo.Count) {
    foreach ($entry in Get-ChildItem -LiteralPath ($todo.Pop()) -Force) {
      if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint -or $entry.LinkType -eq 'HardLink') { throw "Release contains link: $($entry.Name)" }
      if ($entry.PSIsContainer) { $todo.Push($entry.FullName) }
      elseif (!$expected.Remove($entry.FullName)) { throw "Unexpected release file: $($entry.FullName)" }
    }
  }
  if ($expected.Count) { throw 'Release inventory is incomplete' }
}
try {
  foreach ($line in Get-Content -LiteralPath (Join-Path $ReleaseDir 'SHA256SUMS.txt')) {
    if ($line -notmatch '^([0-9a-f]{64})  ([a-zA-Z0-9./_-]+)$') { throw 'Malformed release checksum entry' }
    $expectedHash = $Matches[1]
    $file = [IO.Path]::GetFullPath((Join-Path $ReleaseDir $Matches[2]))
    if (!$file.StartsWith(($ReleaseDir+'\'),[StringComparison]::OrdinalIgnoreCase) -or (Get-FileHash -LiteralPath $file).Hash -ne $expectedHash) { throw 'Top-level checksum mismatch' }
  }
  Test-Layout $portable
  $foreign = Join-Path $work 'occupied'
  [IO.Directory]::CreateDirectory($foreign) | Out-Null
  [IO.File]::WriteAllText((Join-Path $foreign 'keep.txt'),'user-file')
  Invoke-Installer $setup "/S /D=$foreign" 3
  $link = Join-Path $work 'redirect'
  New-Item -ItemType Junction -Path $link -Target $foreign | Out-Null
  try { Invoke-Installer $setup "/S /D=$link\app" 4 }
  finally { [IO.Directory]::Delete($link) }
  if (([IO.File]::ReadAllText((Join-Path $foreign 'keep.txt'))) -ne 'user-file' -or (Test-Path -LiteralPath (Join-Path $foreign 'app\Porta.exe'))) { throw 'Existing files changed during negative tests' }
  Invoke-Installer $setup "/S /D=$dest"
  Test-Layout $dest
  if ((& $shellSnapshot -Version $manifest.version) -cne $registrationBefore) { throw 'Custom install modified default installation, Start menu or HKCU registration' }
  $brand = Join-Path $PSScriptRoot '..\apps\desktop\assets\brand\porta.ico'
  $icons = @(& (Join-Path $PSScriptRoot '..\apps\desktop\test\release-icons.ps1') -Icon $brand -Executables @((Join-Path $dest 'Porta.exe'), $setup))
  if ($icons.Count -ne 2 -or $icons -ne 7) { throw 'Product icon verification failed' }
  Invoke-Installer $setup "/S /D=$dest" 3
  $git = Join-Path $dest 'resources\portable-git\cmd\git.exe'
  $gitVersion = & $git --version
  if ($LASTEXITCODE -ne 0 -or $gitVersion -notmatch '^git version ') { throw 'Bundled Git failed to run' }
  $emptyRepo = Join-Path $work 'offline repo'
  & $git init -q $emptyRepo
  if ($LASTEXITCODE -ne 0) { throw 'Bundled Git failed to initialize an offline repository' }
  $status = & $git -C $emptyRepo status --porcelain
  if ($LASTEXITCODE -ne 0 -or $status) { throw 'Bundled Git did not return the clean state' }
  $runs = @()
  if (!$InstallOnly) {
    $main = Join-Path $dest 'resources\app\node_modules\@hlhaya-porta\desktop\dist\main.js'
    if (!(Select-String -LiteralPath $main -SimpleMatch 'HLHAYA_PORTA_PROFILE_DIR' -Quiet)) { throw 'Application lacks explicit user-data isolation' }
    foreach ($i in 1..$Samples) {
      $record = Join-Path $evidence "cold-$i.json"
      $profile = Join-Path $work "profile-$i"
      & (Join-Path $PSScriptRoot '..\apps\desktop\test\release-window.ps1') -Executable (Join-Path $dest 'Porta.exe') -ProfileDir $profile -Report $record -InspectPorts:($i -eq 1)
      $runs += Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
    }
  }
  $userFile = Join-Path $dest 'user-created.txt'
  [IO.File]::WriteAllText($userFile,'retained')
  $un = Join-Path $work 'verified-uninstaller.exe'
  Copy-Item -LiteralPath (Join-Path $dest 'Uninstall.exe') -Destination $un
  Invoke-Installer $un "/S _?=$dest"
  if ((& $shellSnapshot -Version $manifest.version) -cne $registrationBefore) { throw 'Custom uninstall modified default installation, Start menu or HKCU registration' }
  if (([IO.File]::ReadAllText($userFile)) -ne 'retained' -or (Test-Path -LiteralPath (Join-Path $dest 'Porta.exe'))) { throw 'Uninstall failed to preserve unowned files or remove the application' }
  foreach ($i in 1..$runs.Count) {
    if ($runs.Count -and !(Test-Path -LiteralPath (Join-Path $work "profile-$i\core.sqlite"))) { throw 'Uninstall removed product data' }
  }
  $signatures = [ordered]@{}
  foreach ($file in @($setup,(Join-Path $portable 'Porta.exe'))) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    $signatures[[IO.Path]::GetFileName($file)] = $signature.Status.ToString()
    if ($signature.Status -notin 'NotSigned','Valid') { throw "Unexpected Authenticode state: $($signature.Status)" }
  }
  $portableBytes = (Get-Item -LiteralPath $manifestFile).Length + ($manifest.files | Measure-Object -Property bytes -Sum).Sum
  $result = [ordered]@{ version=$manifest.version; installer=(Split-Path -Leaf $setup); installerSha256=(Get-FileHash -LiteralPath $setup).Hash
    portableBytes=$portableBytes; manifestSha256=(Get-FileHash -LiteralPath $manifestFile).Hash; authenticode=$signatures
    payloadFiles=$manifest.files.Count; packageLinks=0; verifiedPeIconSizes=$icons; bundledGit=$gitVersion; occupiedRejected=$true; reparseRejected=$true
    existingInstallRejected=$true; unownedFilePreserved=$true; isolatedShellPathsUntouched=$true; productUninstallRegistrationUntouched=$true
    installerBytes=(Get-Item -LiteralPath $setup).Length; coldRuns=$runs }
  $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidence 'verification.json') -Encoding UTF8
  Write-Output (Join-Path $evidence 'verification.json')
} finally {
  foreach ($key in $previousIdentity.Keys) { [Environment]::SetEnvironmentVariable($key,$previousIdentity[$key],'Process') }
  $env:TEMP = $oldTemp
  $env:TMP = $oldTmp
  $resolved = [IO.Path]::GetFullPath($work)
  if ($resolved -ne [IO.Path]::Combine($EvidenceRoot,"files-$nonce")) { throw 'Unexpected test directory' }
  if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
