# Prints the words Windows' own text reader finds in a picture.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime], [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime], [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime], [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Wait-For($work, [type]$type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($work)); $task.Wait(); $task.Result }
$item = Wait-For ([Windows.Storage.StorageFile]::GetFileFromPathAsync($File)) ([Windows.Storage.StorageFile])
$stream = Wait-For ($item.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Wait-For ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$shape = New-Object Windows.Graphics.Imaging.BitmapTransform
$shape.ScaledWidth = $decoder.PixelWidth * 2; $shape.ScaledHeight = $decoder.PixelHeight * 2; $shape.InterpolationMode = 'Cubic'
$bitmap = Wait-For ($decoder.GetSoftwareBitmapAsync('Bgra8', 'Premultiplied', $shape, 'IgnoreExifOrientation', 'DoNotColorManage')) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'en-US'))
if (-not $engine) { throw 'Windows has no English text reader here.' }
$lines = (Wait-For ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])).Lines
$lines | ForEach-Object { $_.Text }
# The reader can take a page for columns and cut a line in two, so the words are also joined by the row they stand on.
$rows = @()
foreach ($word in ($lines | ForEach-Object { $_.Words })) {
  $box = $word.BoundingRect; $middle = $box.Y + $box.Height / 2
  $row = $rows | Where-Object { [Math]::Abs($_.Middle - $middle) -lt [Math]::Max($_.Height, $box.Height) / 2 } | Select-Object -First 1
  if (-not $row) { $row = [pscustomobject]@{ Middle = $middle; Height = $box.Height; Words = @() }; $rows += $row }
  $row.Words += [pscustomobject]@{ X = $box.X; Text = $word.Text }
}
$rows | ForEach-Object { ($_.Words | Sort-Object X | ForEach-Object { $_.Text }) -join ' ' }
