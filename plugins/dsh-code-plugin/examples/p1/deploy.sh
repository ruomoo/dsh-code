#!/usr/bin/env bash
# Shell sample: variables, functions, conditionals.
set -euo pipefail

APP=${1:-billing}

build() {
  echo "building ${APP}"
  npm run build
}

if [ "$APP" = "billing" ]; then
  build
fi
