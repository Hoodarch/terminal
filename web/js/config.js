/*
 * HOODARCH — site configuration.
 *
 * LAUNCHED: $HOODARCH went live on the Pons launchpad on 2026-12-16 (block 139,631,555).
 * Access is a plain ERC-20 transfer of ACCESS_BURN_AMOUNT to the burn address (DEAD); the site sums
 * a wallet's Transfer logs to DEAD / 0x0 (explorer index first, RPC log scan as fallback).
 */
window.HOODARCH_CONFIG = {
  APP_NAME: 'HOODARCH',
  TICKER: '$HOODARCH',
  // Header social links. Leave a value empty to show the icon without a link (shown as "coming soon").
  SOCIAL: { x: 'https://x.com/TryHoodArch', github: 'https://github.com/Hoodarch/terminal' },

  CHAIN: {
    id: 4663,
    hex: '0x1237',
    name: 'Robinhood Chain',
    currency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    // Shown to wallets in wallet_addEthereumChain.
    // First URL is what wallets use when adding the chain. publicnode first: the official RPC is
    // DNS-filtered by some ISPs (e.g. in Indonesia), which would block the burn transaction.
    walletRpcUrls: ['https://robinhood-rpc.publicnode.com', 'https://rpc.mainnet.chain.robinhood.com', 'https://robinhood.drpc.org'],
    explorer: 'https://robinhoodchain.blockscout.com',
  },

  // Read endpoints, tried in order. The official public RPC is rate limited: for production put a
  // dedicated endpoint (Alchemy, Chainstack, QuickNode, GetBlock…) FIRST in this list.
  // Users can add their own endpoint from Settings; the connected wallet's RPC is the last fallback.
  RPC_URLS: ['https://rpc.mainnet.chain.robinhood.com', 'https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org'],
  USE_WALLET_RPC_FALLBACK: true,

  // Blockscout REST API: prices, labels, holders and the fallback data source when the RPC is
  // unreachable (some ISPs filter robinhood.com domains). Public tier is rate-limited; an API key
  // from the Blockscout dev portal raises the limit (it is visible to visitors, use a public key).
  BLOCKSCOUT_API: 'https://robinhoodchain.blockscout.com/api/v2',
  BLOCKSCOUT_API_KEY: '',

  // Token logos missing on the explorer are looked up on GMGN through /api/gmgn-logo (a Vercel
  // function holding GMGN_API_KEY). Set to '' to turn it off.
  LOGO_API: '/api/gmgn-logo',

  // Locksley tools by OffRouter (huggingface.co/OffRouter/locksley-27b): live reads of Robinhood Chain
  // launches (Pons and other launchpads), narratives and Stock Tokens. Free beta API, no key, CORS open.
  // Set '' to hide every Locksley panel.
  LOCKSLEY_TOOLS: 'https://offrouter.org/v1/locksley/tools',
  LOCKSLEY_MODEL_URL: 'https://huggingface.co/OffRouter/locksley-27b',
  // "Ask Locksley" chat (api/locksley.js). The button only appears once that function reports a
  // configured model endpoint (LOCKSLEY_BASE_URL in Vercel). Set '' to remove the chat entirely.
  LOCKSLEY_CHAT: '/api/locksley',

  // ---- $HOODARCH token (see the note at the top) ----
  TOKEN_ADDRESS: '0x02e1d57e312d2471eb1b2990f11e83d222f1ed95',
  TOKEN_DEPLOY_BLOCK: 139631555,
  TOKEN_LAUNCHPAD_URL: 'https://ponsfamily.com/launchpad/0x02e1d57e312d2471eb1b2990f11e83d222f1ed95',
  DEPLOYER: '0x56F713aE7b459010bb9d6a5Ef20DBde679577E61',
  ACCESS_BURN_AMOUNT: '100000', // whole tokens a wallet must send to DEAD (in total) to unlock
  DEAD: '0x000000000000000000000000000000000000dEaD',

  // ---- data scanning ----
  SCAN: {
    initialChunk: 50000,   // eth_getLogs block range to start with; adapts up/down automatically
    maxChunk: 2000000,
    minChunk: 25,
    maxRequests: 240,      // per scan; "Scan deeper" continues from where it stopped
  },
  DASHBOARD_LOOKBACK_BLOCKS: 4000,

  // ---- Free preview: visitors can try the terminal with limited data before burning ----
  PREVIEW: {
    enabled: true,
    rows: 10,        // rows per table before the "unlock" row
    riskFlags: 3,    // risk flags shown on Token Intel
    graphNodes: 30,  // node cap in the Visualizer, no expanding
    // Views open in preview. Not listed (Tracker & Alerts) stay behind the burn.
    routes: ['dashboard', 'profilerHome', 'address', 'tokenHome', 'token', 'viz', 'tx', 'block'],
    // Live examples linked from the landing page
    examples: {
      token: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',   // USDG
      wallet: '0x8366a39cc670b4001a1121b8f6a443a643e40951',  // Uniswap v4 PoolManager
    },
  },
  POLL_MS: 4000,
};
