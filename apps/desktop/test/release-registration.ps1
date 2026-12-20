# 只观察本产品已登记的外壳路径和卸载项。不会枚举用户目录或读取配置内容。
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version)
$ErrorActionPreference = 'Stop'
if (-not ('PortaInstallKey' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PortaInstallKey {
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)]
  static extern int RegQueryInfoKey(IntPtr key, IntPtr cls, IntPtr clsLength, IntPtr reserved,
    IntPtr subkeys, IntPtr maxSubkey, IntPtr maxClass, IntPtr values, IntPtr maxName,
    IntPtr maxValue, IntPtr security, out long lastWrite);
  public static long LastWrite(IntPtr key) {
    long time;
    int result=RegQueryInfoKey(key,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,
      IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,out time);
    if(result!=0)throw new System.ComponentModel.Win32Exception(result);
    return time;
  }
}
'@
}
# Windows Known Folders 可以忽略进程级 APPDATA 重定向。只在验收提供的隔离身份内查路径。
$profileRoot = [IO.Path]::GetFullPath($env:USERPROFILE)
$systemUsers = [IO.Path]::Combine($env:SystemDrive, 'Users')
if (![IO.Path]::IsPathRooted($profileRoot) -or $profileRoot.StartsWith($systemUsers + '\', [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Expected an isolated verification user profile outside system Users'
}
$local = [IO.Path]::GetFullPath($env:LOCALAPPDATA)
$roaming = [IO.Path]::GetFullPath($env:APPDATA)
foreach ($dir in @($local,$roaming)) {
  if (!$dir.StartsWith(($profileRoot+'\'),[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Application data must be below the isolated verification profile'
  }
}
$programs = Join-Path $roaming 'Microsoft\Windows\Start Menu\Programs'
$paths = [ordered]@{
  startMenuShortcut = [IO.Path]::Combine($programs,"hlhaya porta $Version.lnk")
  defaultInstall = [IO.Path]::Combine($local,'Programs',"hlhaya-porta-$Version")
  defaultProfile = [IO.Path]::Combine($roaming,'hlhaya porta')
  productProfile = [IO.Path]::Combine($roaming,'hlhaya_porta')
  cliDefaultProfile = [IO.Path]::Combine($roaming,'hlhaya-porta')
  defaultLocalProfile = [IO.Path]::Combine($local,'hlhaya porta')
  productLocalProfile = [IO.Path]::Combine($local,'hlhaya_porta')
}
$result = [ordered]@{}
foreach ($item in $paths.GetEnumerator()) {
  $info = Get-Item -LiteralPath $item.Value -Force -ErrorAction SilentlyContinue
  $result[$item.Key] = if ($info) {
    [ordered]@{ exists=$true; attributes=[int]$info.Attributes; updated=$info.LastWriteTimeUtc.Ticks
                created=$info.CreationTimeUtc.Ticks }
  } else { @{exists=$false} }
}
$subkey = "Software\Microsoft\Windows\CurrentVersion\Uninstall\hlhaya-porta-$Version"
foreach ($view in 'Registry32','Registry64') {
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,$view)
  try {
    $key = $base.OpenSubKey($subkey,$false)
    try {
      $result[$view] = if ($key) {
        [PortaInstallKey]::LastWrite($key.Handle.DangerousGetHandle())
      } else { 'absent' }
    } finally { if ($key) { $key.Dispose() } }
  } finally { $base.Dispose() }
}
$result | ConvertTo-Json -Compress
