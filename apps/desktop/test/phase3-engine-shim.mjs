import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';

export async function fixtureEngine(dir, fixture) {
  const csc = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const exe = path.join(dir, 'fixture-engine.exe');
  const csharp = (s) => '@"' + s.replaceAll('"', '""') + '"';
  assert.ok((await fs.stat(fixture)).isFile());
  const source = path.join(dir, 'Fixture.cs');
  // 让正式磁盘配置只登记一个可执行文件；启动参数固定为 app-server 的公开调用形式。
  await fs.writeFile(
    source,
    [
      'using System; using System.Diagnostics; using System.IO; using System.Threading.Tasks;',
      'class Fixture { public static int Main(string[] args) {',
      'var expected=new string[]{"app-server","--listen","stdio://","--disable","hooks","--disable","plugins",',
      '"--disable","apps","--disable","multi_agent","-c","mcp_servers={}"};',
      'if(args.Length!=expected.Length)return 64;',
      'for(var i=0;i<args.Length;i++)if(!String.Equals(args[i],expected[i],StringComparison.Ordinal))return 64;',
      'File.AppendAllText(Path.Combine(Environment.CurrentDirectory, ".engine-shim-pids"),Process.GetCurrentProcess().Id+Environment.NewLine);',
      'var start = new ProcessStartInfo(' +
        csharp(process.execPath) +
        ',' +
        csharp('"' + fixture + '"') +
        ');',
      'start.UseShellExecute=false;start.CreateNoWindow=true;',
      'start.RedirectStandardInput=true;start.RedirectStandardOutput=true;start.RedirectStandardError=true;',
      'using(var child=Process.Start(start)){',
      'child.StandardInput.AutoFlush=true;',
      'child.OutputDataReceived+=(s,e)=>{if(e.Data!=null){Console.WriteLine(e.Data);Console.Out.Flush();}};',
      'child.ErrorDataReceived+=(s,e)=>{if(e.Data!=null)Console.Error.WriteLine(e.Data);};',
      'child.BeginOutputReadLine();child.BeginErrorReadLine();',
      'Task.Run(()=>{try{string line;while((line=Console.ReadLine())!=null)child.StandardInput.WriteLine(line);}',
      'catch(IOException){}finally{child.StandardInput.Close();}});',
      'child.WaitForExit();return child.ExitCode;} } }',
    ].join('\n'),
  );
  execFileSync(csc, ['/nologo', '/target:exe', '/out:' + exe, source], { windowsHide: true });
  return exe;
}
