#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo=trakout/even-resonance
cli=./node_modules/.bin/evenhub
if [[ ! -x "$cli" ]]; then cli=evenhub; fi

tag=$(gh release view --repo "$repo" --json tagName --jq '.tagName')
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/resonance-publish.XXXXXXXX")
trap 'rm -rf -- "$work_dir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Downloading resonance.ehpk from $repo $tag"
gh release download "$tag" --repo "$repo" --pattern resonance.ehpk --dir "$work_dir"
package="$work_dir/resonance.ehpk"
status=0
"$cli" upload "$package" -m "Resonance $tag" || status=$?
if [[ "$status" != 4 ]]; then exit "$status"; fi

# A repeated run is successful only if Even Hub already has these exact bytes.
"$cli" download "${tag#v}" -o "$work_dir/existing.ehpk"
if ! cmp -s "$package" "$work_dir/existing.ehpk"; then
  echo "Even Hub already has a different package for $tag." >&2
  exit 1
fi
echo "Even Hub already has the identical package for $tag."
