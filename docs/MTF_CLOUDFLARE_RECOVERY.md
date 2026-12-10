# MTF Cloudflare recovery

The Gate Spot table on the Pages console is quote-only. It displays the provider response time for the exact 20 USDT spot pairs, refuses incomplete, invalid or expired snapshots and never calls the signal engine or reuses historical prices. This panel does not restart MTF signals, Telegram, or the local markets.

The isolated Gate shadow code is deliberately not wired to a production schedule. To validate locally, run `node tests/gate-spot.mjs` and `node tests/cloudflare-gate-shadow.mjs`. The opt-in `node --use-env-proxy tests/cloudflare-gate-shadow.mjs --live` seeds an **in-memory** detector for BTC and QNT from public candles, reports signal readiness separately, and exercises no existing accounts or signals. Binance detector states and historical signals are not read as Gate context or overwritten. Keep new-provider signals disabled until feed coverage, fresh closed candles, market-source attribution and retrospective safety have been verified.

The regulated snapshot writer reconciles persisted rows in a single ordered read and transaction. The synthetic 329-instrument test verifies only one changed instrument is written in a stable universe. Production billed rows and freshness must be verified in an actual market session; a healthy HTTP response does not demonstrate fresh inputs.
