param(
    [Parameter(Mandatory = $true)][uri]$ApiOrigin,
    [switch]$Production
)

$ErrorActionPreference = 'Stop'
if (-not $ApiOrigin.IsAbsoluteUri -or $ApiOrigin.Scheme -ne 'https' -or
    $ApiOrigin.AbsolutePath -ne '/' -or $ApiOrigin.Query -or $ApiOrigin.Fragment -or $ApiOrigin.UserInfo) {
    throw 'Provide the HTTPS origin of the deployed FastAPI service.'
}
$origin = $ApiOrigin.GetLeftPart([System.UriPartial]::Authority)
$health = Invoke-RestMethod -Uri "$origin/api/health" -Headers @{ 'ngrok-skip-browser-warning' = '1' } -TimeoutSec 15
if ($health.status -ne 'ok' -or $health.database -ne 'PostgreSQL') {
    throw 'The FastAPI service did not report a healthy PostgreSQL connection.'
}

$frontend = Join-Path (Split-Path -Parent $PSScriptRoot) 'frontend'
$configPath = Join-Path $frontend 'vercel.generated.local'
$config = @{
    framework = 'vite'
    outputDirectory = 'dist'
    rewrites = @(@{ source = '/api/:path*'; destination = "$origin/api/:path*" })
}
if (Test-Path -LiteralPath $configPath) { throw "Deployment config already exists at $configPath." }
[System.IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 5))
Push-Location $frontend
try {
    $deployArguments = @('--yes', 'vercel', 'deploy', '--local-config', $configPath)
    if ($Production) { $deployArguments += '--prod' }
    & npx @deployArguments
    if ($LASTEXITCODE -ne 0) { throw "Vercel deployment failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
    Remove-Item -LiteralPath $configPath
}
