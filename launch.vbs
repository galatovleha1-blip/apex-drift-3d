Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir

port = "8080"
url = "http://127.0.0.1:" & port

' Check if server is already listening on port 8080
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
isUp = False
On Error Resume Next
http.open "GET", url, False
http.setTimeouts 400, 400, 400, 400
http.send
If Err.Number = 0 And http.status > 0 Then
  isUp = True
End If
Err.Clear
On Error GoTo 0

If Not isUp Then
  shell.Run "python -m http.server " & port, 0, False
  WScript.Sleep 1000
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
