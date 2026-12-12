#Requires -RunAsAdministrator
param([ValidateRange(1024,65535)][int]$Port = 4310)
$ruleName = "AgentSync-Studio-LAN-$Port"
$nodeCommand = Get-Command node -ErrorAction Stop
$existingRule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
if ($existingRule) {
    Write-Host "规则已存在：$ruleName。请在防火墙控制台确认程序路径和端口。"
    exit 0
}
New-NetFirewallRule -Name $ruleName -DisplayName "AgentSync Studio 局域网 TCP $Port" -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Private,Domain -Program $nodeCommand.Source
Write-Host "已允许同一子网访问 TCP $Port（专用/域网络）。"
