#define Version "2.28.0"
[Setup]
AppId=NovaCommunity.Nova.Desktop
AppName=NOVA Community
AppVersion={#Version}
AppPublisher=极艺贝
DefaultDirName={localappdata}\Programs\NovaCommunity\NOVA
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
MinVersion=10.0
UsePreviousAppDir=yes
UsePreviousTasks=no
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
ShowLanguageDialog=no
WizardStyle=modern
WizardSizePercent=105
SetupIconFile={#Build}\nova.ico
UninstallDisplayIcon={app}\NOVA.exe
UninstallDisplayName=NOVA Community 电脑端
AppMutex=Local\NovaCommunity.Nova.Desktop.Tray
CloseApplications=no
Compression=lzma2/fast
SolidCompression=yes
OutputDir={#Output}
OutputBaseFilename=engine
VersionInfoCompany=极艺贝
VersionInfoDescription=NOVA 电脑端安装程序
VersionInfoVersion={#Version}.0
[LangOptions]
DialogFontName=Microsoft YaHei UI
DialogFontSize=9
[Messages]
SetupWindowTitle=安装 %1
SetupAppTitle=安装程序
SetupAppRunningError=NOVA 正在运行。请先从右下角托盘停止服务并退出，然后再安装。
UninstallAppRunningError=NOVA 正在运行。请先从右下角托盘停止服务并退出，然后再卸载。
WizardSelectTasks=NOVA Community　·　电脑端
SelectTasksDesc=让手机连接这台电脑上的 Codex
SelectTasksLabel2=仅为当前用户安装。可在接入中心安装 Codex，登录后扫码绑定手机。%n设备绑定和历史会话将保留。
ButtonNext=一键安装
ButtonInstall=一键安装
ButtonCancel=取消
ButtonOK=确定
ButtonYes=是
ButtonNo=否
ButtonBack=上一步
ButtonFinish=完成
ExitSetupTitle=退出安装
ExitSetupMessage=安装尚未完成。确定退出吗？
WizardPreparing=正在准备安装
WizardInstalling=正在安装 NOVA
InstallingLabel=正在安装电脑端和运行环境，请稍候。
StatusCreateDirs=正在创建目录…
StatusExtractFiles=正在安装程序文件…
StatusCreateIcons=正在创建快捷方式…
StatusSavingUninstall=正在保存卸载信息…
StatusRunProgram=正在完成安装…
StatusRollback=正在撤销更改…
UninstallAppTitle=卸载
UninstallAppFullTitle=卸载 %1
ConfirmUninstall=确定卸载 %1 吗？设备绑定、个人配置和项目文件会保留。
UninstallStatusLabel=正在卸载 %1，请稍候。
UninstalledAll=%1 已卸载。
WizardUninstalling=正在卸载
StatusUninstalling=正在卸载 %1…
[Tasks]
Name: "startup"; Description: "登录 Windows 后自动启动，静默常驻托盘"; GroupDescription: "启动选项"; Flags: unchecked
Name: "desktop"; Description: "创建桌面快捷方式"; GroupDescription: "启动选项"
[Files]
Source: "{#Build}\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
[Icons]
Name: "{userprograms}\NOVA Community"; Filename: "{app}\NOVA.exe"; WorkingDir: "{app}"
Name: "{userdesktop}\NOVA Community"; Filename: "{app}\NOVA.exe"; WorkingDir: "{app}"; Tasks: desktop
[Run]
Filename: "{app}\NOVA.exe"; Flags: nowait skipifsilent
[UninstallRun]
Filename: "{app}\NOVA.exe"; Parameters: "--uninstall"; Flags: waituntilterminated; RunOnceId: "NovaRemoveStartup"
[Code]
procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
var
  Progress: Integer;
begin
  if MaxProgress > 0 then begin
    Progress := 10 + Round(82.0 * CurProgress / MaxProgress);
    SaveStringToFile(ExpandConstant('{src}\progress'),IntToStr(Progress),False);
  end;
end;
procedure CurStepChanged(CurStep: TSetupStep);
var
  Option: String;
  ExitCode: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    if WizardIsTaskSelected('startup') then Option := '--startup-on' else Option := '--startup-off';
    if not Exec(ExpandConstant('{app}\NOVA.exe'), Option, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then
      SuppressibleMsgBox('自启选项未能保存。请在系统托盘中重新设置。', mbError, MB_OK, IDOK);
  end;
end;
