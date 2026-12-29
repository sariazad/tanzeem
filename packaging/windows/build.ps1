# تنظيم — بناء مثبّت Windows الكامل (يعمل على GitHub Actions windows-latest أو أي جهاز Windows فيه Node 22 وInno Setup 6).
# الناتج: release\tanzeem-<version>-windows-x64-setup.exe — فيه كل ما يلزم للتثبيت دون إنترنت.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $root

$version = (node -p "require('./package.json').version").Trim()
if ($env:TANZEEM_VERSION) { $version = $env:TANZEEM_VERSION }
$nodeVersion = (node -p "process.versions.node").Trim()   # نفس نسخة Node التي اختُبر عليها البناء
function Get-Asset([string]$repo, [string]$tag, [string[]]$patterns) {
    $h = @{ 'User-Agent' = 'tanzeem-build' }
    if ($env:GITHUB_TOKEN) { $h.Authorization = "Bearer $env:GITHUB_TOKEN" }
    $rel = Invoke-RestMethod -Headers $h "https://api.github.com/repos/$repo/releases/$tag"
    foreach ($p in $patterns) {
        $a = $rel.assets | Where-Object { $_.name -match $p } | Sort-Object name -Descending | Select-Object -First 1
        if ($a) { Write-Host "   $repo -> $($a.name)"; return $a.browser_download_url }
    }
    throw "no asset in $repo $tag matching $patterns"
}
$winswUrl = Get-Asset 'winsw/winsw' 'tags/v2.12.0' @('^WinSW-x64\.exe$', '^WinSW\.NET461\.exe$')

$work = Join-Path $root 'packaging\windows\work'
$stage = Join-Path $root 'packaging\windows\stage'
Remove-Item -Recurse -Force $work, $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $work, $stage, "$stage\setup", "$root\release" | Out-Null

Write-Host "== Tanzeem $version (Node $nodeVersion)"

# 1) الواجهة المبنية + مكتبات الإنتاج فقط
npm ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm ci failed' }
npm run build
if ($LASTEXITCODE) { throw 'build failed' }
New-Item -ItemType Directory -Force "$stage\app" | Out-Null
Copy-Item -Recurse server, shared, tools, dist "$stage\app\"
Copy-Item package.json, package-lock.json, LICENSE* "$stage\app\" -ErrorAction SilentlyContinue
Push-Location "$stage\app"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm ci (prod) failed' }
Pop-Location

# 2) Node.js المحمول
$nodeZip = "$work\node.zip"
Invoke-WebRequest "https://nodejs.org/dist/v$nodeVersion/node-v$nodeVersion-win-x64.zip" -OutFile $nodeZip
Expand-Archive $nodeZip "$work\node"
$nodeDir = Get-ChildItem "$work\node" -Directory | Select-Object -First 1
New-Item -ItemType Directory -Force "$stage\node" | Out-Null
Copy-Item "$($nodeDir.FullName)\node.exe", "$($nodeDir.FullName)\LICENSE" "$stage\node\"

# 3) WinSW لخدمة Windows + سكربت الإعداد + الأدلة
Invoke-WebRequest $winswUrl -OutFile "$stage\tanzeem-service.exe"
Copy-Item "$root\packaging\windows\setup.mjs" "$stage\setup\"
New-Item -ItemType Directory -Force "$stage\docs" | Out-Null
Copy-Item "$root\docs\install-windows.md", "$root\docs\security-checklist.md", "$root\docs\admin-guide.md", "$root\docs\user-guide.md" "$stage\docs\" -ErrorAction SilentlyContinue

# فحص سريع: النسخة المرفقة تشغّل الخادم فعلاً
& "$stage\node\node.exe" --version
& "$stage\node\node.exe" -e "import('file:///$($stage -replace '\\','/')/app/server/config.js').then(()=>console.log('server modules ok'))"
if ($LASTEXITCODE) { throw 'bundled server does not load' }

# 4) المثبّت
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) {
    choco install innosetup -y --no-progress | Out-Null
    $iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
}
$numVersion = ($version -replace '[-+].*$', '')
& $iscc "/DAppVersion=$version" "/DNumVersion=$numVersion" "/DStageDir=$stage" "/DOutDir=$root\release" "$root\packaging\windows\tanzeem.iss"
if ($LASTEXITCODE) { throw 'ISCC failed' }
Get-ChildItem "$root\release\*.exe" | ForEach-Object { Write-Host "== $($_.Name)  $([math]::Round($_.Length / 1MB)) MB" }
