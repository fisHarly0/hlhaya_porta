[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Directory,
  [ValidateSet('Create', 'Verify')][string]$Action = 'Create'
)
$ErrorActionPreference = 'Stop'
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
$rights = [Security.AccessControl.FileSystemRights]::FullControl
$allow = [Security.AccessControl.AccessControlType]::Allow
$propagate = [Security.AccessControl.PropagationFlags]::None
$entry = [IO.DirectoryInfo]::new($Directory)

if ($Action -eq 'Create') {
  if ($entry.Exists -or [IO.File]::Exists($Directory)) { throw 'Test directory already exists' }
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($currentSid)
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($currentSid, $rights, $inherit, $propagate, $allow))
  # Supply the descriptor at creation, before config files or credentials can be written.
  $entry.Create($acl)
}

$entry.Refresh()
if (!$entry.Exists -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'TEST_ROOT_NOT_PRIVATE' }
$actual = $entry.GetAccessControl()
$rules = @($actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
if (!$actual.AreAccessRulesProtected -or $actual.GetOwner([Security.Principal.SecurityIdentifier]) -ne $currentSid -or
    $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $currentSid -or $rules[0].IsInherited -or
    $rules[0].AccessControlType -ne $allow -or $rules[0].FileSystemRights -ne $rights -or
    $rules[0].InheritanceFlags -ne $inherit -or $rules[0].PropagationFlags -ne $propagate) {
  throw 'TEST_ROOT_NOT_PRIVATE'
}
