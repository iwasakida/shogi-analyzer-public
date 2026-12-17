#!/bin/zsh
# 予備機（standby）で実行し、本体の将棋アプリ・家計簿のデータを複製する。docs/cluster.md を参照。
# 設定は ~/.config/cluster-standby.env（例は docs/cluster.md）。SSH鍵で本体へパスワードなしでつながること。
# SQLiteは本体側で整合したバックアップを作ってから写す（動いているDBファイルを直接コピーすると壊れた複製になる）。
set -euo pipefail
CONFIG="${CLUSTER_STANDBY_CONFIG:-$HOME/.config/cluster-standby.env}"
[[ -f "$CONFIG" ]] || { echo "設定がありません: $CONFIG" >&2; exit 78; }
source "$CONFIG"
: "${PRIMARY_SSH:?PRIMARY_SSH（例 operator@shogi-host.example.test）}" "${REMOTE_NODE:?REMOTE_NODE（本体のnodeの絶対パス）}" "${REMOTE_SHOGI:?REMOTE_SHOGI（本体の将棋アプリの場所）}"
REPLICA="${REPLICA_DIR:-$HOME/StandbyReplica}"
LOCK="$REPLICA/.sync.lock"
mkdir -p "$REPLICA"
# 前回の複製が終わっていなければ何もしない
if ! mkdir "$LOCK" 2>/dev/null; then echo "$(date -u +%FT%TZ) 前回の複製が実行中" ; exit 0; fi
trap 'rmdir "$LOCK"' EXIT

targets=("shogi=$REMOTE_SHOGI/.data")
[[ -n "${REMOTE_BUDGET:-}" ]] && targets+=("budget=$REMOTE_BUDGET/data")
quoted=""; for t in "${targets[@]}"; do quoted+=" ${(q)t}"; done
ssh -o BatchMode=yes -o ConnectTimeout=15 "$PRIMARY_SSH" "cd ${(q)REMOTE_SHOGI} && ${(q)REMOTE_NODE} scripts/cluster-replica.mjs snapshot$quoted"

for t in "${targets[@]}"; do
  name="${t%%=*}"; src="${t#*=}"
  mkdir -p "$REPLICA/$name"
  # 動いているSQLite（と一時ファイル）以外をそのまま写す。保存済みのバックアップの中のSQLiteは写す
  rsync -a --delete --partial \
    --include='/backups/***' --include='/migrations/***' --include='/safety-backups/***' --include='/pre-deploy/***' \
    --exclude='*.sqlite' --exclude='*.sqlite-wal' --exclude='*.sqlite-shm' --exclude='*.tmp-*' --exclude='*.tmp' \
    "$PRIMARY_SSH:$src/" "$REPLICA/$name/"
  # 本体で整合を確かめたSQLiteのバックアップを重ねる（前回までの -wal/-shm は消す。新しいDBと組み合わさると壊れる）
  find "$REPLICA/$name" \( -name '*.sqlite-wal' -o -name '*.sqlite-shm' \) -not -path '*/backups/*' -not -path '*/migrations/*' -delete
  rsync -a "$PRIMARY_SSH:Library/Caches/cluster-replica/$name/" "$REPLICA/$name/"
  printf '{"at":"%s","source":"%s:%s"}\n' "$(date -u +%FT%TZ)" "$PRIMARY_SSH" "$src" > "$REPLICA/$name/.last-sync.json"
done
echo "$(date -u +%FT%TZ) 複製完了: ${targets[*]}"
