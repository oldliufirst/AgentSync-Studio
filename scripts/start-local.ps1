Set-Location (Split-Path -Parent $PSScriptRoot)
$env:HOST = '127.0.0.1'
$env:PORT = '4310'
& node.exe server.mjs
exit $LASTEXITCODE
