param(
  [Parameter(Mandatory=$true)][string]$Mode,
  [string]$Name = ""
)

# Opensky UIA bridge. Reads the Windows UI Automation tree and emits JSON.
#   -Mode list        -> all interactive elements on screen
#   -Mode find -Name X -> elements whose name contains X
#   -Mode get  -Name N -> element by stable index from the last list (N)
# Output is a single JSON object on stdout; errors go to stderr.

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# UIA BoundingRectangle is in physical pixels, but SystemInformation returns
# DIP in a DPI-aware process. Make this process DPI-unaware so both agree on
# the physical 1920x1080 space. Must run before any UIAutomation call.
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class DpiHelper {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@ -ErrorAction SilentlyContinue | Out-Null
  [DpiHelper]::SetProcessDPIAware() | Out-Null
} catch {}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]

# Virtual screen bounds across all monitors (now physical pixels).
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$VX0 = $vs.Left; $VY0 = $vs.Top
$VX1 = $vs.Left + $vs.Width; $VY1 = $vs.Top + $vs.Height

function Get-Interactive([System.Windows.Automation.AutomationElement]$root) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
  $all = $root.FindAll($TS::Descendants, $cond)
  $items = New-Object System.Collections.ArrayList
  foreach ($el in $all) {
    try {
      $c = $el.Current
      $n = $c.Name
      $ct = $c.ControlType.ProgrammaticName -replace 'ControlType\.', ''
      $r = $c.BoundingRectangle
      if ([string]::IsNullOrWhiteSpace($n)) { continue }
      if (-not $c.IsEnabled) { continue }
      if ($r.Width -lt 8 -or $r.Height -lt 8) { continue }
      if ($r.Width -gt 3000 -or $r.Height -gt 3000) { continue }
      # Only actionable / labelled widget types; skip raw text noise.
      if ($ct -notin @('Button','Edit','ComboBox','Hyperlink','ListItem','MenuItem',
                       'TabItem','CheckBox','RadioButton','Text','Image','TreeItem',
                       'DataItem','SplitButton','Slider','Spinner')) { continue }
      $x = [int][math]::Round($r.X)
      $y = [int][math]::Round($r.Y)
      $w = [int][math]::Round($r.Width)
      $h = [int][math]::Round($r.Height)
      $cx = $x + [int]($w / 2)
      $cy = $y + [int]($h / 2)
      # Drop off-screen elements from background/minimized windows.
      if ($cx -lt $VX0 -or $cx -gt $VX1 -or $cy -lt $VY0 -or $cy -gt $VY1) { continue }
      if ($x + $w -lt $VX0 -or $y + $h -lt $VY0) { continue }
      [void]$items.Add([ordered]@{
        name = $n
        role = $ct
        x = $x
        y = $y
        w = $w
        h = $h
        cx = $x + [int]($w / 2)
        cy = $y + [int]($h / 2)
      })
    } catch { continue }
  }
  return $items
}

$root = $AE::RootElement
$items = Get-Interactive $root

if ($Mode -eq "debug") {
  @{ ok = $true; vx0 = $VX0; vy0 = $VY0; vx1 = $VX1; vy1 = $VY1; count = $items.Count } | ConvertTo-Json -Compress
  exit 0
}

switch ($Mode) {
  "list" {
    $out = @()
    $i = 0
    foreach ($it in $items) {
      $o = [ordered]@{ n = $i } + $it
      $out += ,$o
      $i++
    }
    @{ ok = $true; count = $out.Count; elements = $out } | ConvertTo-Json -Depth 6 -Compress
  }
  "find" {
    $out = @()
    $i = 0
    foreach ($it in $items) {
      if ($it.name -like "*$Name*") {
        $o = [ordered]@{ n = $i } + $it
        $out += ,$o
      }
      $i++
    }
    @{ ok = $true; query = $Name; count = $out.Count; elements = $out } | ConvertTo-Json -Depth 6 -Compress
  }
  "get" {
    $idx = 0
    if (-not [int]::TryParse($Name, [ref]$idx)) {
      @{ ok = $false; error = "bad index" } | ConvertTo-Json -Compress
      exit 1
    }
    if ($idx -lt 0 -or $idx -ge $items.Count) {
      @{ ok = $false; error = "index out of range" } | ConvertTo-Json -Compress
      exit 1
    }
    $it = $items[$idx]
    $o = [ordered]@{ n = $idx; ok = $true } + $it
    $o | ConvertTo-Json -Depth 6 -Compress
  }
  default {
    @{ ok = $false; error = "unknown mode" } | ConvertTo-Json -Compress
    exit 1
  }
}
