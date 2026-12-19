Option Explicit
Dim shell, fs, folder, ps, command
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
ps = WScript.Arguments(0)
command = Quote(ps) & " -NoProfile -ExecutionPolicy Bypass -File " & Quote(folder & "\launch.ps1")
If WScript.Arguments.Count = 4 Then
    command = command & " -AntigravityExe " & Quote(WScript.Arguments(1)) _
        & " -PreviousVersion " & Quote(WScript.Arguments(2)) _
        & " -LastSeenMs " & Quote(WScript.Arguments(3))
ElseIf WScript.Arguments.Count <> 1 Then
    WScript.Quit 1
End If
shell.Run command, 0, False

Function Quote(value)
  Quote = Chr(34) & value & Chr(34)
End Function
