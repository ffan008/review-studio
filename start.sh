#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null 2>&1; then
  export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
fi
exec node ./server.mjs
