#!/bin/bash
# PRの前に通すチェック。クラウドセッションとCI(Ubuntu)の新規クローンで動く。
cd "$(dirname "$0")/.." || exit 1

can_launch() { node -e "require('playwright').chromium.launch().then((b) => b.close()).catch(() => process.exit(1))" 2>/dev/null; }

# ブラウザが動かないときだけ、必要なものを入れる
if ! can_launch; then
  npm install --no-package-lock --no-audit --no-fund && npx playwright install --with-deps chromium && can_launch \
    || { echo "NG: ブラウザを準備できませんでした"; exit 1; }
fi

# 失敗したテストの名前は最後にまとめて出す(hookは末尾だけをClaudeに見せるため)
log=$(mktemp); trap 'rm -f "$log"' EXIT
if ! node --test --test-reporter=tap tests/acceptance/*.test.js > "$log" 2>&1; then
  cat "$log"
  echo "NG: 失敗したテスト"
  grep '^not ok' "$log" | grep -v '# TODO'
  exit 1
fi
echo "OK: すべてのチェックに通りました"
