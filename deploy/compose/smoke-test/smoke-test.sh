#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export OIDC_ISSUER=http://dex:5556/dex OIDC_CLIENT_ID=smoke-test OIDC_CLIENT_SECRET=smoke-test
SERVER_SECRET=$(openssl rand -hex 32)
CONTENT_SECRET=$(openssl rand -hex 32)
S3_SERVER_SECRET=$(openssl rand -hex 32)
S3_CONTENT_SECRET=$(openssl rand -hex 32)
export SERVER_SECRET CONTENT_SECRET S3_SERVER_SECRET S3_CONTENT_SECRET

compose() {
  docker compose --project-name diorama-smoke-test --env-file .env.example \
    --file compose.yaml --file smoke-test/compose.yaml "$@"
}

finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    compose ps --all
    compose logs --no-color --tail 100
  fi
  compose down --volumes
  exit "$status"
}
trap finish EXIT

request() {
  curl --silent --show-error --insecure --max-time 10 \
    --connect-to :80:127.0.0.1:4180 --connect-to :443:127.0.0.1:4143 "$@"
}

response_info() {
  request --output /dev/null --write-out "$@"
}

s3_put_status() {
  echo smoke | compose exec --no-TTY s3 curl --silent --output /dev/null --write-out '%{http_code}' \
    --aws-sigv4 aws:amz:us-east-1:s3 --user "$1:$2" \
    --upload-file - "http://localhost:8333/diorama/smoke-test-$1"
}

expect() {
  if [[ ! "$3" =~ $2 ]]; then
    echo "FAILED: $1: expected a match for $2, got: $3"
    exit 1
  fi
  echo "ok: $1"
}

compose up --build --detach --wait

app=https://dioramas.example.com
diorama=https://01h455vb4pex5vsknk084sn02q.example.net

expect "HTTP redirects to HTTPS" "^30[18] $app/$" \
  "$(response_info '%{http_code} %{redirect_url}' http://dioramas.example.com/)"
expect "the app's host reaches the app server" "\"issuer\":\"$app/?\"" \
  "$(request --fail "$app/.well-known/oauth-authorization-server")"
expect "MCP needs a token" "^401$" "$(response_info '%{http_code}' --json '{}' "$app/mcp")"
expect "a diorama's host reaches the content server" "^200 require-corp$" \
  "$(response_info '%{http_code} %header{cross-origin-embedder-policy}' \
    --header 'Sec-Fetch-Site: same-origin' "$diorama/_diorama/runtime.v1.js")"

expect "the app server's S3 key can write" "^200$" "$(s3_put_status server "$S3_SERVER_SECRET")"
expect "the content server's S3 key can't write" "^403$" "$(s3_put_status content "$S3_CONTENT_SECRET")"

compose exec --no-TTY traefik wget -q -O /dev/null http://server:4000/livez
expect "the egress proxy refuses private addresses" " 407 " \
  "$(compose exec --no-TTY --env http_proxy=http://smokescreen:4750 traefik \
    wget -q -O /dev/null http://server:4000/livez 2>&1 || true)"

compose stop server content
for service in server content; do
  expect "$service exits cleanly" "^0$" \
    "$(docker inspect --format '{{.State.ExitCode}}' "$(compose ps --all --quiet "$service")")"
done
