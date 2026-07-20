# 商店版构建后清理: 删除 dist-store/ 下的 models/ 和 libs/。
# 这些资源仅本地模式需要(whisper 模型 + transformers.js + ORT wasm),
# 商店版禁止打包以控制体积并降低审核风险。
#
# 用法: 在 npm run build:store 后自动调用,或手动执行:
#   pwsh scripts/strip-store.ps1
#   powershell -File scripts/strip-store.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $root 'dist-store'

if (-not (Test-Path $distDir)) {
  Write-Host "[x] 产物目录不存在: $distDir" -ForegroundColor Red
  Write-Host "    请先执行 npm run build:store"
  exit 1
}

$targets = @('models', 'libs')
foreach ($name in $targets) {
  $target = Join-Path $distDir $name
  if (Test-Path $target) {
    Remove-Item -Recurse -Force $target
    Write-Host "[v] [store] removed $name/" -ForegroundColor Green
  } else {
    Write-Host "[v] [store] $name/ already absent" -ForegroundColor DarkGray
  }
}
