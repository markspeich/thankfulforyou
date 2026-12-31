@echo off
rem Builds "LightBurn Helper.exe" with the C# compiler that comes with Windows.
rem Building it on the computer that runs it avoids the download warning for unsigned apps.
setlocal
cd /d "%~dp0"
set FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319
"%FW%\csc.exe" /nologo /target:winexe /optimize+ /out:"LightBurn Helper.exe" /win32icon:helper.ico /r:System.Net.Http.dll /r:System.Security.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll HelperServer.cs TrayApp.cs
