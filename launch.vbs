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

If Not IsServerUp(url) Then
  userProfile = shell.ExpandEnvironmentStrings("%USERPROFILE%")
  pyExact = userProfile & "\AppData\Local\Microsoft\WindowsApps\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\python.exe"
  If fso.FileExists(pyExact) Then
    shell.Run """" & pyExact & """ -m http.server " & port & " --bind 127.0.0.1", 0, False
  Else
    shell.Run "python -m http.server " & port & " --bind 127.0.0.1", 0, False
  End If

  For i = 1 To 16
    WScript.Sleep 350
    If IsServerUp(url) Then Exit For
  Next
End If

edgePath1 = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
edgePath2 = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
chromePath1 = "C:\Program Files\Google\Chrome\Application\chrome.exe"
chromePath2 = "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"

If fso.FileExists(edgePath1) Then
  shell.Run """" & edgePath1 & """ --app=" & url & " --window-size=1280,760", 1, False
ElseIf fso.FileExists(edgePath2) Then
  shell.Run """" & edgePath2 & """ --app=" & url & " --window-size=1280,760", 1, False
ElseIf fso.FileExists(chromePath1) Then
  shell.Run """" & chromePath1 & """ --app=" & url & " --window-size=1280,760", 1, False
ElseIf fso.FileExists(chromePath2) Then
  shell.Run """" & chromePath2 & """ --app=" & url & " --window-size=1280,760", 1, False
Else
  shell.Run url, 1, False
End If
