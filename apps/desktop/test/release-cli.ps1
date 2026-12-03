param([Parameter(Mandatory)][string]$Directory, [Parameter(Mandatory)][string]$Profile)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath (Join-Path $Directory 'porta.cmd'))) { throw 'Installed CLI missing' }
$receipt = Get-Content -LiteralPath (Join-Path $Profile 'runtime.json') -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($receipt.bootToken) -or $receipt.bootToken.Length -lt 16) { throw 'Private profile handshake missing' }
$processes = @()
foreach ($action in '--help','status') {
  $opt = [Diagnostics.ProcessStartInfo]::new()
  $opt.FileName = [IO.Path]::Combine($env:SystemRoot,'System32','cmd.exe')
  $opt.Arguments = '/d /c .\porta.cmd ' + $action
  $opt.WorkingDirectory = $Directory
  $opt.UseShellExecute = $false
  $opt.CreateNoWindow = $true
  $opt.RedirectStandardOutput = $true
  $opt.RedirectStandardError = $true
  foreach ($name in @($opt.EnvironmentVariables.Keys)) {
    if ($name -match '^(?:HLHAYA_PORTA_|ELECTRON_|NODE_|PNPM_)') { $opt.EnvironmentVariables.Remove($name) }
  }
  $opt.EnvironmentVariables['HLHAYA_PORTA_PROFILE_DIR'] = $Profile
  $opt.EnvironmentVariables['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
  $proc = [Diagnostics.Process]::Start($opt)
  try {
    $out = $proc.StandardOutput.ReadToEndAsync()
    $err = $proc.StandardError.ReadToEndAsync()
    if (!$proc.WaitForExit(25000)) { throw 'Installed CLI did not exit' }
    $value = $out.GetAwaiter().GetResult()
    $errorText = $err.GetAwaiter().GetResult()
    if (($value+$errorText).Contains($receipt.bootToken) -or ($value+$errorText) -match 'X-Porta-Token|Authorization: Bearer|bootToken|porta-gw-[a-f0-9]+') {
      throw 'CLI exposed a protected handshake field'
    }
    if ($proc.ExitCode -ne 0) { throw "Packaged CLI failed: $action (exit $($proc.ExitCode))" }
    if ($action -eq '--help' -and $value -notmatch 'porta status') { throw 'Packaged CLI help unavailable' }
    if ($action -eq 'status' -and ($value | ConvertFrom-Json).state -ne 'idle') { throw 'Isolated profile did not return idle' }
    $processes += $proc.Id
  } finally {
    if (!$proc.HasExited) { $proc.Kill($true); [void]$proc.WaitForExit(5000) }
    $proc.Dispose()
  }
}
[pscustomobject]@{ commands=@('--help','status'); state='idle'; processIds=$processes; credentialEcho=$false }
