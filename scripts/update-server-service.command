#!/bin/bash
cd "$(dirname "$0")/.." || exit 1
version=$(cat .nvmrc)
node_path="$HOME/.nvm/versions/node/v${version#v}/bin/node"
if [ ! -x "$node_path" ]; then
  node_path=$(command -v node)
fi
"$node_path" scripts/update-server-service.mjs
result=$?
if [ "$result" -eq 0 ]; then
  echo "更新しました。ブラウザを再読み込みしてください。"
else
  echo "更新に失敗しました。上のエラーを確認してください。"
fi
read -r -p "Enterキーで閉じます。"
exit "$result"
