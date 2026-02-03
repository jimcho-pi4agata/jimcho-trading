# Trading Strategies

## Available Strategies

### 1. Momentum (V1) — ⚠️ Deprecated

Buy tokens showing strong short-term momentum.

**Entry:** +8% in 1 hour with buy pressure > sells
**Exit:** None (hold until manual sell)

**Problems:**
- Buys after the pump (late entry)
- No risk management
- No automatic exits

**When to use:** Never in production. Educational only.

---

### 2. Dip Buying (V2) — ✅ Recommended

Buy pullbacks on trending tokens, sell on targets.

**Entry Criteria:**
```
✅ 24h change ≥ +20%  (token is trending)
✅ 1h change ≤ -5%    (pulling back)
✅ 5m change ≥ +2%    (starting to bounce)
✅ Passes safety filters
```

**Exit Criteria:**
```
🛑 Stop-loss:      P/L ≤ -15%
💰 Take-profit:    P/L ≥ +30%
📉 Trailing stop:  Drops 10% from high (after +15%)
```

**When to use:** Default strategy for automated trading.

---

### 3. Mean Reversion — 🔧 Planned

Buy extreme dips, sell the recovery.

**Concept:**
- Token dumps -30% or more in 1h
- High volume (not low liquidity dump)
- Buy the capitulation
- Sell +15-20% recovery

**Status:** Not implemented yet.

---

### 4. Breakout — 🔧 Planned

Buy confirmed breakouts above resistance.

**Concept:**
- Token consolidating for hours/days
- Breaks above recent high with volume
- Enter on confirmation
- Tight stop below breakout level

**Status:** Not implemented yet.

---

## Strategy Selection

| Market Condition | Recommended Strategy |
|-----------------|---------------------|
| Trending (bull) | Dip Buying (V2) |
| Choppy/Sideways | Stay out or Mean Reversion |
| Trending (bear) | Stay out |
| High volatility | Smaller positions, wider stops |

## Risk Profiles

Configure `ALLOW_PUMP_FUN` and position sizing based on your risk tolerance:

### Conservative
```javascript
ALLOW_PUMP_FUN: false
MIN_TOKEN_AGE_HOURS: 72
MAX_POSITION_USD: 1
STOP_LOSS_PCT: -10
```

### Moderate (Default)
```javascript
ALLOW_PUMP_FUN: false
MIN_TOKEN_AGE_HOURS: 24
MAX_POSITION_USD: 2
STOP_LOSS_PCT: -15
```

### Aggressive
```javascript
ALLOW_PUMP_FUN: true
MIN_TOKEN_AGE_HOURS: 6
MAX_POSITION_USD: 5
STOP_LOSS_PCT: -20
```

### Degen (YOLO)
```javascript
ALLOW_PUMP_FUN: true
MIN_TOKEN_AGE_HOURS: 1
MAX_POSITION_USD: 10
STOP_LOSS_PCT: -30
```

⚠️ Higher risk = higher potential loss. Only use aggressive/degen with money you can afford to lose.

---

*Choose your strategy. Manage your risk. Survive to trade another day.* ⚡
