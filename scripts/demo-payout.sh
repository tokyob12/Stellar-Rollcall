#!/usr/bin/env bash
# End-to-end payout on testnet against deployments/testnet.json:
#   1. four recipients register their own destinations in the Registry
#   2. approver a1 proposes a run, approver a2 approves it
#   3. anyone executes it: Stellar lines are transfers, Base and Arbitrum
#      lines are CCTP burns that Circle's Forwarding Service mints
#   4. the script follows each burn on Circle's attestation API until the
#      destination-chain transaction exists
#
# Needs: stellar CLI 30.0.1+, jq, curl, node. Run scripts/deploy-testnet.sh first.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
D=deployments/testnet.json
REGISTRY=$(jq -r .registry $D)
TREASURY=$(jq -r .treasury $D)
USDC_ISSUER=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
IRIS=https://iris-api-sandbox.circle.com

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
key() {
  stellar keys address "$1" >/dev/null 2>&1 || stellar keys generate "$1" --network "$NET" --fund >/dev/null
  stellar keys address "$1"
}
invoke() { stellar contract invoke --network "$NET" "$@" 2>/dev/null; }
evm_addr() { node -e 'console.log("0x"+require("crypto").randomBytes(20).toString("hex"))'; }
pad32() { printf '%064s' "${1#0x}" | tr ' ' 0; }

say "Recipients sign their own destinations"
ALICE=$(key rollcall-alice)       # Stellar account with a USDC trustline
stellar tx new change-trust --source rollcall-alice --network "$NET" --line "USDC:$USDC_ISSUER" >/dev/null 2>&1 || true
DAVE=$(key rollcall-dave)         # Stellar account WITHOUT a trustline: its line will fail alone
BOB=$(key rollcall-bob)           # wants USDC on Base Sepolia
CAROL=$(key rollcall-carol)       # wants USDC on Arbitrum Sepolia
BOB_EVM=${BOB_EVM:-$(evm_addr)}
CAROL_EVM=${CAROL_EVM:-$(evm_addr)}

register() { # owner-key destination-json
  invoke --id "$REGISTRY" --source "$1" --send yes -- set_destination \
    --owner "$(stellar keys address "$1")" --destination "$2" >/dev/null || true
  echo "$1 -> $(invoke --id "$REGISTRY" --source "$1" --send no -- destination --owner "$(stellar keys address "$1")")"
}
register rollcall-alice "{\"Stellar\":\"$ALICE\"}"
register rollcall-dave  "{\"Stellar\":\"$DAVE\"}"
register rollcall-bob   "{\"Cctp\":[6,\"$(pad32 "$BOB_EVM")\"]}"
register rollcall-carol "{\"Cctp\":[3,\"$(pad32 "$CAROL_EVM")\"]}"

say "a1 proposes a run"
PAYMENTS=$(jq -nc --arg a "$ALICE" --arg b "$BOB" --arg c "$CAROL" --arg d "$DAVE" \
  '[{recipient:$a, amount:"250000000"},
    {recipient:$b, amount:"100000000"},
    {recipient:$c, amount:"75000000"},
    {recipient:$d, amount:"30000000"}]')
RUN=$(invoke --id "$TREASURY" --source rollcall-a1 --send yes -- propose \
  --proposer "$(stellar keys address rollcall-a1)" --reference "Demo payroll $(date -u +%F)" \
  --payments "$PAYMENTS" | tr -d '"')
echo "run $RUN: alice 25 (Stellar), bob 10 (Base), carol 7.5 (Arbitrum), dave 3 (Stellar, no trustline)"

say "a2 approves"
invoke --id "$TREASURY" --source rollcall-a2 --send yes -- approve \
  --approver "$(stellar keys address rollcall-a2)" --run_id "$RUN"

say "Execute (any account can)"
OUT=$(stellar contract invoke --network "$NET" --id "$TREASURY" --source rollcall-admin --send yes \
  -- execute --run_id "$RUN" --max_lines 10 2>&1)
TX=$(echo "$OUT" | grep -o 'tx/[0-9a-f]\{64\}' | head -1 | cut -d/ -f2)
echo "$OUT" | grep -E "LinePaid|LineFailed|LineHeld|RunDone" | sed 's/^.*Event: /  /' | cut -c1-160
echo "Stellar tx: https://stellar.expert/explorer/testnet/tx/$TX"

say "Follow the CCTP burns on Circle's attestation API"
for _ in $(seq 1 60); do
  R=$(curl -s "$IRIS/v2/messages/27?transactionHash=$TX")
  N=$(echo "$R" | jq '[.messages[]? | select(.status=="complete" and (.forwardTxHash // "") != "")] | length')
  echo "$R" | jq -r '.messages[]? | "  \(.decodedMessage.destinationDomain // "?")  status=\(.status)  forward=\(.forwardState // "-")  dest_tx=\(.forwardTxHash // "-")"'
  [ "$N" -ge 2 ] && break
  sleep 10
done

jq -n --arg run "$RUN" --arg tx "$TX" --arg bob "$BOB_EVM" --arg carol "$CAROL_EVM" \
  --argjson iris "$(curl -s "$IRIS/v2/messages/27?transactionHash=$TX")" \
  --arg a "$ALICE" --arg b "$BOB" --arg c "$CAROL" --arg d "$DAVE" \
  '{run_id:$run, people:{($a):"Alice",($b):"Bob",($c):"Carol",($d):"Dave"}, stellar_tx:$tx, base_sepolia_recipient:$bob, arbitrum_sepolia_recipient:$carol,
    cctp:[$iris.messages[]? | {domain:.decodedMessage.destinationDomain, status, forwardState, forwardTxHash}]}' \
  > deployments/demo-run.json
say "Wrote deployments/demo-run.json"
cat deployments/demo-run.json
