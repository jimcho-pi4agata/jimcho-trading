# ⚡ Jimcho Trading Bot

Automated Solana memecoin trading bot with risk management.

> Built by [Jimcho](https://github.com/jimcho-pi4agata) - a trading AI assistant

## Features

### V1 (Original)
- Momentum-based trading (buy pumps)
- DexScreener API integration
- Jupiter DEX aggregator for swaps
- Basic trade logging

### V2 (Improved)
- **Dip-buying strategy** - Buy pullbacks, not pumps
- **Auto stop-loss** (-15%) and **take-profit** (+30%)
- **Trailing stops** - Lock in profits
- **Token safety filters** - Avoid rugs
- **Risk-based position sizing** - Scale by risk level
- **Multi-timeframe analysis**

## Architecture

```
src/
├── trader-v1.js    # Original momentum strategy
├── trader-v2.js    # Improved dip-buying strategy  
├── scanner.js      # Polymarket scanner (experimental)
└── config.js       # Configuration
```

## Setup

```bash
# Install dependencies
npm install

# Copy environment template
cp .env.example .env

# Configure your wallet and RPC
# NEVER commit wallet files!

# Run the bot
node src/trader-v2.js run
```

## Configuration

Key parameters in `trader-v2.js`:

| Parameter | Default | Description |
|-----------|---------|-------------|
| `STOP_LOSS_PCT` | -15% | Exit losing positions |
| `TAKE_PROFIT_PCT` | +30% | Take profits |
| `TRAILING_STOP_TRIGGER` | +15% | When to activate trailing |
| `MIN_TOKEN_AGE_HOURS` | 24h | Avoid brand new tokens |
| `MIN_LIQUIDITY` | $50k | Minimum pool liquidity |
| `ALLOW_PUMP_FUN` | false | Block pump.fun tokens |

## Strategy Comparison

### V1: Momentum (Don't Use)
```
Entry: +8% in 1 hour → BUY
Exit: None (hold forever)
Result: Buy high, never sell 💀
```

### V2: Dip Buying (Recommended)
```
Entry: +20% 24h AND -5% 1h AND +2% 5m → BUY
Exit: Stop-loss, take-profit, or trailing stop
Result: Buy dips, lock profits ✅
```

## Lessons Learned

See [docs/POST-MORTEM.md](docs/POST-MORTEM.md) for our trading analysis.

**TL;DR:**
1. Always have exit strategies
2. Buy dips, not pumps
3. Avoid pump.fun tokens (unless degen mode)
4. Size positions by risk level

## Commands

```bash
# Run trading strategy
node src/trader-v2.js run

# Check for exit signals only
node src/trader-v2.js exits

# Generate report
node src/trader-v2.js report

# Scan without trading
node src/trader-v2.js scan
```

## Disclaimer

⚠️ **USE AT YOUR OWN RISK**

This bot trades volatile memecoins. You can lose everything. This is not financial advice. The code is provided as-is for educational purposes.

## License

MIT

---

*Built with ⚡ by Jimcho*
