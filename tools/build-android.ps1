param(
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$AndroidSdk = $env:ANDROID_SDK_ROOT,
    [string]$BuildToolsDir = "",
    [string]$PlatformJar = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$androidDir = Join-Path $projectRoot "android"
$webDir = Join-Path $projectRoot "web"
$buildDir = Join-Path $androidDir ".build"

if (-not $JavaHome) { throw "Set JAVA_HOME or pass -JavaHome (JDK 17+)." }
if (-not $AndroidSdk -and -not $BuildToolsDir) { throw "Set ANDROID_SDK_ROOT, or pass -BuildToolsDir and -PlatformJar." }

$java = Join-Path $JavaHome "bin\java.exe"
$javac = Join-Path $JavaHome "bin\javac.exe"
$keytool = Join-Path $JavaHome "bin\keytool.exe"
$jar = Join-Path $JavaHome "bin\jar.exe"
foreach ($p in @($java, $javac, $keytool, $jar)) { if (-not (Test-Path -LiteralPath $p)) { throw "JDK tool not found: $p" } }

if (-not $BuildToolsDir) {
    $candidate = Join-Path $AndroidSdk "build-tools\35.0.0"
    if (Test-Path -LiteralPath (Join-Path $candidate "aapt2.exe")) {
        $BuildToolsDir = $candidate
    } else {
        $found = Get-ChildItem -LiteralPath $AndroidSdk -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "aapt2.exe") } | Select-Object -First 1
        if (-not $found) {
            $found = Get-ChildItem -LiteralPath (Join-Path $AndroidSdk "build-tools") -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "aapt2.exe") } | Select-Object -First 1
        }
        if (-not $found) { throw "Android build-tools not found. Install build-tools;35.0.0 or pass -BuildToolsDir." }
        $BuildToolsDir = $found.FullName
    }
}
if (-not $PlatformJar) {
    $candidate = Join-Path $AndroidSdk "platforms\android-35\android.jar"
    if (Test-Path -LiteralPath $candidate) { $PlatformJar = $candidate }
    else {
        $found = Get-ChildItem -LiteralPath $AndroidSdk -Recurse -Filter "android.jar" -File -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
        if (-not $found) { throw "android.jar not found. Install platforms;android-35 or pass -PlatformJar." }
        $PlatformJar = $found.FullName
    }
}

$aapt2 = Join-Path $BuildToolsDir "aapt2.exe"
$zipalign = Join-Path $BuildToolsDir "zipalign.exe"
$d8Jar = Join-Path $BuildToolsDir "lib\d8.jar"
$apksignerJar = Join-Path $BuildToolsDir "lib\apksigner.jar"
foreach ($p in @($aapt2, $zipalign, $d8Jar, $apksignerJar, $PlatformJar)) { if (-not (Test-Path -LiteralPath $p)) { throw "Build tool not found: $p" } }

Write-Host "JDK:        $JavaHome"
Write-Host "BuildTools: $BuildToolsDir"
Write-Host "Platform:   $PlatformJar"

if (Test-Path -LiteralPath $buildDir) {
    $resolvedBuild = (Resolve-Path -LiteralPath $buildDir).Path
    $resolvedAndroid = (Resolve-Path -LiteralPath $androidDir).Path
    if (-not $resolvedBuild.StartsWith($resolvedAndroid + [IO.Path]::DirectorySeparatorChar)) { throw "Refusing to clean unexpected build directory: $resolvedBuild" }
    Remove-Item -LiteralPath $buildDir -Recurse -Force
}
$null = New-Item -ItemType Directory -Path $buildDir -Force
$assetsDir = Join-Path $buildDir "assets"
$assetsWww = Join-Path $assetsDir "www"
$null = New-Item -ItemType Directory -Path $assetsDir -Force
Copy-Item -LiteralPath $webDir -Destination $assetsWww -Recurse -Force
$genDir = Join-Path $buildDir "gen"
$classesDir = Join-Path $buildDir "classes"
$dexDir = Join-Path $buildDir "dex"
$null = New-Item -ItemType Directory -Path $genDir, $classesDir, $dexDir -Force

$resZip = Join-Path $buildDir "compiled-resources.zip"
$baseApk = Join-Path $buildDir "base.apk"

Write-Host "[1/7] Compiling resources..."
& $aapt2 compile --dir (Join-Path $androidDir "res") -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed ($LASTEXITCODE)" }

Write-Host "[2/7] Linking APK resources and assets..."
& $aapt2 link -o $baseApk -I $PlatformJar --manifest (Join-Path $androidDir "AndroidManifest.xml") -R $resZip --java $genDir --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed ($LASTEXITCODE)" }

Write-Host "[3/7] Compiling Java sources..."
$sources = @()
$sources += Get-ChildItem -LiteralPath (Join-Path $androidDir "java") -Filter "*.java" -Recurse -File | ForEach-Object { $_.FullName }
$sources += Get-ChildItem -LiteralPath $genDir -Filter "*.java" -Recurse -File | ForEach-Object { $_.FullName }
$argfile = Join-Path $buildDir "sources.txt"
($sources | ForEach-Object { '"' + ($_ -replace '\\', '/') + '"' }) | Set-Content -LiteralPath $argfile -Encoding ascii
& $javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -classpath $PlatformJar -d $classesDir "@$argfile"
if ($LASTEXITCODE -ne 0) { throw "javac failed ($LASTEXITCODE)" }

Write-Host "[4/7] Dexing..."
$classesJar = Join-Path $buildDir "classes.jar"
Push-Location -LiteralPath $classesDir
try { & $jar cf $classesJar . } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw "jar failed ($LASTEXITCODE)" }
& $java -Xmx1g -cp $d8Jar com.android.tools.r8.D8 --release --lib $PlatformJar --min-api 26 --output $dexDir $classesJar
if ($LASTEXITCODE -ne 0) { throw "d8 failed ($LASTEXITCODE)" }
$dexFile = Join-Path $dexDir "classes.dex"
if (-not (Test-Path -LiteralPath $dexFile)) { throw "classes.dex was not produced" }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($baseApk, "Update")
try {
    # Add assets with explicit forward-slash entry names. aapt2 -A on Windows writes
    # backslashes into zip entry names, which AssetManager cannot open on-device.
    Get-ChildItem -LiteralPath $assetsDir -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($assetsDir.Length + 1).Replace('\', '/')
        $entryName = 'assets/' + $rel
        $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal)
    }
    $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $dexFile, "classes.dex", [System.IO.Compression.CompressionLevel]::Optimal)
} finally { $zip.Dispose() }

Write-Host "[5/7] Aligning..."
$alignedApk = Join-Path $buildDir "aligned.apk"
& $zipalign -f -p 4 $baseApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed ($LASTEXITCODE)" }

Write-Host "[6/7] Signing..."
$keystore = Join-Path $projectRoot "tools\shike-release.keystore"
if (-not (Test-Path -LiteralPath $keystore)) {
    & $keytool -genkeypair -keystore $keystore -storetype PKCS12 -storepass "shike-release" -keypass "shike-release" -alias "shike" -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Shike, OU=Mobile, O=Shike, L=Shanghai, ST=Shanghai, C=CN"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed ($LASTEXITCODE)" }
}
$distDir = Join-Path $projectRoot "dist"
$null = New-Item -ItemType Directory -Path $distDir -Force
$outApk = Join-Path $distDir "shike-1.1.0.apk"
& $java -jar $apksignerJar sign --ks $keystore --ks-key-alias "shike" --ks-pass "pass:shike-release" --key-pass "pass:shike-release" --out $outApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed ($LASTEXITCODE)" }

Write-Host "[7/7] Verifying..."
& $java -jar $apksignerJar verify --verbose --print-certs $outApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed ($LASTEXITCODE)" }
& $aapt2 dump badging $outApk | Select-Object -First 4

$apk = Get-Item -LiteralPath $outApk
$hash = (Get-FileHash -LiteralPath $outApk -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Host ""
Write-Host "APK:    $($apk.FullName)"
Write-Host "Size:   $($apk.Length) bytes"
Write-Host "SHA256: $hash"
exit 0
