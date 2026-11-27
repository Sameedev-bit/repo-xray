#!/bin/sh
# For automatic session and pre-tool scans, prefer the plugin or user hook in docs/INTEGRATIONS.md.
# Invoke from a trusted shell with a trusted PATH: sh codex-checked.sh repo [codex args...]
set -eu
target=${1:?supply a repository directory}
shift
case "$target" in
  /*) ;;
  *) target="$PWD/$target" ;;
esac
repo-xray "$target" --fail-on blocked || exit $?
CDPATH= cd -P -- "$target"
exec codex "$@"
