import path from 'node:path';
// 正式 Electron 自带 MinGit。位置随已启动的 EXE 推导，不接受渲染页指定可执行文件。
export const gitProgram =
  process.platform !== 'win32'
    ? '/usr/bin/git'
    : process.versions.electron && process.env.HLHAYA_PORTA_PACKAGED_GIT === '1'
      ? path.join(path.dirname(process.execPath), 'resources', 'portable-git', 'cmd', 'git.exe')
      : path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'cmd', 'git.exe');
