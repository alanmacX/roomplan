// Zero-eval safe recursive-descent math expression evaluator shared by backend energy metering & frontend curve preview.

type TokKind = 'num' | 'id' | 'op' | 'lp' | 'rp' | 'comma' | 'q' | 'colon' | 'eof';
interface Tok {
  k: TokKind;
  v: string;
}

const MAX_TOKENS = 128;
const MAX_DEPTH = 24;

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    if (out.length >= MAX_TOKENS) return null;
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < n && /\d/.test(src[i + 1]))) {
      let j = i;
      let dots = 0;
      while (j < n && (/\d/.test(src[j]) || src[j] === '.')) {
        if (src[j] === '.') dots++;
        j++;
      }
      if (dots > 1) return null;
      out.push({ k: 'num', v: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < n && /[a-zA-Z0-9_]/.test(src[j])) j++;
      out.push({ k: 'id', v: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
      out.push({ k: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>!'.includes(ch)) {
      out.push({ k: 'op', v: ch });
      i++;
      continue;
    }
    if (ch === '(') { out.push({ k: 'lp', v: ch }); i++; continue; }
    if (ch === ')') { out.push({ k: 'rp', v: ch }); i++; continue; }
    if (ch === ',') { out.push({ k: 'comma', v: ch }); i++; continue; }
    if (ch === '?') { out.push({ k: 'q', v: ch }); i++; continue; }
    if (ch === ':') { out.push({ k: 'colon', v: ch }); i++; continue; }
    return null;
  }
  out.push({ k: 'eof', v: '' });
  return out;
}

const FUNCS: Record<string, (args: number[]) => number> = {
  min: (a) => (a.length ? Math.min(...a) : NaN),
  max: (a) => (a.length ? Math.max(...a) : NaN),
  abs: (a) => (a.length === 1 ? Math.abs(a[0]) : NaN),
  clamp: (a) => (a.length === 3 ? Math.min(a[2], Math.max(a[1], a[0])) : NaN),
  pow: (a) => (a.length === 2 ? Math.pow(a[0], a[1]) : NaN),
  sqrt: (a) => (a.length === 1 ? Math.sqrt(Math.max(0, a[0])) : NaN),
  sin: (a) => (a.length === 1 ? Math.sin(a[0]) : NaN),
  cos: (a) => (a.length === 1 ? Math.cos(a[0]) : NaN),
  round: (a) => (a.length === 1 ? Math.round(a[0]) : NaN),
  floor: (a) => (a.length === 1 ? Math.floor(a[0]) : NaN),
  ceil: (a) => (a.length === 1 ? Math.ceil(a[0]) : NaN),
};

export function evalEnergyFormula(expr: string, vars: Record<string, number>): number {
  const s = String(expr ?? '').trim();
  if (!s || s.length > 240) return NaN;
  const toks = tokenize(s);
  if (!toks) return NaN;
  let pos = 0;
  let depth = 0;
  const peek = () => toks[pos];
  const take = () => toks[pos++];

  function parseTernary(): number {
    if (++depth > MAX_DEPTH) return NaN;
    try {
      const cond = parseOr();
      if (peek().k === 'q') {
        take();
        const tVal = parseTernary();
        if (peek().k !== 'colon') return NaN;
        take();
        const fVal = parseTernary();
        return cond ? tVal : fVal;
      }
      return cond;
    } finally {
      depth--;
    }
  }
  function parseOr(): number {
    let v = parseAnd();
    while (peek().k === 'op' && peek().v === '||') {
      take();
      const r = parseAnd();
      v = v || r ? 1 : 0;
    }
    return v;
  }
  function parseAnd(): number {
    let v = parseCmp();
    while (peek().k === 'op' && peek().v === '&&') {
      take();
      const r = parseCmp();
      v = v && r ? 1 : 0;
    }
    return v;
  }
  function parseCmp(): number {
    let v = parseAdd();
    while (peek().k === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(peek().v)) {
      const op = take().v;
      const r = parseAdd();
      if (op === '<') v = v < r ? 1 : 0;
      else if (op === '<=') v = v <= r ? 1 : 0;
      else if (op === '>') v = v > r ? 1 : 0;
      else if (op === '>=') v = v >= r ? 1 : 0;
      else if (op === '==') v = v === r ? 1 : 0;
      else v = v !== r ? 1 : 0;
    }
    return v;
  }
  function parseAdd(): number {
    let v = parseMul();
    while (peek().k === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = take().v;
      const r = parseMul();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseMul(): number {
    let v = parseUnary();
    while (peek().k === 'op' && ['*', '/', '%'].includes(peek().v)) {
      const op = take().v;
      const r = parseUnary();
      if (op === '*') v = v * r;
      else if (op === '/') v = r === 0 ? 0 : v / r;
      else v = r === 0 ? 0 : v % r;
    }
    return v;
  }
  function parseUnary(): number {
    if (++depth > MAX_DEPTH) return NaN;
    try {
      if (peek().k === 'op' && peek().v === '-') { take(); return -parseUnary(); }
      if (peek().k === 'op' && peek().v === '+') { take(); return parseUnary(); }
      if (peek().k === 'op' && peek().v === '!') { take(); return parseUnary() ? 0 : 1; }
      return parsePrimary();
    } finally {
      depth--;
    }
  }
  function parsePrimary(): number {
    const tk = peek();
    if (tk.k === 'num') {
      take();
      return Number(tk.v);
    }
    if (tk.k === 'lp') {
      take();
      const v = parseTernary();
      if (peek().k !== 'rp') return NaN;
      take();
      return v;
    }
    if (tk.k === 'id') {
      take();
      if (peek().k === 'lp') {
        const fn = Object.hasOwn(FUNCS, tk.v) ? FUNCS[tk.v] : null;
        if (!fn) return NaN;
        take();
        const args: number[] = [];
        if (peek().k !== 'rp') {
          args.push(parseTernary());
          while (peek().k === 'comma') {
            take();
            args.push(parseTernary());
          }
        }
        if (peek().k !== 'rp') return NaN;
        take();
        return fn(args);
      }
      if (Object.hasOwn(vars, tk.v)) {
        const val = Number(vars[tk.v]);
        return Number.isFinite(val) ? val : 0;
      }
      return NaN;
    }
    return NaN;
  }

  const res = parseTernary();
  if (peek().k !== 'eof' || !Number.isFinite(res)) return NaN;
  return res;
}

export function validateEnergyFormula(
  expr: string,
  extraVars: string[] = [],
): { ok: boolean; error?: string; sample?: number } {
  const s = String(expr ?? '').trim();
  if (!s) return { ok: false, error: '请输入公式' };
  const sampleVars: Record<string, number> = {
    rated: 1000,
    idle: 2,
    val: 50,
    indoor: 24,
    outdoor: 20,
    eco: 0,
    t: 60,
  };
  for (const k of extraVars) {
    if (!Object.hasOwn(sampleVars, k)) sampleVars[k] = 1;
  }
  const v = evalEnergyFormula(s, sampleVars);
  if (!Number.isFinite(v)) {
    return {
      ok: false,
      error: '公式无效',
    };
  }
  return { ok: true, sample: v };
}

export function computeEnergyWatts(
  profile: Record<string, any> | null | undefined,
  opts: {
    rated: number;
    idle: number;
    val?: number;
    valMin?: number;
    valMax?: number;
    indoor?: number;
    outdoor?: number;
    eco?: boolean;
    tSec?: number;
    extraVars?: Record<string, number>;
  },
): number {
  const rated = Math.max(0, Number(profile?.rated_w ?? opts.rated ?? 10));
  const idle = Math.max(0, Number(profile?.idle_w ?? opts.idle ?? 0.3));
  const mode = String(profile?.curve_mode ?? 'constant');
  const val = Number(opts.val ?? 50);
  const vMin = Number(opts.valMin ?? 0);
  const vMax = Number(opts.valMax ?? 100);
  const eco = Boolean(opts.eco);
  const indoor = Number(opts.indoor ?? 24);
  const outdoor = Number(opts.outdoor ?? 20);
  const tSec = Number(opts.tSec ?? 0);

  let watts = rated;
  if (mode === 'linear') {
    const ratio = vMax > vMin ? Math.min(1, Math.max(0.1, (val - vMin) / (vMax - vMin))) : 1;
    watts = idle + (rated - idle) * ratio;
  } else if (mode === 'delta_temp') {
    const load = 0.2 + Math.min(0.8, Math.abs(indoor - val) / 8);
    watts = idle + (rated - idle) * load;
  } else if (mode === 'duty_cycle') {
    const period = Math.max(10, Number(profile?.duty_period_s ?? 120));
    const duty = Math.min(1, Math.max(0.05, Number(profile?.duty_ratio ?? 0.5)));
    watts = (tSec % period) < period * duty ? rated : idle;
  } else if (mode === 'formula' && profile?.formula) {
    const vars: Record<string, number> = {
      rated,
      idle,
      val,
      indoor,
      outdoor,
      eco: eco ? 1 : 0,
      t: tSec,
      ...(opts.extraVars ?? {}),
    };
    const r = evalEnergyFormula(String(profile.formula), vars);
    watts = Number.isFinite(r) ? Math.min(rated * 3 + 50, Math.max(0, r)) : rated;
  }

  const lpm = profile?.low_power_mode;
  const formulaMentionsEco = mode === 'formula' && /\beco\b/.test(String(profile?.formula ?? ''));
  if (lpm?.enabled && eco && !formulaMentionsEco) {
    const factor = Math.min(0.95, Math.max(0.05, Number(lpm.factor ?? 0.5)));
    watts = idle + Math.max(0, watts - idle) * factor;
  }
  return Math.max(0, watts);
}
