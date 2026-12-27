param(
  [string]$Device = 'emulator-5558',
  [ValidateSet('full','navigation','reload','corpus','corpus-ai','corpus-preview','corpus-provider','vocab-import','all')]
  [string]$Phase = 'full',
  [switch]$Preview,
  [switch]$ResetPreview,
  [string]$ToolsRoot = "$env:LOCALAPPDATA\MyTranslateAndroid\tools"
)
$ErrorActionPreference = 'Stop'
if ($Device -notmatch '^emulator-[0-9]+$') { throw 'These checks may only run on a disposable emulator.' }
Set-Location (Split-Path $PSScriptRoot -Parent)
$tools = $ToolsRoot
$signing = if ($Preview) { "$env:LOCALAPPDATA\MyTranslateAndroid\preview-signing" } else { "$env:LOCALAPPDATA\MyTranslateAndroid\signing" }
$packageName = if ($Preview) { 'com.mytranslate.mobile.preview' } else { 'com.mytranslate.mobile' }
$testPackage = "$packageName.tests"
$adb = "$tools\platform-tools\platform-tools\adb.exe"
if ((& $adb -s $Device shell getprop ro.kernel.qemu) -ne '1') { throw 'This test requires a disposable emulator.' }
$installed = & $adb -s $Device shell pm path $packageName
if (!$installed -or $installed -notmatch '^package:') { throw 'Install the current target APK before running tests.' }
if ($Phase -eq 'all') {
  if (!$Preview -or !$ResetPreview -or !$PSBoundParameters.ContainsKey('Device')) {
    throw 'The full suite clears preview data. Specify -Preview -ResetPreview and an explicit disposable emulator -Device.'
  }
  $version = (Get-Content -Raw -Encoding UTF8 package.json | ConvertFrom-Json).version
  $apk = "release/reading-workspace/android/My-Translate-Preview-$version.apk"
  $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash
  if ($installed -isnot [string] -or $installed -notmatch '^package:(/data/app/[a-zA-Z0-9._~=/+-]+/base\.apk)$') {
    throw 'Expected a single installed preview APK.'
  }
  $actual = & $adb -s $Device shell sha256sum $Matches[1]
  if ($LASTEXITCODE -ne 0 -or !$actual -or ($actual -split '\s+')[0] -ne $hash) {
    throw 'The installed preview does not match the local APK. Install the current build.'
  }
  Write-Output "Verified $Device $packageName $hash"
}
$bt = "$tools\build-tools\android-15"
$androidJar = "$tools\platform\android-35\android.jar"
$java = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { Split-Path (Split-Path (Get-Command javac.exe).Source -Parent) -Parent }
$work = Join-Path $env:TEMP ('opencode\android-test-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force "$work\classes", "$work\dex", "$work\assets", 'docs\qa-android' | Out-Null
function Run([string]$Executable, [string[]]$Arguments) { & $Executable @Arguments; if ($LASTEXITCODE) { throw "$Executable failed: $LASTEXITCODE" } }
$manifest = Get-Content -Raw -Encoding UTF8 android/tests/AndroidManifest.xml
$manifest = $manifest.Replace('package="com.mytranslate.mobile.tests"', "package=`"$testPackage`"").
  Replace('android:targetPackage="com.mytranslate.mobile"', "android:targetPackage=`"$packageName`"")
[IO.File]::WriteAllText("$work\AndroidManifest.xml", $manifest)
Run "$bt\aapt2.exe" @('link', '-o', "$work\test.apk", '-I', $androidJar, '--manifest', "$work\AndroidManifest.xml")
Run "$java\bin\keytool.exe" @('-J-Dkeystore.pkcs12.legacy','-genkeypair','-keystore',"$work\assets\model.p12",'-storetype','PKCS12','-storepass','test-only-password','-alias','model','-keyalg','RSA','-validity','2','-dname','CN=localhost','-ext','SAN=dns:localhost')
Run "$java\bin\jar.exe" @('uf', "$work\test.apk", '-C', $work, 'assets')
Run "$java\bin\javac.exe" @('-encoding', 'UTF-8', '-source', '8', '-target', '8', '-classpath', $androidJar, '-d', "$work\classes", 'android/tests/SmokeTest.java', 'android/tests/MockModel.java')
Run "$java\bin\jar.exe" @('cf', "$work\test.jar", '-C', "$work\classes", '.')
Run "$java\bin\java.exe" @('-cp', "$bt\lib\d8.jar", 'com.android.tools.r8.D8', '--lib', $androidJar, '--min-api', '26', '--output', "$work\dex", "$work\test.jar")
Run "$java\bin\jar.exe" @('uf', "$work\test.apk", '-C', "$work\dex", 'classes.dex')
Run "$bt\zipalign.exe" @('-f', '4', "$work\test.apk", "$work\aligned.apk")
$secret = Get-Content "$signing\password.dpapi" | ConvertTo-SecureString
$env:MY_TRANSLATE_SIGN_PASSWORD = [Net.NetworkCredential]::new('', $secret).Password
try { Run "$java\bin\java.exe" @('-jar', "$bt\lib\apksigner.jar", 'sign', '--ks', "$signing\release.jks", '--ks-pass', 'env:MY_TRANSLATE_SIGN_PASSWORD', '--out', "$work\signed.apk", "$work\aligned.apk") }
finally { Remove-Item Env:\MY_TRANSLATE_SIGN_PASSWORD }
Run $adb @('-s', $Device, 'install', '--no-incremental', '-r', "$work\signed.apk")
$api = (& $adb -s $Device shell getprop ro.build.version.sdk).Trim()
function Invoke-Scenario([string]$Phase) {
  $captures = "ReadingQA-$([Guid]::NewGuid().ToString('N'))"
  $output = & $adb -s $Device shell am instrument -w -e phase $Phase -e captures $captures "$testPackage/com.mytranslate.mobile.tests.SmokeTest"
  $exitCode = $LASTEXITCODE
  $output | Tee-Object -FilePath "docs/qa-android/$Device-$Phase.txt"
  if ($api -eq '30' -and $Phase -in @('full','vocab-import')) {
    New-Item -ItemType Directory -Force "docs/qa-android/$Device/files" | Out-Null
    Run $adb @('-s', $Device, 'pull', "/sdcard/Pictures/$captures/.", "docs/qa-android/$Device/files")
  } elseif ($api -ne '30' -and $Phase -in @('full','reload','vocab-import')) {
    New-Item -ItemType Directory -Force "docs/qa-android/$Device" | Out-Null
    Run $adb @('-s', $Device, 'pull', "/sdcard/Android/data/$packageName/files", "docs/qa-android/$Device")
  }
  if ($exitCode -ne 0 -or ($output -join "`n") -notmatch 'ANDROID_CHECKS_PASSED' -or ($output -join "`n") -match 'FAIL') {
    throw "Android instrumentation failed at $Phase"
  }
}
if ($Phase -ne 'all') { Invoke-Scenario $Phase; return }

foreach ($scenario in @('full', 'reload', 'vocab-import', 'corpus', 'corpus-ai', 'corpus-preview', 'corpus-provider')) {
  if ((& $adb -s $Device shell getprop ro.kernel.qemu) -ne '1') { throw 'Emulator disconnected.' }
  if ($scenario -eq 'reload') {
    Run $adb @('-s', $Device, 'shell', 'am', 'force-stop', $packageName)
  } else {
    $result = & $adb -s $Device shell pm clear com.mytranslate.mobile.preview
    if ($LASTEXITCODE -ne 0 -or $result -ne 'Success') { throw 'Could not reset the preview test profile.' }
  }
  Invoke-Scenario $scenario
  Write-Output "[android] PASS $scenario"
}
