param([string]$ProjectPath,[string]$Executable)
$studioChinese = if ($env:AGENTSYNC_LANG) { $env:AGENTSYNC_LANG -like 'zh*' } else { (Get-UICulture).TwoLetterISOLanguageName -eq 'zh' }
$ErrorActionPreference = 'Stop'
$studioUri = 'codex://threads/new'
if ($ProjectPath) {
    if (-not [IO.Path]::IsPathRooted($ProjectPath) -or -not (Test-Path -LiteralPath $ProjectPath -PathType Container)) { throw $(if ($studioChinese) { 'Codex 项目目录必须是已存在的绝对路径' } else { "Codex requires an absolute path to an existing project directory." }) }
    $studioDirectory = (Get-Item -LiteralPath $ProjectPath).FullName
    $studioUri = 'codex://threads/new?path=' + [uri]::EscapeDataString($studioDirectory)
}
# 使用已安装客户端的目录链接，不更改 Codex 内部配置或自动发送任务。
if ($Executable) {
    if (-not [IO.Path]::IsPathRooted($Executable) -or -not (Test-Path -LiteralPath $Executable -PathType Leaf)) { throw 'Configured ChatGPT program does not exist' }
    Start-Process -FilePath $Executable -ArgumentList @($studioUri) -WindowStyle Normal -ErrorAction Stop
} else {
    Start-Process -FilePath $studioUri -WindowStyle Normal -ErrorAction Stop
}
