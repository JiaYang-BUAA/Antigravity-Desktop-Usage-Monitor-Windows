import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAX_PID = 0xffffffff;
const ERRORS = {
  'app-offline': 'Antigravity Desktop is not running.',
  'multiple-apps': 'More than one Antigravity Desktop instance is running.',
  'no-local-port': 'The Antigravity Desktop service has no loopback listener.',
  'no-tls-pin': 'The installed Antigravity Desktop TLS certificate could not be verified.',
  'request-failed': 'The Antigravity Desktop quota request failed.',
  'empty-quota': 'Antigravity did not report any quota windows.',
  'probe-failed': 'The Windows Antigravity probe could not run.',
};

function failure(code) {
  return Object.assign(new Error(ERRORS[code]), { code });
}

// Keep the service's ephemeral local authorization header inside this process.
// Only PID metadata and allowlisted quota fields are written to stdout.
const PROBE = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Fail([string] $Code) {
  @{ error = $Code } | ConvertTo-Json -Compress
  exit 0
}

function Get-DesktopCertificates([string] $AppPath) {
  # Read the installed Electron archive as data. The application used this
  # public certificate for the same local service, with ordinary name checks.
  $archive = Join-Path (Split-Path -Parent $AppPath) 'resources\app.asar'
  $file = [IO.File]::Open($archive, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  try {
    $prefix = [byte[]]::new(16)
    $file.ReadExactly($prefix)
    $headerSize = [BitConverter]::ToUInt32($prefix, 4)
    $headerJsonSize = [BitConverter]::ToUInt32($prefix, 12)
    $base = 8L + $headerSize
    if ([BitConverter]::ToUInt32($prefix, 0) -ne 4 -or
        $headerJsonSize -lt 2 -or $headerJsonSize -gt 8MB -or
        ($headerJsonSize + 16L) -gt $base -or $base -gt $file.Length) {
      throw 'Invalid ASAR header'
    }
    $headerBytes = [byte[]]::new($headerJsonSize)
    $file.ReadExactly($headerBytes)
    $header = [Text.Encoding]::UTF8.GetString($headerBytes) | ConvertFrom-Json -AsHashtable -Depth 64
    $entry = $header.files.dist.files.actuator.files['pinnedLsCert.js']
    if (!$entry -or $entry.unpacked -or $entry.link -or $entry.size -lt 1 -or
        $entry.size -gt 32KB -or $entry.integrity.algorithm -ne 'SHA256' -or
        [string]$entry.offset -notmatch '^\d{1,14}$') {
      throw 'Invalid TLS certificate entry'
    }
    $start = $base + [long]$entry.offset
    if (($start + $entry.size) -gt $file.Length) { throw 'Invalid TLS certificate range' }
    $file.Position = $start
    $member = [byte[]]::new($entry.size)
    $file.ReadExactly($member)
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($member))
    if ($hash -ne $entry.integrity.hash) { throw 'TLS certificate entry integrity check failed' }

    $certs = [regex]::Matches([Text.Encoding]::UTF8.GetString($member),
        '-----BEGIN CERTIFICATE-----([\sA-Za-z0-9+/=]+)-----END CERTIFICATE-----')
    if ($certs.Count -lt 1 -or $certs.Count -gt 4) { throw 'Invalid TLS certificate set' }
    foreach ($certificate in $certs) {
      [Security.Cryptography.X509Certificates.X509Certificate2]::new(
        [Convert]::FromBase64String($certificate.Groups[1].Value))
    }
  } finally {
    $file.Dispose()
  }
}

function Read-LocalStatus($Client, [int] $Port,
    [ValidateSet('RetrieveUserQuotaSummary', 'GetUserStatus')] [string] $Method,
    [string] $Auth) {
  $url = "https://127.0.0.1:$Port/exa.language_server_pb.LanguageServerService/$Method"
  $request = [Net.Http.HttpRequestMessage]::new('POST', $url)
  $response = $null
  try {
    $request.Headers.Add('X-Codeium-Csrf-Token', $Auth)
    $request.Headers.Add('Connect-Protocol-Version', '1')
    $request.Content = [Net.Http.StringContent]::new('{}', [Text.Encoding]::UTF8, 'application/json')
    $response = $Client.Send($request)
    if (!$response.IsSuccessStatusCode) { return }
    $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json -AsHashtable -Depth 32
  } catch {
    # A language server can own other loopback listeners on the same PID.
  } finally {
    if ($response) { $response.Dispose() }
    $request.Dispose()
  }
}

try {
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $appFilter = "Name='Antigravity.exe'"
  if ($env:AG_USAGE_TARGET_PID -match '^\d+$') {
    $appFilter += " AND ProcessId=$env:AG_USAGE_TARGET_PID"
  }
  $apps = @(Get-CimInstance Win32_Process -Filter $appFilter | Where-Object {
    $_.ExecutablePath -and $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s)'
  })
  $candidates = @(Get-CimInstance Win32_Process -Filter "Name='language_server.exe'")
  $servers = @(foreach ($app in $apps) {
    $serverPath = Join-Path (Split-Path -Parent $app.ExecutablePath) 'resources\bin\language_server.exe'
    foreach ($server in $candidates) {
      if ($server.ParentProcessId -ne $app.ProcessId -or $server.ExecutablePath -ne $serverPath -or
          $server.CreationDate -lt $app.CreationDate -or $server.CommandLine -notmatch '(?:^|\s)--standalone(?:\s|$)') {
        continue
      }
      $owner = Invoke-CimMethod -InputObject $server -MethodName GetOwnerSid
      if ($owner.ReturnValue -eq 0 -and $owner.Sid -eq $user) {
        @{ app = $app; server = $server }
      }
    }
  })
  if (!$servers.Count) { Fail 'app-offline' }
  if ($servers.Count -ne 1) { Fail 'multiple-apps' }
  $app = $servers[0].app
  $server = $servers[0].server
  # Verify both owners against one snapshot. Enumerating Windows listeners twice is expensive.
  $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop)
  $ports = @($listeners | Where-Object {
      $_.OwningProcess -eq $server.ProcessId -and $_.LocalAddress -eq '127.0.0.1'
    } |
      Select-Object -ExpandProperty LocalPort -Unique)
  if (!$ports.Count) { Fail 'no-local-port' }
  $auth = [regex]::Match($server.CommandLine, '(?:^|\s)--csrf_token(?:=|\s+)"?([A-Za-z0-9_-]{8,256})(?:"|\s|$)').Groups[1].Value
  $identity = @{ appPid = $app.ProcessId; serverPid = $server.ProcessId; ports = $ports }
  if ($env:AG_USAGE_LOCATE_ONLY -eq '1') {
    $identity.accountScope = $user
    $identity.legacyQuota = [bool]$auth
    if ($env:AG_USAGE_FIND_DEBUG_PORT -eq '1' -and $app.CommandLine -match '(?:^|\s)--remote-debugging-port=0(?:\s|$)') {
      $portFile = Join-Path $env:APPDATA 'Antigravity\DevToolsActivePort'
      $portLine = Get-Content -LiteralPath $portFile -TotalCount 1 -ErrorAction SilentlyContinue
      $debugPort = 0
      if ([int]::TryParse($portLine, [ref]$debugPort) -and $debugPort -ge 1 -and $debugPort -le 65535) {
        $debugListeners = @($listeners | Where-Object LocalPort -EQ $debugPort)
        if (@($debugListeners | Where-Object LocalAddress -EQ '127.0.0.1').Count -and
            !@($debugListeners | Where-Object { $_.OwningProcess -ne $app.ProcessId -or $_.LocalAddress -notin '127.0.0.1','::1' }).Count) {
          $identity.debugPort = $debugPort
        }
      }
    }
    $identity | ConvertTo-Json -Compress
    exit 0
  }

  if (!$auth) { Fail 'request-failed' }
  try { $certificates = @(Get-DesktopCertificates $app.ExecutablePath) }
  catch { Fail 'no-tls-pin' }

  $chain = [Security.Cryptography.X509Certificates.X509ChainPolicy]::new()
  $chain.TrustMode = 'CustomRootTrust'
  $chain.RevocationMode = 'NoCheck'
  $chain.DisableCertificateDownloads = $true
  foreach ($certificate in $certificates) { [void]$chain.CustomTrustStore.Add($certificate) }
  $handler = [Net.Http.SocketsHttpHandler]::new()
  $handler.UseProxy = $false
  $handler.AllowAutoRedirect = $false
  $handler.UseCookies = $false
  $handler.SslOptions.CertificateChainPolicy = $chain
  $client = [Net.Http.HttpClient]::new($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(3)
  $client.MaxResponseContentBufferSize = 256KB

  try {
    foreach ($port in ($ports | Select-Object -First 8)) {
      $payload = Read-LocalStatus $client $port 'RetrieveUserQuotaSummary' $auth
      if (!$payload) { continue }
      if (!$payload.response.groups) { Fail 'empty-quota' }
      $identity.hubPort = $port
      $identity.readAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      $identity.response = @{ groups = @(foreach ($group in $payload.response.groups) {
        @{
          groupId = $group.groupId
          displayName = $group.displayName
          description = $group.description
          buckets = @(foreach ($bucket in $group.buckets) {
            @{
              bucketId = $bucket.bucketId
              displayName = $bucket.displayName
              window = $bucket.window
              remainingFraction = $bucket.remainingFraction
              resetTime = $bucket.resetTime
              disabled = $bucket.disabled
            }
          })
        }
      }) }
      $status = (Read-LocalStatus $client $port 'GetUserStatus' $auth).userStatus
      if ($status.email -is [string] -and $status.email.Trim().Length -gt 0) {
        $account = $status.email.Trim().ToLowerInvariant()
        $data = [Text.Encoding]::UTF8.GetBytes("antigravity-usage-monitor-v1|$user|$account")
        $identity.accountKey = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($data)).ToLowerInvariant()
      }
      $identity.planName = $status.userTier.name
      if (!$identity.planName) { $identity.planName = $status.planStatus.planInfo.planName }
      $credits = $status.userTier.availableCredits | Where-Object {
        $_.creditType -eq 'GOOGLE_ONE_AI' -or $_.creditType -eq 1
      } | Select-Object -First 1
      $identity.creditBalance = $credits.creditAmount
      $identity | ConvertTo-Json -Compress -Depth 12
      exit 0
    }
  } finally {
    $client.Dispose()
    foreach ($certificate in $certificates) { $certificate.Dispose() }
  }
  Fail 'request-failed'
} catch {
  Fail 'probe-failed'
}
`;

function label(value, fallback) {
  return typeof value === 'string' && value.trim() && value.length <= 160 && !/[\x00-\x1f\x7f]/.test(value)
    ? value.trim() : fallback;
}

function validId(value) {
  return typeof value === 'string' && /^[a-z\d_.:-]{1,100}$/i.test(value);
}

function validPid(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_PID;
}

function windowHours(window) {
  if (window === 'weekly') return 168;
  if (window === 'daily') return 24;
  const match = /^(\d{1,4})([hd])$/.exec(window);
  if (!match || Number(match[1]) === 0) return null;
  return Number(match[1]) * (match[2] === 'd' ? 24 : 1);
}

function resetTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function creditAmount(value) {
  const count = typeof value === 'string' && /^\d{1,16}$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function normalizeQuota(payload, readAt = Date.now()) {
  const groups = [];
  const windowIds = new Set();
  const responseGroups = payload?.response?.groups;
  if (!Array.isArray(responseGroups)) throw failure('empty-quota');
  for (const group of responseGroups) {
    if (!Array.isArray(group?.buckets)) continue;
    const buckets = [];
    for (const bucket of group.buckets) {
      const id = bucket?.bucketId;
      if (!validId(id) || windowIds.has(id)) continue;
      windowIds.add(id);
      const remaining = bucket.remainingFraction;
      const disabled = bucket.disabled === true;
      buckets.push({
        id,
        name: label(bucket.displayName, id),
        windowHours: windowHours(bucket.window),
        remaining: !disabled && Number.isFinite(remaining) && remaining >= 0 && remaining <= 1 ? remaining : null,
        resetAt: disabled ? null : resetTimestamp(bucket.resetTime),
        ...(disabled && { disabled: true }),
      });
    }
    if (!buckets.length) continue;
    const poolIds = new Set(buckets.map(({ id }) => id.replace(/-(?:weekly|daily|\d+[hd])$/i, '')));
    const id = validId(group.groupId) ? group.groupId : poolIds.size === 1 ? [...poolIds][0] : buckets[0].id;
    const listed = typeof group.description === 'string' && group.description.length <= 4096
      ? group.description.match(/^Models within this group:\s*(.+)$/i)?.[1] : null;
    const models = listed?.split(',').map(name => label(name, '')).filter(Boolean);
    groups.push({ id, name: label(group.displayName, id), buckets, ...(models?.length && { models }) });
  }
  if (!groups.some(group => group.buckets.some(bucket => bucket.remaining !== null))) throw failure('empty-quota');
  return { groups, readAt, creditBalance: creditAmount(payload.creditBalance) };
}

function modelKey(name) {
  return typeof name === 'string' ? name.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
}

export function selectQuotaGroup(groups, model) {
  const modelId = modelKey(model);
  if (!modelId) return null;
  // Prefer the desktop's own model list. Only strip a known effort suffix,
  // so a new variant cannot inherit a different model's quota by prefix.
  const base = modelId.replace(/-(?:extra-high|high|medium|low|极高|高|中|低)$/, '');
  for (const key of new Set([modelId, base])) {
    const matches = groups.filter(group => group.models?.some(name => modelKey(name) === key));
    if (matches.length) return matches.length === 1 ? matches[0] : null;
  }
  // Older responses and saved readings may have no model list.
  let id = null;
  if (/^gemini-(?:4(?:\.\d+)?-)?argon(?:-|$)/.test(modelId)) id = 'gemini-argon-wtu';
  else if (/^gemini-(?:\d+(?:\.\d+)?-)?(?:neon|carbon|hydrogen|helium|flash|pro)(?:-|$)/.test(modelId)) id = 'gemini';
  else if (/^(?:claude|gpt)(?:-|$)/.test(modelId)) id = '3p';
  return id ? groups.find(group => group.id === id) ?? null : null;
}

async function probe(appPid, mode, findDebugPort = false) {
  if (appPid !== undefined && !validPid(appPid)) throw new TypeError('Invalid Antigravity app PID');
  let result;
  try {
    const { stdout } = await run('pwsh', ['-NoProfile', '-NonInteractive', '-Command', PROBE], {
      windowsHide: true,
      timeout: 30_000,
      maxBuffer: 384 * 1024,
      env: {
        ...process.env,
        AG_USAGE_TARGET_PID: appPid === undefined ? '' : String(appPid),
        AG_USAGE_LOCATE_ONLY: mode === 'locate' ? '1' : '',
        AG_USAGE_FIND_DEBUG_PORT: findDebugPort ? '1' : '',
      },
    });
    result = JSON.parse(stdout);
  } catch {
    // Do not return subprocess output, request state, or command lines as diagnostics.
    throw failure('probe-failed');
  }
  if (result?.error && Object.hasOwn(ERRORS, result.error)) throw failure(result.error);
  if (!validPid(result?.appPid) || !validPid(result.serverPid) || !Array.isArray(result.ports) ||
      !result.ports.length || result.ports.some(port => !Number.isInteger(port) || port < 1 || port > 65535)) {
    throw failure('probe-failed');
  }
  return result;
}

export async function locateDesktopPorts({ appPid, findDebugPort } = {}) {
  const result = await probe(appPid, 'locate', findDebugPort);
  return {
    appPid: result.appPid,
    serverPid: result.serverPid,
    ports: result.ports,
    legacyQuota: result.legacyQuota === true,
    accountScope: typeof result.accountScope === 'string' && /^S-[\d-]+$/.test(result.accountScope)
      ? result.accountScope : null,
    debugPort: Number.isInteger(result.debugPort) && result.debugPort > 0 && result.debugPort <= 65535
      ? result.debugPort : null,
  };
}

export async function readQuota({ appPid } = {}) {
  const result = await probe(appPid, 'quota');
  if (!result.ports.includes(result.hubPort) || !Number.isSafeInteger(result.readAt)) {
    throw failure('probe-failed');
  }
  return {
    ...normalizeQuota(result, result.readAt),
    appPid: result.appPid,
    serverPid: result.serverPid,
    hubPort: result.hubPort,
    accountKey: typeof result.accountKey === 'string' && /^[a-f\d]{64}$/.test(result.accountKey)
      ? result.accountKey : null,
    planName: label(result.planName, null),
  };
}
