#Requires -RunAsAdministrator
param([ValidateRange(1024,65535)][int]$Port = 4310)
$studioChinese = if ($env:AGENTSYNC_LANG) { $env:AGENTSYNC_LANG -like 'zh*' } else { (Get-UICulture).TwoLetterISOLanguageName -eq 'zh' }
$ruleName = "AgentSync-Studio-LAN-$Port"
$nodeCommand = Get-Command node -ErrorAction Stop
$existingRule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
if ($existingRule) {
    Write-Host $(if ($studioChinese) { "规则已存在：$ruleName。请在防火墙控制台确认程序路径和端口。" } else { "Rule already exists: $ruleName. Verify the program and port in Windows Firewall." })
    exit 0
}
New-NetFirewallRule -Name $ruleName -DisplayName $(if ($studioChinese) { "AgentSync Studio 局域网 TCP $Port" } else { "AgentSync Studio LAN TCP $Port" }) -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Private,Domain -Program $nodeCommand.Source
Write-Host $(if ($studioChinese) { "已允许同一子网访问 TCP $Port（专用/域网络）。" } else { "Local subnet access to TCP $Port enabled for private and domain networks." })
