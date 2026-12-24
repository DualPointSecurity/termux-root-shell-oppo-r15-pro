#!/data/data/com.termux/files/usr/bin/bash
set -e
cd "$(dirname "$0")"
P=/data/data/com.termux/files/usr
AJAR=$P/tmp/opencode/android-10/android.jar
ASSETS=../manager-assets

rm -rf classes dexout
mkdir -p classes dexout
javac -cp "$AJAR" -d classes java/com/rootsh/manager/*.java
d8 --min-api 21 --lib "$AJAR" --output dexout classes/com/rootsh/manager/*.class

aapt2 link -o apk/res.apk -I "$AJAR" \
  --manifest AndroidManifest.xml -R compiled.res.zip --auto-add-overlay

python3 - <<'PY'
import zipfile, os
out = 'manager-unsigned.apk'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    with zipfile.ZipFile('apk/res.apk') as src:
        for it in src.infolist():
            z.writestr(it.filename, src.read(it.filename))
    z.write('dexout/classes.dex', 'classes.dex')
    z.write('assets/index.html', 'assets/index.html')
    for f in ('kgroot', 'rootd', 'boot.sh', 'sockping', 'closefds'):
        p = os.path.join('../manager-assets', f)
        z.write(p, 'assets/rootpack/' + f)
PY

apksigner sign --ks rootmanager.jks --ks-key-alias rootmanager \
  --ks-pass pass:rootmanager --key-pass pass:rootmanager \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out manager-signed.apk manager-unsigned.apk
apksigner verify --verbose manager-signed.apk | head -12
sha256sum manager-signed.apk
