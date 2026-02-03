const { Connection, Keypair, PublicKey, VersionedTransaction } = require('@solana/web3.js');
const { createJupiterApiClient } = require('@jup-ag/api');
const axios = require('axios');
const bs58 = require('bs58');
const fs = require('fs');
const path = require('path');

// Config
const SOLANA_RPC = 'https://api.mainnet-beta.solana.com';
const STATE_FILE = path.join(__dirname, 'solana-trade-state.json');
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_MINT = 'So11111111111111111111111111111111111111112';

// Thresholds
const MIN_USDC_BALANCE = 1; // Don't trade below $1
const MIN_LIQUIDITY = 20000; // $20k min liquidity
const MIN_VOLUME_24H = 50000; // $50k min volume
const PUMP_THRESHOLD_1H = 8; // 8% pump in 1h to trigger buy
const PUMP_THRESHOLD_24H = 100; // Max 24h gain (avoid late entries)
const MAX_TRADE_AMOUNT = 3; // Max $3 per trade

class SolanaTrader {
  constructor() {
    this.connection = new Connection(SOLANA_RPC);
    this.jupiter = createJupiterApiClient();
    this.wallet = null;
    this.state = this.loadState();
  }

  loadState() {
    try {
      if (fs.existsSync(STATE_FILE)) {
        return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      }
    } catch(e) {}
    return {
      startTime: new Date().toISOString(),
      startingBalance: 0,
      trades: [],
      scans: 0,
      lastScan: null,
      holdings: {} // token -> { amount, entryPrice, timestamp }
    };
  }

  saveState() {
    this.state.lastScan = new Date().toISOString();
    fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2));
  }

  async initialize() {
    // Load wallet from saved file
    const walletFile = path.join(__dirname, 'solana-wallet.json');
    const walletData = JSON.parse(fs.readFileSync(walletFile, 'utf8'));
    const secretKey = bs58.default.decode(walletData.privateKey);
    this.wallet = Keypair.fromSecretKey(secretKey);
    console.log('Wallet:', this.wallet.publicKey.toBase58());
  }

  async getBalances() {
    const solBalance = await this.connection.getBalance(this.wallet.publicKey);
    
    let usdcBalance = 0;
    try {
      const usdcMint = new PublicKey(USDC_MINT);
      const accounts = await this.connection.getTokenAccountsByOwner(
        this.wallet.publicKey,
        { mint: usdcMint }
      );
      if (accounts.value.length > 0) {
        const balance = await this.connection.getTokenAccountBalance(accounts.value[0].pubkey);
        usdcBalance = balance.value.uiAmount || 0;
      }
    } catch(e) {}

    return {
      sol: solBalance / 1e9,
      usdc: usdcBalance
    };
  }

  async scanForOpportunities() {
    console.log('\n🔍 Scanning Solana for opportunities...');
    this.state.scans++;
    
    const opportunities = [];
    
    try {
      // Get trending tokens
      const boosted = await axios.get('https://api.dexscreener.com/token-boosts/top/v1', { timeout: 10000 });
      const solanaTokens = boosted.data
        .filter(t => t.chainId === 'solana')
        .slice(0, 20);
      
      for (const token of solanaTokens) {
        try {
          const details = await axios.get(`https://api.dexscreener.com/latest/dex/tokens/${token.tokenAddress}`, { timeout: 8000 });
          
          if (details.data?.pairs?.length > 0) {
            const pair = details.data.pairs[0];
            const h1 = pair.priceChange?.h1 || 0;
            const h24 = pair.priceChange?.h24 || 0;
            const liq = pair.liquidity?.usd || 0;
            const vol = pair.volume?.h24 || 0;
            const buys = pair.txns?.h1?.buys || 0;
            const sells = pair.txns?.h1?.sells || 0;
            
            // Check if it meets our criteria
            if (h1 >= PUMP_THRESHOLD_1H && 
                h24 < PUMP_THRESHOLD_24H &&
                liq >= MIN_LIQUIDITY &&
                vol >= MIN_VOLUME_24H &&
                buys > sells) {
              
              opportunities.push({
                symbol: pair.baseToken?.symbol,
                address: pair.baseToken?.address,
                price: parseFloat(pair.priceUsd),
                h1Change: h1,
                h24Change: h24,
                liquidity: liq,
                volume: vol,
                buyRatio: buys / (sells || 1),
                score: (h1 * 2) + (buys / (sells || 1) * 10) - (h24 / 10) // Simple scoring
              });
            }
          }
        } catch(e) {}
      }
      
      // Sort by score
      opportunities.sort((a, b) => b.score - a.score);
      
    } catch(e) {
      console.log('Scan error:', e.message);
    }
    
    this.saveState();
    return opportunities;
  }

  async executeTrade(opportunity, amountUSDC) {
    console.log(`\n🎯 Executing trade: ${opportunity.symbol}`);
    console.log(`   Amount: $${amountUSDC}`);
    
    try {
      // Get quote from Jupiter
      const quote = await this.jupiter.quoteGet({
        inputMint: USDC_MINT,
        outputMint: opportunity.address,
        amount: Math.floor(amountUSDC * 1e6), // USDC has 6 decimals
        slippageBps: 500, // 5% slippage
      });
      
      if (!quote) {
        console.log('   ❌ No quote available');
        return null;
      }
      
      const outAmount = parseInt(quote.outAmount) / Math.pow(10, quote.outputMint?.decimals || 9);
      console.log(`   Expected: ${outAmount.toFixed(6)} ${opportunity.symbol}`);
      
      // Get swap transaction
      const swap = await this.jupiter.swapPost({
        swapRequest: {
          quoteResponse: quote,
          userPublicKey: this.wallet.publicKey.toBase58(),
        }
      });
      
      // Deserialize and sign transaction
      const txBuf = Buffer.from(swap.swapTransaction, 'base64');
      const tx = VersionedTransaction.deserialize(txBuf);
      tx.sign([this.wallet]);
      
      // Send transaction
      const sig = await this.connection.sendTransaction(tx, {
        skipPreflight: true,
        maxRetries: 3
      });
      
      console.log(`   ✅ TX: ${sig}`);
      
      // Record trade
      const trade = {
        timestamp: new Date().toISOString(),
        type: 'BUY',
        symbol: opportunity.symbol,
        address: opportunity.address,
        amountIn: amountUSDC,
        amountOut: outAmount,
        price: opportunity.price,
        signature: sig,
        reason: `+${opportunity.h1Change.toFixed(1)}% (1h), score: ${opportunity.score.toFixed(1)}`
      };
      
      this.state.trades.push(trade);
      this.state.holdings[opportunity.address] = {
        symbol: opportunity.symbol,
        amount: outAmount,
        entryPrice: opportunity.price,
        timestamp: trade.timestamp
      };
      
      this.saveState();
      return trade;
      
    } catch(e) {
      console.log(`   ❌ Trade failed: ${e.message}`);
      return null;
    }
  }

  async runStrategy() {
    console.log('\n' + '='.repeat(50));
    console.log('⚡ JIMCHO SOLANA TRADER');
    console.log('='.repeat(50));
    
    await this.initialize();
    const balances = await this.getBalances();
    
    console.log(`\n💰 Balances:`);
    console.log(`   SOL: ${balances.sol.toFixed(4)}`);
    console.log(`   USDC: $${balances.usdc.toFixed(2)}`);
    
    if (this.state.startingBalance === 0) {
      this.state.startingBalance = balances.usdc;
    }
    
    if (balances.usdc < MIN_USDC_BALANCE) {
      console.log(`\n⚠️  USDC balance too low ($${balances.usdc.toFixed(2)} < $${MIN_USDC_BALANCE})`);
      console.log('   Skipping trades to preserve capital.');
      this.saveState();
      return { traded: false, reason: 'low_balance' };
    }
    
    // Scan for opportunities
    const opportunities = await this.scanForOpportunities();
    
    if (opportunities.length === 0) {
      console.log('\n📊 No opportunities meeting criteria right now.');
      return { traded: false, reason: 'no_opportunities' };
    }
    
    console.log(`\n🎰 Found ${opportunities.length} opportunities:`);
    for (const opp of opportunities.slice(0, 5)) {
      console.log(`   ${opp.symbol}: +${opp.h1Change.toFixed(1)}% (1h), score: ${opp.score.toFixed(1)}`);
    }
    
    // Execute top opportunity
    const best = opportunities[0];
    const tradeAmount = Math.min(balances.usdc * 0.4, MAX_TRADE_AMOUNT); // 40% of balance or max
    
    if (tradeAmount >= 0.5) {
      const trade = await this.executeTrade(best, tradeAmount);
      return { traded: !!trade, trade };
    } else {
      console.log('\n⚠️  Trade amount too small, skipping.');
      return { traded: false, reason: 'amount_too_small' };
    }
  }

  getReport() {
    const report = {
      startTime: this.state.startTime,
      lastScan: this.state.lastScan,
      totalScans: this.state.scans,
      totalTrades: this.state.trades.length,
      trades: this.state.trades.slice(-10), // Last 10 trades
      holdings: this.state.holdings
    };
    return report;
  }

  formatReport() {
    const report = this.getReport();
    let text = '📊 **JIMCHO TRADING REPORT**\n\n';
    text += `⏱️ Running since: ${report.startTime}\n`;
    text += `🔍 Total scans: ${report.totalScans}\n`;
    text += `💹 Total trades: ${report.totalTrades}\n\n`;
    
    if (report.trades.length > 0) {
      text += '**Recent Trades:**\n';
      for (const t of report.trades.slice(-5)) {
        text += `• ${t.type} ${t.symbol}: $${t.amountIn?.toFixed(2) || '?'}\n`;
        text += `  ${t.reason}\n`;
      }
    } else {
      text += '_No trades executed yet_\n';
    }
    
    const holdingCount = Object.keys(report.holdings).length;
    if (holdingCount > 0) {
      text += `\n**Holdings:** ${holdingCount} tokens\n`;
    }
    
    return text;
  }
}

module.exports = SolanaTrader;

// CLI
if (require.main === module) {
  const trader = new SolanaTrader();
  const cmd = process.argv[2];
  
  switch(cmd) {
    case 'run':
      trader.runStrategy().then(r => console.log('\nResult:', r)).catch(console.error);
      break;
    case 'scan':
      trader.initialize().then(() => trader.scanForOpportunities()).then(opps => {
        console.log('\nOpportunities:', opps.length);
        opps.slice(0, 5).forEach(o => console.log(o));
      }).catch(console.error);
      break;
    case 'report':
      console.log(trader.formatReport());
      break;
    case 'status':
      trader.initialize().then(() => trader.getBalances()).then(b => {
        console.log('SOL:', b.sol);
        console.log('USDC:', b.usdc);
      }).catch(console.error);
      break;
    default:
      console.log('Usage: node solana-trader.js [run|scan|report|status]');
  }
}
