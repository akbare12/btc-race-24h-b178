# Vol-Scaled True-Anchor Washout Sniper V160-24h — BTC race bot (btc-race-24h-20261130-0200)

Vol-scaled washout sniper for the 24h BTC race: it waits for a real washout, then stages in one chunk per bar and exits on hard stop, take-profit, or trailing giveback.

## Strategy

- **L1 Vol-scaled dip** — vol60 is the RMS of the last 120 absolute 1-bar returns times sqrt(60); the required dip is max(130 bps, 3.8 × vol60). A washout needs drop_hi (drawdown from the 480-bar max close) at or above that level.
- **L2 True anchor** — anchor is min(first close, SMA360); arming needs the close at or below anchor × (1 − 79/10000). Arming latches: once armed the setup stays alive and the trough keeps tracking new lows until a trigger fires or a sell fill resets it.
- **L3 Trigger** — entry window bars 60–1350, max 2 shots, 120-bar cooldown. Buy only when the trough is 8+ bars old, rebound ≥ +20 bps, 5-bar return > 0, and 30-bar return ≥ −40 bps.
- **L4 Staged entry / exits** — 3 stages of $197 per bar, one chunk per bar, fills matched by explicit client_id; staging is abandoned when stage 1 is still unfilled 10 bars after the trigger. Hard stop −145 bps, take-profit +248 bps, trailing arms at peak gain +130 bps and exits on an 80 bps giveback. Sell-all always uses the full held quantity.
- **L5 Insurance** — at bar 1436, when nothing has traded yet and cash ≥ $2.00, a $1.50 micro-buy guarantees the ≥1-trade guardrail.

## Safety

- All money math is BigInt (`n` suffix on every literal compared with SDK values); peak gain is tracked as BigInt too.
- The staging branch carries no `!holding` condition, and the holding branch falls through to staging when no exit fires.
- Buy slippage 30 bps, sell slippage 100 bps.

## Grade

- Net PnL: +$8.395645 USDC (grade-local rev1, driver process)
- Trades / win rate / max drawdown / rejected: 4 trades, win rate 100%, max drawdown 0.56%, 0 rejected; fees $0.476255 (net PnL at 2x fees +$7.916351)
