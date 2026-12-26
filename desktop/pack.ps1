# 打 Windows 便携包：release exe + 随包服务代码 + 图标，产出可直接双击的目录与 zip。
# 不需要 tauri CLI。要 NSIS 安装包见 README（cargo tauri build）。
#
#   powershell -ExecutionPolicy Bypass -File desktop\pack.ps1
#
# 运行前提：目标机器装了 Node >= 22（在 PATH 里），以及 WebView2 Runtime
# （Win11 自带；Win10 由微软 Evergreen 引导器安装）。

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$Root = Split-Path -Parent $PSScriptRoot
$AppName = '个人数据台'
$Bin = 'wechat-personal-desktop.exe'
$OutDir = Join-Path $Root "dist\$AppName-win-x64"

if (-not (Test-Path "target\release\$Bin")) {
  Write-Host '· 编译 release …'
  cargo build --release
  if ($LASTEXITCODE -ne 0) { throw 'cargo build 失败' }
}

Write-Host "· 组装 $OutDir"
if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $OutDir 'app') | Out-Null

Copy-Item "target\release\$Bin" (Join-Path $OutDir $Bin)
Copy-Item 'icons\icon.ico' (Join-Path $OutDir 'icon.ico')

# 服务代码随包走，换机器也能跑；数据目录仍在用户本机
foreach ($d in @('core', 'live', 'web', 'wxkey', 'bin')) {
  Copy-Item -Recurse (Join-Path $Root $d) (Join-Path $OutDir "app\$d")
}
Copy-Item (Join-Path $Root 'package.json') (Join-Path $OutDir 'app\package.json')

# 包里不带任何数据、密钥或派生产物
foreach ($junk in @('app\core\__pycache__', 'app\web\vendor\G6-LICENSE.txt')) {
  if (Test-Path (Join-Path $OutDir $junk)) { Write-Host "  保留 $junk" }
}
Get-ChildItem -Recurse -Path $OutDir -Include '*.log', '.DS_Store' -File | Remove-Item -Force -ErrorAction SilentlyContinue

@"
$AppName · Windows 便携版
=========================

双击 $Bin 启动。窗口指向 http://127.0.0.1:8788，数据与凭据全部留在本机。

运行前提
--------
1. Node >= 22，且 node 在 PATH 里（命令行 node -v 能出版本号）。
   装在别处可设环境变量 WX_NODE 指向 node.exe 全路径。
2. WebView2 Runtime。Win11 自带；Win10 缺失时到微软官网装 Evergreen 版。

能力边界
--------
· 密钥捕获与解密只支持 macOS（依赖 lldb 与微信 macOS 容器）。
· Windows 上可用：控制台全部页面、MCP / CLI、导入已解密产物、
  基于已有数据的分析 / 本体 / 需要我 / 人设 / 回复草稿。
· ComputerUse 自动填草稿依赖 macOS 辅助功能，Windows 上不可用。

试用演示数据（不碰真实微信）
---------------------------
在 app 目录下执行：
  node tools\demo-fixture.js
（该脚本在仓库 tools\ 下，便携包未含；克隆仓库后用 npm run demo 更省事）

环境变量
--------
WX_PROJECT  服务代码目录（默认 exe 同级的 app\）
WX_NODE     node 可执行文件
WX_DATA     派生数据目录
WX_PORT     服务端口（默认 8788）
"@ | Set-Content -Encoding UTF8 (Join-Path $OutDir '使用说明.txt')

$Zip = Join-Path $Root "dist\$AppName-win-x64.zip"
if (Test-Path $Zip) { Remove-Item -Force $Zip }
Compress-Archive -Path $OutDir -DestinationPath $Zip

Write-Host "· 完成：$OutDir"
Write-Host "· 压缩包：$Zip"
Get-ChildItem $OutDir | Select-Object Name, Length | Format-Table -AutoSize