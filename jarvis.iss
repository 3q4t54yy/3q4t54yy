; Inno Setup 6 Script — JARVIS Personal AI Desktop Assistant (x64)
#ifndef MyAppVersion
  #define MyAppVersion "1.1.0"
#endif

[Setup]
AppId={{9A3F2B7C-4D1E-4982-8B10-4D7E21F0C8A1}
AppName=JARVIS Assistant
AppVersion={#MyAppVersion}
VersionInfoVersion={#MyAppVersion}
AppPublisher=JARVIS Desktop Project
DefaultDirName={autopf}\JARVIS Assistant
DefaultGroupName=JARVIS Assistant
AllowNoIcons=yes
CloseApplications=force
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=Output
OutputBaseFilename=JARVIS-Setup-x64
SetupIconFile=jarvis.ico
UninstallDisplayIcon={app}\JARVIS.exe
Compression=lzma
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "startup"; Description: "Запускать JARVIS в фоновом режиме при входе в Windows"; GroupDescription: "Автозапуск:"

[Files]
Source: "dist\JARVIS.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "README-RU.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\JARVIS Assistant"; Filename: "{app}\JARVIS.exe"
Name: "{autodesktop}\JARVIS Assistant"; Filename: "{app}\JARVIS.exe"; Tasks: desktopicon
Name: "{userstartup}\JARVIS Assistant"; Filename: "{app}\JARVIS.exe"; Parameters: "--background"; Tasks: startup

[Run]
Filename: "{app}\JARVIS.exe"; Description: "Запустить JARVIS сейчас"; Flags: nowait postinstall skipifsilent
