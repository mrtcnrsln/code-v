# Node.js PATH duzeltici - Node.js kurulu ama PowerShell bulamiyorsa install.ps1 yerine bunu calistirin
# Kullanim: powershell -ExecutionPolicy Bypass -File fix-path.ps1

Write-Host ""
Write-Host "  Node.js PATH duzeltici" -ForegroundColor Cyan
Write-Host ""

# Olasi Node.js yollari (nvm-windows, Volta, Scoop dahil)
$nodePaths = @(
    "$env:ProgramFiles\nodejs",
    "${env:ProgramFiles(x86)}\nodejs",
    "$env:LOCALAPPDATA\Programs\nodejs",
    "$env:APPDATA\npm",
    "$env:NVM_SYMLINK",
    "$env:LOCALAPPDATA\Volta\bin",
    "$env:USERPROFILE\scoop\shims"
)

foreach ($p in $nodePaths) {
    if ($p -and ($p -notmatch '^\\') -and (Test-Path $p) -and ($env:Path -notlike "*$p*")) {
        $env:Path += ";$p"
        Write-Host "  + PATH'e eklendi: $p" -ForegroundColor Green
    }
}

# 1) Node.js gercekten var mi? (yalnizca bu kontrol "bulunamadi" der)
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host ""
    Write-Host "  Node.js bulunamadi." -ForegroundColor Red
    Write-Host "  https://nodejs.org adresinden indirip kurun," -ForegroundColor Yellow
    Write-Host "  sonra PowerShell'i kapatip tekrar acin ve bu betigi yeniden calistirin." -ForegroundColor Yellow
    Write-Host ""
    Start-Process "https://nodejs.org/en/download/"
    Read-Host "Cikmak icin Enter"
    exit 1
}
$v = & node --version
Write-Host ""
Write-Host "  Node.js bulundu: $v ($($node.Source))" -ForegroundColor Green
Write-Host ""

# 2) Kurulumu calistir. Burada olusan bir hata Node.js eksikligi DEGILDIR; gercek hatayi goster.
Write-Host "  Simdi install.ps1 calistiriliyor..." -ForegroundColor Cyan
Write-Host ""
try {
    & "$PSScriptRoot\install.ps1"
} catch {
    Write-Host ""
    Write-Host "  Kurulum sirasinda hata olustu:" -ForegroundColor Red
    Write-Host "    $($_.Exception.Message)" -ForegroundColor Yellow
    if ($_.InvocationInfo -and $_.InvocationInfo.PositionMessage) {
        Write-Host "    $($_.InvocationInfo.PositionMessage)" -ForegroundColor DarkGray
    }
    Write-Host "  Ayrinti: $PSScriptRoot\codev-install.log" -ForegroundColor Yellow
    Write-Host ""
    Read-Host "Cikmak icin Enter"
    exit 1
}
