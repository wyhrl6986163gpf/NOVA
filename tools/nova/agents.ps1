param([ValidateSet('status','cursor','codex','workbuddy','doubao','install-codex','install-cursor','install-workbuddy','check-sources')][string]$Action='status')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$session=(Get-Process -Id $PID).SessionId
function Get-DesktopApp([string]$Id){
    if($Id -eq 'doubao'){
        $candidate=Join-Path $env:LOCALAPPDATA 'DoubaoWork\Application\app\DoubaoWork.exe'
        if((Test-Path -LiteralPath $candidate -PathType Leaf) -and (Get-Item -LiteralPath $candidate).VersionInfo.ProductName -eq 'DoubaoWork'){return $candidate}
        return
    }
    $package=$null
    if($Id -eq 'codex'){
        $package=Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Where-Object {$_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0'} | Select-Object -First 1
        if(!$package){return}
        $app=($package|Get-AppxPackageManifest).Package.Applications.Application | Where-Object {$_.Id -eq 'App'}|Select-Object -First 1
        if(!$app -or $app.Executable -notmatch '^app[\\/](ChatGPT|Codex)\.exe$'){return}
        $exe=Join-Path $package.InstallLocation $app.Executable
        if(Test-Path -LiteralPath $exe -PathType Leaf){return $exe}
        return
    }
    $name=if($Id -eq 'cursor'){'Cursor'}else{'WorkBuddy'}
    $roots=@("$env:LOCALAPPDATA\Programs\$name","$env:LOCALAPPDATA\$name","$env:ProgramFiles\$name")
    foreach($vol in [IO.DriveInfo]::GetDrives()){
        if($vol.DriveType -eq 'Fixed'){$roots+=Join-Path $vol.Name "Application\$name"}
    }
    foreach($key in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall')){
        foreach($entry in Get-ChildItem -LiteralPath $key -ErrorAction SilentlyContinue){
            if($entry.GetValue('DisplayName') -like "$name*" -and $entry.GetValue('InstallLocation') -match '^[A-Za-z]:\\'){$roots+=$entry.GetValue('InstallLocation')}
        }
    }
    foreach($root in $roots){
        try {
            $exe=Join-Path $root "$name.exe"
            $item=Get-Item -LiteralPath $exe -ErrorAction Stop
            if($item.VersionInfo.ProductName -eq $name){return $item.FullName}
        }catch{}
    }
}
function Test-ActiveApp([string]$Exe){
    $name=[IO.Path]::GetFileNameWithoutExtension($Exe)
    $names=if($name -eq 'WorkBuddy'){@('WorkBuddy','WorkBuddy-app')}else{@($name)}
    foreach($p in Get-Process -Name $names -ErrorAction SilentlyContinue){
        if($p.SessionId -ne $session -or !$p.Path){continue}
        if($p.Path -eq $Exe){return $true}
        if($name -eq 'WorkBuddy' -and $p.Path.StartsWith(((Split-Path -Parent $Exe)+'\versions\'),[StringComparison]::OrdinalIgnoreCase)){return $true}
    }
    return $false
}
# Only the desktop control channel can request installation. No URLs, command
# fragments, paths or package names arrive from a phone or a web page.
function Get-NovaInstaller {
    $pkg=Get-AppxPackage -Name Microsoft.DesktopAppInstaller | Where-Object {$_.PackageFamilyName -eq 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe'} | Select-Object -First 1
    if(!$pkg){throw 'App Installer unavailable'}
    $exe=Join-Path $pkg.InstallLocation 'winget.exe'
    if((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne 'Valid'){throw 'Invalid App Installer signature'}
    return $exe
}
function Assert-NovaSource([string]$Exe,[string]$Source){
    $json=& $Exe source export --name $Source
    if($LASTEXITCODE -ne 0){throw 'Source unavailable'}
    $s=($json -join '') | ConvertFrom-Json
    $url=if($Source -eq 'msstore'){'https://storeedgefd.dsx.mp.microsoft.com/v9.0'}else{'https://cdn.winget.microsoft.com/cache'}
    $key=if($Source -eq 'msstore'){'StoreEdgeFD'}else{'Microsoft.Winget.Source_8wekyb3d8bbwe'}
    if($s.Name -cne $Source -or $s.Arg -cne $url -or $s.Identifier -cne $key -or $s.TrustLevel -notcontains 'Trusted'){throw 'Unexpected installation source'}
}
if($Action -eq 'check-sources'){
    $exe=Get-NovaInstaller
    Assert-NovaSource $exe 'msstore'
    Assert-NovaSource $exe 'winget'
    Write-Output '{"verified":true}'
    exit 0
}
if($Action.StartsWith('install-')){
    $id=$Action.Substring(8)
    if(!(Get-DesktopApp $id)){
        $exe=Get-NovaInstaller
        $source=if($id -eq 'codex'){'msstore'}else{'winget'}
        $package=@{codex='9PLM9XGG6VKS';cursor='Anysphere.Cursor';workbuddy='Tencent.WorkBuddy'}[$id]
        Assert-NovaSource $exe $source
        & $exe install --id $package --exact --source $source --no-upgrade --disable-interactivity | Out-Null
        if($LASTEXITCODE -ne 0){throw 'Installation requires attention'}
    }
    if(!(Get-DesktopApp $id)){throw 'Expected application not detected'}
}
$rows=foreach($id in 'codex','cursor','workbuddy','doubao'){
    $exe=Get-DesktopApp $id
    $state=if(!$exe){'missing'}elseif(Test-ActiveApp $exe){'running'}else{'stopped'}
    if($Action -eq $id -and $state -eq 'stopped'){
        if($id -eq 'codex'){
            Start-Process -FilePath "$env:WINDIR\explorer.exe" -ArgumentList 'shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App' -WindowStyle Normal
        }else{
            $sign=Get-AuthenticodeSignature -LiteralPath $exe
            $publisher=if($id -eq 'doubao'){-join [char[]]@(0x5317,0x4eac,0x6625,0x7530,0x77e5,0x97f5,0x79d1,0x6280,0x6709,0x9650,0x516c,0x53f8)}elseif($id -eq 'cursor'){'Anysphere, Inc.'}else{'Tencent Technology (Shenzhen) Company Limited'}
            if($sign.Status -ne 'Valid' -or $sign.SignerCertificate.GetNameInfo('SimpleName',$false) -ne $publisher){throw 'Untrusted executable'}
            if(!(Test-ActiveApp $exe)){Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -WindowStyle Normal}
        }
        $state='starting'
    }
    [pscustomobject]@{id=$id;state=$state}
}
ConvertTo-Json -InputObject @($rows) -Compress
