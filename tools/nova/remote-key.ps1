param([switch]$Provision, [switch]$Initialize)
$ErrorActionPreference = 'Stop'
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1"
$folder=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'NovaCommunity\Nova'
$file=Join-Path $folder 'relay.dpapi'
if(($Provision -or $Initialize) -and !(Test-Path -LiteralPath $file)){
    [void][IO.Directory]::CreateDirectory($folder)
    $bytes=New-Object byte[] 32
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try {$rng.GetBytes($bytes)}finally{$rng.Dispose()}
    $key=[Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    $secure=ConvertTo-SecureString $key -AsPlainText -Force
    $protected=ConvertFrom-SecureString $secure
    [IO.File]::WriteAllText($file,$protected)
}
if(!(Test-Path -LiteralPath $file)){throw 'This PC has not been provisioned.'}
$secure=ConvertTo-SecureString ([IO.File]::ReadAllText($file))
$key=[Net.NetworkCredential]::new('', $secure).Password
if($Provision){
    $sum=[Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes($key))
    [BitConverter]::ToString($sum).Replace('-','').ToLowerInvariant()
} else {
    if(![Console]::IsOutputRedirected){throw 'Use the NOVA launcher.'}
    [Console]::Out.Write($key)
}
