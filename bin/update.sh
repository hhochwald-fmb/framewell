#!/bin/sh
# Update einer Git-Installation: git pull, danach Container neu bauen.
set -eu
cd "$(dirname "$0")/.."
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo "Lokale Änderungen gefunden. Bitte erst committen oder verwerfen." >&2; exit 1; fi
git pull --ff-only
docker compose up -d --build
echo "Installiert: $(cat VERSION)"
