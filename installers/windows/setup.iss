; ================================================================
; PENA Agency Extension — Inno Setup 6 Script
;
; Что делает:
;   - Упаковывает расширение в полноценный .exe установщик
;   - Создаёт ярлык Bitrix24 (меню Пуск + опционально рабочий стол)
;   - Регистрирует ежедневное автообновление (Планировщик задач)
;   - Создаёт деинсталлятор (Панель управления → Приложения)
;
; Как скомпилировать:
;   Запустите build.bat
;
; Результат: ..\..\dist\BX24_Chat_Sorter_Windows_v<AppVersion>.exe
; ================================================================

#define AppName      "BX24 Chat Sorter"
#define AppVersion   "10.0.10"
#define AppPublisher "Dmitry Mikhailov"
#define AppURL       "https://github.com/dmikhailovspace-commits/bx24-extension"
#define TaskName     "PENAAgencyUpdater"
#define StageDir     "{localappdata}\PENA Agency\Extension.staged-installer"

[Setup]
; ВАЖНО: не менять AppId между версиями — иначе сломается обновление
AppId={{3F8E2A1C-B5D4-4E7F-A9C2-1D6B8F3E5A20}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} v{#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}/issues
AppUpdatesURL={#AppURL}/releases
; Устанавливаем в %LOCALAPPDATA% — права администратора НЕ требуются
DefaultDirName={localappdata}\PENA Agency\Extension
UninstallFilesDir={localappdata}\PENA Agency\Uninstall
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
WizardStyle=modern
ShowLanguageDialog=no
OutputDir=..\..\dist
OutputBaseFilename=BX24_Chat_Sorter_Windows_v{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
UninstallDisplayName={#AppName} v{#AppVersion}
UninstallDisplayIcon={app}\icons\icon128.png
CreateUninstallRegKey=yes

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
russian.WelcomeLabel1=Сортировщик чатов Bitrix24
russian.WelcomeLabel2=Расширение добавляет фильтрацию и сортировку чатов Bitrix24.%n%nУстановщик создаст:%n— ярлык запуска «Bitrix24 (Сортировщик чатов)» в меню Пуск%n— задачу автообновления (ежедневная проверка)%n%nНажмите «Далее», чтобы продолжить.
english.WelcomeLabel1=BX24 Chat Sorter for Bitrix24
english.WelcomeLabel2=Adds chat filtering and sorting to Bitrix24.%n%nThe installer will create:%n— "Bitrix24 (Сортировщик чатов)" shortcut in Start Menu%n— Auto-update task (daily check)%n%nClick Next to continue.
russian.FinishedHeadingLabel=Установка завершена
russian.FinishedLabel=Сортировщик чатов BX24 установлен.%nЗапускайте Bitrix24 через ярлык «Bitrix24 (Сортировщик чатов)» в меню Пуск.
english.FinishedHeadingLabel=Installation complete
english.FinishedLabel=BX24 Chat Sorter is installed.%nLaunch Bitrix24 via "Bitrix24 (Сортировщик чатов)" in the Start Menu.

[Files]
; Полный release сначала распаковывается в staging-каталог. updater.ps1
; проверяет его и публикует одним переключением каталогов.
Source: "..\..\extension\background.js";                DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\worker-v10_0_10.js";             DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\content.js";                   DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\native-catalog.js";            DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\native-interaction-state.js";  DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\native-time-control.js";        DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\native-lifecycle.js";          DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\dialog-repository.js";         DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\injected.js";                  DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\injected.css";                 DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\manifest.json";                DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\popup.html";                   DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\popup.js";                     DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "..\..\extension\fonts\*";                      DestDir: "{#StageDir}\fonts"; Flags: ignoreversion
Source: "..\..\extension\icons\*";                      DestDir: "{#StageDir}\icons"; Flags: ignoreversion
Source: "updater.ps1";                                  DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "pena_host.ps1";                                DestDir: "{#StageDir}"; Flags: ignoreversion
Source: "pena_host.bat";                                DestDir: "{#StageDir}"; Flags: ignoreversion

[InstallDelete]
Type: filesandordirs; Name: "{#StageDir}"

[Run]
; Сначала атомарно публикуем проверенный staging-каталог.
Filename: "powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{#StageDir}\updater.ps1"" -InstallFrom ""{#StageDir}"""; StatusMsg: "Установка файлов расширения..."; Flags: waituntilterminated runhidden
; Затем настраиваем ярлыки и автообновление уже из опубликованной версии.
Filename: "powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\updater.ps1"" -Setup"; WorkingDir: "{app}"; StatusMsg: "Настройка ярлыков и автообновления..."; Flags: waituntilterminated runhidden
; Postinstall-чекбоксы (показываются на финальном экране установщика):
Filename: "powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\updater.ps1"" -CreateDesktopShortcut"; Description: "Создать ярлык «Bitrix24 (Сортировщик чатов)» на рабочем столе"; Flags: postinstall skipifsilent runhidden
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\updater.ps1"" -Launch"; Description: "Запустить Bitrix24 с расширением"; Flags: postinstall skipifsilent unchecked runhidden

[UninstallRun]
; Снимаем задачу Планировщика при удалении
Filename: "powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command ""Unregister-ScheduledTask -TaskName '{#TaskName}' -Confirm:$false -ErrorAction SilentlyContinue"""; Flags: runhidden waituntilterminated; RunOnceId: "RemovePENAAgencyUpdaterTask"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
Type: dirifempty;     Name: "{userappdata}\Microsoft\Windows\Start Menu\Programs\BX24 Chat Sorter"

[Code]
// Удаляем ярлыки при деинсталляции
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Desktop, StartMenu: String;
begin
  if CurUninstallStep = usPostUninstall then begin
    Desktop   := ExpandConstant('{userdesktop}\Bitrix24 (Сортировщик чатов).lnk');
    StartMenu := ExpandConstant('{userappdata}\Microsoft\Windows\Start Menu\Programs\BX24 Chat Sorter\Bitrix24 (Сортировщик чатов).lnk');
    if FileExists(Desktop)   then DeleteFile(Desktop);
    if FileExists(StartMenu) then DeleteFile(StartMenu);
  end;
end;
