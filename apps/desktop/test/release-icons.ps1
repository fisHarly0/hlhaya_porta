[CmdletBinding()]
param([Parameter(Mandatory)][string]$Icon, [Parameter(Mandatory)][string[]]$Executables)
$ErrorActionPreference = 'Stop'
if (!('PortaReleaseIcons' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
public static class PortaReleaseIcons {
  delegate bool EnumName(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr LoadLibraryEx(string p,IntPtr file,uint flags);
  [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr m);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern bool EnumResourceNames(IntPtr m,IntPtr t,EnumName cb,IntPtr arg);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindResource(IntPtr m,IntPtr n,IntPtr t);
  [DllImport("kernel32.dll")] static extern uint SizeofResource(IntPtr m,IntPtr r);
  [DllImport("kernel32.dll")] static extern IntPtr LoadResource(IntPtr m,IntPtr r);
  [DllImport("kernel32.dll")] static extern IntPtr LockResource(IntPtr r);
  static byte[] Resource(IntPtr m,IntPtr n,int t) {
    var r=FindResource(m,n,(IntPtr)t);
    if(r==IntPtr.Zero)throw new InvalidDataException("Missing icon image");
    var data=new byte[SizeofResource(m,r)];
    Marshal.Copy(LockResource(LoadResource(m,r)),data,0,data.Length);
    return data;
  }
  static string Hash(byte[] data,int offset,int size) {
    using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(data,offset,size));
  }
  public static int Check(string ico,string exe) {
    var data=File.ReadAllBytes(ico);
    int count=BitConverter.ToUInt16(data,4);
    var expected=new HashSet<string>();
    var widths=new HashSet<int>();
    for(int i=0;i<count;i++){
      int pos=6+16*i, size=BitConverter.ToInt32(data,pos+8), offset=BitConverter.ToInt32(data,pos+12);
      expected.Add(Hash(data,offset,size));
      widths.Add(data[pos]==0?256:data[pos]);
    }
    if(!widths.SetEquals(new int[]{16,24,32,48,64,128,256}))throw new InvalidDataException("Missing product ICO size");
    var m=LoadLibraryEx(exe,IntPtr.Zero,0x22); // resource-only mapping, never runs executable code
    if(m==IntPtr.Zero)throw new IOException("Cannot open executable resources");
    try{
      var groups=new List<IntPtr>();
      EnumResourceNames(m,(IntPtr)14,(module,type,name,arg)=>{groups.Add(name);return true;},IntPtr.Zero);
      foreach(var name in groups){
        var group=Resource(m,name,14);
        var images=new HashSet<string>();
        for(int i=0;i<BitConverter.ToUInt16(group,4);i++){
          var id=BitConverter.ToUInt16(group,6+14*i+12);
          var image=Resource(m,(IntPtr)id,3);
          images.Add(Hash(image,0,image.Length));
        }
        if(expected.SetEquals(images))return widths.Count;
      }
      throw new InvalidDataException("Product icon images do not match the PE resources of "+Path.GetFileName(exe));
    }finally{FreeLibrary(m);}
  }
}
'@
}
foreach ($exe in $Executables) { [PortaReleaseIcons]::Check($Icon,$exe) }
