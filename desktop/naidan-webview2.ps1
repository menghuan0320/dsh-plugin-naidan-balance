<#
.SYNOPSIS
  Transparent always-on-top Edge WebView2 desktop host for dsh-plugin-naidan-balance.
  Renders the exact verbatim v1.0.0 HTML/CSS/WebAudio pet page (`desktop.html`)
  directly on the Windows desktop while DSH is running, and exits cleanly when DSH closes.
#>
param(
  [int]$ParentPid = 0,
  [Parameter(Mandatory = $true)][string]$Url,
  [string]$CacheDir = '',
  [string]$PrefsFile = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Single-instance guard across DSH live reloads
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\DshNaidanBalanceDesktopPet', [ref]$createdNew)
if (-not $createdNew) {
  exit 0
}

if (-not $CacheDir) {
  $CacheDir = Join-Path $env:USERPROFILE '.dsh\cache'
}
if (-not $PrefsFile) {
  $PrefsFile = Join-Path $CacheDir 'naidan-balance-webview-pos.json'
}

$sdkDir  = Join-Path $CacheDir 'webview2-sdk'
$coreDll = Join-Path $sdkDir 'Microsoft.Web.WebView2.Core.dll'
$wfDll   = Join-Path $sdkDir 'Microsoft.Web.WebView2.WinForms.dll'
$loader  = Join-Path $sdkDir 'WebView2Loader.dll'

# Ensure official Microsoft.Web.WebView2 .NET loader DLLs exist (~800 KB, cached once)
if (-not ((Test-Path $coreDll) -and (Test-Path $wfDll) -and (Test-Path $loader))) {
  New-Item -ItemType Directory -Force -Path $sdkDir | Out-Null
  $nupkg = Join-Path $sdkDir 'wv2.zip'
  $ext   = Join-Path $sdkDir 'tmp_extract'
  Invoke-WebRequest -Uri 'https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40' -OutFile $nupkg -UseBasicParsing -TimeoutSec 25
  Expand-Archive -Path $nupkg -DestinationPath $ext -Force
  Copy-Item (Join-Path $ext 'lib\net462\Microsoft.Web.WebView2.Core.dll') $coreDll -Force
  Copy-Item (Join-Path $ext 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $wfDll -Force
  Copy-Item (Join-Path $ext 'runtimes\win-x64\native\WebView2Loader.dll') $loader -Force
  Remove-Item -Recurse -Force $ext, $nupkg -ErrorAction SilentlyContinue
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -Path $coreDll
Add-Type -Path $wfDll

# Win32 DWM + Native Smooth Drag helper for true 32-bit per-pixel transparent WebView2 window
Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class NaidanDwm {
  [StructLayout(LayoutKind.Sequential)]
  public struct MARGINS {
    public int Left;
    public int Right;
    public int Top;
    public int Bottom;
  }

  [DllImport("dwmapi.dll")]
  public static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool SetDllDirectory(string lpPathName);

  [DllImport("user32.dll")]
  public static extern bool ReleaseCapture();

  [DllImport("user32.dll")]
  public static extern IntPtr SendMessage(IntPtr hWnd, int Msg, IntPtr wParam, IntPtr lParam);
}

public class NaidanTransparentForm : Form {
  public NaidanTransparentForm() {
    this.FormBorderStyle = FormBorderStyle.None;
    this.ShowInTaskbar = false;
    this.TopMost = true;
    this.StartPosition = FormStartPosition.Manual;
    this.BackColor = Color.FromArgb(0, 0, 0);
    this.SetStyle(ControlStyles.SupportsTransparentBackColor | ControlStyles.OptimizedDoubleBuffer, true);
  }

  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      // WS_EX_TOOLWINDOW (0x80) hides from Alt+Tab & taskbar
      cp.ExStyle |= 0x00000080;
      return cp;
    }
  }

  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    var m = new NaidanDwm.MARGINS { Left = -1, Right = -1, Top = -1, Bottom = -1 };
    NaidanDwm.DwmExtendFrameIntoClientArea(this.Handle, ref m);
  }

  public void BeginNativeDrag() {
    NaidanDwm.ReleaseCapture();
    // WM_NCLBUTTONDOWN (0x00A1), HTCAPTION (2): butter-smooth native Windows drag
    NaidanDwm.SendMessage(this.Handle, 0x00A1, (IntPtr)2, IntPtr.Zero);
  }
}
"@ -ReferencedAssemblies System.Windows.Forms, System.Drawing

[void][NaidanDwm]::SetDllDirectory($sdkDir)
[System.Windows.Forms.Application]::EnableVisualStyles()

function Load-Anchor {
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $def = [ordered]@{ rightX = $wa.Right - 24; bottomY = $wa.Bottom - 16 }
  try {
    if (Test-Path $PrefsFile) {
      $p = Get-Content -Path $PrefsFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($null -ne $p.rightX -and $null -ne $p.bottomY) {
        $def.rightX = [int]$p.rightX
        $def.bottomY = [int]$p.bottomY
      }
    }
  } catch {}
  return $def
}

function Save-Anchor($a) {
  try {
    $dir = Split-Path -Parent $PrefsFile
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $a | ConvertTo-Json | Set-Content -Path $PrefsFile -Encoding UTF8
  } catch {}
}

$script:Anchor = Load-Anchor

$form = New-Object NaidanTransparentForm
$form.Width = 280
$form.Height = 250

function Apply-Anchor {
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $left = $script:Anchor.rightX - $form.Width
  $top  = $script:Anchor.bottomY - $form.Height
  $left = [Math]::Max($wa.Left, [Math]::Min($wa.Right - 80, $left))
  $top  = [Math]::Max($wa.Top,  [Math]::Min($wa.Bottom - 80, $top))
  $form.Location = New-Object System.Drawing.Point($left, $top)
}

Apply-Anchor

$wv = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$wv.Dock = [System.Windows.Forms.DockStyle]::Fill
$wv.DefaultBackgroundColor = [System.Drawing.Color]::Transparent
$form.Controls.Add($wv)

$userDataDir = Join-Path $CacheDir 'naidan-webview2-profile'
New-Item -ItemType Directory -Force -Path $userDataDir | Out-Null

$initTimer = New-Object System.Windows.Forms.Timer
$initTimer.Interval = 50
$script:EnvTask = $null
$script:InitTask = $null
$script:Ready = $false

$initTimer.Add_Tick({
  try {
    if ($null -eq $script:EnvTask) {
      $script:EnvTask = [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::CreateAsync($null, $userDataDir, $null)
      return
    }
    if (-not $script:EnvTask.IsCompleted) { return }
    if ($script:EnvTask.IsFaulted) {
      $initTimer.Stop()
      $form.Close()
      return
    }
    if ($null -eq $script:InitTask) {
      $script:InitTask = $wv.EnsureCoreWebView2Async($script:EnvTask.Result)
      return
    }
    if (-not $script:InitTask.IsCompleted) { return }
    $initTimer.Stop()
    if ($script:InitTask.IsFaulted) {
      $form.Close()
      return
    }

    $core = $wv.CoreWebView2
    $core.Settings.AreDefaultContextMenusEnabled = $false
    $core.Settings.AreDevToolsEnabled = $false
    $core.Settings.IsStatusBarEnabled = $false
    $core.Settings.IsZoomControlEnabled = $false

    # IMPORTANT: NEVER name the second parameter `$args` (reserved automatic variable in PowerShell)!
    $core.add_WebMessageReceived({
      param($senderObj, $eventArgs)
      try {
        $rawMsg = $eventArgs.TryGetWebMessageAsString()
        if (-not $rawMsg) { return }
        $msg = $rawMsg | ConvertFrom-Json
        switch ($msg.type) {
          'resize' {
            $nw = [Math]::Max(150, [Math]::Min(380, [int]$msg.width))
            $nh = [Math]::Max(100, [Math]::Min(580, [int]$msg.height))
            if ($nw -ne $form.Width -or $nh -ne $form.Height) {
              $form.Size = New-Object System.Drawing.Size($nw, $nh)
              Apply-Anchor
            }
          }
          'start-drag' {
            $form.BeginNativeDrag()
            # Runs right after user releases mouse button
            $script:Anchor.rightX = $form.Left + $form.Width
            $script:Anchor.bottomY = $form.Top + $form.Height
            Save-Anchor $script:Anchor
            try { $core.PostWebMessageAsString('{"type":"drag-end"}') } catch {}
          }
          'reset-pos' {
            $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
            $script:Anchor.rightX = $wa.Right - 24
            $script:Anchor.bottomY = $wa.Bottom - 16
            Save-Anchor $script:Anchor
            Apply-Anchor
          }
          'open-url' {
            if ($msg.url -match '^https://') {
              Start-Process $msg.url
            }
          }
        }
      } catch {}
    })

    $wv.Source = New-Object System.Uri($Url)
    $script:Ready = $true
  } catch {
    $initTimer.Stop()
    $form.Close()
  }
})

# Parent PID watchdog: auto-exits immediately when DSH closes
$watchTimer = New-Object System.Windows.Forms.Timer
$watchTimer.Interval = 1200
$watchTimer.Add_Tick({
  if ($ParentPid -gt 0) {
    $alive = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    if (-not $alive) {
      $watchTimer.Stop()
      $form.Close()
    }
  }
})

$form.Add_Shown({
  $initTimer.Start()
  $watchTimer.Start()
})

$form.Add_FormClosed({
  $initTimer.Stop()
  $watchTimer.Stop()
  try { $wv.Dispose() } catch {}
  try { $mutex.ReleaseMutex() } catch {}
  try { $mutex.Dispose() } catch {}
})

[void][System.Windows.Forms.Application]::Run($form)
