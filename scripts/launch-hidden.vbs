Option Explicit
Dim shell, fs, folder, ps, command
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
ps = WScript.Arguments(0)
command = Quote(ps) & " -NoProfile -ExecutionPolicy Bypass -File " & Quote(folder & "\launch.ps1")
shell.Run command, 0, False

Function Quote(value)
  Quote = Chr(34) & value & Chr(34)
End Function
