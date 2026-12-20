# Run against one installed executable and a fresh profile on the interactive Windows desktop.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Executable, [Parameter(Mandatory)][string]$ProfileDir,
      [Parameter(Mandatory)][string]$Report, [switch]$InspectPorts)
$ErrorActionPreference = 'Stop'
$systemUsers = [IO.Path]::Combine($env:SystemDrive, 'Users')
foreach ($key in 'HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CODEX_HOME','XDG_CONFIG_HOME') {
  $v = [Environment]::GetEnvironmentVariable($key,'Process')
  if (!$v -or ![IO.Path]::IsPathRooted($v) -or ([IO.Path]::GetFullPath($v)).StartsWith($systemUsers + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Missing isolated test identity outside system Users: $key"
  }
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class PortaReleaseUI {
  delegate bool Visit(IntPtr h, IntPtr unused);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr unused);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct IconId {
    public uint size;
    public IntPtr window;
    public uint id;
    public Guid guid;
  }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
  [DllImport("shell32.dll")] static extern int Shell_NotifyIconGetRect(ref IconId icon, out Rect r);
  public static bool HasShellTray() { return FindWindow("Shell_TrayWnd", null) != IntPtr.Zero; }
  public static IntPtr[] Windows(int owner, string cls, bool visible) {
    var list = new List<IntPtr>();
    EnumWindows((h,_) => {
      int pid; GetWindowThreadProcessId(h, out pid);
      if (pid != owner || (visible && !IsWindowVisible(h))) return true;
      var s = new StringBuilder(128); GetClassName(h, s, 128);
      if (cls == "" || s.ToString() == cls) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list.ToArray();
  }
  public static void HideThroughClose(int owner, IntPtr h) {
    int pid; GetWindowThreadProcessId(h, out pid);
    if (pid != owner || !PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero)) throw new Exception("Window changed ownership");
  }
  public static bool OpenTrayMenu(int owner) {
    foreach (var h in Windows(owner,"Electron_NotifyIconHostWindow",false)) {
      // Electron 45 starts its counter at 1 with a base of 2. Confirm shell registration
      // before delivering the standard right-click notification to this process only.
      var id = new IconId { size=(uint)Marshal.SizeOf(typeof(IconId)), window=h, id=3 };
      Rect r;
      if (Shell_NotifyIconGetRect(ref id, out r) >= 0 && PostMessage(h,0x8001,(IntPtr)id.id,(IntPtr)0x204)) return true;
    }
    return false;
  }
}
'@
function Find-Accessible([intptr]$hwnd, [string]$contains, [switch]$Invokable) {
  try {
    $element = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
    $nodes = $element.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
    foreach ($node in $nodes) {
      if (([string]$node.Current.Name).IndexOf($contains,[StringComparison]::Ordinal) -lt 0) { continue }
      if (!$Invokable) { return $node }
      $invoke = $null
      if ($node.Current.IsEnabled -and $node.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) { return $invoke }
    }
  } catch [Windows.Automation.ElementNotAvailableException] {}
}
$exe = (Resolve-Path -LiteralPath $Executable).Path
if (Test-Path -LiteralPath $ProfileDir) { throw 'Benchmark requires a previously absent profile' }
[IO.Directory]::CreateDirectory($ProfileDir) | Out-Null
$opt = [Diagnostics.ProcessStartInfo]::new()
$opt.FileName = $exe
$opt.WorkingDirectory = Split-Path -Parent $exe
$opt.UseShellExecute = $false
foreach ($key in @($opt.EnvironmentVariables.Keys)) {
  if ($key -match '^(?:HLHAYA_PORTA_|ELECTRON_|NODE_|PNPM_)') { $opt.EnvironmentVariables.Remove($key) }
}
$opt.EnvironmentVariables['HLHAYA_PORTA_PROFILE_DIR'] = $ProfileDir
$cliHome = Join-Path $ProfileDir 'cli-home'
[IO.Directory]::CreateDirectory($cliHome) | Out-Null
$opt.EnvironmentVariables['HLHAYA_PORTA_CLI_HOME'] = $cliHome
$opt.EnvironmentVariables['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
$started = [DateTime]::Now
$clock = [Diagnostics.Stopwatch]::StartNew()
$app = [Diagnostics.Process]::Start($opt)
$tracked = @{}
function Get-OwnedProcesses {
  $rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath,CreationDate,WorkingSetSize)
  $owned = [Collections.Generic.HashSet[int]]::new()
  foreach ($row in $rows) {
    if ($row.CreationDate -ge $started.AddSeconds(-1) -and ($row.ExecutablePath -eq $exe -or
        $tracked[[int]$row.ProcessId] -eq $row.CreationDate)) { [void]$owned.Add([int]$row.ProcessId) }
  }
  do {
    $n = $owned.Count
    foreach ($row in $rows) {
      if ($row.CreationDate -ge $started.AddSeconds(-1) -and $owned.Contains([int]$row.ParentProcessId)) { [void]$owned.Add([int]$row.ProcessId) }
    }
  } while ($n -lt $owned.Count)
  foreach ($row in $rows) {
    if ($owned.Contains([int]$row.ProcessId)) { $tracked[[int]$row.ProcessId] = $row.CreationDate; $row }
  }
}
try {
  $workWindow = [intptr]::Zero
  $nav = $null
  while (!$nav -and $clock.Elapsed.TotalSeconds -lt 55) {
    if ($app.HasExited) { throw "Installed application exited before showing a workbench ($($app.ExitCode))" }
    foreach ($hwnd in [PortaReleaseUI]::Windows($app.Id, 'Chrome_WidgetWin_1', $true)) {
      $nav = Find-Accessible $hwnd '中转路由' -Invokable
      if ($nav) { $workWindow = $hwnd; break }
    }
    if (!$nav) { Start-Sleep -Milliseconds 120 }
  }
  if (!$nav) { throw 'Formal workbench route button unavailable' }
  $nav.Invoke()
  while (!(Find-Accessible $workWindow '中转渠道凭据')) {
    if ($clock.Elapsed.TotalSeconds -gt 60) { throw 'Navigation did not update the visible workbench' }
    Start-Sleep -Milliseconds 100
  }
  $interactiveMs = $clock.ElapsedMilliseconds
  if (!(Test-Path -LiteralPath (Join-Path $ProfileDir 'core.sqlite'))) { throw 'Core did not initialize the isolated product profile' }
  $cli = & (Join-Path $PSScriptRoot 'release-cli.ps1') -Directory (Split-Path -Parent $exe) -Profile $ProfileDir
  [PortaReleaseUI]::HideThroughClose($app.Id, $workWindow)
  $until = [DateTime]::UtcNow.AddSeconds(10)
  while ([PortaReleaseUI]::IsWindowVisible($workWindow)) {
    if ([DateTime]::UtcNow -gt $until) { throw 'Closing the main window did not move the application to the tray' }
    Start-Sleep -Milliseconds 100
  }
  $samples = @(1..5 | ForEach-Object {
    Start-Sleep -Milliseconds 1000
    $members = @(Get-OwnedProcesses)
    if ($members.Count -lt 2 -or $app.HasExited) { throw 'Product process tree disappeared before tray sampling' }
    [long](($members | Measure-Object -Property WorkingSetSize -Sum).Sum)
  })
  $ports = if ($InspectPorts) {
    & (Join-Path $PSScriptRoot 'release-ports.ps1') -Profile $ProfileDir -CliHome $cliHome
  }
  $shellTray = [PortaReleaseUI]::HasShellTray()
  $exitMethod = 'tray-menu'
  if ($shellTray) {
    if (![PortaReleaseUI]::OpenTrayMenu($app.Id)) { throw 'No shell-registered tray icon for the installed process' }
    $exitItem = $null
    $until = [DateTime]::UtcNow.AddSeconds(15)
    do {
      foreach ($hwnd in [PortaReleaseUI]::Windows($app.Id, '', $true)) {
        $exitItem = Find-Accessible $hwnd '退出' -Invokable
        if ($exitItem) { break }
      }
      if (!$exitItem) { Start-Sleep -Milliseconds 100 }
    } while (!$exitItem -and [DateTime]::UtcNow -lt $until)
    if (!$exitItem) { throw 'Installed tray menu has no actionable exit item' }
    $exitItem.Invoke()
  } else {
    $exitMethod = 'second-instance-quit'
    if (@([PortaReleaseUI]::Windows($app.Id, 'Electron_NotifyIconHostWindow', $false)).Count -lt 1) {
      throw 'Tray notify-icon host window was not initialized'
    }
    $quitOpt = [Diagnostics.ProcessStartInfo]::new()
    $quitOpt.FileName = $exe
    $quitOpt.Arguments = '--quit'
    $quitOpt.WorkingDirectory = Split-Path -Parent $exe
    $quitOpt.UseShellExecute = $false
    foreach ($key in @($quitOpt.EnvironmentVariables.Keys)) {
      if ($key -match '^(?:HLHAYA_PORTA_|ELECTRON_|NODE_|PNPM_)') { $quitOpt.EnvironmentVariables.Remove($key) }
    }
    $quitOpt.EnvironmentVariables['HLHAYA_PORTA_PROFILE_DIR'] = $ProfileDir
    $quitOpt.EnvironmentVariables['HLHAYA_PORTA_CLI_HOME'] = $cliHome
    $quitOpt.EnvironmentVariables['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
    $quitProc = [Diagnostics.Process]::Start($quitOpt)
    try {
      if (!$quitProc.WaitForExit(15000) -or $quitProc.ExitCode -ne 0) { throw 'Second-instance --quit launcher failed' }
      $tracked[[int]$quitProc.Id] = (Get-Date)
    } finally {
      if (!$quitProc.HasExited) { $quitProc.Kill($true); [void]$quitProc.WaitForExit(5000) }
      $quitProc.Dispose()
    }
  }
  if (!$app.WaitForExit(15000) -or $app.ExitCode -ne 0) { throw 'Tray exit did not finish cleanly' }
  $until = [DateTime]::UtcNow.AddSeconds(10)
  do { $remaining = @(Get-OwnedProcesses); if ($remaining) { Start-Sleep -Milliseconds 200 } } while ($remaining -and [DateTime]::UtcNow -lt $until)
  if ($remaining) { throw "Owned processes remain: $($remaining.ProcessId -join ',')" }
  [ordered]@{ os = [Environment]::OSVersion.VersionString; startedUtc = $started.ToUniversalTime().ToString('o')
    processId = $app.Id; interactiveMs = $interactiveMs; route = '中转路由'; trayWorkingSetBytes = $samples
    medianTrayMiB = [math]::Round((($samples | Sort-Object)[2] / 1MB),1)
    shellTrayPresent = $shellTray; exitMethod = $exitMethod
    processIds = @($tracked.Keys | Sort-Object); remaining = $remaining.Count; exitCode = $app.ExitCode
    executableSha256 = (Get-FileHash -LiteralPath $exe).Hash; cli = $cli; portScope = $ports
  } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $Report -Encoding UTF8
} finally {
  if (!$app.HasExited) {
    $app.Kill($true)
    [void]$app.WaitForExit(8000)
  }
  $app.Dispose()
}
