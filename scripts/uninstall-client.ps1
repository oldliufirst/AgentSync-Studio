param([int]$WaitPid = 0,[string]$ServerUrl = '',[string]$FeedbackToken = '',[switch]$KeepConfig,[string]$ProtocolName = 'agentsync')
$studioChinese = if ($env:AGENTSYNC_LANG) { $env:AGENTSYNC_LANG -like 'zh*' } else { (Get-UICulture).TwoLetterISOLanguageName -eq 'zh' }
$ErrorActionPreference = 'Stop'
if ($ProtocolName -ne 'agentsync' -and $ProtocolName -notmatch '^agentsync-test-[a-f0-9-]{36}$') { throw 'Invalid protocol name' }
$studioInstall = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'AgentSyncClient'))
$studioSettings = [IO.Path]::GetFullPath((Join-Path $env:USERPROFILE '.agentsync'))
if ((Split-Path -Parent $studioInstall) -ne [IO.Path]::GetFullPath($env:LOCALAPPDATA).TrimEnd('\') -or (Split-Path -Leaf $studioInstall) -ne 'AgentSyncClient') { throw 'Invalid installation target' }
if ((Split-Path -Parent $studioSettings) -ne [IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd('\') -or (Split-Path -Leaf $studioSettings) -ne '.agentsync') { throw 'Invalid settings target' }
function Assert-StudioTree([string]$Target) {
 if (-not (Test-Path -LiteralPath $Target)) { return }
 $studioCursor = $Target
 while ($studioCursor) { if ((Test-Path -LiteralPath $studioCursor) -and ((Get-Item -LiteralPath $studioCursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked path found; no files were removed' }; $studioParent = Split-Path -Parent $studioCursor; if ($studioParent -eq $studioCursor) { break }; $studioCursor = $studioParent }
 foreach ($studioEntry in Get-ChildItem -LiteralPath $Target -Force -Recurse) {
  if ($studioEntry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked file found; no files were removed' }
  if ($studioEntry.Name -eq 'project.json' -and $studioEntry.Directory.Name -eq '.agentsync') { throw 'A project copy is inside the installation/settings directory; move it before uninstalling' }
 }
}
try {
 Assert-StudioTree $studioInstall
 if (-not $KeepConfig) { Assert-StudioTree $studioSettings }
 $studioCopies = Join-Path $studioSettings 'copies.json'
 if (Test-Path -LiteralPath $studioCopies) {
  foreach ($studioCopy in (Get-Content -LiteralPath $studioCopies -Raw | ConvertFrom-Json)) {
   if ($studioCopy.deletedAt) { continue }
   $studioPath = [IO.Path]::GetFullPath($studioCopy.workspace)
   if ($studioPath -eq $studioInstall -or $studioPath.StartsWith($studioInstall + '\',[StringComparison]::OrdinalIgnoreCase) -or (-not $KeepConfig -and ($studioPath -eq $studioSettings -or $studioPath.StartsWith($studioSettings + '\',[StringComparison]::OrdinalIgnoreCase)))) { throw 'Project files are inside an uninstall target; move the project before uninstalling' }
  }
 }
 if ($WaitPid -gt 0) { Wait-Process -Id $WaitPid -Timeout 30 -ErrorAction SilentlyContinue }
 foreach ($studioProcess in Get-CimInstance Win32_Process) {
  if ($studioProcess.ExecutablePath -and [string]::Equals($studioProcess.ExecutablePath,(Join-Path $studioInstall 'node.exe'),[StringComparison]::OrdinalIgnoreCase) -and $studioProcess.ProcessId -ne $PID) { Stop-Process -Id $studioProcess.ProcessId -Force -ErrorAction SilentlyContinue; Wait-Process -Id $studioProcess.ProcessId -Timeout 10 -ErrorAction SilentlyContinue }
 }
 $studioProtocol = 'HKCU:\Software\Classes\' + $ProtocolName
 if (Test-Path -LiteralPath $studioProtocol) {
  $studioCommand = (Get-ItemProperty -LiteralPath ($studioProtocol+'\shell\open\command')).'(default)'
  if ($studioCommand.IndexOf((Join-Path $studioSettings 'launch.vbs'),[StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'The protocol belongs to another installation; no files removed' }
  Remove-Item -LiteralPath $studioProtocol -Recurse -Force
 }
 $studioUninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentSyncClient'+$(if($ProtocolName -eq 'agentsync'){''}else{'-'+$ProtocolName})
 if (Test-Path -LiteralPath $studioUninstallKey) { if ((Get-ItemProperty -LiteralPath $studioUninstallKey).InstallLocation -eq $studioInstall) { Remove-Item -LiteralPath $studioUninstallKey -Recurse -Force } }
 if (Test-Path -LiteralPath $studioInstall) { Remove-Item -LiteralPath $studioInstall -Recurse -Force }
 if (-not $KeepConfig -and (Test-Path -LiteralPath $studioSettings)) { Remove-Item -LiteralPath $studioSettings -Recurse -Force }
 $studioResult = @{status='uninstalled';message=$(if ($studioChinese) { '本机启动组件、专用 Node 运行环境和协议注册已卸载；项目文件及未提交节点保留。' } else { "Launcher, runtime and protocol removed. Project files and pending checkpoints are preserved." })}
} catch { $studioResult = @{status='blocked';message=($(if ($studioChinese) { '卸载未完成：' } else { "Uninstall incomplete: " })+$_.Exception.Message)} }
if ($ServerUrl -and $FeedbackToken) { try { Invoke-RestMethod -Uri ($ServerUrl.TrimEnd('/')+'/api/bridge/client-action-result') -Method Post -Headers @{Authorization=('Bearer '+$FeedbackToken)} -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($studioResult | ConvertTo-Json))) | Out-Null } catch {} }
Write-Output $studioResult.message
if ($PSCommandPath -and $PSCommandPath.StartsWith([IO.Path]::GetTempPath(),[StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $PSCommandPath) -match '^agentsync-uninstall-[a-f0-9-]+\.ps1$') { Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue }
if ($studioResult.status -eq 'blocked') { exit 1 }
