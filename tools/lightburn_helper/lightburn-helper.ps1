# Passes acrylic designs from the Thankful For You app to LightBurn on this computer.
#
# LightBurn's local API sends no CORS headers, so a web page can't call it. This
# script listens on localhost only, accepts requests only from the app's own
# address, and forwards files to LightBurn. It cannot start the laser.
#
# Works in the Windows PowerShell 5.1 that comes with Windows. Keep this file
# plain ASCII: 5.1 misreads other characters in a file without a BOM.
param(
  [int]$Port = 47613,
  [string]$LightBurnUrl = 'http://127.0.0.1:19520',
  [string[]]$AllowedOrigin = @('https://app.thankfulforyou.net'),
  [string]$DataFolder = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ThankfulForYou\LightBurnHelper'),
  [int]$ImportWaitSeconds = 45
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

$HelperVersion = 1
$MaxBytes = 50MB
$SecretPath = Join-Path $DataFolder 'pairing.txt'

$handler = New-Object System.Net.Http.HttpClientHandler
$handler.UseProxy = $false
$http = New-Object System.Net.Http.HttpClient($handler)
$http.Timeout = [TimeSpan]::FromSeconds(40)

function Write-Log([string]$Text) {
  Write-Host ('{0:HH:mm:ss}  {1}' -f (Get-Date), $Text)
}

# Failures the operator should read. Code is for the app, Message is for people.
function Stop-Send([int]$Status, [string]$Code, [string]$Message) {
  $problem = New-Object System.Exception($Message)
  $problem.Data['status'] = $Status
  $problem.Data['code'] = $Code
  throw $problem
}

# The pairing secret works like a password. On Windows, ConvertFrom-SecureString
# encrypts it so that only this Windows user on this computer can read it.
function Get-Secret {
  if (-not (Test-Path -LiteralPath $SecretPath)) { return $null }
  try {
    $secure = (Get-Content -LiteralPath $SecretPath -Raw).Trim() | ConvertTo-SecureString
    return (New-Object System.Net.NetworkCredential('', $secure)).Password
  } catch {
    return $null
  }
}

function Save-Secret([string]$Secret) {
  New-Item -ItemType Directory -Force -Path $DataFolder | Out-Null
  $secure = (New-Object System.Net.NetworkCredential('', $Secret)).SecurePassword
  $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $SecretPath -Encoding ASCII
}

function Get-Token([string]$Secret) {
  $minute = [Math]::Floor([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() / 60).ToString()
  $hmac = New-Object System.Security.Cryptography.HMACSHA256(, [Text.Encoding]::UTF8.GetBytes($Secret))
  $hash = $hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($minute))
  return -join ($hash | ForEach-Object { $_.ToString('x2') })
}

function New-LightBurnRequest([string]$Method, [string]$Path, [string]$Secret) {
  $request = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), ($LightBurnUrl + $Path))
  if ($Secret) {
    $request.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', (Get-Token $Secret))
  }
  return $request
}

function Send-LightBurnRequest($Request, [switch]$Stream) {
  $option = [System.Net.Http.HttpCompletionOption]::ResponseContentRead
  if ($Stream) { $option = [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead }
  try {
    return $http.SendAsync($Request, $option).GetAwaiter().GetResult()
  } catch {
    Stop-Send 503 'lightburn_unreachable' 'LightBurn did not answer. Open LightBurn on this computer, then try again.'
  }
}

function Request-Pairing {
  Write-Log 'Asking LightBurn for permission. Approve the pop-up in LightBurn within 30 seconds.'
  $request = New-LightBurnRequest 'POST' '/api/connect' $null
  # "upload" sends files. "state" is only for hearing whether the import worked.
  $body = '{"application_name":"Thankful For You","capabilities":["state","upload"]}'
  $request.Content = New-Object System.Net.Http.StringContent($body, [Text.Encoding]::UTF8, 'application/json')
  $response = Send-LightBurnRequest $request
  if ([int]$response.StatusCode -eq 403) {
    Stop-Send 403 'pairing_declined' 'LightBurn did not get permission. Try again and approve the pop-up in LightBurn within 30 seconds.'
  }
  $secret = $null
  if ($response.IsSuccessStatusCode) {
    $secret = ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json).secret
  }
  if (-not $secret) {
    Stop-Send 502 'pairing_failed' ('LightBurn could not set up the connection (code {0}).' -f [int]$response.StatusCode)
  }
  Save-Secret $secret
  Write-Log 'LightBurn approved the connection.'
  return $secret
}

function Open-EventStream([string]$Secret) {
  return Send-LightBurnRequest (New-LightBurnRequest 'GET' '/api/events' $Secret) -Stream
}

# Returns the file_imported result, or $null when LightBurn says nothing in time.
function Wait-ForImport($Reader) {
  $deadline = (Get-Date).AddSeconds($ImportWaitSeconds)
  $eventName = ''
  while ($true) {
    $left = [int]($deadline - (Get-Date)).TotalMilliseconds
    if ($left -le 0) { return $null }
    try {
      $read = $Reader.ReadLineAsync()
      if (-not $read.Wait($left)) { return $null }
    } catch {
      return $null
    }
    $line = $read.Result
    if ($null -eq $line) { return $null }
    if ($line.StartsWith('event:')) { $eventName = $line.Substring(6).Trim() }
    elseif ($line.StartsWith('data:') -and $eventName -eq 'file_imported') {
      return $line.Substring(5) | ConvertFrom-Json
    }
  }
}

# Mode "add" imports into the open project. Mode "replace" opens the file as the
# project; LightBurn itself asks about unsaved changes first.
function Send-File([byte[]]$Bytes, [string]$FileName, [string]$Mode) {
  $secret = Get-Secret
  if (-not $secret) { $secret = Request-Pairing }

  # Listen before sending, so the import result can't arrive unheard.
  $events = Open-EventStream $secret
  if ([int]$events.StatusCode -eq 401) {
    $events.Dispose()
    Write-Log 'LightBurn no longer accepts the saved permission.'
    $secret = Request-Pairing
    $events = Open-EventStream $secret
  }
  try {
    if (-not $events.IsSuccessStatusCode) {
      Stop-Send 502 'lightburn_refused' ('LightBurn refused the connection (code {0}).' -f [int]$events.StatusCode)
    }
    $stream = $events.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $reader = New-Object System.IO.StreamReader($stream)

    $path = '/api/file/upload'
    if ($Mode -eq 'replace') { $path = '/api/file/open' }
    $request = New-LightBurnRequest 'POST' $path $secret
    $request.Content = New-Object System.Net.Http.ByteArrayContent(, $Bytes)
    $request.Content.Headers.ContentType = New-Object System.Net.Http.Headers.MediaTypeHeaderValue('application/octet-stream')
    $request.Headers.Add('X-Filename', $FileName)
    $response = Send-LightBurnRequest $request
    if (-not $response.IsSuccessStatusCode) {
      Stop-Send 502 'lightburn_refused' ('LightBurn refused the file (code {0}).' -f [int]$response.StatusCode)
    }

    $result = Wait-ForImport $reader
    # After "replace", LightBurn reports success correctly only for its own files.
    $trusted = ($Mode -ne 'replace') -or ($FileName -match '\.lbrn2?$')
    if ($null -eq $result -or -not $trusted) { return 'sent' }
    if ($result.success -ne $true) {
      Stop-Send 502 'import_failed' ('LightBurn could not import the file. ' + $result.error).Trim()
    }
    return 'imported'
  } finally {
    $events.Dispose()
  }
}

function Read-Body($Request) {
  if ($Request.ContentLength64 -gt $MaxBytes) { Stop-Send 413 'too_large' 'The file is too large to send to LightBurn.' }
  $memory = New-Object System.IO.MemoryStream
  $buffer = New-Object byte[] 65536
  while (($count = $Request.InputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
    $memory.Write($buffer, 0, $count)
    if ($memory.Length -gt $MaxBytes) { Stop-Send 413 'too_large' 'The file is too large to send to LightBurn.' }
  }
  if ($memory.Length -eq 0) { Stop-Send 400 'empty' 'The app sent an empty file.' }
  return , $memory.ToArray()
}

function Write-Json($Response, [int]$Status, $Value) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($Value | ConvertTo-Json -Compress))
  $Response.StatusCode = $Status
  $Response.ContentType = 'application/json; charset=utf-8'
  $Response.ContentLength64 = $bytes.Length
  $Response.OutputStream.Write($bytes, 0, $bytes.Length)
}

function Invoke-Request($Context) {
  $request = $Context.Request
  $response = $Context.Response
  try {
    # Browsers always state the page's origin here and pages can't fake it.
    $origin = $request.Headers['Origin']
    if (-not $origin -or $AllowedOrigin -cnotcontains $origin) {
      Write-Log ('Refused a request from {0}.' -f $(if ($origin) { $origin } else { 'an unknown source' }))
      $response.StatusCode = 403
      return
    }
    $response.Headers['Access-Control-Allow-Origin'] = $origin
    $response.Headers['Vary'] = 'Origin'
    $response.Headers['Cache-Control'] = 'no-store'

    $route = $request.HttpMethod + ' ' + $request.Url.AbsolutePath
    if ($request.HttpMethod -eq 'OPTIONS') {
      $response.Headers['Access-Control-Allow-Methods'] = 'GET, POST'
      $response.Headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Filename, X-Mode'
      # Older Chrome asks for this; newer Chrome shows the person a prompt instead.
      $response.Headers['Access-Control-Allow-Private-Network'] = 'true'
      $response.StatusCode = 204
    } elseif ($route -eq 'GET /status') {
      Write-Json $response 200 @{ helper = 'lightburn'; version = $HelperVersion; paired = [bool](Get-Secret) }
    } elseif ($route -eq 'POST /send') {
      $fileName = [string]$request.Headers['X-Filename']
      if ($fileName -notmatch '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,120}\.(svg|dxf|lbrn2)$') {
        Stop-Send 400 'bad_name' 'The app sent a file type or name that the helper does not accept.'
      }
      $mode = [string]$request.Headers['X-Mode']
      if (-not $mode) { $mode = 'add' }
      if (@('add', 'replace') -cnotcontains $mode) { Stop-Send 400 'bad_mode' 'The app asked for something the helper does not do.' }
      $bytes = Read-Body $request
      Write-Log ('Sending {0} ({1:N0} KB) to LightBurn.' -f $fileName, ($bytes.Length / 1KB))
      $outcome = Send-File $bytes $fileName $mode
      Write-Log $(if ($outcome -eq 'imported') { 'LightBurn imported it.' } else { 'LightBurn received it. Check that it appeared.' })
      Write-Json $response 200 @{ status = $outcome }
    } else {
      Write-Json $response 404 @{ code = 'not_found'; error = 'The helper does not know this request. It may need an update.' }
    }
  } catch {
    $problem = $_.Exception
    $status = 500
    $code = 'helper_error'
    $message = 'The LightBurn helper hit a problem. Its window has the details.'
    if ($problem.Data.Contains('code')) {
      $status = $problem.Data['status']
      $code = $problem.Data['code']
      $message = $problem.Message
    }
    Write-Log ('Problem: ' + $problem.Message)
    try { Write-Json $response $status @{ code = $code; error = $message } } catch { }
  } finally {
    try { $response.Close() } catch { }
  }
}

$listener = New-Object System.Net.HttpListener
# "localhost" needs no administrator rights and is never reachable from the network.
$listener.Prefixes.Add("http://localhost:$Port/")
try {
  $listener.Start()
} catch {
  Write-Host "The helper could not start. It may already be running in another window. ($($_.Exception.Message))"
  exit 1
}

Write-Host 'LightBurn helper for Thankful For You'
Write-Host 'Keep this window open while you send designs. Close it to stop the helper.'
Write-Host ''
Write-Log 'Ready.'
try {
  while ($listener.IsListening) {
    $next = $listener.GetContextAsync()
    # Short waits keep Ctrl+C responsive.
    while (-not $next.Wait(500)) { }
    Invoke-Request $next.Result
  }
} finally {
  $listener.Close()
}
