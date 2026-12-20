# 对第一次冷启动后仍在托盘运行的正式产品做 HTTP 作用域检验。
param([Parameter(Mandatory)][string]$Profile, [Parameter(Mandatory)][string]$CliHome)
$ErrorActionPreference = 'Stop'
$expectedVersion = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\..\..\VERSION') -Raw).Trim()
$fullProfile = [IO.Path]::GetFullPath($Profile)
$realProfile = if ($env:USERPROFILE) { [IO.Path]::GetFullPath($env:USERPROFILE) } else { '' }
$insideHostHome = $realProfile -and ($fullProfile.Equals($realProfile, [StringComparison]::OrdinalIgnoreCase) -or $fullProfile.StartsWith($realProfile + '\', [StringComparison]::OrdinalIgnoreCase))
if (![IO.Path]::IsPathRooted($fullProfile) -or $insideHostHome -or
    [IO.Path]::GetFullPath($CliHome) -ne [IO.Path]::Combine($fullProfile,'cli-home')) { throw 'Invalid test scope' }
$receipt = Get-Content -LiteralPath (Join-Path $Profile 'runtime.json') -Raw | ConvertFrom-Json
if ($receipt.host -ne '127.0.0.1' -or !($receipt.port -gt 0 -and $receipt.port -lt 65536)) { throw 'Unexpected management endpoint' }
$management = 'http://127.0.0.1:' + $receipt.port
$admin = $receipt.bootToken
function Call-Loopback([string]$url, [string]$key, [hashtable]$body) {
  $uri = [uri]$url
  if ($uri.Scheme -ne 'http' -or $uri.Host -ne '127.0.0.1' -or $uri.UserInfo) { throw 'Only fixture loopback URLs are permitted' }
  $params = @{ Uri=$uri; Headers=@{Authorization='Bearer '+$key}; TimeoutSec=25; NoProxy=$true
               MaximumRedirection=0; SkipHttpErrorCheck=$true; Method='GET' }
  if ($body) {
    $params.Method='POST'
    $params.ContentType='application/json'
    $params.Body=($body|ConvertTo-Json -Depth 6 -Compress)
  }
  Invoke-WebRequest @params
}
function Management([string]$route,[hashtable]$body) {
  $response = Call-Loopback ($management+$route) $admin $body
  if ($response.StatusCode -notin 200,201) { throw "Management check failed: $route ($($response.StatusCode))" }
  $envelope = $response.Content | ConvertFrom-Json
  if (!$envelope.ok) { throw 'Management request was not acknowledged' }
  $envelope.data
}
$state = Management '/api/switchboard/state'
$origin = [string]$state.gateway.origin
if ($origin -notmatch '^http://127\.0\.0\.1:[1-9]\d{0,4}$' -or ([uri]$origin).Port -eq $receipt.port) {
  throw 'Management and inference listeners must occupy distinct loopback ports'
}
$fakeModel = 'release-offline-canary'
# 仅登记本地模型名。GET /v1/models 由内置目录响应，无模型生成请求。
$null = Management '/api/switchboard/add' @{presetId='ollama';channelId='release-only';models=@($fakeModel)}
$preview = Management '/api/switchboard/preview-cli' @{changes=@(@{client='claude';mode='gateway';model=$fakeModel})}
$null = Management '/api/switchboard/apply-cli' @{previewId=$preview.previewId}
$config = Join-Path $CliHome '.claude/settings.json'
$native = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
$infer = $native.env.ANTHROPIC_AUTH_TOKEN
if ($infer -notmatch '^porta-gw-[a-f0-9]{64}$' -or $infer -ceq $admin) { throw 'Test client did not receive scoped inference credentials' }
try {
  $wrongAdmin = (Call-Loopback ($management+'/api/sessions') $infer).StatusCode
  $wrongInfer = (Call-Loopback ($origin+'/v1/models') $admin).StatusCode
  $catalog = Call-Loopback ($origin+'/v1/models') $infer
  if ($wrongAdmin -notin 401,403 -or $wrongInfer -notin 401,403 -or $catalog.StatusCode -ne 200 -or
      $fakeModel -notin @((($catalog.Content|ConvertFrom-Json).data).id)) { throw 'Packaged credential scope check failed' }
  $sentinel = 'release-private-message-' + [guid]::NewGuid().ToString('n')
  $session = Management '/api/sessions' @{title=$sentinel}
  $diag = Management ("/api/diagnostics?sessionId="+$session.id+'&limit=2')
  $flat = $diag | ConvertTo-Json -Depth 10 -Compress
  if ($diag.format -ne 'porta-diagnostics-v1' -or $diag.version -ne $expectedVersion -or
      $diag.sqliteSchema -le 0 -or !$diag.snapshots.Count -or !$diag.cooldownCounts -or !$diag.aoci.status -or
      $flat.Contains($infer) -or $flat.Contains($admin) -or $flat.Contains($sentinel) -or
      $flat -match 'porta-gw-|X-Porta-Token|DPAPI|Authorization|bootToken') { throw 'Packaged diagnostics acceptance failed' }
  [pscustomobject]@{ managementPort=$receipt.port; inferencePort=([uri]$origin).Port; inferenceAtManagement=$wrongAdmin
    managementAtInference=$wrongInfer; authenticatedCatalog=$catalog.StatusCode; sqliteSchema=$diag.sqliteSchema
    diagnosisVersion=$diag.version; credentialEcho=$false; generationRequests=0 }
} finally {
  $undo = Management '/api/switchboard/preview-cli' @{changes=@(@{client='claude';mode='native'})}
  $null = Management '/api/switchboard/apply-cli' @{previewId=$undo.previewId}
  if ([IO.File]::Exists($config)) { throw 'Unmodified fixture home must return to its initial state' }
}
