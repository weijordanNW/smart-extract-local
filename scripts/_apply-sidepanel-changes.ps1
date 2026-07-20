# 临时脚本：删除 sidepanel 宣传区 + 改写免责声明为专业版
$html = "f:\b站视频转字幕插件\subbatch-local-v2.0.0\src\sidepanel\index.html"
$content = [System.IO.File]::ReadAllText($html, [System.Text.Encoding]::UTF8)
$originalLen = $content.Length

# Step 1: 替换免责声明 p 标签内容
$oldP = '<p style="margin: 0 0 0 10px"> 本工具仅供学习与交流使用，禁止用于任何商业用途。<br /> 使用本工具获取的 B 站数据，用户应遵守国家相关法律法规及 B 站平台规范，严禁用于侵犯他人合法权益的行为。<br /> 开发者不对因使用本工具所产生的任何直接或间接后果承担责任。 </p>'
$newP = '<p style="margin: 0 0 0 10px; font-size: 12px; line-height: 1.7">本工具（以下简称"本工具"）仅用于个人学习、技术研究与学术交流目的，严禁用于任何商业用途或任何违反法律法规及平台规则的用途。<br />使用者应严格遵守中华人民共和国相关法律法规（包括但不限于《中华人民共和国著作权法》《网络安全法》《数据安全法》《个人信息保护法》等）以及哔哩哔哩（B 站）平台的服务协议与社区规范，并确保使用行为不侵犯任何第三方合法权益（包括但不限于著作权、肖像权、隐私权、商业秘密等）。<br />使用者因使用本工具所产生的一切行为及由此产生的全部法律责任，均由使用者本人独立承担，与本工具开发者无任何关联。<br />本工具开发者不对本工具的可用性、准确性、完整性作任何明示或暗示的担保，亦不对因使用或无法使用本工具所导致的任何直接或间接损失（包括但不限于数据丢失、利润损失、业务中断）承担责任。<br />下载、安装或使用本工具即视为使用者已阅读、理解并同意本声明全部内容。如不同意，请立即删除本工具并停止使用。</p>'

if ($content.Contains($oldP)) {
    $content = $content.Replace($oldP, $newP)
    Write-Host "OK Step 1: disclaimer text replaced with professional version"
} else {
    Write-Host "WARN Step 1: old disclaimer p not found"
}

# Step 2: 删除嵌套 div 块的辅助函数
function Remove-DivBlock {
    param([string]$content, [string]$startMarker)
    $startIdx = $content.IndexOf($startMarker)
    if ($startIdx -lt 0) { return @{ content = $content; found = $false } }
    $i = $startIdx
    $depth = 0
    $endIdx = -1
    while ($i -lt $content.Length - 4) {
        if ($content.Substring($i, 4) -eq '<div') { $depth++ }
        elseif ($content.Substring($i, 5) -eq '</div') {
            $depth--
            if ($depth -eq 0) { $endIdx = $i + 6; break }
        }
        $i++
    }
    if ($endIdx -gt 0) {
        $newContent = $content.Substring(0, $startIdx) + $content.Substring($endIdx)
        return @{ content = $newContent; found = $true }
    }
    return @{ content = $content; found = $false }
}

# Step 2.1: 删除 banner block
$bannerMarker = '<div style="text-decoration: none; width: 95%; margin-bottom: 12px; display: block">'
$result = Remove-DivBlock -content $content -startMarker $bannerMarker
if ($result.found) {
    $content = $result.content
    Write-Host "OK Step 2.1: banner block removed"
} else {
    Write-Host "WARN Step 2.1: banner block not found"
}

# Step 2.2: 删除按钮组1 (docBtn / feedbackBtn / sponsorBtn)
$docBtnIdx = $content.IndexOf('id="docBtn"')
if ($docBtnIdx -ge 0) {
    $divStart = $content.LastIndexOf('<div style="display: flex; gap: 8px; width: 95%; margin-bottom: 10px">', $docBtnIdx)
    if ($divStart -ge 0) {
        $divMarker = $content.Substring($divStart, 62)
        $result2 = Remove-DivBlock -content $content -startMarker $divMarker
        if ($result2.found) {
            $content = $result2.content
            Write-Host "OK Step 2.2: button group 1 removed (docBtn / feedbackBtn / sponsorBtn)"
        } else {
            Write-Host "WARN Step 2.2: button group 1 div block not found"
        }
    } else {
        Write-Host "WARN Step 2.2: button group 1 start div not found"
    }
} else {
    Write-Host "WARN Step 2.2: id=docBtn not found"
}

# Step 2.3: 删除 followBtn, 保留 getPageUrlBtn
$followBtnStart = $content.IndexOf('<button id="followBtn"')
if ($followBtnStart -ge 0) {
    $followBtnEnd = $content.IndexOf('</button>', $followBtnStart)
    if ($followBtnEnd -ge 0) {
        $followBtnEnd += '</button>'.Length
        $content = $content.Substring(0, $followBtnStart) + $content.Substring($followBtnEnd)
        Write-Host "OK Step 2.3: followBtn removed, getPageUrlBtn kept"
    } else {
        Write-Host "WARN Step 2.3: followBtn </button> not found"
    }
} else {
    Write-Host "WARN Step 2.3: followBtn not found"
}

# Step 3: HTML title SubBatch -> SmartExtract
$titleOld = '<title>SubBatch - B站字幕批量下载工具</title>'
$titleNew = '<title>SmartExtract - B站字幕批量下载工具</title>'
if ($content.Contains($titleOld)) {
    $content = $content.Replace($titleOld, $titleNew)
    Write-Host "OK Step 3: HTML title SubBatch -> SmartExtract"
}

# 写回文件
[System.IO.File]::WriteAllText($html, $content, [System.Text.UTF8Encoding]::new($false))
$newLen = $content.Length
Write-Host ""
Write-Host "=== Summary ==="
Write-Host "Original length: $originalLen chars"
Write-Host "New length:      $newLen chars"
Write-Host "Reduced:         $($originalLen - $newLen) chars"

# 验证
Write-Host ""
Write-Host "=== Verify all promo keywords removed ==="
$keywords = @("全网最好用", "个人开发不易", "赞助我", "关注我", "bannerFollowLink", "bannerSponsorLink", "sponsorBtn", "follow-btn", "followBtn", "docBtn", "feedbackBtn")
foreach ($kw in $keywords) {
    $count = ([regex]::Matches($content, [regex]::Escape($kw))).Count
    $status = if ($count -eq 0) { "OK removed" } else { "FAIL still $count occurrences" }
    Write-Host "  $kw : $status"
}

# 验证保留的关键功能
Write-Host ""
Write-Host "=== Verify kept features ==="
$keptKeywords = @("免责声明", "getPageUrlBtn", "获取当前网页地址", "SmartExtract")
foreach ($kw in $keptKeywords) {
    $count = ([regex]::Matches($content, [regex]::Escape($kw))).Count
    $status = if ($count -gt 0) { "OK kept ($count occurrences)" } else { "FAIL missing" }
    Write-Host "  $kw : $status"
}
