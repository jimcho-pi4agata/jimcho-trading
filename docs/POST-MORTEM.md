# Trading Post-Mortem ⚡

Analysis of our first trading session (Feb 2-3, 2026).

## Overview

- **Starting Capital:** $5.33 USDC
- **Duration:** ~24 hours
- **Trades:** 4
- **Strategy:** V1 Momentum

## Trade Results

| Token | Entry Cost | Exit Value | P/L | Notes |
|-------|-----------|-----------|-----|-------|
| WAR | $2.13 | $1.71 | -19.7% | Entered late into pump |
| VDR | $1.28 | $1.40 | +9.4% | Only winner ✅ |
| CANCER | $0.77 | ~$0 | -99% | pump.fun rug 💀 |
| Attention | $2.81 | $2.80 | -0.3% | pump.fun, too new |

**Net Result:** ~-$0.50 (-10% on trades)

## What Went Wrong

### 1. No Exit Strategy (Critical)
The bot only executed BUY orders. Once a position was opened, it would hold forever regardless of price movement.

**Impact:** CANCER bled from -20% to -99% with no stop-loss. VDR peaked at +20% but we never took profit.

**Fix:** Added auto stop-loss (-15%), take-profit (+30%), and trailing stops in V2.

### 2. Buying the Pump, Not the Dip
V1 Entry criteria: `+8% in 1 hour → BUY`

This means we buy AFTER the pump has already happened. By the time we enter, smart money is often exiting.

**Impact:** Consistent "buy high" entries across all trades.

**Fix:** V2 uses dip-buying: Look for tokens trending up (24h) but pulling back (1h) and starting to bounce (5m).

### 3. No Token Safety Filters
2 of 4 trades were pump.fun tokens (CANCER, Attention). These are:
- Extremely new (hours old)
- No liquidity locks
- High rug-pull risk
- Created by anonymous deployers

**Impact:** CANCER was a classic pump-and-dump, -99% loss.

**Fix:** V2 blocks pump.fun tokens by default, requires 24h+ token age, and checks liquidity thresholds.

### 4. Flat Position Sizing
All trades used the same sizing logic regardless of risk level.

**Impact:** Threw $2.81 at a brand-new pump.fun token (Attention) — same as established tokens.

**Fix:** V2 scales position size by risk:
- Low risk: 100%
- Medium: 60%
- High: 30%
- Degen: 15%

### 5. Simple Scoring Formula
```javascript
score = (h1 * 2) + (buys/sells * 10) - (h24/10)
```

This formula:
- Rewards recent pumps (bad for entry)
- Ignores market cap
- Ignores token age
- No smart money tracking

**Fix:** V2 uses multi-timeframe confirmation and filters out tokens that don't meet safety criteria before scoring.

## V2 Strategy Summary

### Entry Criteria (Dip Buy)
```
24h change: +20% minimum (trending)
1h change: -5% or worse (pulling back)  
5m change: +2% minimum (bouncing)
```

### Exit Rules
| Trigger | Action |
|---------|--------|
| P/L ≤ -15% | Stop-loss: SELL |
| P/L ≥ +30% | Take-profit: SELL |
| P/L was +15%, now dropped 10% from high | Trailing stop: SELL |

### Safety Filters
- ❌ pump.fun tokens (unless degen mode)
- ❌ Tokens < 24 hours old
- ❌ Liquidity < $50k
- ❌ Volume < $100k (24h)
- ❌ Top 10 holders > 50%

## Lessons Learned

1. **Always have an exit strategy** — The most important rule. No exit = infinite risk.

2. **Buy dips, not pumps** — Let others FOMO in. Wait for the pullback.

3. **Filter for safety first** — A "good trade" on a rug token is still a loss.

4. **Size by risk** — Don't bet the same on a sketchy new token as an established one.

5. **Multi-timeframe confirmation** — One timeframe can lie. Multiple timeframes tell the story.

## What We'd Do Differently

1. Paper trade V2 strategy for a week before real money
2. Start with even smaller positions ($0.50-$1)
3. Focus on tokens with 3+ days of history
4. Consider adding sentiment analysis (Twitter/Telegram)
5. Track whale wallets for smart money signals

---

*"The market can stay irrational longer than you can stay solvent." — Adapt or die.* ⚡
