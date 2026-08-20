<#
  نصب خودکار گواهی self-signed سرور SimpleRTC روی این کامپیوتر
  استفاده (در PowerShell با دسترسی Administrator):
    .\install-cert.ps1 -ServerIp 172.31.13.54
  گواهی را از سرور دانلود کرده و در Trusted Root نصب می‌کند تا
  HTTPS و WSS بدون هشدار کار کنند (پیش‌نیاز اشتراک صفحه روی شبکه).
#>
param(
  [Parameter(Mandatory = $true, HelpMessage = "IP سرور روی شبکه، مثلاً 172.31.13.54")]
  [string]$ServerIp,
  [int]$CertPort = 8090
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
  Write-Host "`nاین اسکریپت باید با Run as administrator اجرا شود.`n" -ForegroundColor Yellow
  exit 1
}

$cer = Join-Path $env:TEMP 'simplertc-cert.cer'
$url = "http://${ServerIp}:${CertPort}/cert.cer"

Write-Host "دانلود گواهی از $url ..."
Invoke-WebRequest -Uri $url -OutFile $cer

$newCert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($cer)
$thumb = $newCert.Thumbprint
Write-Host "Thumbprint گواهی: $thumb"

$exists = Get-ChildItem Cert:\LocalMachine\Root -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $thumb }
if ($exists) {
  Write-Host "`nاین گواهی از قبل نصب شده است. ✅" -ForegroundColor Green
  exit 0
}

certutil -addstore -f Root $cer | Out-Null

$ok = Get-ChildItem Cert:\LocalMachine\Root -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $thumb }
if ($ok) {
  Write-Host "`nگواهی با موفقیت نصب شد. ✅" -ForegroundColor Green
  Write-Host "حالا از این سیستم می‌توانید وارد https://${ServerIp}:4200 شوید"
  Write-Host "و اشتراک صفحه و چت روی شبکه بدون هشدار کار می‌کند."
} else {
  Write-Host "`nنصب گواهی ناموفق بود." -ForegroundColor Red
  exit 1
}
