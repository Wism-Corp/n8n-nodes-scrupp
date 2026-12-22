#!/usr/bin/env bash
# Runs this node for real inside a throwaway n8n against the synthetic Scrupp mock
# from Wism-Corp/Scrupp (integrations/workflows/mock-api). No key, no network.
#
#   N8N_BIN=/path/to/.bin/n8n MOCK=/path/to/Scrupp/integrations/workflows/mock-api/server.mjs \
#     bash scripts/e2e-n8n.sh [test_ok|test_flaky|test_broke|test_bad]
# n8n 2.x needs Node >= 24 on PATH.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEY="${1:-test_ok}"; N8N_BIN="${N8N_BIN:-n8n}"; PORT="${MOCK_PORT:-8788}"
WORK="$(mktemp -d)"
trap 'kill $MOCK_PID 2>/dev/null || true; [ -n "${KEEP:-}" ] && echo "kept $WORK" || rm -rf "$WORK"' EXIT
PORT=$PORT node "$MOCK" >"$WORK/mock.log" 2>&1 & MOCK_PID=$!
sleep 0.5
# Test copy of the build with the base URL pointed at the mock.
mkdir -p "$WORK/ext"; cp -r "$ROOT/dist" "$WORK/ext/dist"
# CommonJS regardless of any package.json further up the temp path.
echo '{"name":"scrupp-node-under-test","private":true,"type":"commonjs"}' >"$WORK/ext/package.json"
# The built files require('n8n-workflow'): resolve it from n8n's own install.
ln -s "$(cd "$(dirname "$(readlink -f "$(command -v "$N8N_BIN")")")/../.." && pwd)" "$WORK/ext/node_modules"
sed -i "s#https://api.scrupp.com/api/v1#http://127.0.0.1:$PORT/api/v1#g" "$WORK/ext/dist/nodes/Scrupp/Scrupp.node.js" "$WORK/ext/dist/credentials/ScruppApi.credentials.js"
cat >"$WORK/wf.json" <<J
[{"id":"scruppNodeE2E","name":"Scrupp node e2e","active":false,"connections":{"Start":{"main":[[{"node":"Scrupp","type":"main","index":0}]]}},
"nodes":[{"id":"a1","name":"Start","type":"n8n-nodes-base.manualTrigger","typeVersion":1,"position":[0,0],"parameters":{}},
{"id":"a2","name":"Scrupp","type":"CUSTOM.scrupp","typeVersion":1,"position":[300,0],"retryOnFail":true,"maxTries":3,"waitBetweenTries":1000,
 "credentials":{"scruppApi":{"id":"scruppKey","name":"Scrupp key"}},
 "parameters":{"operation":"email.initials","people":{"person":[{"first_name":"Ada","last_name":"Tester","domain":"synthetic-co-1.test"},{"first_name":"Bo","last_name":"Nomatch","domain":"synthetic-co-2.test"}]},"waitForResult":true,"timeoutMinutes":2}}],
"settings":{}}]
J
echo "[{\"id\":\"scruppKey\",\"name\":\"Scrupp key\",\"type\":\"scruppApi\",\"data\":{\"apiKey\":\"$KEY\"}}]" >"$WORK/cred.json"
export N8N_USER_FOLDER="$WORK/home" N8N_CUSTOM_EXTENSIONS="$WORK/ext" N8N_DIAGNOSTICS_ENABLED=false \
       N8N_VERSION_NOTIFICATIONS_ENABLED=false N8N_LOG_LEVEL=warn N8N_ENCRYPTION_KEY=scrupp-node-e2e
"$N8N_BIN" import:credentials --input="$WORK/cred.json" >"$WORK/import.log" 2>&1 || { tail -20 "$WORK/import.log"; exit 3; }
"$N8N_BIN" import:workflow --input="$WORK/wf.json" >>"$WORK/import.log" 2>&1 || { tail -20 "$WORK/import.log"; exit 3; }
set +e; "$N8N_BIN" execute --id=scruppNodeE2E >"$WORK/out.log" 2>"$WORK/err.log"; RC=$?; set -e
curl -s "http://127.0.0.1:$PORT/api/v1/__log" >"$WORK/requests.json"
python3 - "$WORK/home/.n8n/database.sqlite" "$KEY" "$WORK/requests.json" <<'PY'
import json, sqlite3, sys
db, key, reqs = sys.argv[1:]
def unflatten(text):
    arr = json.loads(text); memo = {}
    def rev(i):
        if i in memo: return memo[i]
        v = arr[i]
        if isinstance(v, dict):
            o = {}; memo[i] = o
            for k, x in v.items(): o[k] = rev(int(x)) if isinstance(x, str) else x
            return o
        if isinstance(v, list):
            o = []; memo[i] = o; o.extend(rev(int(x)) if isinstance(x, str) else x for x in v); return o
        return v
    return rev(0)
row = sqlite3.connect(db).execute("SELECT e.status, d.data FROM execution_entity e JOIN execution_data d ON d.executionId=e.id ORDER BY e.id DESC LIMIT 1").fetchone()
status, data = row; run = unflatten(data)["resultData"]
creates = [r for r in json.load(open(reqs)) if r["method"] == "POST" and r["path"] == "/jobs"]
print("execution:", status, "| POST /jobs:", len(creates), "| keys:", sorted({c["idempotency_key"] for c in creates}))
print("metadata:", json.dumps(creates[0]["body"].get("metadata")) if creates else None)
if key in ("test_ok", "test_flaky"):
    items = [i["json"] for i in run["runData"]["Scrupp"][0]["data"]["main"][0]]
    for it in items: print("  item:", json.dumps(it))
    assert status == "success", status
    assert len({c["idempotency_key"] for c in creates}) == 1, "retries reuse one Idempotency-Key"
    assert creates[0]["body"]["metadata"] == {"source": "n8n", "integration_id": "n8n-node", "workflow_id": "email.initials"}
    assert any("ada.tester@synthetic-co-1.test" in json.dumps(i) for i in items)
    print("ASSERTIONS OK")
else:
    msg = json.dumps(run.get("error", {}))
    assert status == "error", status
    want = {"test_broke": "credit", "test_bad": "403"}[key]
    print("error:", run["error"].get("message"), "|", (run["error"].get("description") or "")[:200])
    assert want.lower() in msg.lower(), msg[:800]
    print("ASSERTIONS OK (refusal surfaced)")
PY
