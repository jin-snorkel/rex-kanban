set -eu
# xterm.js PR 6198 adds Unicode placeholder placement. Its addon uses private
# parser APIs, so build the core and addons together from the same revision.
src=node_modules/.xterm-source
mkdir -p "$src"
if ! test -f "$src/src.tgz"; then
  curl -fsSL https://codeload.github.com/valenvivaldi/xterm.js/tar.gz/bb301d4099ebec8cfa3738ae70eb38732f84deae -o "$src/src.tmp"
  mv "$src/src.tmp" "$src/src.tgz"
fi
if ! test -f "$src/terminal.js" || test "$src/src.tgz" -nt "$src/terminal.js" || test setup.sh -nt "$src/terminal.js"; then
  echo "9e46c2d8b2ed8134d7211ff0015a4ac3d40133385ffc7486c375b5924370b977  $src/src.tgz" | shasum -a 256 -c -
  tar xzf "$src/src.tgz" -C "$src" --strip-components 1
  # OMP transmits Kitty virtual images during the temporary resize screen,
  # then references them from normal-screen placeholders. Keep those IDs.
  patch -s -d "$src" -p1 <<'PATCH'
--- a/addons/addon-image/src/ImageStorage.ts
+++ b/addons/addon-image/src/ImageStorage.ts
@@ -156,4 +156,4 @@
     for (const [id, spec] of this._images.entries()) {
-      if (spec.bufferType === 'alternate') {
+      if (spec.bufferType === 'alternate' && !spec.virtual) {
         spec.marker?.dispose();
         zero.push(id);
PATCH
  NODE_PATH="$PWD/$src/src" node_modules/.bin/esbuild --bundle --global-name=RexTerminal \
    --tsconfig-raw='{"compilerOptions":{"experimentalDecorators":true,"useDefineForClassFields":false}}' \
    --outfile="$src/terminal.js" <<'JS'
export { Terminal } from './node_modules/.xterm-source/src/browser/public/Terminal.ts'
export { FitAddon } from './node_modules/.xterm-source/addons/addon-fit/src/FitAddon.ts'
export { WebLinksAddon } from './node_modules/.xterm-source/addons/addon-web-links/src/WebLinksAddon.ts'
export { ImageAddon } from './node_modules/.xterm-source/addons/addon-image/src/ImageAddon.ts'
JS
fi
# The stock viewer follows session focus. Pin explicit block IDs for split views.
dir=node_modules/.rex-fixed
if ! test -x "$dir/target/debug/rexa" || test fixed-block.patch -nt "$dir/target/debug/rexa"; then
  mkdir -p "$dir"
  archive=$dir/source.tar.gz
  if ! test -f "$archive"; then
    curl -fsSL https://codeload.github.com/Clete2/rexattach/tar.gz/fdef87b3e4817f0fbc830b32ddc0317bfad339d6 -o "$archive.tmp"
    mv "$archive.tmp" "$archive"
  fi
  echo "58d085f6631f2245611df7a27b320d11581030bcc3de5b67f8424e3c3b03a908  $archive" | shasum -a 256 -c -
  tar xzf "$archive" -C "$dir" --strip-components 1
  patch -s -d "$dir" -p1 < fixed-block.patch
  cargo build --locked --ignore-rust-version --manifest-path "$dir/Cargo.toml" --bin rexa
fi
chmod +x node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper
