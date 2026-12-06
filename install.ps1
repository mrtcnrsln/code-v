# CodeV - Windows Installer
# Kullanim: powershell -ExecutionPolicy Bypass -File install.ps1

param(
    [string]$Workspace = "",
    [int]$Port = 3030
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
# Varsayilan calisma klasoru: kullanicinin belgeleri yaninda ayri bir klasor
# (CodeV'nin kendi dosyalari yanlislikla duzenlenmesin)
if (-not $Workspace) {
    $Workspace = Join-Path $env:USERPROFILE "CodeV-Projeler"
    if (-not (Test-Path $Workspace)) { New-Item -ItemType Directory -Force -Path $Workspace | Out-Null }
}
$LogFile = Join-Path $ScriptDir "codev-install.log"
$MinNode = 20       # en dusuk desteklenen surum
$NodeInstall = 22   # kurulacak LTS surumu (Docker imajiyla ayni)

# Surum package.json'dan okunur (basliklarda gosterilir)
$AppVersion = ""
try { $AppVersion = (Get-Content (Join-Path $ScriptDir "package.json") -Raw | ConvertFrom-Json).version } catch {}

# Harici komut calistirir. npm/winget uyarilarini stderr'e yazar; Windows PowerShell 5.1'de
# $ErrorActionPreference=Stop iken "2>&1" bu satirlari hata sayip betigi durdurur.
# Burada tercih gecici olarak Continue yapilir, tum cikti log'a yazilir, sonuc cikis kodudur.
function Invoke-Native {
    param([string]$Exe, [string[]]$ArgList)
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & $Exe @ArgList 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $old
    }
    if ($out) { $out | Out-File $LogFile -Append -Encoding utf8 }
    return [pscustomobject]@{ Code = $code; Output = $out }
}

function WInfo  { param($m) Write-Host "  > $m" -ForegroundColor Cyan }
function WOk    { param($m) Write-Host "  v $m" -ForegroundColor Green }
function WWarn  { param($m) Write-Host "  ! $m" -ForegroundColor Yellow }
function WErr   { param($m) Write-Host "  x $m" -ForegroundColor Red }
function WStep  { param($m) Write-Host "`n  ===  $m  ===" -ForegroundColor White }
function WLog   { param($m) Add-Content $LogFile -Encoding utf8 -Value "[$([datetime]::Now.ToString('HH:mm:ss'))] $m" }

function Show-Header {
    Clear-Host
    Write-Host ""
    Write-Host "  +--------------------------------------------+" -ForegroundColor Green
    Write-Host ("  |   CodeV {0,-8} Collaborative Editor      |" -f $AppVersion) -ForegroundColor Green
    Write-Host "  |   One-Click Installer & Launcher           |" -ForegroundColor Green
    Write-Host "  +--------------------------------------------+" -ForegroundColor Green
    Write-Host ""
    Write-Host "  Log: $LogFile" -ForegroundColor DarkGray
    Write-Host ""
}

function Get-NodeMajor {
    try {
        if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return 0 }
        $v = (Invoke-Native "node" @("--version")).Output | Select-Object -First 1
        if ($v -match 'v(\d+)') { return [int]$Matches[1] }
    } catch {}
    return 0
}

function Refresh-Path {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
    # Node kurulu ama PATH'te yoksa bilinen yerlerine bak (eski fix-path.ps1'in isi)
    foreach ($p in @("$env:ProgramFiles\nodejs", "${env:ProgramFiles(x86)}\nodejs", "$env:LOCALAPPDATA\Programs\nodejs",
                     "$env:APPDATA\npm", "$env:NVM_SYMLINK", "$env:LOCALAPPDATA\Volta\bin", "$env:USERPROFILE\scoop\shims")) {
        if ($p -and ($p -notmatch '^\\') -and (Test-Path $p) -and ($env:Path -notlike "*$p*")) { $env:Path += ";$p" }
    }
}

function Install-Node {
    WInfo "Node.js $NodeInstall kuruluyor..."

    # winget dene
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        try {
            WInfo "winget ile kuruluyor..."
            $null = Invoke-Native "winget" @("install", "OpenJS.NodeJS.LTS", "--silent", "--accept-package-agreements", "--accept-source-agreements")
            Refresh-Path
            if ((Get-NodeMajor) -ge $MinNode) {
                return $true
            }
        } catch {
            WLog "winget failed: $_"
        }
    }

    # MSI ile kur
    WWarn "MSI ile kurulum deneniyor..."
    $msi = Join-Path $env:TEMP "node-installer.msi"
    try {
        # En yeni v22.x surumunu resmi dizinden bul (sabit surum eskiyip kaybolmasin)
        $arch = if ([Environment]::Is64BitOperatingSystem) { if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' } } else { 'x86' }
        $rel = (Invoke-RestMethod "https://nodejs.org/dist/index.json" -UseBasicParsing) |
               Where-Object { $_.version -like "v$NodeInstall.*" } | Select-Object -First 1
        if (-not $rel) { throw "Node.js v$NodeInstall bulunamadi" }
        $url = "https://nodejs.org/dist/$($rel.version)/node-$($rel.version)-$arch.msi"
        WInfo "Indiriliyor: $url"
        Invoke-WebRequest $url -OutFile $msi -UseBasicParsing
        WInfo "Kuruluyor (yonetici izni gerekebilir)..."
        Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /quiet /norestart" -Wait -Verb RunAs
        Refresh-Path
        Remove-Item $msi -Force -ErrorAction SilentlyContinue
        return $true
    } catch {
        WLog "MSI failed: $_"
        return $false
    }
}

# ---- Basla ----
Show-Header
"" | Out-File $LogFile -Encoding utf8
WLog "CodeV installer started"
WLog "Workspace: $Workspace | Port: $Port"

Set-Location $ScriptDir

# Adim 1: Node.js
WStep "1/3  Node.js Kontrolu"

Refresh-Path
$ver = Get-NodeMajor

if ($ver -ge $MinNode) {
    WOk "Node.js v$ver mevcut"
} else {
    if ($ver -gt 0) {
        WWarn "Node.js v$ver eski (v$MinNode+ gerekli) - guncelleniyor"
    } else {
        WInfo "Node.js bulunamadi - kuruluyor"
    }

    $ok = Install-Node
    Refresh-Path
    $ver2 = Get-NodeMajor

    if ($ver2 -lt $MinNode) {
        WErr "Otomatik kurulum basarisiz."
        Write-Host ""
        Write-Host "  Lutfen Node.js'i manuel kurun:" -ForegroundColor Yellow
        Write-Host "  https://nodejs.org/en/download/" -ForegroundColor Cyan
        Write-Host ""
        Write-Host "  Kurulumdan sonra PowerShell'i kapayip tekrar acin," -ForegroundColor Yellow
        Write-Host "  sonra bu scripti tekrar calistirin." -ForegroundColor Yellow
        Write-Host ""
        Start-Process "https://nodejs.org/en/download/"
        Read-Host "  Kurulumu tamamladiktan sonra Enter'a basin"
        Refresh-Path
        if ((Get-NodeMajor) -lt $MinNode) {
            WErr "Node.js hala bulunamadi. PowerShell'i kapatip tekrar acin."
            Read-Host "Cikmak icin Enter"
            exit 1
        }
    }
    WOk "Node.js v$(Get-NodeMajor) kuruldu"
}

# Git (zorunlu degil; Git paneli icin)
if (Get-Command git -ErrorAction SilentlyContinue) {
    WOk "$(& git --version) hazir"
} else {
    WWarn "Git bulunamadi. Editor calisir, ancak Git paneli kurulana kadar kapali kalir."
    WInfo "Kurulum: winget install --id Git.Git -e   (veya https://git-scm.com/download/win)"
    WLog "git yok"
}

# Adim 2: Bagimliliklar
WStep "2/3  Bagimliliklar"

$nm    = Join-Path $ScriptDir "node_modules"
$check = Join-Path $nm ".install-ok"
$pkg   = Join-Path $ScriptDir "package.json"
$lock  = Join-Path $ScriptDir "package-lock.json"

# Ana paketler gercekten yuklenebiliyor mu? (yarida kesilen kurulum eksik dosya birakabilir;
# npm sonra "up to date" der ama ornegin finalhandler/node_modules/debug eksik kalir)
function Test-Deps {
    $r = Invoke-Native "node" @("-e", "for (const m of ['express','ws','yjs','y-protocols/sync','jsonwebtoken','bcryptjs','simple-git','chokidar','prettier','mime-types','glob']) require(m)")
    return ($r.Code -eq 0)
}

function Remove-NodeModules {
    WInfo "Eski/yarim node_modules siliniyor..."
    try { Remove-Item $nm -Recurse -Force -ErrorAction Stop }
    catch {
        # Uzun yollar ya da kilitli dosyalar icin cmd'nin rmdir'i daha dayaniklidir
        WLog "Remove-Item failed: $_"
        $null = Invoke-Native "cmd.exe" @("/c", "rmdir", "/s", "/q", $nm)
    }
    if (Test-Path $nm) {
        WErr "node_modules silinemedi. Acik bir CodeV/Node penceresi varsa kapatip tekrar deneyin."
        WErr "Elle silmek icin: $nm"
        Read-Host "Cikmak icin Enter"
        exit 1
    }
}

function Install-Deps {
    # package-lock.json varsa "npm ci": kilitli surumleri temiz kurar, yarim kurulum birakmaz
    if (Test-Path $lock) { $cmd = "ci" } else { $cmd = "install" }
    WInfo "npm $cmd calistiriliyor (birkac dakika surebilir)..."
    # npm'in "npm warn ..." satirlari hata degildir; yalnizca cikis kodu belirleyicidir.
    $npm = Invoke-Native "npm.cmd" @($cmd, "--no-audit", "--no-fund")
    if ($npm.Code -ne 0) {
        WErr "npm $cmd basarisiz (cikis kodu $($npm.Code)). Son satirlar:"
        $npm.Output | Where-Object { $_ -match 'ERR' } | Select-Object -Last 8 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
        WErr "Tam cikti: $LogFile"
        Read-Host "Cikmak icin Enter"
        exit 1
    }
}

$needInstall = $true
if ((Test-Path $check) -and (Test-Path $pkg)) {
    if ((Get-Item $check).LastWriteTime -gt (Get-Item $pkg).LastWriteTime) {
        $needInstall = $false
    }
}
if (-not $needInstall -and -not (Test-Deps)) {
    WWarn "Bagimliliklar eksik ya da bozuk - yeniden kurulacak"
    $needInstall = $true
}

if ($needInstall) {
    # .install-ok yoksa onceki kurulum yarida kalmis olabilir: temiz baslangic
    if (Test-Path $nm) { Remove-NodeModules }
    Install-Deps
    if (-not (Test-Deps)) {
        WWarn "Kurulumdan sonra paketler yuklenemedi, bir kez daha temiz kurulum deneniyor..."
        Remove-NodeModules
        Install-Deps
        if (-not (Test-Deps)) {
            WErr "Bagimliliklar yuklenemiyor. Ayrinti: $LogFile"
            Read-Host "Cikmak icin Enter"
            exit 1
        }
    }
    New-Item -ItemType File -Force -Path $check | Out-Null
    WOk "Bagimliliklar kuruldu"
} else {
    WOk "Bagimliliklar zaten yuklu"
}

# Adim 3: Baslatma
WStep "3/3  Baslatiliyor"

WInfo "Calisma klasoru : $Workspace"

# Sunucu dolu portta kendisi bos port bulur; gercek portu PORT_FILE'a yazar
$portFile = Join-Path $env:TEMP "codev-port-$PID.txt"
Remove-Item $portFile -Force -ErrorAction SilentlyContinue
$env:WORKSPACE = $Workspace
$env:PORT = "$Port"
$env:PORT_FILE = $portFile
# Sunucunun uyari/hata satirlari betigi durdurmasin
$ErrorActionPreference = "Continue"
$srv = Start-Process -FilePath "node" -ArgumentList @("server/index.js") -WorkingDirectory $ScriptDir -NoNewWindow -PassThru

$real = $null
for ($i = 0; $i -lt 300 -and -not $real; $i++) {
    if ($srv.HasExited) { break }
    if (Test-Path $portFile) { $real = (Get-Content $portFile -Raw).Trim() }
    if (-not $real) { Start-Sleep -Milliseconds 100 }
}
if (-not $real) {
    WErr "Sunucu baslatilamadi. Yukaridaki hata mesajina ve $LogFile dosyasina bakin."
    Read-Host "Cikmak icin Enter"
    exit 1
}

$url = "http://localhost:$real"
Write-Host ""
WOk "CodeV $AppVersion hazir: $url"
WInfo "Tarayici aciliyor. Ekip arkadaslarin yukaridaki 'Network' adresini kullanabilir."
WInfo "Kapatmak icin bu pencereyi kapatin (veya Ctrl+C)."
Write-Host ""
try { Start-Process $url } catch {}
$srv.WaitForExit()
Remove-Item $portFile -Force -ErrorAction SilentlyContinue
