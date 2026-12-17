<p align="center"><img src="web/assets/logo.svg" width="72" alt="HOODARCH"></p>

# HOODARCH

On-chain intelligence for Robinhood Chain (chain ID 4663).

- Terminal: [hoodarch.app](https://hoodarch.app)
- Bot: [@TryHoodArch](https://x.com/TryHoodArch) on X. Mention it with `/token 0x…` and a screening card comes back; `/larp 0x…` leads with the LARP check and its evidence. Both work as a reply under any post that has a contract address.
- $HOODARCH contract: `0x02e1d57e312d2471eb1b2990f11e83d222f1ed95`, launched on Pons. It is the only one.

## What is in this repository

This is part of the HOODARCH source: the screening engine behind the X bot, and the browser views that read Robinhood Chain.
The rest stays private: the X bot and its OAuth, the wallet link, the access and burn check, the data proxies and the deployment setup.
This repository is the code to read, not a full copy of the site, so it does not run on its own.

| Path | What it does |
|---|---|
| [`web/api/_lib/screen.js`](web/api/_lib/screen.js) | Screening engine: reads a token from the RPC and Locksley, scores it, renders the 1200x675 card |
| [`web/api/x-card.js`](web/api/x-card.js) | `GET /api/x-card?ca=0x…` returns the same card as a PNG |
| [`web/api/_lib/kv.js`](web/api/_lib/kv.js) | RPC and cache helpers used by the engine |
| [`web/js/core.js`](web/js/core.js) | Browser data layer: RPC client with fallbacks, log scanner, token metadata, labels |
| [`web/js/view-token.js`](web/js/view-token.js) | Token Intel: supply, holders, distribution, contract risk flags, LP detection, transfer simulation |
| [`web/js/view-address.js`](web/js/view-address.js) | Wallet Profiler: portfolio, transfers, counterparties, flow |
| [`web/js/view-viz.js`](web/js/view-viz.js) | Flow Visualizer: force-directed transfer graph |
| [`web/js/view-dashboard.js`](web/js/view-dashboard.js) | Dashboard: network tiles, whale transfers, hot tokens, live blocks and transactions |
| [`web/js/view-tracker.js`](web/js/view-tracker.js) | Tracker: watchlist and whale alerts, checked on every new block |
| [`web/js/view-misc.js`](web/js/view-misc.js) | Transaction, block and settings views |
| [`web/js/app.js`](web/js/app.js), [`web/js/config.js`](web/js/config.js) | Router, header, search and site settings |

## Screening score

Each indicator is pass (1), warn (0.5) or fail (0). The score is the weighted share, from 0 to 100.
An indicator without data shows n/a and is left out. With fewer than 4 scored indicators there is no score.

| Indicator | Source | pass / warn / fail | Weight |
|---|---|---|---|
| Launch | Locksley `get_token` | bonded / on curve | 1 |
| Age | Locksley | 1 h or more / under 1 h | 1 |
| Unique buyers | Locksley | 250+ / 50+ / under 50 | 2 |
| Buys / sells | Locksley | ratio 1+ / 0.6+ / under 0.6 | 1 |
| Price change | Locksley | −25% or better / −60% or better / worse | 2 |
| Dev sold | Locksley | $0 / under $500 / $500+ | 1.5 |
| Rug-risk check | Locksley `check_token_risk` | low / medium / high | 2 |
| Tech check (LARP?) | Locksley `check_tech` | real / unproven / likely LARP | 2 |
| Transfer simulation | RPC `eth_call` with a state override: a fresh wallet gets a balance and calls `transfer` | succeeds / – / reverts | 1.5 |
| Owner | RPC `owner()` | none or renounced / set | 0.5 |
| Upgradeable | RPC, EIP-1967 implementation slot | empty / proxy | 0.5 |
| Contract code | RPC `eth_getCode` | shown, not scored | 0 |

Caps: a failed transfer simulation caps the score at 20, a high rug-risk check at 30, a likely LARP at 40.
Bands: 75 and up is Solid, 50 to 74 is Mixed, under 50 is Weak.

**Tech check (LARP?).** A token that claims tech (AI, agents, protocol, app, infra and similar) is checked for evidence:
- **likely LARP:** a claim is contradicted, the site is down or the app is broken.
- **real:** the app works, the code is active or a claim is supported.
- **unproven:** tech is claimed and there is no evidence either way.

A meme that claims no tech gets n/a, so it is not marked down for having no code.

A pool address is resolved to its token first, so pasting a Pons pool still screens the right contract.

## Built on and reads from

- Robinhood Chain, an Arbitrum Nitro chain, through public RPC endpoints
- [viem](https://github.com/wevm/viem) for ABI encoding and hashing in the screening engine
- [Blockscout](https://github.com/blockscout/blockscout) for the explorer API, labels and prices
- [Locksley tools](https://huggingface.co/OffRouter/locksley-27b) by OffRouter, a free beta API for launch, risk and tech reads
- [Satori](https://github.com/vercel/satori) through `@vercel/og` to render the cards

HOODARCH is an independent project. It is not affiliated with Robinhood, Offchain Labs, OffRouter, Blockscout or Vercel.

## Not advice

HOODARCH shows what happened on-chain. It does not tell anyone what to buy or sell. Screening, not advice.

Source shared so anyone can see how the reads work. All rights reserved unless a file says otherwise.
