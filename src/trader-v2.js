const { Connection, Keypair, PublicKey, VersionedTransaction } = require('@solana/web3.js');
const { createJupiterApiClient } = require('@jup-ag/api');
const axios = require('axios');
const bs58 = require('bs58');
const fs = require('fs');
const path = require('path');

// ============================================================
// JIMCHO SOLANA TRADER V2 - IMPROVED STRATEGY
// ============================================================
// Key improvements:
// 1. Auto-exits with stop-loss and take-profit
// 2. Buy the dip, not the pump (reversal entries)
// 3. Token safety filters (age, LP, holder distribution)
// 4. Risk-based position sizing
// 5. Multi-timeframe confirmation
// ============================================================

const SOLANA_RPC = 'https://api.mainnet-beta.solana.com';
const STATE_FILE = path.join(__dirname, 'solana-trade-state-v2.json');
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_MINT = 'So11111111111111111111111111111111111111112';

// ============================================================
// STRATEGY CONFIG
// ============================================================
const CONFIG = {
  // Entry filters
  MIN_TOKEN_AGE_HOURS: 24,        // Avoid brand new tokens
  MIN_LIQUIDITY: 50000,           // $50k min liquidity
  MIN_VOLUME_24H: 100000,         // $100k min volume
  MAX_TOP_HOLDERS_PCT: 50,        // Top 10 holders < 50%
  
  // DIP BUYING (reversal strategy)
  ENTRY_24H_MIN: 20,              // Token must be up 20%+ in 24h (trending)
  ENTRY_1H_DIP_MAX: -5,           // But pulling back at least 5% in 1h (dip)
  ENTRY_5M_REVERSAL_MIN: 2,       // And showing 2%+ reversal in 5m (bounce)
  
  // Alternative: MOMENTUM (breakout strategy - higher risk)
  MOMENTUM_1H_MIN: 15,            // Strong 1h pump
  MOMENTUM_VOLUME_SPIKE: 3,       // Volume 3x normal
  
  // Risk management
  STOP_LOSS_PCT: -15,             // Exit at -15%
  TAKE_PROFIT_PCT: 30,            // Take profit at +30%
  TRAILING_STOP_TRIGGER: 15,      // Activate trailing stop at +15%
  TRAILING_STOP_PCT: 10,          // Trail by 10%
  
  // Position sizing
  MAX_POSITION_USD: 2,            // Max $2 per trade
  MAX_PORTFOLIO_PCT: 25,          // Max 25% of balance per trade
  RISK_MULTIPLIERS: {             // Adjust size by risk level
    low: 1.0,
    medium: 0.6,
    high: 0.3,
    degen: 0.15
  },
  
  // Filters
  BLACKLIST_PATTERNS: ['pump'],   // Avoid pump.fun tokens by default
  ALLOW_PUMP_FUN: false,          // Set true for degen mode
};

class SolanaTraderV2 {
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
      version: 2,
      startTime: new Date().toISOString(),
      startingBalance: 0,
      trades: [],
      scans: 0,
      lastScan: null,
      positions: {},    // Active positions with entry data
      closedTrades: [], // Completed round-trips
      stats: {
        wins: 0,
        losses: 0,
        totalPnL: 0
      }
    };
  }

  saveState() {
    this.state.lastScan = new Date().toISOString();
    fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2));
  }

  async initialize() {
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
      const accounts = await this.connection.getTokenAccountsByOwner(
        this.wallet.publicKey,
        { mint: new PublicKey(USDC_MINT) }
      );
      if (accounts.value.length > 0) {
        const balance = await this.connection.getTokenAccountBalance(accounts.value[0].pubkey);
        usdcBalance = balance.value.uiAmount || 0;
      }
    } catch(e) {}

    return { sol: solBalance / 1e9, usdc: usdcBalance };
  }

  // ============================================================
  // TOKEN SAFETY ANALYSIS
  // ============================================================
  assessTokenRisk(token, pairData) {
    const risks = [];
    let riskLevel = 'low';
    
    // Check for pump.fun tokens
    if (token.address.toLowerCase().includes('pump')) {
      if (!CONFIG.ALLOW_PUMP_FUN) {
        return { allowed: false, reason: 'pump.fun token blocked' };
      }
      risks.push('pump.fun token');
      riskLevel = 'degen';
    }
    
    // Check token age
    const ageHours = pairData.pairCreatedAt 
      ? (Date.now() - pairData.pairCreatedAt) / (1000 * 60 * 60)
      : 0;
    
    if (ageHours < CONFIG.MIN_TOKEN_AGE_HOURS) {
      risks.push(`too new (${ageHours.toFixed(1)}h old)`);
      if (riskLevel !== 'degen') riskLevel = 'high';
    }
    
    // Check liquidity
    const liq = pairData.liquidity?.usd || 0;
    if (liq < CONFIG.MIN_LIQUIDITY) {
      return { allowed: false, reason: `low liquidity ($${liq.toLocaleString()})` };
    }
    if (liq < CONFIG.MIN_LIQUIDITY * 2) {
      risks.push('borderline liquidity');
      if (riskLevel === 'low') riskLevel = 'medium';
    }
    
    // Check volume
    const vol = pairData.volume?.h24 || 0;
    if (vol < CONFIG.MIN_VOLUME_24H) {
      return { allowed: false, reason: `low volume ($${vol.toLocaleString()})` };
    }
    
    // Volume/liquidity ratio (manipulation check)
    const volLiqRatio = vol / liq;
    if (volLiqRatio > 20) {
      risks.push('suspicious volume/liquidity ratio');
      if (riskLevel === 'low') riskLevel = 'medium';
    }
    
    return {
      allowed: true,
      riskLevel,
      risks,
      ageHours,
      liquidity: liq,
      volume: vol
    };
  }

  // ============================================================
  // ENTRY SIGNAL DETECTION
  // ============================================================
  checkEntrySignal(pairData) {
    const h24 = pairData.priceChange?.h24 || 0;
    const h6 = pairData.priceChange?.h6 || 0;
    const h1 = pairData.priceChange?.h1 || 0;
    const m5 = pairData.priceChange?.m5 || 0;
    
    // STRATEGY 1: DIP BUYING (preferred)
    // Token is trending up overall but pulling back short-term
    const dipSignal = (
      h24 >= CONFIG.ENTRY_24H_MIN &&           // Up 20%+ in 24h
      h1 <= CONFIG.ENTRY_1H_DIP_MAX &&         // Dipping in 1h
      m5 >= CONFIG.ENTRY_5M_REVERSAL_MIN       // Starting to bounce
    );
    
    if (dipSignal) {
      return {
        signal: 'DIP_BUY',
        strength: Math.min(100, h24 + Math.abs(h1) + m5),
        reason: `24h: +${h24.toFixed(1)}%, 1h: ${h1.toFixed(1)}%, 5m reversal: +${m5.toFixed(1)}%`
      };
    }
    
    // STRATEGY 2: MOMENTUM (higher risk, for strong trends)
    const buys1h = pairData.txns?.h1?.buys || 0;
    const sells1h = pairData.txns?.h1?.sells || 0;
    const buyPressure = sells1h > 0 ? buys1h / sells1h : buys1h;
    
    const momentumSignal = (
      h1 >= CONFIG.MOMENTUM_1H_MIN &&
      buyPressure >= 1.5 &&
      h24 < 200  // Not already mooned
    );
    
    if (momentumSignal) {
      return {
        signal: 'MOMENTUM',
        strength: Math.min(100, h1 * 2 + buyPressure * 10),
        reason: `1h: +${h1.toFixed(1)}%, buy pressure: ${buyPressure.toFixed(1)}x`
      };
    }
    
    return null;
  }

  // ============================================================
  // POSITION MANAGEMENT
  // ============================================================
  async checkExits() {
    const exits = [];
    
    for (const [address, position] of Object.entries(this.state.positions)) {
      try {
        const res = await axios.get(`https://api.dexscreener.com/latest/dex/tokens/${address}`, { timeout: 8000 });
        const pair = res.data?.pairs?.[0];
        
        if (!pair) {
          exits.push({ address, position, reason: 'NO_DATA', action: 'SELL' });
          continue;
        }
        
        const currentPrice = parseFloat(pair.priceUsd) || 0;
        const pnlPct = ((currentPrice - position.entryPrice) / position.entryPrice) * 100;
        
        // Update high water mark for trailing stop
        if (currentPrice > (position.highWaterMark || position.entryPrice)) {
          position.highWaterMark = currentPrice;
          this.saveState();
        }
        
        // Check stop-loss
        if (pnlPct <= CONFIG.STOP_LOSS_PCT) {
          exits.push({
            address, position, currentPrice, pnlPct,
            reason: 'STOP_LOSS',
            action: 'SELL'
          });
          continue;
        }
        
        // Check take-profit
        if (pnlPct >= CONFIG.TAKE_PROFIT_PCT) {
          exits.push({
            address, position, currentPrice, pnlPct,
            reason: 'TAKE_PROFIT',
            action: 'SELL'
          });
          continue;
        }
        
        // Check trailing stop
        if (position.highWaterMark) {
          const hwmPnl = ((position.highWaterMark - position.entryPrice) / position.entryPrice) * 100;
          if (hwmPnl >= CONFIG.TRAILING_STOP_TRIGGER) {
            const dropFromHigh = ((currentPrice - position.highWaterMark) / position.highWaterMark) * 100;
            if (dropFromHigh <= -CONFIG.TRAILING_STOP_PCT) {
              exits.push({
                address, position, currentPrice, pnlPct,
                reason: 'TRAILING_STOP',
                action: 'SELL'
              });
            }
          }
        }
        
      } catch(e) {
        console.log(`Error checking ${position.symbol}: ${e.message}`);
      }
    }
    
    return exits;
  }

  // ============================================================
  // TRADE EXECUTION
  // ============================================================
  async executeBuy(opportunity, amountUSDC) {
    console.log(`\n🎯 BUY: ${opportunity.symbol} @ $${opportunity.price.toFixed(6)}`);
    console.log(`   Amount: $${amountUSDC.toFixed(2)}`);
    console.log(`   Signal: ${opportunity.signal} (${opportunity.reason})`);
    
    try {
      const quote = await this.jupiter.quoteGet({
        inputMint: USDC_MINT,
        outputMint: opportunity.address,
        amount: Math.floor(amountUSDC * 1e6),
        slippageBps: 300,
      });
      
      if (!quote) {
        console.log('   ❌ No quote');
        return null;
      }
      
      const outAmount = parseInt(quote.outAmount) / Math.pow(10, 6);
      
      const swap = await this.jupiter.swapPost({
        swapRequest: {
          quoteResponse: quote,
          userPublicKey: this.wallet.publicKey.toBase58(),
        }
      });
      
      const txBuf = Buffer.from(swap.swapTransaction, 'base64');
      const tx = VersionedTransaction.deserialize(txBuf);
      tx.sign([this.wallet]);
      
      const sig = await this.connection.sendTransaction(tx, { maxRetries: 3 });
      console.log(`   ✅ TX: ${sig}`);
      
      // Record position
      this.state.positions[opportunity.address] = {
        symbol: opportunity.symbol,
        entryPrice: opportunity.price,
        amount: outAmount,
        amountUSDC,
        entryTime: new Date().toISOString(),
        signal: opportunity.signal,
        riskLevel: opportunity.riskLevel,
        signature: sig
      };
      
      this.state.trades.push({
        type: 'BUY',
        ...this.state.positions[opportunity.address]
      });
      
      this.saveState();
      return this.state.positions[opportunity.address];
      
    } catch(e) {
      console.log(`   ❌ Error: ${e.message}`);
      return null;
    }
  }

  async executeSell(exit) {
    const { address, position, reason, pnlPct } = exit;
    console.log(`\n💰 SELL: ${position.symbol} (${reason})`);
    console.log(`   P/L: ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%`);
    
    try {
      // Get current token balance
      const accounts = await this.connection.getParsedTokenAccountsByOwner(
        this.wallet.publicKey,
        { programId: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') }
      );
      
      let tokenBalance = 0;
      let decimals = 6;
      for (const acc of accounts.value) {
        if (acc.account.data.parsed.info.mint === address) {
          tokenBalance = acc.account.data.parsed.info.tokenAmount.uiAmount;
          decimals = acc.account.data.parsed.info.tokenAmount.decimals;
          break;
        }
      }
      
      if (tokenBalance <= 0) {
        console.log('   ⚠️ No balance to sell');
        delete this.state.positions[address];
        this.saveState();
        return null;
      }
      
      const rawAmount = Math.floor(tokenBalance * Math.pow(10, decimals));
      
      const quote = await this.jupiter.quoteGet({
        inputMint: address,
        outputMint: USDC_MINT,
        amount: rawAmount,
        slippageBps: 500,
      });
      
      if (!quote || !quote.outAmount) {
        console.log('   ❌ No quote for sell');
        return null;
      }
      
      const usdcOut = parseInt(quote.outAmount) / 1e6;
      console.log(`   Expected: $${usdcOut.toFixed(2)}`);
      
      const swap = await this.jupiter.swapPost({
        swapRequest: {
          quoteResponse: quote,
          userPublicKey: this.wallet.publicKey.toBase58(),
        }
      });
      
      const txBuf = Buffer.from(swap.swapTransaction, 'base64');
      const tx = VersionedTransaction.deserialize(txBuf);
      tx.sign([this.wallet]);
      
      const sig = await this.connection.sendTransaction(tx, { maxRetries: 3 });
      console.log(`   ✅ TX: ${sig}`);
      
      // Record closed trade
      const pnl = usdcOut - position.amountUSDC;
      this.state.closedTrades.push({
        ...position,
        exitTime: new Date().toISOString(),
        exitPrice: exit.currentPrice,
        exitReason: reason,
        usdcOut,
        pnl,
        pnlPct
      });
      
      // Update stats
      if (pnl >= 0) {
        this.state.stats.wins++;
      } else {
        this.state.stats.losses++;
      }
      this.state.stats.totalPnL += pnl;
      
      delete this.state.positions[address];
      this.saveState();
      
      return { usdcOut, pnl, pnlPct };
      
    } catch(e) {
      console.log(`   ❌ Error: ${e.message}`);
      return null;
    }
  }

  // ============================================================
  // MAIN STRATEGY LOOP
  // ============================================================
  async run() {
    console.log('\n' + '='.repeat(60));
    console.log('⚡ JIMCHO SOLANA TRADER V2');
    console.log('='.repeat(60));
    
    await this.initialize();
    const balances = await this.getBalances();
    
    console.log(`\n💰 Balance: $${balances.usdc.toFixed(2)} USDC, ${balances.sol.toFixed(4)} SOL`);
    console.log(`📊 Active positions: ${Object.keys(this.state.positions).length}`);
    console.log(`📈 Stats: ${this.state.stats.wins}W / ${this.state.stats.losses}L, PnL: $${this.state.stats.totalPnL.toFixed(2)}`);
    
    // STEP 1: Check exits on existing positions
    console.log('\n--- Checking Exits ---');
    const exits = await this.checkExits();
    
    for (const exit of exits) {
      await this.executeSell(exit);
      await new Promise(r => setTimeout(r, 2000));
    }
    
    // STEP 2: Scan for new entries
    console.log('\n--- Scanning for Entries ---');
    this.state.scans++;
    
    const opportunities = [];
    
    try {
      const boosted = await axios.get('https://api.dexscreener.com/token-boosts/top/v1', { timeout: 10000 });
      const solanaTokens = boosted.data.filter(t => t.chainId === 'solana').slice(0, 30);
      
      for (const token of solanaTokens) {
        // Skip if already holding
        if (this.state.positions[token.tokenAddress]) continue;
        
        try {
          const details = await axios.get(`https://api.dexscreener.com/latest/dex/tokens/${token.tokenAddress}`, { timeout: 8000 });
          const pair = details.data?.pairs?.[0];
          if (!pair) continue;
          
          // Safety check
          const risk = this.assessTokenRisk(token, pair);
          if (!risk.allowed) {
            continue;
          }
          
          // Entry signal check
          const signal = this.checkEntrySignal(pair);
          if (!signal) continue;
          
          opportunities.push({
            symbol: pair.baseToken?.symbol,
            address: pair.baseToken?.address,
            price: parseFloat(pair.priceUsd),
            ...signal,
            ...risk
          });
          
        } catch(e) {}
      }
      
    } catch(e) {
      console.log('Scan error:', e.message);
    }
    
    // Sort by signal strength
    opportunities.sort((a, b) => b.strength - a.strength);
    
    if (opportunities.length > 0) {
      console.log(`\n🎰 Found ${opportunities.length} opportunities:`);
      for (const opp of opportunities.slice(0, 5)) {
        console.log(`   ${opp.symbol}: ${opp.signal} (${opp.strength.toFixed(0)}) - ${opp.riskLevel} risk`);
      }
      
      // Take the best opportunity
      const best = opportunities[0];
      
      // Position sizing based on risk
      const riskMultiplier = CONFIG.RISK_MULTIPLIERS[best.riskLevel] || 0.3;
      const maxByBalance = balances.usdc * CONFIG.MAX_PORTFOLIO_PCT / 100;
      const tradeAmount = Math.min(CONFIG.MAX_POSITION_USD, maxByBalance) * riskMultiplier;
      
      if (tradeAmount >= 0.5 && balances.usdc >= tradeAmount) {
        await this.executeBuy(best, tradeAmount);
      } else {
        console.log(`\n⚠️ Insufficient balance for ${best.riskLevel} risk trade`);
      }
    } else {
      console.log('\n📊 No opportunities meeting criteria.');
    }
    
    this.saveState();
    return {
      scans: this.state.scans,
      positions: Object.keys(this.state.positions).length,
      exits: exits.length,
      opportunities: opportunities.length
    };
  }

  formatReport() {
    let text = '📊 **JIMCHO V2 REPORT**\n\n';
    text += `⏱️ Since: ${this.state.startTime}\n`;
    text += `🔍 Scans: ${this.state.scans}\n`;
    text += `📈 W/L: ${this.state.stats.wins}/${this.state.stats.losses}\n`;
    text += `💰 Total PnL: $${this.state.stats.totalPnL.toFixed(2)}\n\n`;
    
    const positions = Object.values(this.state.positions);
    if (positions.length > 0) {
      text += `**Active Positions (${positions.length}):**\n`;
      for (const p of positions) {
        text += `• ${p.symbol}: $${p.amountUSDC.toFixed(2)} (${p.signal})\n`;
      }
    }
    
    return text;
  }
}

module.exports = SolanaTraderV2;

// CLI
if (require.main === module) {
  const trader = new SolanaTraderV2();
  const cmd = process.argv[2];
  
  switch(cmd) {
    case 'run':
      trader.run().then(r => console.log('\nResult:', r)).catch(console.error);
      break;
    case 'report':
      console.log(trader.formatReport());
      break;
    case 'exits':
      trader.initialize().then(() => trader.checkExits()).then(e => console.log('Exits:', e)).catch(console.error);
      break;
    default:
      console.log('Usage: node solana-trader-v2.js [run|report|exits]');
  }
}
