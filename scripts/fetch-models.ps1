# fetch-models.ps1 - Download Whisper ONNX models from Hugging Face
# Usage: .\scripts\fetch-models.ps1
#
# Downloads the 4 .onnx files excluded from git (see .gitignore) back into
# public/models/whisper-small/onnx/ and public/models/whisper-large-v3-turbo/onnx/
#
# Required: whisper-small (~238 MB)            - default WASM inference path
# Optional: whisper-large-v3-turbo (~537 MB)   - WebGPU mode only

$ErrorActionPreference = "Stop"

$root = Split-Path $PSScriptRoot -Parent

Write-Host "=== SmartExtract Model Downloader ===" -ForegroundColor Cyan
Write-Host "Project root: $root`n" -ForegroundColor Cyan

# Ensure huggingface-cli is available
$hfCli = Get-Command huggingface-cli -ErrorAction SilentlyContinue
if (-not $hfCli) {
    Write-Host "huggingface-cli not found, installing huggingface_hub..." -ForegroundColor Yellow
    pip install -U huggingface_hub
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Failed to install huggingface_hub. Please install Python 3.8+ and pip first." -ForegroundColor Red
        exit 1
    }
}

# Use HF mirror for faster download in mainland China
if (-not $env:HF_ENDPOINT) {
    $env:HF_ENDPOINT = "https://hf-mirror.com"
}
Write-Host "HF_ENDPOINT = $env:HF_ENDPOINT`n" -ForegroundColor Green

# 1) whisper-small (required, ~238 MB)
Write-Host "[1/2] Downloading whisper-small (~238 MB, required)..." -ForegroundColor Cyan
huggingface-cli download Xenova/whisper-small `
    --include "onnx/*" `
    --local-dir "$root/public/models/whisper-small"

if ($LASTEXITCODE -ne 0) {
    Write-Host "Failed to download whisper-small." -ForegroundColor Red
    exit 1
}

# 2) whisper-large-v3-turbo (optional, ~537 MB, WebGPU mode only)
Write-Host "`n[2/2] Downloading whisper-large-v3-turbo (~537 MB, optional, WebGPU only)..." -ForegroundColor Cyan
huggingface-cli download onnx-community/whisper-large-v3-turbo `
    --include "onnx/*" `
    --local-dir "$root/public/models/whisper-large-v3-turbo"

if ($LASTEXITCODE -ne 0) {
    Write-Host "`nFailed to download whisper-large-v3-turbo. This model is optional (WebGPU mode only)." -ForegroundColor Yellow
    Write-Host "If you don't need WebGPU acceleration, you can safely ignore this error." -ForegroundColor Yellow
}

Write-Host "`n=== Done! Models saved to public/models/ ===" -ForegroundColor Green
Write-Host "Next steps:" -ForegroundColor Green
Write-Host "  npm run build      # build the extension into dist/" -ForegroundColor Green
Write-Host "  # then load dist/ in Chrome via chrome://extensions" -ForegroundColor Green
