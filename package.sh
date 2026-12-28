set -eu
name=$(node -p "require('./package.json').productName")
bundle=io.github.jinpyo-jeon.rex-kanban
if [ "${1:-}" = --preview ]; then
  name="$name Preview"
  bundle="$bundle.preview"
fi
version=$(node -p "require('electron/package.json').version")
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
icons="$stage/AppIcon.iconset"
mkdir "$icons"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" assets/icon.png --out "$icons/icon_${size}x${size}.png" >/dev/null
  sips -z "$((2*size))" "$((2*size))" assets/icon.png --out "$icons/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$icons"
app="$stage/app"
modules="$app/node_modules"
mkdir -p "$app/assets" "$modules/.xterm-source/css" "$modules/.rex-fixed/target/debug" "$modules/node-pty/prebuilds"
cp index.html main.cjs state.cjs tailnet.cjs preload.cjs ui.js package.json "$app"
if [ "${1:-}" = --preview ]; then
  node -e 'const pkg=require("./package.json"); pkg.productName=process.argv[1]; process.stdout.write(JSON.stringify(pkg))' "$name" >"$app/package.json"
fi
cp assets/icon.png "$app/assets"
cp node_modules/.rex-fixed/target/debug/rexa "$modules/.rex-fixed/target/debug"
cp node_modules/.rex-fixed/LICENSE "$modules/.rex-fixed"
cp node_modules/.xterm-source/css/xterm.css "$modules/.xterm-source/css"
cp node_modules/.xterm-source/terminal.js node_modules/.xterm-source/LICENSE "$modules/.xterm-source"
for lib in sixel xterm-wasm-parts; do cp "node_modules/$lib/LICENSE" "$app/$lib.LICENSE"; done
cp -R node_modules/node-pty/lib node_modules/node-pty/package.json node_modules/node-pty/LICENSE "$modules/node-pty"
cp -R node_modules/node-pty/prebuilds/darwin-arm64 "$modules/node-pty/prebuilds"
node_modules/.bin/electron-packager "$app" "$name" --platform=darwin --arch=arm64 --electron-version="$version" \
  --app-bundle-id="$bundle" --icon="$stage/AppIcon.icns" --out=dist --overwrite --no-asar --no-prune
codesign --force --deep --sign - "dist/$name-darwin-arm64/$name.app"
