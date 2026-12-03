# Only the test Electron process and its owned native dialog may receive window messages.
param([Parameter(Mandatory)][int]$OwnerPid, [Parameter(Mandatory)][long]$OwnerWindow,
      [Parameter(Mandatory)][ValidateSet('select','cancel')][string]$Action, [string]$Folder)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class PortaFixtureDialog {
  delegate bool Visitor(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visit, IntPtr data);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder cls, int count);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd,int id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd,uint msg,IntPtr w,IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr param,string text,uint flags,uint timeout,out IntPtr result);
  public static void SetFolder(IntPtr dialog,string path) {
    IntPtr field=GetDlgItem(dialog,0x480), result;
    var cls=new StringBuilder(100);
    GetClassName(field,cls,100);
    if(field==IntPtr.Zero || cls.ToString()!="Edit" || SendMessageTimeout(field,0x000C,IntPtr.Zero,path,2,2000,out result)==IntPtr.Zero || result==IntPtr.Zero) throw new Exception("Owned folder field was unavailable");
  }
  public static IntPtr Find(int process,IntPtr owner) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd,data)=>{
      int pid; GetWindowThreadProcessId(hwnd,out pid); if(pid!=process || !IsWindowVisible(hwnd))return true;
      var cls=new StringBuilder(100);GetClassName(hwnd,cls,100);
      if(cls.ToString()!="#32770" || GetDlgItem(hwnd,0x480)==IntPtr.Zero || GetDlgItem(hwnd,1)==IntPtr.Zero || GetDlgItem(hwnd,2)==IntPtr.Zero)return true;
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
$deadline = [DateTime]::UtcNow.AddSeconds(35)
do {
  $dialog = [PortaFixtureDialog]::Find($OwnerPid, [intptr]$OwnerWindow)
  if ($dialog -eq [intptr]::Zero) { Start-Sleep -Milliseconds 100 }
} while ($dialog -eq [intptr]::Zero -and [DateTime]::UtcNow -lt $deadline)
if ($dialog -eq [intptr]::Zero) { throw 'Owned Windows folder dialog not found' }
try {
if ($Action -eq 'cancel') {
  [PortaFixtureDialog]::Click($dialog,2)
} else {
  $target = (Resolve-Path -LiteralPath $Folder).Path
  [PortaFixtureDialog]::SetFolder($dialog,$target)
  [PortaFixtureDialog]::Click($dialog,1)
  # Shell navigation can take several seconds. Only confirm the same owned dialog.
  while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 1000
    if ([PortaFixtureDialog]::Find($OwnerPid,[intptr]$OwnerWindow) -ne $dialog) { break }
    [PortaFixtureDialog]::Click($dialog,1)
  }
}
while ([PortaFixtureDialog]::IsWindow($dialog) -and [PortaFixtureDialog]::IsWindowVisible($dialog) -and [DateTime]::UtcNow -lt $deadline) {
  Start-Sleep -Milliseconds 100
}
if ([PortaFixtureDialog]::IsWindowVisible($dialog)) { throw 'Owned folder dialog did not close' }
Write-Output ('Native picker '+$Action+' verified for PID '+$OwnerPid)

} finally { if ([PortaFixtureDialog]::Find($OwnerPid,[intptr]$OwnerWindow) -eq $dialog) { try { [PortaFixtureDialog]::Click($dialog,2) } catch { Write-Verbose $_ } } }
