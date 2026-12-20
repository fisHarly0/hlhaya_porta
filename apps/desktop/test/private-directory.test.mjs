import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createPrivateTestDirectory,
  verifyPrivateTestDirectory,
} from '../../../scripts/test-private-directory.mjs';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const windows = process.platform === 'win32';
function inspect(directory, command) {
  const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const result = spawnSync(
    ps,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; " +
        command,
    ],
    {
      windowsHide: true,
      encoding: 'utf8',
      env: {
        ...process.env,
        PSModulePath: path.join(path.dirname(ps), 'Modules'),
        PORTA_TEST_ACL_PATH: directory,
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function sharedAcl(dir) {
  return windows ? inspect(dir, '(Get-Acl -LiteralPath $env:PORTA_TEST_ACL_PATH).Sddl') : lstatSync(dir).mode;
}

test('test directories protect inherited files, reject a relaxed ACL, and preserve the shared parent', () => {
  const base = resolveTestRoot("tests");
  mkdirSync(base, { recursive: true });
  const parent = mkdtempSync(path.join(base, 'test-acl-'));
  try {
    const before = sharedAcl(parent);
    const root = createPrivateTestDirectory(parent, 'run-');
    verifyPrivateTestDirectory(root);
    const child = path.join(root, 'nested');
    mkdirSync(child);
    writeFileSync(path.join(child, 'sample'), 'public sample');
    if (windows) {
      const observed = inspect(
        child,
        [
          '$paths=@($env:PORTA_TEST_ACL_PATH, (Join-Path $env:PORTA_TEST_ACL_PATH sample))',
          'foreach ($p in $paths) {',
          '$acl=Get-Acl -LiteralPath $p',
          '$r=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))',
          "if($r.Count -ne 1 -or $r[0].IdentityReference -ne $sid -or !$r[0].IsInherited -or $r[0].FileSystemRights -ne 'FullControl' -or $r[0].AccessControlType -ne 'Allow'){throw 'inheritance'}",
          '}',
          "'inherited-file-and-dir'",
        ].join('\n'),
      );
      assert.equal(observed, 'inherited-file-and-dir');
      // Introduce a read grant on this disposable empty directory only.
      const relaxed = createPrivateTestDirectory(root, 'empty-');
      inspect(
        relaxed,
        [
          "$acl=[IO.Directory]::GetAccessControl($env:PORTA_TEST_ACL_PATH,'Access')",
          "$world=[Security.Principal.SecurityIdentifier]::new('S-1-1-0')",
          "$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($world,'Read','Allow'))",
          '[IO.Directory]::SetAccessControl($env:PORTA_TEST_ACL_PATH,$acl)',
        ].join('\n'),
      );
      assert.throws(() => verifyPrivateTestDirectory(relaxed), /TEST_ROOT_NOT_PRIVATE/);
    } else {
      chmodSync(child, 0o755);
      assert.throws(() => verifyPrivateTestDirectory(child), /TEST_ROOT_NOT_PRIVATE/);
    }
    assert.equal(sharedAcl(parent), before);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test(
  'direct Windows fixture has a verified private root before its first config write',
  { skip: !windows },
  async (t) => {
    const { dir, config } = await phase3WindowFixture(t, 'private-root');
    verifyPrivateTestDirectory(dir);
    await config({});
    const observed = inspect(
      path.join(dir, 'config.json'),
      '$r=@((Get-Acl -LiteralPath $env:PORTA_TEST_ACL_PATH).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])); ' +
        "if ($r.Count -ne 1 -or !$r[0].IsInherited -or $r[0].IdentityReference -ne $sid) {throw 'config inheritance'}; 'private-config'",
    );
    assert.equal(observed, 'private-config');
  },
);
