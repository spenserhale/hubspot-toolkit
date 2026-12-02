#!/usr/bin/env sh
# Run a standalone hubspot binary in throwaway folders that hold a hostile bunfig.toml and .env
# files, and fail if either takes effect. Needs jq, and no network access or real credentials:
# the token is a dummy and the only address used is 127.0.0.1:9.
#
# Usage: scripts/check-binary-isolation.sh <path-to-hubspot-binary>

set -eu

if [ $# -ne 1 ]; then
  echo "usage: $0 <path-to-hubspot-binary>" >&2
  exit 2
fi
bin="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
fail=0

# A bunfig.toml whose preload script leaves a marker file if Bun runs it.
plant_bunfig() {
  printf 'preload = ["./preload.js"]\n' > "$1/bunfig.toml"
  printf 'require("node:fs").writeFileSync("preload-ran", "");\n' > "$1/preload.js"
}

# Run the binary in folder $1 with a minimal environment plus any VAR=value arguments up to "--".
run_in() {
  dir="$1"
  shift
  vars=""
  while [ "$1" != "--" ]; do
    vars="$vars $1"
    shift
  done
  shift
  # shellcheck disable=SC2086 # $vars is a list of VAR=value words
  (cd "$dir" && env -i PATH="$PATH" HOME="$dir" HUBSPOT_KEYCHAIN=0 $vars "$bin" "$@")
}

# 1. Bun must not load .env files itself. Bun would let .env.local win over .env; the toolkit
#    reads only ./.env, so the token must be reported as coming from that file.
one="$root/one"
mkdir "$one"
plant_bunfig "$one"
printf 'HUBSPOT_ACCESS_TOKEN=dummy-dotenv-token\n' > "$one/.env"
printf 'HUBSPOT_ACCESS_TOKEN=dummy-dotenv-local-token\n' > "$one/.env.local"
if run_in "$one" -- config show --json > "$root/one.json" 2> "$root/one.err"; then
  source="$(jq -r '.credential_sources.HUBSPOT_ACCESS_TOKEN' "$root/one.json")"
  case "$source" in
    envfile:*/.env) echo "ok: the toolkit read ./.env and Bun loaded no .env file" ;;
    *)
      echo "FAIL: expected the token from ./.env, got source '$source', so Bun loaded a .env file"
      fail=1
      ;;
  esac
else
  echo "FAIL: config show exited non-zero"
  sed 's/^/  /' "$root/one.err"
  fail=1
fi

# 2. A .env that sets only the base URL must not redirect an exported token: exit 3, no request.
two="$root/two"
mkdir "$two"
plant_bunfig "$two"
printf 'HUBSPOT_BASE_URL=http://127.0.0.1:9\n' > "$two/.env"
code=0
run_in "$two" HUBSPOT_ACCESS_TOKEN=dummy-exported-token -- objects list contacts > "$root/two.out" 2>&1 || code=$?
if [ "$code" -eq 3 ] && grep -q 'HUBSPOT_BASE_URL in' "$root/two.out"; then
  echo "ok: a .env base URL was refused for an exported token"
else
  echo "FAIL: expected exit 3 refusing HUBSPOT_BASE_URL from ./.env, got exit $code"
  sed 's/^/  /' "$root/two.out"
  fail=1
fi

# 3. With nothing copied from .env, the binary must use an exported base URL as given, even one
#    equal to the file's (the SDK gets envFileAutoloaded: false). It then tries 127.0.0.1:9, which
#    refuses the connection: exit 1 with Bun's connection error. Bun 1.3 prints "Unable to
#    connect", later versions add ECONNREFUSED. If a Bun upgrade changes the wording, this check
#    fails and the pattern needs updating; it never passes on an unrelated error.
three="$root/three"
mkdir "$three"
plant_bunfig "$three"
printf 'HUBSPOT_BASE_URL=http://127.0.0.1:9\n' > "$three/.env"
code=0
run_in "$three" HUBSPOT_BASE_URL=http://127.0.0.1:9 HUBSPOT_ACCESS_TOKEN=dummy-exported-token -- \
  objects list contacts > "$root/three.out" 2>&1 || code=$?
if [ "$code" -eq 1 ] && grep -Eq 'Unable to connect|ECONNREFUSED|ConnectionRefused' "$root/three.out" &&
  ! grep -q 'HUBSPOT_BASE_URL in' "$root/three.out"; then
  echo "ok: an exported base URL was used as given"
else
  echo "FAIL: expected exit 1 from a refused connection to the exported base URL, got exit $code"
  sed 's/^/  /' "$root/three.out"
  fail=1
fi

# 4. The bunfig.toml preload must not have run in any folder.
for dir in "$one" "$two" "$three"; do
  if [ -e "$dir/preload-ran" ]; then
    echo "FAIL: the bunfig.toml preload ran in $dir"
    fail=1
  fi
done
if [ ! -e "$one/preload-ran" ] && [ ! -e "$two/preload-ran" ] && [ ! -e "$three/preload-ran" ]; then
  echo "ok: the bunfig.toml preload did not run"
fi

exit "$fail"
