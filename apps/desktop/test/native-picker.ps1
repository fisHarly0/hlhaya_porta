# Only the test Electron process and its owned native dialog may receive window messages.
param([Parameter(Mandatory)][int]$OwnerPid, [Parameter(Mandatory)][long]$OwnerWindow,
      [Parameter(Mandatory)][ValidateSet('select','cancel','save','cancel-save','open-exe','cancel-exe')][string]$Action, [string]$Folder)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class PortaFixtureDialog {
  delegate bool Visitor(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visit, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,Visitor visit,IntPtr data);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder cls, int count);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd,int id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd,uint msg,IntPtr w,IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr param,string text,uint flags,uint timeout,out IntPtr result);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
  static extern IntPtr ReadEdit(IntPtr hwnd,uint msg,IntPtr cap,StringBuilder text,uint flags,uint ms,out IntPtr result);
  static string TextOf(IntPtr edit) {
    var text=new StringBuilder(4096); IntPtr copied;
    return ReadEdit(edit,0x000D,(IntPtr)text.Capacity,text,2,1000,out copied)==IntPtr.Zero ? "" : text.ToString();
  }
  public static bool SetFile(IntPtr dialog,string file, bool executable) {
    bool verified=false;
    EnumChildWindows(dialog,(hwnd,unused)=>{
      var cls=new StringBuilder(64); GetClassName(hwnd,cls,cls.Capacity);
      if(!IsWindowVisible(hwnd) || cls.ToString()!="Edit")return true;
      string before=TextOf(hwnd);
      if(!System.Text.RegularExpressions.Regex.IsMatch(before,executable?@"^codex(?:\.exe)?$":@"^porta-diagnostics-\d{4}-\d\d-\d\dT[\d-]+Z(?:\.json)?$"))return true;
      IntPtr result;
      if(SendMessageTimeout(hwnd,0x000C,IntPtr.Zero,file,2,1000,out result)!=IntPtr.Zero)
        verified=TextOf(hwnd)==file;
      return !verified;
    },IntPtr.Zero);
    return verified;
  }
  public static void SetFolder(IntPtr dialog,string path) {
    IntPtr field=GetDlgItem(dialog,0x480), result;
    var cls=new StringBuilder(100);
    GetClassName(field,cls,100);
    if(field==IntPtr.Zero || cls.ToString()!="Edit" || SendMessageTimeout(field,0x000C,IntPtr.Zero,path,2,2000,out result)==IntPtr.Zero || result==IntPtr.Zero) throw new Exception("Owned folder field was unavailable");
  }
  public static IntPtr Find(int process,IntPtr owner,bool saving) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd,data)=>{
      int pid; GetWindowThreadProcessId(hwnd,out pid); if(pid!=process || !IsWindowVisible(hwnd))return true;
      var cls=new StringBuilder(100);GetClassName(hwnd,cls,100);
      if(cls.ToString()!="#32770" || (!saving && GetDlgItem(hwnd,0x480)==IntPtr.Zero) || GetDlgItem(hwnd,1)==IntPtr.Zero || GetDlgItem(hwnd,2)==IntPtr.Zero)return true;
      for(var p=GetWindow(hwnd,4);p!=IntPtr.Zero;p=GetWindow(p,4)){
        if(p==owner){found=hwnd;return false;}
      }
      return true;
    },IntPtr.Zero);
    return found;
  }
  public static void Click(IntPtr dialog,int id) {
    IntPtr button=GetDlgItem(dialog,id);
    if(button==IntPtr.Zero)throw new Exception("Native dialog button missing: "+id);
    if(!PostMessage(button,0x00F5,IntPtr.Zero,IntPtr.Zero))throw new Exception("Could not click dialog button");
  }
}
'@
$saving = $Action -in @('save','cancel-save','open-exe','cancel-exe')
if ($Action -eq 'open-exe') {
  $fixture = (Resolve-Path -LiteralPath $env:PORTA_FIXTURE_DIR).Path
  $file = (Resolve-Path -LiteralPath $Folder).Path
  if (-not $file.StartsWith($fixture+'\',[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetExtension($file) -ne '.exe') {throw 'Expected an executable in the test fixture'}
}
if ($Action -eq 'save') {
  $fixture = [IO.Path]::GetFullPath($env:PORTA_FIXTURE_DIR)
  $file = [IO.Path]::GetFullPath($Folder)
  if ([IO.Path]::GetDirectoryName($file) -ne $fixture -or $file -notlike '*.json' -or (Test-Path -LiteralPath $file)) { throw 'Expected a new JSON file directly inside the test fixture' }
}
$deadline = [DateTime]::UtcNow.AddSeconds(35)
do {
  $dialog = [PortaFixtureDialog]::Find($OwnerPid, [intptr]$OwnerWindow,$saving)
  if ($dialog -eq [intptr]::Zero) { Start-Sleep -Milliseconds 100 }
} while ($dialog -eq [intptr]::Zero -and [DateTime]::UtcNow -lt $deadline)
if ($dialog -eq [intptr]::Zero) { throw 'Owned Windows folder dialog not found' }
try {
if ($Action -in @('cancel','cancel-save','cancel-exe')) {
  [PortaFixtureDialog]::Click($dialog,2)
} else {
  if ($saving) {
    # Save dialogs populate the filename control asynchronously. Its initial
    # app-generated filename distinguishes it from the address and search edits.
    $filled = $false
    while ([DateTime]::UtcNow -lt $deadline -and [PortaFixtureDialog]::Find($OwnerPid,[intptr]$OwnerWindow,$true) -eq $dialog) {
      if ([PortaFixtureDialog]::SetFile($dialog,$file,($Action -eq 'open-exe'))) { $filled = $true; break }
      Start-Sleep -Milliseconds 100
    }
    if (-not $filled) { throw 'The owned save dialog did not expose its prefilled filename edit' }
  } else {
    $target = (Resolve-Path -LiteralPath $Folder).Path
    [PortaFixtureDialog]::SetFolder($dialog,$target)
  }
  [PortaFixtureDialog]::Click($dialog,1)
  # Shell navigation can take several seconds. Only confirm the same owned dialog.
  while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 1000
    if ([PortaFixtureDialog]::Find($OwnerPid,[intptr]$OwnerWindow,$saving) -ne $dialog) { break }
    [PortaFixtureDialog]::Click($dialog,1)
  }
}
while ([PortaFixtureDialog]::IsWindow($dialog) -and [PortaFixtureDialog]::IsWindowVisible($dialog) -and [DateTime]::UtcNow -lt $deadline) {
  Start-Sleep -Milliseconds 100
}
if ([PortaFixtureDialog]::IsWindowVisible($dialog)) { throw 'Owned folder dialog did not close' }
Write-Output ('Native picker '+$Action+' verified for PID '+$OwnerPid)

} finally { if ([PortaFixtureDialog]::Find($OwnerPid,[intptr]$OwnerWindow,$saving) -eq $dialog) { try { [PortaFixtureDialog]::Click($dialog,2) } catch { Write-Verbose $_ } } }
