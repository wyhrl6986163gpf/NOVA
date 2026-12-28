param([string]$Compiler, [string]$NodeLicense)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..\..").Path
$tools=Join-Path $root 'release\nova\desktop-build'
if(!$Compiler){$Compiler=Join-Path $tools 'compiler\ISCC.exe'}
if(!$NodeLicense){$NodeLicense=Join-Path $tools 'node-LICENSE'}
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if((& $node -p 'process.arch') -ne 'x64' -or (& $node -p 'process.version') -ne 'v24.15.0'){throw 'Use Node.js 24.15.0 x64'}
if((Get-FileHash -LiteralPath $NodeLicense).Hash -ne '4573185D56580DA2B890BA34A85A409257640F1C5632EADE4300137266194D18'){throw 'Expected Node.js v24.15.0 LICENSE'}
$sig=Get-AuthenticodeSignature $node
if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike 'CN=OpenJS Foundation,*'){throw 'Unexpected runtime signer'}
$stage=Join-Path $tools ([guid]::NewGuid().ToString('N'))
$app=Join-Path $stage 'app'
New-Item -Type Directory -Path "$app\tools\nova","$app\src\nova" -Force|Out-Null
Copy-Item -LiteralPath $node -Destination "$app\node.exe"
Copy-Item -LiteralPath "$root\LICENSE" -Destination "$app\LICENSE.txt"
Copy-Item -LiteralPath "$root\THIRD_PARTY_NOTICES.md" -Destination $app
Copy-Item -LiteralPath "$root\licenses" -Destination $app -Recurse
Copy-Item -LiteralPath $NodeLicense -Destination "$app\Node-LICENSE.txt"
$modules='acp-options','agent-registry','agent-platform','connection-center','workbuddy','workbuddy-projects','agent-setup','agents','cursor-acp','cursor-control','cursor-history','attachments','background','codex','desktop','hub','monitor','phone-approvals','phone-control','projects','remote-credential','remote-host','remote','supervisor','task-stats','thread-settings','uploads','usage'
$publicFiles='agents.ps1','binding.ps1','composer-settings.ps1','remote-key.ps1'
foreach($file in ($publicFiles+@($modules|ForEach-Object { "$_.mjs" }))){
    Copy-Item -LiteralPath "$root\tools\nova\$file" -Destination "$app\tools\nova"
}
Copy-Item -LiteralPath "$root\src\nova\secure-link.mjs" -Destination "$app\src\nova"
$deps=@{
 'qrcode'=@('lib','license')
 'qrcode\node_modules\pngjs'=@('lib','LICENSE')
 'dijkstrajs'=@('dijkstra.js','LICENSE.md')
 'jose'=@('dist\webapi','LICENSE.md')
}
foreach($dep in $deps.Keys){
    $from=$dep
    if($dep.EndsWith('pngjs') -and !(Test-Path "$root\node_modules\$dep")){$from='pngjs'}
    foreach($file in ($deps[$dep]+@('package.json'))){
        $dest=Join-Path "$app\node_modules\$dep" $file
        New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent)|Out-Null
        Copy-Item -LiteralPath "$root\node_modules\$from\$file" -Destination $dest -Recurse
    }
}
Add-Type -AssemblyName System.Drawing
$bitmap=[Drawing.Bitmap]::new(256,256)
$g=[Drawing.Graphics]::FromImage($bitmap)
$g.SmoothingMode='AntiAlias'
$g.ScaleTransform(6.4,6.4)
$bg=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(10,21,43))
$g.FillEllipse($bg,0,0,40,40)
$g.TranslateTransform(4,4)
$g.ScaleTransform(0.8,0.8)
function Add-MarkPolygon([string]$Color, [int[]]$Points){
  $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($Color))
  $poly=for($i=0;$i -lt $Points.Length;$i+=2){[Drawing.Point]::new($Points[$i],$Points[$i+1])}
  $g.FillPolygon($brush,[Drawing.Point[]]$poly)
  $brush.Dispose()
}
Add-MarkPolygon '#75eeff' @(1,32,12,6,19,6,7,32)
Add-MarkPolygon '#75eeff' @(13,18,16,11,26,31,19,31)
Add-MarkPolygon '#b196ff' @(21,7,28,7,32,16,29,23)
Add-MarkPolygon '#b196ff' @(23,33,35,7,40,7,30,33)
$png=[IO.MemoryStream]::new()
$bitmap.Save($png,[Drawing.Imaging.ImageFormat]::Png)
$g.Dispose();$bitmap.Dispose();$bg.Dispose()
$ico=[IO.BinaryWriter]::new([IO.File]::Create("$stage\nova.ico"))
$ico.Write([byte[]]@(0,0,1,0,1,0,0,0,0,0,1,0,32,0))
$ico.Write([int]$png.Length);$ico.Write([int]22);$ico.Write($png.ToArray())
$ico.Dispose();$png.Dispose()
$f="$env:windir\Microsoft.NET\Framework64\v4.0.30319"
$refs=@("/r:$f\WPF\PresentationFramework.dll","/r:$f\WPF\PresentationCore.dll","/r:$f\WPF\WindowsBase.dll",'/r:System.Xaml.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:Microsoft.CSharp.dll')
$options=@('/utf8output','/nologo','/target:winexe','/platform:x64','/codepage:65001','/optimize+',"/win32icon:$stage\nova.ico","/win32manifest:$PSScriptRoot\app.manifest")
& "$f\csc.exe" @options @refs "/out:$app\NOVA.exe" "$PSScriptRoot\Design.cs" "$PSScriptRoot\Tray.cs"
if($LASTEXITCODE -ne 0){throw 'Tray build failed'}
& "$f\csc.exe" /nologo /platform:x64 /codepage:65001 /target:exe /optimize+ /r:Accessibility.dll /r:System.Web.Extensions.dll "/out:$app\NOVA.WorkBuddy.exe" "$PSScriptRoot\WorkBuddy.cs"
if($LASTEXITCODE -ne 0){throw 'WorkBuddy bridge build failed'}
Push-Location $app
try{
  & "$app\node.exe" --input-type=module -e "import './tools/nova/remote-host.mjs';import './tools/nova/hub.mjs';import qr from 'qrcode';await qr.toDataURL('NOVA'); console.log('Runtime dependencies OK')"
  if($LASTEXITCODE -ne 0){throw 'Runtime smoke test failed'}
}finally{Pop-Location}
& $Compiler /Q "/DBuild=$stage" "/DOutput=$stage" "$PSScriptRoot\NOVA.iss"
if($LASTEXITCODE -ne 0){throw 'Installer build failed'}
& "$f\csc.exe" @options @refs "/out:$root\release\nova\NOVA-Setup-2.28.0-x64.exe" "/resource:$stage\engine.exe,engine" "$PSScriptRoot\Design.cs" "$PSScriptRoot\Setup.cs"
if($LASTEXITCODE -ne 0){throw 'Native setup build failed'}
Write-Output "Staging: $stage"
Get-FileHash -LiteralPath "$root\release\nova\NOVA-Setup-2.28.0-x64.exe"
