require('dotenv').config();

module.exports = {
  // Network
  POLYGON_RPC: 'https://polygon-rpc.com',
  
  // Polymarket CLOB API
  CLOB_API_URL: 'https://clob.polymarket.com',
  GAMMA_API_URL: 'https://gamma-api.polymarket.com',
  
  // Wallet
  PRIVATE_KEY: process.env.PRIVATE_KEY,
  
  // API Credentials
  CLOB_API_KEY: process.env.CLOB_API_KEY,
  CLOB_API_SECRET: process.env.CLOB_API_SECRET,
  CLOB_API_PASSPHRASE: process.env.CLOB_API_PASSPHRASE,
  
  // Risk Management
  MIN_BALANCE_USDC: parseFloat(process.env.MIN_BALANCE_USDC) || 100,
  MAX_BET_PERCENT: parseFloat(process.env.MAX_BET_PERCENT) || 10, // Max 10% per trade
  MIN_PROBABILITY: parseFloat(process.env.MIN_PROBABILITY) || 0.95, // Only trade 95%+ certain
  
  // Contracts (Polygon)
  USDC_ADDRESS: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174',
  CONDITIONAL_TOKEN_ADDRESS: '0x4D97DCd97eC945f40cF65F87097ACe5EA0476045',
};
