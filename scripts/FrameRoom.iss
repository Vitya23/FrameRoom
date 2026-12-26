; Build the setup around the very same EXE that the signed updater installs.
#define Host "..\dist\desktop\FrameRoom.exe"
#define Version GetStringFileInfo(Host, "ProductVersion")
#define Model "FrameRoom.Desktop"
#define Running "Local\FrameRoom.Desktop.Running"
#ifdef IsolatedTest
  ; Only test builds change the shell folders. A release never accepts a
  ; runtime flag for this. Place the entire fixture beside the test installer.
  #define Base "{src}\Local"
  #define Programs "{src}\Start"
  #define Desktop "{src}\Desktop"
  #define Startup "{src}\Startup"
#else
  #define Base "{localappdata}"
  #define Programs "{userprograms}"
  #define Desktop "{userdesktop}"
  #define Startup "{userstartup}"
#endif

[Setup]
SetupArchitecture=x64
MinVersion=10.0.19045
PrivilegesRequired=lowest
AppName=FrameRoom
AppVersion={#Version}
AppPublisher=FrameRoom
AppPublisherURL=https://github.com/Vitya23/FrameRoom
AppSupportURL=https://github.com/Vitya23/FrameRoom/issues
AppUpdatesURL=https://github.com/Vitya23/FrameRoom/releases
VersionInfoVersion={#Version}.0
VersionInfoDescription=Установка FrameRoom
VersionInfoProductName=FrameRoom
UninstallDisplayIcon={app}\FrameRoom.exe
UninstallDisplayName=FrameRoom
DefaultDirName={#Base}\Programs\FrameRoom
UsePreviousAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
SetupIconFile=..\src\FrameRoom.ico
WizardStyle=modern dynamic
Compression=lzma2
SolidCompression=yes
OutputDir=..\dist\desktop
AppMutex={#Running}
SetupMutex=Local\FrameRoom.Desktop.Setup
CloseApplications=no
RestartApplications=no
#ifdef IsolatedTest
AppId=FrameRoom.IsolatedTest
OutputBaseFilename=TestSetup
CreateUninstallRegKey=no
UsePreviousTasks=no
#else
AppId={#Model}
OutputBaseFilename=FrameRoomSetup
#endif

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Messages]
ConfirmUninstall=Удалить FrameRoom и его ярлыки?%n%nПрофиль, друзья, комнаты и настройки останутся на этом компьютере.
SetupAppRunningError=Сейчас работает FrameRoom. Завершите показ и выйдите из приложения через значок в трее. Затем нажмите «ОК», чтобы продолжить, или «Отмена», чтобы вернуться к установке позже.
UninstallAppRunningError=Сейчас работает FrameRoom. Завершите показ и выйдите из приложения через значок в трее. Затем нажмите «ОК», чтобы продолжить, или «Отмена», чтобы оставить приложение.

[Tasks]
Name: desktop; Description: "Создать ярлык на рабочем столе"; GroupDescription: "Ярлык в меню «Пуск» появится автоматически"; Flags: unchecked
Name: manual; Description: "Не запускать автоматически"; GroupDescription: "При входе в Windows"; Flags: exclusive
Name: window; Description: "Открывать окно FrameRoom"; GroupDescription: "При входе в Windows"; Flags: exclusive unchecked
Name: tray; Description: "Запускать в трее для приёма приглашений"; GroupDescription: "При входе в Windows"; Flags: exclusive unchecked
Name: idle; Description: "Запускать в трее без подключения до открытия окна"; GroupDescription: "При входе в Windows"; Flags: exclusive unchecked

[Files]
Source: "{#Host}"; DestDir: "{app}"; Flags: replacesameversion

[Icons]
Name: "{#Programs}\FrameRoom"; Filename: "{app}\FrameRoom.exe"; WorkingDir: "{app}"; AppUserModelID: "{#Model}"
Name: "{#Desktop}\FrameRoom"; Filename: "{app}\FrameRoom.exe"; WorkingDir: "{app}"; AppUserModelID: "{#Model}"; Tasks: desktop
Name: "{#Startup}\FrameRoom"; Filename: "{app}\FrameRoom.exe"; WorkingDir: "{app}"; AppUserModelID: "{#Model}"; Parameters: "{code:StartupOptions}"; Tasks: window or tray or idle

#ifndef IsolatedTest
[Run]
Filename: "{app}\FrameRoom.exe"; Description: "Открыть FrameRoom"; Flags: postinstall nowait skipifsilent
#endif

[Code]
function StartupOptions(Param: String): String;
begin
  if WizardIsTaskSelected('idle') then Result := '--tray-idle'
  else if WizardIsTaskSelected('tray') then Result := '--tray'
  else Result := '--startup';
end;

function HasWebView(Root: Integer): Boolean;
var
  Version: String;
begin
  Result := RegQueryStringValue(Root,
    'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'pv', Version) and (Version <> '') and (Version <> '0.0.0.0');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Revision: Cardinal;
  OS: TWindowsVersion;
  Current, Requested: Int64;
begin
  Result := '';
  GetWindowsVersionEx(OS);
  if CheckForMutexes('{#Running}') then
    Result := 'Завершите показ и выйдите из FrameRoom через значок в трее.'
  else if (OS.Build = 19045) and
    RegQueryDWordValue(HKLM64, 'Software\Microsoft\Windows NT\CurrentVersion', 'UBR', Revision) and
    (Revision < 4046) then
    Result := 'Обновите Windows 10 до сборки 19045.4046 или более новой.'
  else if not IsDotNetInstalled(net48, 0) then
    Result := 'Установите Microsoft .NET Framework 4.8 и повторите попытку.'
  else if not (HasWebView(HKLM32) or HasWebView(HKCU)) then
    Result := 'Установите Microsoft Edge WebView2 Runtime с сайта https://developer.microsoft.com/microsoft-edge/webview2/ и повторите попытку.'
  else if GetPackedVersion(ExpandConstant('{app}\FrameRoom.exe'), Current) and
    StrToVersion('{#Version}.0', Requested) and (ComparePackedVersion(Current, Requested) > 0) then
    Result := 'На компьютере уже установлена более новая версия FrameRoom.';
end;

// When changing the tasks on a second install, remove only a link to our
// own executable. Do not delete another program's shortcut by name.
procedure RemoveOwnShortcut(Name: String);
var
  Shell, Link: Variant;
begin
  if not FileExists(Name) then exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Link := Shell.CreateShortcut(Name);
    if CompareText(Link.TargetPath, ExpandConstant('{app}\FrameRoom.exe')) = 0 then
      DeleteFile(Name);
  except
    Log('Could not inspect shortcut ' + Name);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    if not WizardIsTaskSelected('desktop') then
      RemoveOwnShortcut(ExpandConstant('{#Desktop}\FrameRoom.lnk'));
    if WizardIsTaskSelected('manual') then
      RemoveOwnShortcut(ExpandConstant('{#Startup}\FrameRoom.lnk'));
  end;
end;
