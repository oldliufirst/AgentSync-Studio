param([string]$SpecPath)
$ErrorActionPreference = 'Stop'
$studioSpec = Get-Content -LiteralPath $SpecPath -Raw -Encoding UTF8 | ConvertFrom-Json
[IO.File]::Delete($SpecPath)
Set-Location -LiteralPath $studioSpec.directory
$studioArguments = @($studioSpec.args)
& $studioSpec.executable @studioArguments
