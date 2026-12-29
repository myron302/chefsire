#!/usr/bin/env bash
# CI-only disposable-runner witness; not a host-side deployment or rollback script.
set -euo pipefail
base=4ae9261039e13f8fcbc0f256b415b9828fa19bfa
candidate=fb5f82aa655066eadd0d42fb172bbd57eda2e043
root="$PWD"
scratch="$(mktemp -d "$RUNNER_TEMP/che6-restore.XXXXXXXX")"
prior="$scratch/prior"
active="$scratch/active"
# Checkout is a synthetic PR merge. Verify the application source equals the
# accepted aggregate, except for the three CI-only harness files.
git fetch --no-tags --depth=1 origin "$base" "$candidate"
test "$(git diff --name-only "$candidate" HEAD)" = "$(printf '%s\n' .github/workflows/pr-validation.yml server/scripts/che6-paired-rollback.sh server/scripts/che6-paired-rollback.test.mjs)"
git worktree add --detach "$prior" "$base"
test "$(git -C "$prior" rev-parse HEAD)" = "$base"
cmp "$root/package.json" "$prior/package.json"
cmp "$root/package-lock.json" "$prior/package-lock.json"
ln -s "$root/node_modules" "$prior/node_modules"
echo "CHE6 REBUILD base=$base candidate=$candidate node=$(node --version)"
(cd "$prior" && env -i PATH="$PATH" HOME="$HOME" CI=true npm run build)
# Manifest every regular file in the deployable client, server and generated
# data output, with relative paths; compare exact restored bytes and paths.
manifest() {
  (cd "$1" && {
    printf '%s\0' package.json package-lock.json
    find dist/public server/dist server/generated -type f -print0
  } | LC_ALL=C sort -z | xargs -0 sha256sum)
}
stage() {
  local source="$1" dest="$2"
  mkdir -p "$dest/dist" "$dest/server"
  cp "$source/package.json" "$source/package-lock.json" "$dest/"
  # Hardlinks are a disposable runner-only optimization, preserving bytes
  # while avoiding two huge media copies; neither source is mutated.
  cp -al "$source/dist/public" "$dest/dist/public"
  cp -al "$source/server/dist" "$dest/server/dist"
  cp -al "$source/server/generated" "$dest/server/generated"
  ln -s "$root/node_modules" "$dest/node_modules"
}
manifest "$root" > "$scratch/candidate.sha256"
manifest "$prior" > "$scratch/prior.sha256"
# Verify the two application builds truly differ, not just generated timestamps.
if cmp -s "$root/dist/public/index.html" "$prior/dist/public/index.html"; then
  echo "CHE6 acceptance failed: candidate and previous client shell identical"
  exit 1
fi
stage "$root" "$active"
manifest "$active" > "$scratch/active-candidate.sha256"
cmp "$scratch/candidate.sha256" "$scratch/active-candidate.sha256"
echo "CHE6 CANDIDATE manifest $(sha256sum "$scratch/candidate.sha256" | cut -d' ' -f1) files $(wc -l < "$scratch/candidate.sha256")"
node "$root/server/scripts/server-startup-smoke.mjs" "$active/server/dist/index.js"
# Simulate a stopped deployment with complete previous artifacts staged
# separately. Swap the *whole* client/server/generated pair, not a live host.
stage "$prior" "$scratch/restore"
mv "$active" "$scratch/displaced-candidate"
mv "$scratch/restore" "$active"
manifest "$active" > "$scratch/restored.sha256"
cmp "$scratch/prior.sha256" "$scratch/restored.sha256"
echo "CHE6 RESTORED manifest $(sha256sum "$scratch/restored.sha256" | cut -d' ' -f1) files $(wc -l < "$scratch/restored.sha256")"
node "$root/server/scripts/server-startup-smoke.mjs" "$active/server/dist/index.js"
echo "CHE6 RESTORE PASS previous bytes identical; both startup modes, shell/asset MIME and deep route passed on restored pair; no Plesk or production system involved"
git worktree remove --force "$prior"
