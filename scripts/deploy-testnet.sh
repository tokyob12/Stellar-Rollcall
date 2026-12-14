#!/usr/bin/env bash
# Deploys Spoke to Stellar testnet from scratch and funds the treasury.
#
# Creates throwaway testnet keys (spoke-admin, spoke-a1, spoke-a2), buys test
# USDC with friendbot XLM on the testnet DEX, deploys the Registry and a
# Treasury, enables CCTP destinations and writes deployments/testnet.json.
#
# Needs: stellar CLI 30.0.1+, jq. Testnet only.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
USDC_ISSUER=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
USDC_ASSET="USDC:$USDC_ISSUER"
USDC_SAC=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
TMM=CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP   # Circle TokenMessengerMinter (testnet)
COOLDOWN=${COOLDOWN:-600}           # seconds; short for demos, use 24h+ in production
FUND_XLM=${FUND_XLM:-5000}          # XLM to swap for USDC
FEE_BUDGET=1000000                  # 0.1 USDC per CCTP transfer (7 decimals)
# CCTP domains to enable: Ethereum, Avalanche, OP, Arbitrum, Base, Polygon PoS, Unichain
DOMAINS=(0 1 2 3 6 7 10)

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

key() {
  if ! stellar keys address "$1" >/dev/null 2>&1; then
    stellar keys generate "$1" --network "$NET" --fund >/dev/null
  fi
  stellar keys address "$1"
}

say "Keys"
ADMIN=$(key spoke-admin)
A1=$(key spoke-a1)
A2=$(key spoke-a2)
echo "admin $ADMIN"; echo "a1    $A1"; echo "a2    $A2"

say "Build"
stellar contract build >/dev/null
REG_WASM=target/wasm32v1-none/release/registry.wasm
TRE_WASM=target/wasm32v1-none/release/treasury.wasm

say "Deploy registry (cooldown ${COOLDOWN}s)"
REGISTRY=$(stellar contract deploy --wasm "$REG_WASM" --source spoke-admin --network "$NET" \
  -- --cooldown_secs "$COOLDOWN")
echo "$REGISTRY"

say "Deploy treasury"
CONFIG=$(jq -nc --arg admin "$ADMIN" --arg usdc "$USDC_SAC" --arg tmm "$TMM" --arg reg "$REGISTRY" \
  --arg a1 "$A1" --arg a2 "$A2" \
  '{admin:$admin, usdc:$usdc, token_messenger_minter:$tmm, registry:$reg,
    approvers:[$a1,$a2], threshold:2,
    max_per_run:"10000000000", daily_limit:"50000000000"}')
TREASURY=$(stellar contract deploy --wasm "$TRE_WASM" --source spoke-admin --network "$NET" \
  -- --config "$CONFIG")
echo "$TREASURY"

say "Enable CCTP destinations"
for d in "${DOMAINS[@]}"; do
  stellar contract invoke --id "$TREASURY" --source spoke-admin --network "$NET" --send yes \
    -- set_domain_fee --domain "$d" --fee "$FEE_BUDGET" >/dev/null
  echo "domain $d: fee budget 0.1 USDC"
done

say "Buy test USDC on the testnet DEX and fund the treasury"
stellar tx new change-trust --source spoke-admin --network "$NET" --line "$USDC_ASSET" >/dev/null || true
stellar tx new path-payment-strict-send --source spoke-admin --network "$NET" \
  --send-asset native --send-amount "$((FUND_XLM * 10000000))" \
  --destination "$ADMIN" --dest-asset "$USDC_ASSET" --dest-min 1 >/dev/null
BAL=$(stellar contract invoke --id "$USDC_SAC" --source spoke-admin --network "$NET" --send no \
  -- balance --id "$ADMIN" | tr -d '"')
echo "admin bought $(echo "scale=7; $BAL/10000000" | bc) USDC"
stellar contract invoke --id "$USDC_SAC" --source spoke-admin --network "$NET" --send yes \
  -- transfer --from "$ADMIN" --to "$TREASURY" --amount "$BAL" >/dev/null
TBAL=$(stellar contract invoke --id "$USDC_SAC" --source spoke-admin --network "$NET" --send no \
  -- balance --id "$TREASURY" | tr -d '"')
echo "treasury holds $(echo "scale=7; $TBAL/10000000" | bc) USDC"

mkdir -p deployments
jq -n --arg registry "$REGISTRY" --arg treasury "$TREASURY" --arg usdc "$USDC_SAC" \
  --arg tmm "$TMM" --arg admin "$ADMIN" --arg a1 "$A1" --arg a2 "$A2" \
  --argjson cooldown "$COOLDOWN" \
  '{network:"testnet", registry:$registry, treasury:$treasury, usdc:$usdc,
    token_messenger_minter:$tmm, admin:$admin, approvers:[$a1,$a2], threshold:2,
    registry_cooldown_secs:$cooldown}' > deployments/testnet.json
say "Wrote deployments/testnet.json"
cat deployments/testnet.json
