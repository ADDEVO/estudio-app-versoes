#!/bin/sh
# Cria em dist/ o que se publica, a partir do último commit:
#   INSTALAR-ESTUDIO.zip  para a primeira instalação (só se vê o INSTALAR e a pasta app)
#   app.zip, versao.json  para as atualizações automáticas (já com os componentes)
set -e
cd "$(dirname "$0")/.."
RAIZ=$PWD
T=$(mktemp -d)
rm -rf dist; mkdir dist
git archive --prefix=app/ HEAD | tar x -C "$T"
cp "$T/app/windows/abrir.bat" "$T/INSTALAR.bat"
(cd "$T" && zip -qr "$RAIZ/dist/INSTALAR-ESTUDIO.zip" INSTALAR.bat app)
cd "$T/app"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
zip -qr "$RAIZ/dist/app.zip" src public scripts node_modules package.json package-lock.json versao.json
node -e '
const { readFileSync: r, writeFileSync: w } = require("fs"), d = process.argv[1];
const node = JSON.parse(r("package.json")).engines.node.replace(">=", "").split(".");
while (node.length < 3) node.push("0");
const sha256 = require("crypto").createHash("sha256").update(r(d + "/app.zip")).digest("hex");
w(d + "/versao.json", JSON.stringify({ ...JSON.parse(r("versao.json")), node: node.join("."), sha256 }) + "\n");
' "$RAIZ/dist"
rm -r "$T"
cat "$RAIZ/dist/versao.json"
