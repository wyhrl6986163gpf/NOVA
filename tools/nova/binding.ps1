param([ValidateSet('load','save')]$Action)
$ErrorActionPreference='Stop'
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1"
$folder=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'NovaCommunity\Nova'
$file=Join-Path $folder 'binding.dpapi'
if(![Console]::IsOutputRedirected){throw 'Use NOVA desktop.'}
if($Action -eq 'load'){
    if(Test-Path -LiteralPath $file){
        $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($file))
        [Console]::Out.Write([Net.NetworkCredential]::new('', $secure).Password)
    }
    exit
}
if($Action -ne 'save' -or ![Console]::IsInputRedirected){throw 'Missing binding.'}
$secure=ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force
$protected=ConvertFrom-SecureString $secure
$temp=Join-Path $folder ([IO.Path]::GetRandomFileName())
try {
    [IO.File]::WriteAllText($temp,$protected)
    if([IO.File]::Exists($file)){[IO.File]::Replace($temp,$file,[System.Management.Automation.Language.NullString]::Value)}
    else{[IO.File]::Move($temp,$file)}
}finally{
    if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}
}
