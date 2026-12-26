<#
.SYNOPSIS
  Native Windows WPF always-on-top transparent desktop pet for dsh-plugin-naidan-balance.
  Launched and owned by the DSH Host plugin; automatically exits when DSH exits.
#>
param(
  [int]$ParentPid = 0,
  [Parameter(Mandatory = $true)][string]$StateFile,
  [Parameter(Mandatory = $true)][string]$RefreshFile,
  [Parameter(Mandatory = $true)][string]$AssetPath,
  [string]$Origin = '',
  [string]$PrefsFile = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Ensure single instance per user session (avoids duplicates on DSH live reload)
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\DshNaidanBalanceDesktopPet', [ref]$createdNew)
if (-not $createdNew) {
  exit 0
}

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Drawing

if (-not $PrefsFile) {
  $PrefsFile = Join-Path (Split-Path -Parent $StateFile) 'naidan-balance-desktop-prefs.json'
}

function Load-Prefs {
  $defaults = [ordered]@{
    left       = -1
    top        = -1
    size       = 'md'
    dark       = $true
    showBubble = $true
    topmost    = $true
    sound      = $true
  }
  try {
    if (Test-Path $PrefsFile) {
      $raw = Get-Content -Path $PrefsFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($null -ne $raw.left)       { $defaults.left = [double]$raw.left }
      if ($null -ne $raw.top)        { $defaults.top = [double]$raw.top }
      if ($raw.size -in @('sm','md','lg')) { $defaults.size = [string]$raw.size }
      if ($null -ne $raw.dark)       { $defaults.dark = [bool]$raw.dark }
      if ($null -ne $raw.showBubble) { $defaults.showBubble = [bool]$raw.showBubble }
      if ($null -ne $raw.topmost)    { $defaults.topmost = [bool]$raw.topmost }
      if ($null -ne $raw.sound)      { $defaults.sound = [bool]$raw.sound }
    }
  } catch {}
  return $defaults
}

function Save-Prefs($p) {
  try {
    $dir = Split-Path -Parent $PrefsFile
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $p | ConvertTo-Json | Set-Content -Path $PrefsFile -Encoding UTF8
  } catch {}
}

$script:Prefs = Load-Prefs
$script:Expanded = $false
$script:LastDeltaSeq = 0
$script:LastStateText = ''
$script:LatestSnap = $null

$SIZE_MAP = @{ sm = 88; md = 114; lg = 142 }

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="奶蛋 DeepSeek 余额桌宠"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ResizeMode="NoResize"
        SizeToContent="WidthAndHeight"
        SnapsToDevicePixels="True"
        UseLayoutRounding="True">
  <Grid Margin="14,22,14,12">
    <StackPanel HorizontalAlignment="Center" VerticalAlignment="Bottom">

      <!-- Balance Speech Bubble -->
      <Grid x:Name="BubbleRoot" HorizontalAlignment="Center" Margin="0,0,0,4">
        <Grid.RowDefinitions>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
        </Grid.RowDefinitions>

        <Border x:Name="BubbleCard"
                Grid.Row="0"
                MinWidth="168"
                MaxWidth="256"
                CornerRadius="16"
                Padding="12,9,12,9"
                BorderThickness="1.2"
                Cursor="Hand">
          <Border.Effect>
            <DropShadowEffect BlurRadius="18" ShadowDepth="4" Direction="270" Opacity="0.30" Color="#000000"/>
          </Border.Effect>
          <StackPanel>
            <DockPanel LastChildFill="False">
              <StackPanel Orientation="Horizontal" VerticalAlignment="Center" DockPanel.Dock="Left">
                <Ellipse x:Name="StatusDot" Width="8.5" Height="8.5" Fill="#38BDF8" Margin="0,0,7,0" VerticalAlignment="Center"/>
                <TextBlock x:Name="AmountText" Text="查询中…" FontSize="16.5" FontWeight="Bold" FontFamily="Segoe UI, Microsoft YaHei UI" VerticalAlignment="Center"/>
              </StackPanel>
              <Border x:Name="TagBadge" DockPanel.Dock="Right" CornerRadius="9" Padding="6,1.5,6,1.5" Margin="10,0,0,0" VerticalAlignment="Center">
                <TextBlock x:Name="TagText" Text="DS 余额" FontSize="10" FontWeight="SemiBold" FontFamily="Segoe UI, Microsoft YaHei UI"/>
              </Border>
            </DockPanel>

            <TextBlock x:Name="MoodText"
                       Text="稳如老蛋，放心造~"
                       FontSize="11.5"
                       Opacity="0.78"
                       Margin="0,4,0,0"
                       TextWrapping="Wrap"
                       FontFamily="Segoe UI, Microsoft YaHei UI"/>

            <!-- Expandable Details -->
            <StackPanel x:Name="DetailPanel" Visibility="Collapsed" Margin="0,8,0,0">
              <Border Height="1" Background="#33888888" Margin="0,0,0,7"/>
              <TextBlock x:Name="ErrorText" Visibility="Collapsed" Foreground="#F43F5E" FontSize="11" TextWrapping="Wrap" Margin="0,0,0,6" FontFamily="Segoe UI, Microsoft YaHei UI"/>
              <Grid x:Name="BreakdownGrid">
                <Grid.ColumnDefinitions>
                  <ColumnDefinition Width="*"/>
                  <ColumnDefinition Width="Auto"/>
                </Grid.ColumnDefinitions>
                <Grid.RowDefinitions>
                  <RowDefinition Height="Auto"/>
                  <RowDefinition Height="Auto"/>
                  <RowDefinition Height="Auto"/>
                  <RowDefinition Height="Auto"/>
                </Grid.RowDefinitions>

                <TextBlock Grid.Row="0" Grid.Column="0" Text="充值余额" FontSize="11.5" Opacity="0.68" Margin="0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>
                <TextBlock x:Name="ToppedUpText" Grid.Row="0" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Margin="12,1,0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>

                <TextBlock Grid.Row="1" Grid.Column="0" Text="赠送余额" FontSize="11.5" Opacity="0.68" Margin="0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>
                <TextBlock x:Name="GrantedText" Grid.Row="1" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Margin="12,1,0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>

                <TextBlock Grid.Row="2" Grid.Column="0" Text="本次已花" FontSize="11.5" Opacity="0.68" Margin="0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>
                <TextBlock x:Name="SpentText" Grid.Row="2" Grid.Column="1" Text="¥0.00" FontSize="11.5" FontWeight="SemiBold" Margin="12,1,0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>

                <TextBlock Grid.Row="3" Grid.Column="0" Text="更新于" FontSize="11.5" Opacity="0.68" Margin="0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>
                <TextBlock x:Name="UpdatedText" Grid.Row="3" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Margin="12,1,0,1" FontFamily="Segoe UI, Microsoft YaHei UI"/>
              </Grid>

              <UniformGrid Columns="3" Margin="0,8,0,0">
                <Button x:Name="BtnRefresh" Content="刷新" Margin="0,0,3,0" Padding="4,4" FontSize="11" Cursor="Hand" FontFamily="Segoe UI, Microsoft YaHei UI"/>
                <Button x:Name="BtnTopUp" Content="去充值" Margin="3,0,3,0" Padding="4,4" FontSize="11" Cursor="Hand" FontFamily="Segoe UI, Microsoft YaHei UI"/>
                <Button x:Name="BtnTheme" Content="换色" Margin="3,0,0,0" Padding="4,4" FontSize="11" Cursor="Hand" FontFamily="Segoe UI, Microsoft YaHei UI"/>
              </UniformGrid>
            </StackPanel>
          </StackPanel>
        </Border>

        <!-- Speech Bubble Tail -->
        <Polygon x:Name="BubbleTail"
                 Grid.Row="1"
                 Points="0,0 12,0 6,7"
                 HorizontalAlignment="Center"
                 Margin="0,-1,0,0"/>
      </Grid>

      <!-- Round Naidan Stage -->
      <Grid x:Name="PetStage" HorizontalAlignment="Center" Width="114" Height="114" Cursor="Hand">
        <!-- Floating Delta Text (-¥0.03 / +¥20.00) -->
        <TextBlock x:Name="FloatDelta"
                   Text=""
                   FontSize="16"
                   FontWeight="ExtraBold"
                   HorizontalAlignment="Center"
                   VerticalAlignment="Top"
                   Margin="0,-16,0,0"
                   Opacity="0"
                   IsHitTestVisible="False"
                   FontFamily="Segoe UI, Microsoft YaHei UI">
          <TextBlock.RenderTransform>
            <TranslateTransform x:Name="FloatDeltaShift" Y="0"/>
          </TextBlock.RenderTransform>
          <TextBlock.Effect>
            <DropShadowEffect BlurRadius="6" ShadowDepth="1" Opacity="0.45" Color="#000000"/>
          </TextBlock.Effect>
        </TextBlock>

        <!-- Ground Shadow -->
        <Ellipse x:Name="GroundShadow" Width="70" Height="11" VerticalAlignment="Bottom" HorizontalAlignment="Center" Margin="0,0,0,2" IsHitTestVisible="False" RenderTransformOrigin="0.5,0.5">
          <Ellipse.RenderTransform>
            <ScaleTransform x:Name="ShadowScale" ScaleX="1" ScaleY="1"/>
          </Ellipse.RenderTransform>
          <Ellipse.Fill>
            <RadialGradientBrush>
              <GradientStop Color="#44000000" Offset="0"/>
              <GradientStop Color="#00000000" Offset="1"/>
            </RadialGradientBrush>
          </Ellipse.Fill>
        </Ellipse>

        <!-- Pure Round Naidan Image -->
        <Grid x:Name="PetMotion" RenderTransformOrigin="0.5,0.88">
          <Grid.RenderTransform>
            <TransformGroup>
              <ScaleTransform x:Name="PetScale" ScaleX="1" ScaleY="1"/>
              <RotateTransform x:Name="PetRotate" Angle="0"/>
              <TranslateTransform x:Name="PetTranslate" X="0" Y="0"/>
            </TransformGroup>
          </Grid.RenderTransform>

          <Image x:Name="PetImage"
                 Stretch="Uniform"
                 RenderOptions.BitmapScalingMode="HighQuality">
            <Image.Effect>
              <DropShadowEffect x:Name="PetDropShadow" BlurRadius="14" ShadowDepth="4" Direction="270" Opacity="0.24" Color="#000000"/>
            </Image.Effect>
          </Image>

          <!-- Rosy Blush Cheeks on Click / Recharge -->
          <Grid x:Name="BlushLayer" Opacity="0" IsHitTestVisible="False" VerticalAlignment="Top" Margin="18,40,18,0" Height="14">
            <Ellipse Width="20" Height="11" HorizontalAlignment="Left">
              <Ellipse.Fill>
                <RadialGradientBrush>
                  <GradientStop Color="#BBFF7891" Offset="0"/>
                  <GradientStop Color="#00FF7891" Offset="1"/>
                </RadialGradientBrush>
              </Ellipse.Fill>
            </Ellipse>
            <Ellipse Width="20" Height="11" HorizontalAlignment="Right">
              <Ellipse.Fill>
                <RadialGradientBrush>
                  <GradientStop Color="#BBFF7891" Offset="0"/>
                  <GradientStop Color="#00FF7891" Offset="1"/>
                </RadialGradientBrush>
              </Ellipse.Fill>
            </Ellipse>
          </Grid>

          <!-- Golden Sparkles on Recharge -->
          <Grid x:Name="SparkleLayer" Opacity="0" IsHitTestVisible="False" VerticalAlignment="Top" Margin="6,0,6,0" Height="28">
            <Grid.RenderTransform>
              <TranslateTransform x:Name="SparkleShift" Y="0"/>
            </Grid.RenderTransform>
            <TextBlock Text="✨" FontSize="15" HorizontalAlignment="Left" VerticalAlignment="Top"/>
            <TextBlock Text="⭐" FontSize="13" HorizontalAlignment="Right" VerticalAlignment="Bottom"/>
          </Grid>

          <!-- Cute Sweat Drop for Spending / Low Balance -->
          <Canvas x:Name="SweatDrop" Visibility="Collapsed" IsHitTestVisible="False" Width="20" Height="26" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,14,12,0">
            <Path Data="M10,1 C10,1 18,11 18,16.5 C18,21 14.5,24.5 10,24.5 C5.5,24.5 2,21 2,16.5 C2,11 10,1 10,1 Z"
                  Fill="#60A5FA" Stroke="#EFF6FF" StrokeThickness="1.8"/>
          </Canvas>
        </Grid>
      </Grid>

    </StackPanel>
  </Grid>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$xaml)
$window = [Windows.Markup.XamlReader]::Load($reader)

$bubbleRoot    = $window.FindName('BubbleRoot')
$bubbleCard    = $window.FindName('BubbleCard')
$bubbleTail    = $window.FindName('BubbleTail')
$statusDot     = $window.FindName('StatusDot')
$amountText    = $window.FindName('AmountText')
$tagBadge      = $window.FindName('TagBadge')
$tagText       = $window.FindName('TagText')
$moodText      = $window.FindName('MoodText')
$detailPanel   = $window.FindName('DetailPanel')
$errorText     = $window.FindName('ErrorText')
$breakdownGrid = $window.FindName('BreakdownGrid')
$toppedUpText  = $window.FindName('ToppedUpText')
$grantedText   = $window.FindName('GrantedText')
$spentText     = $window.FindName('SpentText')
$updatedText   = $window.FindName('UpdatedText')
$btnRefresh    = $window.FindName('BtnRefresh')
$btnTopUp      = $window.FindName('BtnTopUp')
$btnTheme      = $window.FindName('BtnTheme')
$petStage      = $window.FindName('PetStage')
$petImage      = $window.FindName('PetImage')
$petDropShadow = $window.FindName('PetDropShadow')
$petScale      = $window.FindName('PetScale')
$petRotate     = $window.FindName('PetRotate')
$petTranslate  = $window.FindName('PetTranslate')
$shadowScale   = $window.FindName('ShadowScale')
$blushLayer    = $window.FindName('BlushLayer')
$sparkleLayer  = $window.FindName('SparkleLayer')
$sparkleShift  = $window.FindName('SparkleShift')
$sweatDrop     = $window.FindName('SweatDrop')
$floatDelta    = $window.FindName('FloatDelta')
$floatShift    = $window.FindName('FloatDeltaShift')

# Load transparent PNG into memory so file stays unlocked
if (Test-Path $AssetPath) {
  $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
  $bmp.BeginInit()
  $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
  $bmp.UriSource = New-Object System.Uri($AssetPath, [System.UriKind]::Absolute)
  $bmp.EndInit()
  $bmp.Freeze()
  $petImage.Source = $bmp
}

function Convert-Brush([string]$hex) {
  return (New-Object System.Windows.Media.BrushConverter).ConvertFromString($hex)
}

# Sample-exact 44.1kHz 16-bit PCM replication of v1.0.0 Web Audio exponential synth tones
function New-SynthWavBytes([string]$kind) {
  $sampleRate = 44100
  $durationSec = if ($kind -eq 'recharge') { 0.30 } elseif ($kind -eq 'spend') { 0.17 } else { 0.19 }
  $sampleCount = [int]([Math]::Round($sampleRate * $durationSec))
  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter($ms)

  $dataBytes = $sampleCount * 2
  # RIFF/WAVE header (PCM, 1 channel, 16-bit, 44.1kHz)
  $bw.Write([System.Text.Encoding]::ASCII.GetBytes('RIFF'))
  $bw.Write([int](36 + $dataBytes))
  $bw.Write([System.Text.Encoding]::ASCII.GetBytes('WAVE'))
  $bw.Write([System.Text.Encoding]::ASCII.GetBytes('fmt '))
  $bw.Write([int]16)
  $bw.Write([int16]1)
  $bw.Write([int16]1)
  $bw.Write([int]$sampleRate)
  $bw.Write([int]($sampleRate * 2))
  $bw.Write([int16]2)
  $bw.Write([int16]16)
  $bw.Write([System.Text.Encoding]::ASCII.GetBytes('data'))
  $bw.Write([int]$dataBytes)

  $phase = 0.0
  $twoPi = 2.0 * [Math]::PI
  $gainBoost = 1.6 # gentle calibration matching browser AudioContext loudness without harshness

  for ($i = 0; $i -lt $sampleCount; $i++) {
    $t = $i / [double]$sampleRate
    # 1.5ms anti-click micro-attack so waveform starts cleanly at 0
    $antiClick = if ($t -lt 0.0015) { $t / 0.0015 } else { 1.0 }
    $freq = 440.0
    $gain = 0.0
    $val = 0.0

    if ($kind -eq 'bounce') {
      # v1.0.0 exact: sine 340Hz -> exp(620Hz @ 0.09s) -> exp(420Hz @ 0.16s), gain 0.08 -> exp(0.001 @ 0.18s)
      if ($t -le 0.09) {
        $freq = 340.0 * [Math]::Pow(620.0 / 340.0, $t / 0.09)
      } elseif ($t -le 0.16) {
        $freq = 620.0 * [Math]::Pow(420.0 / 620.0, ($t - 0.09) / 0.07)
      } else {
        $freq = 420.0
      }
      $gain = if ($t -le 0.18) { 0.08 * [Math]::Pow(0.001 / 0.08, $t / 0.18) } else { 0.001 * [Math]::Max(0.0, 1.0 - ($t - 0.18) / 0.01) }
      $phase += $twoPi * $freq / $sampleRate
      $val = [Math]::Sin($phase)
    } elseif ($kind -eq 'spend') {
      # v1.0.0 exact: triangle 310Hz -> exp(175Hz @ 0.14s), gain 0.08 -> exp(0.001 @ 0.16s)
      $freq = if ($t -le 0.14) { 310.0 * [Math]::Pow(175.0 / 310.0, $t / 0.14) } else { 175.0 }
      $gain = if ($t -le 0.16) { 0.08 * [Math]::Pow(0.001 / 0.08, $t / 0.16) } else { 0.001 * [Math]::Max(0.0, 1.0 - ($t - 0.16) / 0.01) }
      $phase += $twoPi * $freq / $sampleRate
      $val = (2.0 / [Math]::PI) * [Math]::Asin([Math]::Sin($phase))
    } else {
      # v1.0.0 exact: sine 440Hz (0..0.07s) -> 554Hz (0.07..0.14s) -> 659Hz (0.14..0.30s), gain 0.09 -> exp(0.001 @ 0.28s)
      if ($t -lt 0.07) { $freq = 440.0 }
      elseif ($t -lt 0.14) { $freq = 554.0 }
      else { $freq = 659.0 }
      $gain = if ($t -le 0.28) { 0.09 * [Math]::Pow(0.001 / 0.09, $t / 0.28) } else { 0.001 * [Math]::Max(0.0, 1.0 - ($t - 0.28) / 0.02) }
      $phase += $twoPi * $freq / $sampleRate
      $val = [Math]::Sin($phase)
    }

    $amp = $gain * $gainBoost * $antiClick
    $sample = [int16]([Math]::Max(-32767, [Math]::Min(32767, [Math]::Round($val * $amp * 32767.0))))
    $bw.Write($sample)
  }

  $bw.Flush()
  return $ms.ToArray()
}

$script:SoundCache = @{
  bounce   = New-SynthWavBytes 'bounce'
  spend    = New-SynthWavBytes 'spend'
  recharge = New-SynthWavBytes 'recharge'
}

function Play-PetSound([string]$kind) {
  if (-not [bool]$script:Prefs.sound) { return }
  try {
    $bytes = $script:SoundCache[$kind]
    if (-not $bytes) { return }
    $stream = New-Object System.IO.MemoryStream(,$bytes)
    $player = New-Object System.Media.SoundPlayer($stream)
    $player.Play()
  } catch {}
}

function Apply-VisualTheme {
  $isDark = [bool]$script:Prefs.dark
  if ($isDark) {
    $bubbleCard.Background = Convert-Brush '#EE1C1F26'
    $bubbleCard.BorderBrush = Convert-Brush '#2AFFFFFF'
    $bubbleTail.Fill = Convert-Brush '#EE1C1F26'
    $amountText.Foreground = Convert-Brush '#F3F5F8'
    $moodText.Foreground = Convert-Brush '#CBD5E1'
    $toppedUpText.Foreground = Convert-Brush '#F3F5F8'
    $grantedText.Foreground = Convert-Brush '#F3F5F8'
    $spentText.Foreground = Convert-Brush '#F3F5F8'
    $updatedText.Foreground = Convert-Brush '#F3F5F8'
    $tagBadge.Background = Convert-Brush '#33F5C542'
    $tagText.Foreground = Convert-Brush '#FDE047'
    foreach ($b in @($btnRefresh, $btnTopUp, $btnTheme)) {
      $b.Background = Convert-Brush '#24FFFFFF'
      $b.Foreground = Convert-Brush '#F3F5F8'
      $b.BorderBrush = Convert-Brush '#33FFFFFF'
    }
  } else {
    $bubbleCard.Background = Convert-Brush '#F2FFFFFF'
    $bubbleCard.BorderBrush = Convert-Brush '#201C212B'
    $bubbleTail.Fill = Convert-Brush '#F2FFFFFF'
    $amountText.Foreground = Convert-Brush '#1C212B'
    $moodText.Foreground = Convert-Brush '#334155'
    $toppedUpText.Foreground = Convert-Brush '#1C212B'
    $grantedText.Foreground = Convert-Brush '#1C212B'
    $spentText.Foreground = Convert-Brush '#1C212B'
    $updatedText.Foreground = Convert-Brush '#1C212B'
    $tagBadge.Background = Convert-Brush '#38F5C542'
    $tagText.Foreground = Convert-Brush '#9A6700'
    foreach ($b in @($btnRefresh, $btnTopUp, $btnTheme)) {
      $b.Background = Convert-Brush '#141C212B'
      $b.Foreground = Convert-Brush '#1C212B'
      $b.BorderBrush = Convert-Brush '#261C212B'
    }
  }
  $px = $SIZE_MAP[$script:Prefs.size]
  if (-not $px) { $px = 114 }
  $petStage.Width = $px
  $petStage.Height = $px
  $bubbleRoot.Visibility = if ($script:Prefs.showBubble) { 'Visible' } else { 'Collapsed' }
  $window.Topmost = [bool]$script:Prefs.topmost
}

function New-SplineFrames([array]$pairs, [double]$x1 = 0.22, [double]$y1 = 1.0, [double]$x2 = 0.36, [double]$y2 = 1.0) {
  $anim = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames
  $spline = New-Object System.Windows.Media.Animation.KeySpline($x1, $y1, $x2, $y2)
  foreach ($pair in $pairs) {
    $kf = New-Object System.Windows.Media.Animation.SplineDoubleKeyFrame(
      [double]$pair[1],
      [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds([int]$pair[0])),
      $spline
    )
    $null = $anim.KeyFrames.Add($kf)
  }
  return $anim
}

$script:CurrentAnim = 'idle'
$script:ResumeBreatheTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:ResumeBreatheTimer.Add_Tick({
  $script:ResumeBreatheTimer.Stop()
  $script:CurrentAnim = 'idle'
  Start-IdleBreathe
})

function Start-IdleBreathe {
  $sine = New-Object System.Windows.Media.Animation.SineEase
  $sine.EasingMode = [System.Windows.Media.Animation.EasingMode]::EaseInOut

  $sx = New-Object System.Windows.Media.Animation.DoubleAnimation(1.0, 1.022, [TimeSpan]::FromSeconds(1.7))
  $sx.AutoReverse = $true; $sx.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever; $sx.EasingFunction = $sine

  $sy = New-Object System.Windows.Media.Animation.DoubleAnimation(1.0, 0.982, [TimeSpan]::FromSeconds(1.7))
  $sy.AutoReverse = $true; $sy.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever; $sy.EasingFunction = $sine

  $ty = New-Object System.Windows.Media.Animation.DoubleAnimation(0.0, -3.0, [TimeSpan]::FromSeconds(1.7))
  $ty.AutoReverse = $true; $ty.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever; $ty.EasingFunction = $sine

  $sh = New-Object System.Windows.Media.Animation.DoubleAnimation(1.0, 0.94, [TimeSpan]::FromSeconds(1.7))
  $sh.AutoReverse = $true; $sh.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever; $sh.EasingFunction = $sine

  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sx)
  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $sy)
  $petTranslate.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $ty)
  $petTranslate.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, $null)
  $petRotate.BeginAnimation([System.Windows.Media.RotateTransform]::AngleProperty, $null)
  $shadowScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sh)
  $petDropShadow.Color = [System.Windows.Media.Colors]::Black
  $petDropShadow.Opacity = 0.24
  $petDropShadow.BlurRadius = 14
}

function Schedule-IdleBreathe([int]$afterMs) {
  $script:ResumeBreatheTimer.Stop()
  $script:ResumeBreatheTimer.Interval = [TimeSpan]::FromMilliseconds($afterMs)
  $script:ResumeBreatheTimer.Start()
}

function Flash-Blush([int]$holdMs = 560) {
  $op = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames
  $null = $op.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(0.88, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(120)))))
  $null = $op.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(0.88, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds($holdMs)))))
  $null = $op.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(0.0,  [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds($holdMs + 220)))))
  $blushLayer.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $op)
}

function Play-BounceAnim {
  # Match v1.0.0 CSS behavior: if already bouncing (or in another active anim),
  # do NOT snap-restart the keyframes — let the current bounce finish smoothly!
  if ($script:CurrentAnim -ne 'idle') {
    Flash-Blush 540
    return
  }
  $script:CurrentAnim = 'bounce'

  # Omit 0ms keyframe so WPF seamlessly interpolates from current breathing state (no snap)
  # Exact v1.0.0 percentages on 560ms: 22% (123ms), 48% (269ms), 72% (403ms), 100% (560ms)
  $sx = New-SplineFrames @(@(123, 1.16), @(269, 0.90), @(403, 1.05), @(560, 1.00))
  $sy = New-SplineFrames @(@(123, 0.84), @(269, 1.12), @(403, 0.95), @(560, 1.00))
  $ty = New-SplineFrames @(@(123, 5.0),  @(269, -10.0), @(403, 1.0), @(560, 0.0))
  $sh = New-SplineFrames @(@(123, 1.14), @(269, 0.80), @(403, 1.04), @(560, 1.00))

  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sx)
  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $sy)
  $petTranslate.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $ty)
  $shadowScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sh)
  Flash-Blush 540
  Schedule-IdleBreathe 580
}

function Play-SpendAnim([string]$deltaStr) {
  $script:CurrentAnim = 'hurt'
  $bubbleCard.BorderBrush = Convert-Brush '#CCF43F5E'
  $sweatDrop.Visibility = 'Visible'
  $petDropShadow.Color = [System.Windows.Media.Color]::FromRgb(244, 63, 94)
  $petDropShadow.Opacity = 0.78
  $petDropShadow.BlurRadius = 18

  $tx = New-SplineFrames @(@(87, -6.0), @(203, 6.0), @(319, -4.0), @(435, 4.0), @(580, 0)) 0.4 0 0.6 1
  $rt = New-SplineFrames @(@(87, -5.0), @(203, 5.0), @(319, -3.0), @(435, 2.0), @(580, 0)) 0.4 0 0.6 1
  $sx = New-SplineFrames @(@(100, 1.08), @(260, 0.96), @(420, 1.03), @(580, 1.00))
  $sy = New-SplineFrames @(@(100, 0.92), @(260, 1.04), @(420, 0.97), @(580, 1.00))

  $petTranslate.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, $tx)
  $petRotate.BeginAnimation([System.Windows.Media.RotateTransform]::AngleProperty, $rt)
  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sx)
  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $sy)

  Show-FloatDelta $deltaStr '#F43F5E'
  Schedule-IdleBreathe 620
}

function Play-RechargeAnim([string]$deltaStr) {
  $script:CurrentAnim = 'recharge'
  $bubbleCard.BorderBrush = Convert-Brush '#CC10B981'
  $sx = New-SplineFrames @(@(152, 1.12), @(342, 0.94), @(494, 1.08), @(623, 0.97), @(760, 1.00))
  $sy = New-SplineFrames @(@(152, 0.88), @(342, 1.08), @(494, 0.92), @(623, 1.04), @(760, 1.00))
  $ty = New-SplineFrames @(@(152, 4.0),  @(342, -18.0), @(494, 2.0), @(623, -9.0), @(760, 0.0))
  $rt = New-SplineFrames @(@(342, -4.0), @(494, 0.0),  @(623, 3.0),  @(760, 0.0))
  $sh = New-SplineFrames @(@(152, 1.12), @(342, 0.74), @(494, 1.07), @(623, 0.86), @(760, 1.00))

  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sx)
  $petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $sy)
  $petTranslate.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $ty)
  $petRotate.BeginAnimation([System.Windows.Media.RotateTransform]::AngleProperty, $rt)
  $shadowScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $sh)

  # Sparkles pop
  $spOp = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames
  $null = $spOp.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(1.0, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(220)))))
  $null = $spOp.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(0.0, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(850)))))
  $sparkleLayer.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $spOp)
  $spMv = New-Object System.Windows.Media.Animation.DoubleAnimation(6, -16, [TimeSpan]::FromMilliseconds(850))
  $sparkleShift.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $spMv)

  Flash-Blush 820
  Show-FloatDelta $deltaStr '#10B981'
  Schedule-IdleBreathe 800
}

function Show-FloatDelta([string]$text, [string]$colorHex) {
  $floatDelta.Text = $text
  $floatDelta.Foreground = Convert-Brush $colorHex
  $op = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames
  $null = $op.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(1.0, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(140)))))
  $null = $op.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(1.0, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(950)))))
  $null = $op.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame(0.0, [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(1500)))))
  $floatDelta.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $op)

  $mv = New-Object System.Windows.Media.Animation.DoubleAnimation(4, -38, [TimeSpan]::FromMilliseconds(1500))
  $floatShift.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $mv)
}

function Request-LiveRefresh {
  try {
    $dir = Split-Path -Parent $RefreshFile
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    Set-Content -Path $RefreshFile -Value ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString()) -Encoding UTF8
  } catch {}
  $orig = $Origin
  if (-not $orig -and $script:LatestSnap -and $script:LatestSnap.origin) { $orig = [string]$script:LatestSnap.origin }
  if ($orig) {
    try {
      $url = ($orig.TrimEnd('/')) + '/naidan-balance/api/balance?refresh=1'
      $req = [System.Net.WebRequest]::Create($url)
      $req.Proxy = $null
      $req.Timeout = 4000
      $null = $req.BeginGetResponse($null, $null)
    } catch {}
  }
}

function Format-Currency([double]$val, [string]$cur) {
  $sym = if ($cur -eq 'USD') { '$' } elseif ($cur -eq 'CNY' -or -not $cur) { '¥' } else { "$cur " }
  return "$sym$($val.ToString('F2'))"
}

function Update-FromSnapshot {
  if (-not (Test-Path $StateFile)) { return }
  try {
    $rawText = Get-Content -Path $StateFile -Raw -Encoding UTF8
    if (-not $rawText -or $rawText -eq $script:LastStateText) { return }
    $script:LastStateText = $rawText
    $snap = $rawText | ConvertFrom-Json
    $script:LatestSnap = $snap
  } catch {
    return
  }

  $primary = $snap.primary
  $cur = if ($primary -and $primary.currency) { [string]$primary.currency } else { 'CNY' }
  $threshold = if ($null -ne $snap.lowBalanceThreshold) { [double]$snap.lowBalanceThreshold } else { 5.0 }
  $available = ($snap.balance -and [bool]$snap.balance.is_available)
  $isLow = ($snap.status -eq 'ok' -and $primary -and ((-not $available) -or ([double]$primary.total -le $threshold)))

  # Reset base border first
  Apply-VisualTheme

  if ($snap.status -eq 'loading' -and -not $primary) {
    $statusDot.Fill = Convert-Brush '#38BDF8'
    $amountText.Text = '查询中…'
    $moodText.Text = '蛋蛋正在连 DSH 查余额…'
    $sweatDrop.Visibility = 'Collapsed'
  } elseif ($snap.status -eq 'error' -and -not $primary) {
    $statusDot.Fill = Convert-Brush '#EF4444'
    $bubbleCard.BorderBrush = Convert-Brush '#AAEF4444'
    $amountText.Text = '余额不可用'
    $moodText.Text = '点奶蛋重试，或检查 API Key'
    $sweatDrop.Visibility = 'Visible'
  } elseif ($primary) {
    $totalNum = [double]$primary.total
    $amountText.Text = Format-Currency $totalNum $cur
    $toppedUpText.Text = Format-Currency ([double]$primary.toppedUp) $cur
    $grantedText.Text = Format-Currency ([double]$primary.granted) $cur
    $spentText.Text = Format-Currency ([double]($snap.sessionSpent)) $cur

    if ($snap.status -eq 'error') {
      $statusDot.Fill = Convert-Brush '#EF4444'
    } elseif ($isLow) {
      $statusDot.Fill = Convert-Brush '#F59E0B'
      $bubbleCard.BorderBrush = Convert-Brush '#BBF59E0B'
      $sweatDrop.Visibility = 'Visible'
    } else {
      $statusDot.Fill = Convert-Brush '#10B981'
      $sweatDrop.Visibility = 'Collapsed'
    }

    $seq = if ($null -ne $snap.deltaSeq) { [int]$snap.deltaSeq } else { 0 }
    if ($seq -gt $script:LastDeltaSeq) {
      $script:LastDeltaSeq = $seq
      $delta = [double]$snap.lastDelta
      if ($delta -lt 0) {
        $absStr = Format-Currency ([Math]::Abs($delta)) $cur
        $moodText.Text = "刚花了 $absStr，蛋微微一抖~"
        Play-SpendAnim "-$absStr"
        Play-PetSound 'spend'
      } elseif ($delta -gt 0) {
        $addStr = Format-Currency $delta $cur
        $moodText.Text = "充值 +$addStr！蛋满血复活啦！"
        Play-RechargeAnim "+$addStr"
        Play-PetSound 'recharge'
      }
    } elseif ($isLow) {
      $moodText.Text = if (-not $available) { '余额耗尽啦！快去充点吧' } else { '余额告急，快喂蛋充值！' }
    } elseif ($snap.status -eq 'ok') {
      $moodText.Text = '稳如老蛋，放心造~'
    }
  }

  if ($snap.error) {
    $errorText.Text = [string]$snap.error
    $errorText.Visibility = 'Visible'
  } else {
    $errorText.Visibility = 'Collapsed'
  }

  if ($snap.fetchedAt -and [long]$snap.fetchedAt -gt 0) {
    $dt = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$snap.fetchedAt).ToLocalTime()
    $updatedText.Text = $dt.ToString('HH:mm:ss')
  }
}

# Place window initially (restored or bottom-right work area)
function Place-Window([bool]$reset = $false) {
  $wa = [System.Windows.SystemParameters]::WorkArea
  $window.UpdateLayout()
  $w = if ($window.ActualWidth -gt 0) { $window.ActualWidth } else { 220 }
  $h = if ($window.ActualHeight -gt 0) { $window.ActualHeight } else { 230 }
  if ($reset -or $script:Prefs.left -lt 0 -or $script:Prefs.top -lt 0) {
    $window.Left = [Math]::Max($wa.Left, $wa.Right - $w - 24)
    $window.Top  = [Math]::Max($wa.Top,  $wa.Bottom - $h - 18)
  } else {
    $window.Left = [Math]::Max($wa.Left, [Math]::Min($wa.Right - 90, $script:Prefs.left))
    $window.Top  = [Math]::Max($wa.Top,  [Math]::Min($wa.Bottom - 90, $script:Prefs.top))
  }
}

# Gentle idle breathing animation (squash-stretch + float)
Start-IdleBreathe

# Bubble click toggles details
$bubbleCard.Add_MouseLeftButtonUp({
  param($s, $e)
  $script:Expanded = -not $script:Expanded
  $detailPanel.Visibility = if ($script:Expanded) { 'Visible' } else { 'Collapsed' }
  $tagText.Text = if ($script:Expanded) { '收起' } else { 'DS 余额' }
  $e.Handled = $true
})

$btnRefresh.Add_Click({
  param($s, $e)
  $moodText.Text = '正在刷新最新余额…'
  Play-BounceAnim
  Play-PetSound 'bounce'
  Request-LiveRefresh
  $e.Handled = $true
})

$btnTopUp.Add_Click({
  param($s, $e)
  Start-Process 'https://platform.deepseek.com/top_up'
  $e.Handled = $true
})

$btnTheme.Add_Click({
  param($s, $e)
  $script:Prefs.dark = -not [bool]$script:Prefs.dark
  Save-Prefs $script:Prefs
  Apply-VisualTheme
  $e.Handled = $true
})

# Pet drag & click detection
$script:DragStart = $null
$petStage.Add_MouseLeftButtonDown({
  param($s, $e)
  $script:DragStart = [System.Windows.Point]::new($window.Left, $window.Top)
  try { $window.DragMove() } catch {}
  $dx = [Math]::Abs($window.Left - $script:DragStart.X)
  $dy = [Math]::Abs($window.Top - $script:DragStart.Y)
  if ($dx -gt 4 -or $dy -gt 4) {
    $script:Prefs.left = [Math]::Round($window.Left)
    $script:Prefs.top  = [Math]::Round($window.Top)
    Save-Prefs $script:Prefs
    Play-BounceAnim
  } else {
    $moodText.Text = 'duang~ 帮你刷新最新余额！'
    Play-BounceAnim
    Play-PetSound 'bounce'
    Request-LiveRefresh
  }
  $e.Handled = $true
})

# Context Menu on right-click
$ctxMenu = New-Object System.Windows.Controls.ContextMenu

function Add-MenuItem([string]$header, [scriptblock]$action) {
  $mi = New-Object System.Windows.Controls.MenuItem
  $mi.Header = $header
  $mi.Add_Click($action)
  $null = $ctxMenu.Items.Add($mi)
  return $mi
}

$null = Add-MenuItem '立即刷新 DeepSeek 余额' {
  $moodText.Text = '正在刷新最新余额…'
  Play-BounceAnim
  Request-LiveRefresh
}
$null = Add-MenuItem '显示 / 隐藏余额气泡' {
  $script:Prefs.showBubble = -not [bool]$script:Prefs.showBubble
  Save-Prefs $script:Prefs
  Apply-VisualTheme
}
$null = Add-MenuItem '切换深色 / 浅色气泡' {
  $script:Prefs.dark = -not [bool]$script:Prefs.dark
  Save-Prefs $script:Prefs
  Apply-VisualTheme
}
$null = $ctxMenu.Items.Add((New-Object System.Windows.Controls.Separator))
$null = Add-MenuItem '奶蛋大小：小' { $script:Prefs.size = 'sm'; Save-Prefs $script:Prefs; Apply-VisualTheme }
$null = Add-MenuItem '奶蛋大小：中（默认）' { $script:Prefs.size = 'md'; Save-Prefs $script:Prefs; Apply-VisualTheme }
$null = Add-MenuItem '奶蛋大小：大' { $script:Prefs.size = 'lg'; Save-Prefs $script:Prefs; Apply-VisualTheme }
$null = $ctxMenu.Items.Add((New-Object System.Windows.Controls.Separator))
$null = Add-MenuItem '切换始终置顶' {
  $script:Prefs.topmost = -not [bool]$script:Prefs.topmost
  Save-Prefs $script:Prefs
  Apply-VisualTheme
}
$null = Add-MenuItem '切换 Q 弹音效（开 / 关）' {
  $script:Prefs.sound = -not [bool]$script:Prefs.sound
  Save-Prefs $script:Prefs
  if ($script:Prefs.sound) { Play-PetSound 'bounce' }
}
$null = Add-MenuItem '打开 DeepSeek 充值页' { Start-Process 'https://platform.deepseek.com/top_up' }
$null = Add-MenuItem '重置到桌面右下角' {
  $script:Prefs.left = -1
  $script:Prefs.top = -1
  Save-Prefs $script:Prefs
  Place-Window $true
}
$null = $ctxMenu.Items.Add((New-Object System.Windows.Controls.Separator))
$null = Add-MenuItem '暂时关闭桌面奶蛋（下次启动 DSH 恢复）' { $window.Close() }

$petStage.ContextMenu = $ctxMenu
$bubbleCard.ContextMenu = $ctxMenu

# Polling timer: reads DSH balance state file & checks parent DSH process liveness
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(800)
$timer.Add_Tick({
  if ($ParentPid -gt 0) {
    $parentAlive = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    if (-not $parentAlive) {
      $timer.Stop()
      $window.Close()
      return
    }
  }
  Update-FromSnapshot
})

$window.Add_Loaded({
  Apply-VisualTheme
  Update-FromSnapshot
  Place-Window $false
  $timer.Start()
})

$window.Add_Closed({
  $timer.Stop()
  try { $mutex.ReleaseMutex() } catch {}
  try { $mutex.Dispose() } catch {}
})

Apply-VisualTheme
$null = $window.ShowDialog()
