#!/bin/sh
# Builds the installer on Linux, by default as the file the app offers for download.
# Run it and commit the result whenever the helper changes.
# Needs: apt-get install mono-mcs nsis libmono-system-net-http4.0-cil
#   libmono-system-security4.0-cil libmono-system-web-extensions4.0-cil libmono-system-windows-forms4.0-cil
set -eu
cd "$(dirname "$0")"
out=$(realpath -m "${1:-../../public/downloads/LightBurn-Helper-Setup.exe}")
mkdir -p "$(dirname "$out")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mcs -langversion:5 -optimize+ -target:winexe -win32icon:helper.ico -out:"$work/helper.exe" \
  -r:System.Net.Http.dll -r:System.Security.dll -r:System.Web.Extensions.dll \
  -r:System.Windows.Forms.dll -r:System.Drawing.dll HelperServer.cs TrayApp.cs
makensis -V2 -WX "-DAPP=$work/helper.exe" "-DOUT=$out" installer.nsi
