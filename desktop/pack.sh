#!/bin/bash
# 打 macOS .app 包：release 二进制 + Info.plist + icns + ad-hoc 签名。
# 没装 tauri CLI 也能出可双击的包；配置在编译期由 tauri::generate_context! 内嵌。
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
APP_NAME="个人数据台"
BIN="wechat-personal-desktop"
OUT="$ROOT/dist/$APP_NAME.app"
VER="$(node -p "require('$ROOT/package.json').version")"

# 编译在固定的中性目录做：代码生成会把 CARGO_MANIFEST_DIR 派生串写进二进制
# （--remap-path-prefix 只作用于 span 路径，管不到这类数据串），隔离后产物
# 不再携带构建机的家目录或卷路径；固定路径也保住跨版本发布的 cargo 增量缓存。
# tauri.conf.json 的 resources 引用 ../core 等同级目录，隔离目录要带上整份应用面。
ISOLATED="${TMPDIR:-/tmp}/wx-desktop-build"
REMAP="--remap-path-prefix=${HOME}/.cargo=/cargo --remap-path-prefix=$ISOLATED=/wx-desktop"

if [ ! -f "target/release/$BIN" ]; then
  echo "· 编译 release（隔离目录 $ISOLATED）…"
  rm -rf "$ISOLATED"
  mkdir -p "$ISOLATED/desktop"
  rsync -a --exclude target --exclude .DS_Store ./ "$ISOLATED/desktop/"
  for d in core live web wxkey bin plugins; do
    rsync -a --exclude .DS_Store "$ROOT/$d/" "$ISOLATED/$d/"
  done
  cp "$ROOT/package.json" "$ISOLATED/package.json"
  ( cd "$ISOLATED/desktop" && RUSTFLAGS="$REMAP" cargo build --release )
  mkdir -p target/release
  cp "$ISOLATED/desktop/target/release/$BIN" target/release/
fi

echo "· 组装 $OUT"
rm -rf "$OUT"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
cp "target/release/$BIN" "$OUT/Contents/MacOS/$BIN"
cp icons/icon.icns "$OUT/Contents/Resources/icon.icns"
printf 'APPL????' > "$OUT/Contents/PkgInfo"

# 服务代码随包走：换台机器也能开，不再依赖编译期路径
mkdir -p "$OUT/Contents/Resources/app"
for d in core live web wxkey bin plugins; do
  cp -R "$ROOT/$d" "$OUT/Contents/Resources/app/$d"
done
cp "$ROOT/package.json" "$OUT/Contents/Resources/app/package.json"
find "$OUT/Contents/Resources/app" -name '.DS_Store' -delete 2>/dev/null || true

cat > "$OUT/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleExecutable</key><string>$BIN</string>
  <key>CFBundleIdentifier</key><string>com.tears710.wechat-personal</string>
  <key>CFBundleVersion</key><string>$VER</string>
  <key>CFBundleShortVersionString</key><string>$VER</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>icon.icns</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHumanReadableCopyright</key><string>本地运行，数据不出本机</string>
</dict>
</plist>
PLIST

echo "· ad-hoc 签名"
codesign --force --deep --sign - "$OUT" 2>/dev/null || echo "  签名跳过（不影响本机运行）"

echo "· 完成：$OUT"
du -sh "$OUT"
