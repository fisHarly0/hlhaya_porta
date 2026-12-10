param([Parameter(Mandatory)][string]$Directory, [Parameter(Mandatory)][string]$Profile)
$ErrorActionPreference = 'Stop'
$expectedVersion = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\..\..\VERSION') -Raw).Trim()
if (!(Test-Path -LiteralPath (Join-Path $Directory 'porta.cmd'))) { throw 'Installed CLI missing' }
$receipt = Get-Content -LiteralPath (Join-Path $Profile 'runtime.json') -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($receipt.bootToken) -or $receipt.bootToken.Length -lt 16) { throw 'Private profile handshake missing' }
$processes = @()
foreach ($action in '--help','status','doctor','switch') {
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
    if ($action -eq 'doctor') {
      $doc = $value | ConvertFrom-Json
      if (!$doc.ok -or $doc.version -ne $expectedVersion) { throw 'Packaged CLI doctor returned unexpected status' }
    }
    if ($action -eq 'switch') {
      $sw = $value | ConvertFrom-Json
      if ($null -eq $sw.clients) { throw 'Packaged CLI switch returned unexpected state' }
    }
    $processes += $proc.Id
  } finally {
    if (!$proc.HasExited) { $proc.Kill($true); [void]$proc.WaitForExit(5000) }
    $proc.Dispose()
  }
}
$mcpOpt = [Diagnostics.ProcessStartInfo]::new()
$mcpOpt.FileName = [IO.Path]::Combine($env:SystemRoot,'System32','cmd.exe')
$mcpOpt.Arguments = '/d /c .\porta.cmd mcp-serve'
$mcpOpt.WorkingDirectory = $Directory
$mcpOpt.UseShellExecute = $false
$mcpOpt.CreateNoWindow = $true
$mcpOpt.RedirectStandardInput = $true
$mcpOpt.RedirectStandardOutput = $true
$mcpOpt.RedirectStandardError = $true
foreach ($name in @($mcpOpt.EnvironmentVariables.Keys)) {
  if ($name -match '^(?:HLHAYA_PORTA_|ELECTRON_|NODE_|PNPM_)') { $mcpOpt.EnvironmentVariables.Remove($name) }
}
$mcpOpt.EnvironmentVariables['HLHAYA_PORTA_PROFILE_DIR'] = $Profile
$mcpOpt.EnvironmentVariables['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
$mcpProc = [Diagnostics.Process]::Start($mcpOpt)
try {
  $initFrame = "{`"jsonrpc`":`"2.0`",`"id`":1,`"method`":`"initialize`",`"params`":{`"protocolVersion`":`"2024-11-05`",`"capabilities`":{},`"clientInfo`":{`"name`":`"release-verify`",`"version`":`"$expectedVersion`"}}}"
  $notifFrame = '{"jsonrpc":"2.0","method":"notifications/initialized"}'
  $listFrame = '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
  $mcpProc.StandardInput.WriteLine($initFrame)
  $mcpProc.StandardInput.WriteLine($notifFrame)
  $mcpProc.StandardInput.WriteLine($listFrame)
  $mcpProc.StandardInput.Flush()
  $mcpProc.StandardInput.Close()
  $mcpOut = $mcpProc.StandardOutput.ReadToEndAsync()
  $mcpErr = $mcpProc.StandardError.ReadToEndAsync()
  if (!$mcpProc.WaitForExit(25000)) { throw 'Packaged MCP stdio server did not exit on EOF' }
  $mcpVal = $mcpOut.GetAwaiter().GetResult()
  $mcpErrVal = $mcpErr.GetAwaiter().GetResult()
  if (($mcpVal+$mcpErrVal).Contains($receipt.bootToken) -or ($mcpVal+$mcpErrVal) -match 'X-Porta-Token|Authorization: Bearer|bootToken|porta-gw-[a-f0-9]+') {
    throw 'MCP stdio exposed a protected handshake field'
  }
  if ($mcpProc.ExitCode -ne 0) { throw "Packaged MCP stdio failed (exit $($mcpProc.ExitCode))" }
  $lines = @($mcpVal -split "\r?\n" | Where-Object { $_.Trim() })
  if ($lines.Count -lt 2) { throw 'Packaged MCP stdio returned incomplete frames' }
  $initRes = $lines[0] | ConvertFrom-Json
  $listRes = $lines[1] | ConvertFrom-Json
  if ($initRes.result.serverInfo.name -ne 'porta' -or $initRes.result.serverInfo.version -ne $expectedVersion) {
    throw 'Packaged MCP serverInfo mismatch'
  }
  if ($listRes.result.tools.Count -ne 3) { throw 'Packaged MCP unbound tool count mismatch' }
  $processes += $mcpProc.Id
} finally {
  if (!$mcpProc.HasExited) { $mcpProc.Kill($true); [void]$mcpProc.WaitForExit(5000) }
  $mcpProc.Dispose()
}
[pscustomobject]@{ commands=@('--help','status','doctor','switch','mcp-serve'); state='idle'; mcpTools=3; processIds=$processes; credentialEcho=$false }
