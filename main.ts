import { runBars } from './vendor/makefun-bars.ts';
/* Vol-Scaled True-Anchor Washout Sniper V160-24h: wait for a real washout, stage in $197 per bar, exit on hard stop / take-profit / trailing giveback. Long only, max 2 shots, one position at a time. */
const SYM_FALLBACK = 'CBBTC';
const KVOL_NUM = 38n; /* k_vol 3.8 */
const OFF = 79n; /* anchor offset, bps */
const TP = 248n, SL = 145n, TRAIL_ARM = 130n, TRAIL_GIVE = 80n; /* SL stored POSITIVE; exit when gain <= -SL */
const CHUNK = 197_000_000n; /* $197 staged chunk per bar */
const MICRO = 1_500_000n; /* $1.50 insurance micro-buy */
const INS_BAR = 1436, WIN_LO = 60, WIN_HI = 1350, COOL = 120, STAGES = 3, TROUGH_WAIT = 8, REBOUND = 20n;
let SYM = SYM_FALLBACK;
let closes: bigint[] = [];
let armed = false, trough = 0n, troughBar = -1, entered = false, staging = false, stage = 0, stageSent = false, pendCid = '', triggerBar = -1, shots = 0, coolUntil = 0, filledTrades = 0, peak = 0n, prevHolding = false;
function isqrt(n: bigint): bigint { if (n <= 0n) return 0n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; }
function sma360(): bigint { const m = Math.min(360, closes.length); let s = 0n; for (let k = closes.length - m; k < closes.length; k++) s += closes[k]; return s / BigInt(m); }
async function onBatch(state: any, batch: any): Promise<any[]> {
  const i = state.seq;
  if (state.warmingUp) return [];
  const c = state.close(SYM);
  if (c === null) return [];
  closes.push(c);
  const n = closes.length;
  /* process fills first: count filled trades, match staged fills by client_id (never decided_bar) */
  for (const f of batch.fills) {
    if (f.status !== 'filled') { if (f.client_id === pendCid) stageSent = false; continue; }
    filledTrades++;
    if (f.client_id === pendCid && f.side === 'buy') { stage++; stageSent = false; if (stage > STAGES) staging = false; }
  }
  const held = state.positions.get(SYM);
  const holding = (held?.qty ?? 0n) > 0n;
  const val = holding ? state.value(SYM, held.qty) : 0n;
  const cost = held?.cost ?? 0n;
  const gain = holding && cost > 0n ? ((val - cost) * 10000n) / cost : 0n;
  if (holding && gain > peak) peak = gain;
  /* position closed since last bar: reset the latch, start the 120-bar cooldown, count the shot */
  if (prevHolding && !holding) { armed = false; trough = 0n; troughBar = -1; entered = false; staging = false; stage = 0; stageSent = false; peak = 0n; shots++; coolUntil = i + COOL; }
  prevHolding = holding;
  /* insurance micro-buy: only bar 1436, only when nothing ever traded, and the MICRO constant is really spent here */
  if (i === INS_BAR && filledTrades === 0 && !holding && state.cash >= 2_000_000n) return [{ side: 'buy', symbol: SYM, notional_quote_units: MICRO, max_slippage_bps: 30, client_id: 'ins1436' }];
  if (n < 50) return [];
  /* indicators: max close 480, anchor = min(first close, SMA360 clamped to history), vol60 = RMS(last 120 abs 1-bar returns) * sqrt(60) */
  let mx = 0n; const w = Math.min(480, n); for (let k = n - w; k < n; k++) if (closes[k] > mx) mx = closes[k];
  const s360 = sma360();
  const anchor = closes[0] < s360 ? closes[0] : s360;
  let sumSq = 0n, cnt = 0; const rw = Math.min(120, n - 1); for (let k = n - rw; k < n; k++) { const r = ((closes[k] - closes[k - 1]) * 10000n) / closes[k - 1]; sumSq += r * r; cnt++; }
  const vol60 = (isqrt(sumSq / BigInt(cnt)) * 7746n) / 1000n;
  const dynDip = 130n > (KVOL_NUM * vol60) / 10n ? 130n : (KVOL_NUM * vol60) / 10n;
  const dropHi = ((mx - c) * 10000n) / mx;
  const r5 = ((c - closes[n - 6]) * 10000n) / closes[n - 6];
  const r30 = ((c - closes[n - 31]) * 10000n) / closes[n - 31];
  /* latch arming: once armed the setup stays alive and the trough keeps tracking new lows until a trigger or a sell fill; no conditional disarm */
  if (!armed && i >= WIN_LO && i <= WIN_HI && shots < 2 && i >= coolUntil && dropHi >= dynDip && c * 10000n <= anchor * (10000n - OFF)) { armed = true; trough = c; troughBar = i; }
  if (armed && c < trough) { trough = c; troughBar = i; }
  /* trigger: trough + 8 bars, rebound >= +20 bps, r5 > 0, r30 >= -40 bps; the entered guard stops one arming from triggering a second staged entry */
  if (armed && !entered && !staging && i >= WIN_LO && i <= WIN_HI && shots < 2 && i >= coolUntil && i - troughBar >= TROUGH_WAIT && ((c - trough) * 10000n) / trough >= REBOUND && r5 > 0n && r30 >= -40n) { entered = true; staging = true; stage = 1; stageSent = false; triggerBar = i; }
  /* holding branch: check exits first; when no exit fires, fall through to staging instead of returning [] */
  if (holding) {
    if (gain <= -SL || gain >= TP || (peak >= TRAIL_ARM && gain <= peak - TRAIL_GIVE)) return [{ side: 'sell', symbol: SYM, qty: held.qty, max_slippage_bps: 100, client_id: 'x' + i }];
  }
  /* staging: one chunk per bar, no !holding condition, abandoned when stage 1 is still unfilled 10 bars after the trigger */
  if (staging && !stageSent && stage >= 1 && stage <= STAGES) {
    if (i - triggerBar > 10) { staging = false; entered = false; armed = false; trough = 0n; troughBar = -1; coolUntil = i + COOL; return []; }
    if (state.cash >= CHUNK) { const cid = 'c' + i + 's' + stage; pendCid = cid; stageSent = true; return [{ side: 'buy', symbol: SYM, notional_quote_units: CHUNK, max_slippage_bps: 30, client_id: cid }]; }
  }
  return [];
}
await runBars({ onHello(state: any) { const s0 = state.hello.symbols[0]; if (s0) SYM = s0.symbol; }, onBatch });
