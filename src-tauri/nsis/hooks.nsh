!include "nsDialogs.nsh"
!include "LogicLib.nsh"

Var SubscriptionDialog
Var SubscriptionIntroLabel
Var SubscriptionInput
Var SubscriptionHintLabel
Var SubscriptionValue

!macro NSIS_HOOK_PREFINISHPAGE
  Page custom PageSubscriptionCreate PageSubscriptionLeave

  Function PageSubscriptionCreate
    ${If} $PassiveMode = 1
    ${OrIf} $UpdateMode = 1
      Abort
    ${EndIf}

    ${If} $LANGUAGE == 1049
      !insertmacro MUI_HEADER_TEXT "Подписка VPN (необязательно)" "Укажите ссылку подписки SA05 для автоматической настройки при запуске."
    ${Else}
      !insertmacro MUI_HEADER_TEXT "VPN Subscription (Optional)" "Enter your SA05 subscription link to configure the app automatically."
    ${EndIf}

    nsDialogs::Create 1018
    Pop $SubscriptionDialog
    ${If} $SubscriptionDialog == error
      Abort
    ${EndIf}

    ${If} $LANGUAGE == 1049
      ${NSD_CreateLabel} 0 0 100% 28u "Вставьте HTTPS-ссылку на подписку или ссылку вида sa05://add/... (Ctrl+V или правый клик -> Вставить). Если ссылки пока нет, оставьте поле пустым и нажмите «Далее»."
    ${Else}
      ${NSD_CreateLabel} 0 0 100% 28u "Paste your HTTPS subscription URL or sa05://add/... link (Ctrl+V or right-click -> Paste). If you don't have one yet, leave this field empty and click Next."
    ${EndIf}
    Pop $SubscriptionIntroLabel

    ${NSD_CreateText} 0 36u 100% 14u "$SubscriptionValue"
    Pop $SubscriptionInput

    ${If} $LANGUAGE == 1049
      ${NSD_CreateLabel} 0 58u 100% 28u "После нажатия «Готово» SA05 откроется и сразу проверит указанную ссылку. Ввести или изменить ссылку также можно в самом приложении."
    ${Else}
      ${NSD_CreateLabel} 0 58u 100% 28u "After installation finishes, SA05 will launch and validate this link automatically. You can also enter or change it later inside the app."
    ${EndIf}
    Pop $SubscriptionHintLabel

    ${NSD_SetFocus} $SubscriptionInput
    nsDialogs::Show
  FunctionEnd

  Function PageSubscriptionLeave
    ${NSD_GetText} $SubscriptionInput $SubscriptionValue
    ${If} $SubscriptionValue != ""
      CreateDirectory "$APPDATA\fife\sa05-win\data"
      FileOpen $0 "$APPDATA\fife\sa05-win\data\pending_subscription.txt" w
      ${IfNot} ${Errors}
        FileWrite $0 "$SubscriptionValue"
        FileClose $0
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend
