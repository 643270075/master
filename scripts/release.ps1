$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$repo = Split-Path -Parent $PSScriptRoot
$gitCmdDir = 'C:\Users\aying\.workbuddy\binaries\PortableGit\versions\1.3.0\cmd'
$gitBinDir = 'C:\Users\aying\.workbuddy\binaries\PortableGit\versions\1.3.0\mingw64\bin'
$nodeDir = 'C:\Users\aying\.workbuddy\binaries\node\versions\22.23.4-6'
$env:Path = "$gitCmdDir;$gitBinDir;$nodeDir;$env:Path"

$repoSlug = '643270075/master'
$branch = 'master'
$latestApkUrl = 'https://github.com/643270075/master/releases/latest/download/trade-journal.apk'
$releasesUrl = 'https://github.com/643270075/master/releases/latest'

function Stop-WithError {
  param([string]$Message)
  Write-Host ''
  Write-Host $Message -ForegroundColor Red
  exit 1
}

if (-not (Test-Path -LiteralPath (Join-Path $repo '.git'))) {
  Stop-WithError "找不到仓库：$repo"
}
Set-Location -LiteralPath $repo

Write-Host '================================================' -ForegroundColor Cyan
Write-Host '  交易复盘 · 一键发版' -ForegroundColor Cyan
Write-Host '================================================' -ForegroundColor Cyan
Write-Host ''

$dirty = & git status --porcelain
if (-not $dirty) {
  Write-Host '当前没有新的代码改动。' -ForegroundColor Yellow
  $retry = Read-Host '是否仍要重新触发一次云端打包？(y/N)'
  if ($retry -notmatch '^[yY]') {
    Write-Host '已取消。'
    exit 0
  }
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
  & git commit --allow-empty -m "chore: rebuild app $stamp"
  if ($LASTEXITCODE -ne 0) { Stop-WithError '创建重新构建提交失败。' }
} else {
  Write-Host '检测到以下改动：' -ForegroundColor Yellow
  & git status --short
  Write-Host ''

  Write-Host '正在做本地检查（类型检查与前端构建）...' -ForegroundColor Cyan
  & (Join-Path $nodeDir 'npm.cmd') run build
  if ($LASTEXITCODE -ne 0) {
    Stop-WithError '本地构建检查未通过，已取消发版（请先修复上面的报错）。'
  }
  Write-Host '本地检查通过。' -ForegroundColor Green

  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
  $inputMsg = Read-Host '请输入本次更新说明（直接回车使用默认说明）'
  if ([string]::IsNullOrWhiteSpace($inputMsg)) { $inputMsg = "chore: update app $stamp" }

  & git add -A
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'git add 失败。' }
  $staged = @(& git diff --cached --name-only)
  $danger = @($staged | Where-Object { $_ -match '(?i)(\.keystore$|\.jks$|\.p12$|signing-info|(^|/)\.env($|\.))' })
  if ($danger.Count -gt 0) {
    Write-Host ''
    Write-Host '检测到疑似密钥/凭证文件被加入本次提交，已取消发版：' -ForegroundColor Red
    $danger | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
    & git reset -q
    exit 1
  }
  if ($staged.Count -eq 0) {
    Write-Host '没有可提交的改动。' -ForegroundColor Yellow
    exit 0
  }
  & git commit -m $inputMsg
  if ($LASTEXITCODE -ne 0) { Stop-WithError '提交失败，请检查上面的提示。' }
}

Write-Host ''
Write-Host '正在推送到 GitHub...' -ForegroundColor Cyan
$pushed = $false
for ($attempt = 1; $attempt -le 4; $attempt++) {
  & git push origin $branch
  if ($LASTEXITCODE -eq 0) {
    $pushed = $true
    break
  }
  if ($attempt -lt 4) {
    Write-Host "推送失败（可能是网络不稳定），10 秒后自动重试（第 $attempt/4 次）..." -ForegroundColor Yellow
    Start-Sleep -Seconds 10
  }
}
if (-not $pushed) {
  Stop-WithError '推送失败：请检查电脑网络/代理后重新双击本脚本（提交已保存在本地，不会丢失）。'
}
$sha = ((& git rev-parse HEAD) | Out-String).Trim()
Write-Host "推送成功（$($sha.Substring(0, 7))）。" -ForegroundColor Green

$token = ''
try {
  $env:GCM_INTERACTIVE = 'never'
  $credInput = "protocol=https`nhost=github.com`npath=$repoSlug.git`n`n"
  $cred = $credInput | & git credential fill 2>$null
  $env:GCM_INTERACTIVE = 'auto'
  $line = @($cred | Where-Object { $_ -match '^password=' }) | Select-Object -First 1
  if ($line) { $token = $line -replace '^password=', '' }
} catch {
  $env:GCM_INTERACTIVE = 'auto'
}

$headers = @{ 'User-Agent' = 'trade-journal-release'; 'Accept' = 'application/vnd.github+json' }
if ($token) { $headers['Authorization'] = "Bearer $token" }

function Get-RunForCommit {
  param([string]$Sha)
  if (-not $token) { return $null }
  try {
    $runs = Invoke-RestMethod -Uri "https://api.github.com/repos/$repoSlug/actions/runs?per_page=10" -Headers $headers -TimeoutSec 20
    $match = @($runs.workflow_runs | Where-Object { $_.head_sha -eq $Sha })
    if ($match.Count -gt 0) { return $match[0] }
    return $null
  } catch {
    return $null
  }
}

$run = $null
if ($token) {
  Write-Host '等待 GitHub Actions 开始构建...' -ForegroundColor Cyan
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Seconds 5
    $run = Get-RunForCommit -Sha $sha
  } while (-not $run -and (Get-Date) -lt $deadline)
}

if (-not $run) {
  Write-Host ''
  Write-Host '已推送，但暂时无法自动查询构建状态（或构建尚未开始）。' -ForegroundColor Yellow
  Write-Host '请等待约 2 分钟后，在手机打开固定下载链接获取最新 APK：' -ForegroundColor Yellow
  Write-Host "  $latestApkUrl" -ForegroundColor Green
  Write-Host "构建记录页面：https://github.com/$repoSlug/actions"
  exit 0
}

Write-Host "构建已开始（运行编号 $($run.id)），正在等待打包完成（通常 1-3 分钟）..." -ForegroundColor Cyan
$lastStatus = ''
$result = $run
$deadline = (Get-Date).AddMinutes(12)
while ((Get-Date) -lt $deadline) {
  $status = "$($run.status)|$($run.conclusion)"
  if ($status -ne $lastStatus) {
    if ($run.status -eq 'queued') { Write-Host '  排队中...' }
    elseif ($run.status -eq 'in_progress') { Write-Host '  正在构建 APK...' -ForegroundColor Cyan }
    $lastStatus = $status
  }
  if ($run.status -eq 'completed') { break }
  Start-Sleep -Seconds 10
  $run = Get-RunForCommit -Sha $sha
  if (-not $run) { continue }
  $result = $run
}

Write-Host ''
if ($result.status -eq 'completed' -and $result.conclusion -eq 'success') {
  Write-Host '================================================' -ForegroundColor Green
  Write-Host '  发版成功！新版本已发布' -ForegroundColor Green
  Write-Host '================================================' -ForegroundColor Green
  Write-Host ''
  Write-Host '最新 APK 固定下载地址（始终指向最新版）：' -ForegroundColor Yellow
  Write-Host "  $latestApkUrl" -ForegroundColor Green
  Write-Host ''
  Write-Host '手机安装方法：'
  Write-Host '  1. 手机浏览器打开上面的链接下载 APK'
  Write-Host '  2. 直接点安装覆盖旧版本即可，不需要卸载，本机数据会自动保留'
  Write-Host ''
  Write-Host "GitHub Release 页面：$releasesUrl"
  Write-Host "本次构建记录：$($result.html_url)"
  Write-Host ''
  try { Start-Process $releasesUrl } catch {}
} elseif ($result.status -eq 'completed') {
  Write-Host "构建失败（$($result.conclusion)）。" -ForegroundColor Red
  Write-Host '请把下面页面的报错截图发给 AI 排查：' -ForegroundColor Yellow
  Write-Host "  $($result.html_url)" -ForegroundColor Yellow
  try { Start-Process $result.html_url } catch {}
} else {
  Write-Host '等待超时，构建仍在进行中。请稍后打开以下页面查看：' -ForegroundColor Yellow
  Write-Host "  $($result.html_url)" -ForegroundColor Yellow
  Write-Host "固定下载地址：$latestApkUrl" -ForegroundColor Green
}
