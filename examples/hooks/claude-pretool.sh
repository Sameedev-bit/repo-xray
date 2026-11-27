#!/bin/sh
# Install in a trusted directory outside the workspace. Use a trusted PATH.
# PreToolUse exit 2 denies the pending tool call. Suppress untrusted excerpts.
target=${CLAUDE_PROJECT_DIR:-"$PWD"}
case "$target" in
  /*) ;;
  *) target="$PWD/$target" ;;
esac
if ! repo-xray "$target" --quiet --fail-on blocked; then
  echo 'repo-xray blocked this tool call. Review the scan separately.' >&2
  exit 2
fi
