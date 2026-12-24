Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir

port = "8080"
url = "http://127.0.0.1:" & port

Function IsServerUp(targetUrl)
  Dim req
  IsServerUp = False
  On Error Resume Next
  Set req = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  req.open "GET", targetUrl, False
  req.setTimeouts 500, 500, 500, 500
  req.send
  If Err.Number = 0 And req.status > 0 Then
    IsServerUp = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

' Запускаем сервер в фоне, только если он ещё не работает
If Not IsServerUp(url) Then
  pyCmd = "python -m http.server " & port & " --bind 127.0.0.1"
  shell.Run pyCmd, 0, False

  ' Ждём до 5 секунд, пока сервер поднимется
  For i = 1 To 15
    WScript.Sleep 350
    If IsServerUp(url) Then Exit For
  Next
End If

' Ищем Edge или Chrome и открываем как отдельное окно приложения
Dim browsers(3)
browsers(0) = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
browsers(1) = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
browsers(2) = "C:\Program Files\Google\Chrome\Application\chrome.exe"
browsers(3) = "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"

launched = False
For Each bPath In browsers
  If fso.FileExists(bPath) Then
    shell.Run """" & bPath & """ --app=" & url & " --window-size=1280,760", 1, False
    launched = True
    Exit For
  End If
Next

' Если ни Edge, ни Chrome не найдены по стандартным путям — открываем в браузере по умолчанию
If Not launched Then
  shell.Run url, 1, False
End If
