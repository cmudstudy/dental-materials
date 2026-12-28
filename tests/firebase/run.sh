#!/bin/sh
# 在 Firebase 模擬器裡跑規則測試和同步測試。需要 Java 21、playwright（python）。
# TOOLS＝裝了 firebase-tools@14、firebase、@firebase/rules-unit-testing 的資料夾
set -e
cd "$(dirname "$0")/../.."
export NODE_PATH="$TOOLS/node_modules"
"$TOOLS/node_modules/.bin/firebase" emulators:exec --config firebase/firebase.json --project demo-dm --only auth,firestore \
  "node --test tests/firebase/rules.test.cjs && python3 tests/firebase/e2e_sync.py"
