/**
 * Boole's Symbolic Algebra Engine
 * Evaluates Boolean algebraic expressions over {0, 1} variables, computes:
 *  1. Boole's Expansion / Development (Chapter V): f(x, y, ...) = sum of coeff * constituent
 *  2. Canons of Interpretation (Chapter VI): class A (coeff 1), 0B, (0/0)C, (1/0)D
 *  3. Law of Duality check (Chapter III & VI): V(1 - V) = 0
 *  4. Elimination of a variable (Chapter VII): f(1) * f(0) = 0
 */

function gcd(a, b) {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b) { [a, b] = [b, a % b]; }
  return a || 1;
}

function formatRatio(num, den) {
  if (den === 0 && num === 0) return { label: '0/0', latex: '\\frac{0}{0}', kind: 'indefinite' };
  if (den === 0) return { label: num > 0 ? '1/0' : '-1/0', latex: num > 0 ? '\\frac{1}{0}' : '\\frac{-1}{0}', kind: 'impossible' };
  if (num === 0) return { label: '0', latex: '0', kind: 'zero' };
  if (num === den) return { label: '1', latex: '1', kind: 'one' };
  const sign = (num * den < 0) ? -1 : 1;
  const g = gcd(num, den);
  const n = Math.abs(num) / g;
  const d = Math.abs(den) / g;
  if (d === 1) {
    const val = sign * n;
    return { label: String(val), latex: String(val), kind: val === 1 ? 'one' : 'impossible' };
  }
  const s = sign < 0 ? '-' : '';
  return { label: `${s}${n}/${d}`, latex: `${s}\\frac{${n}}{${d}}`, kind: 'impossible' };
}

/**
 * Normalize implicit multiplication like `xy`, `2x`, `x(1-y)`, `(1-x)(1-y)` into explicit `*`.
 * Only allows single-letter lowercase variables [a-z], digits, +, -, *, /, ^, (, ), whitespace.
 */
function preprocessExpression(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Expression is empty.');
  // Replace unicode minus/times
  s = s.replace(/[−–]/g, '-').replace(/[×·]/g, '*').replace(/\{/g, '(').replace(/\}/g, ')');
  // Disallow anything unsafe
  if (/[^a-zA-Z0-9+\-*/^().\s]/.test(s)) {
    throw new Error('Only single-letter variables (x, y, z, w...), digits, +, -, *, /, ^, and parentheses are allowed.');
  }
  // Reject multi-letter identifiers that look like JS keywords? No, split adjacent letters: xy -> x*y!
  // First lowercase variables
  s = s.replace(/\s+/g, '');
  // Insert * between:
  // letter & letter: xy -> x*y (repeat for xyz)
  let prev;
  do {
    prev = s;
    s = s.replace(/([a-zA-Z])([a-zA-Z])/g, '$1*$2');
  } while (s !== prev);
  // digit & letter or (: 2x -> 2*x, 2( -> 2*(
  s = s.replace(/(\d)([a-zA-Z(])/g, '$1*$2');
  // ) & letter or digit or (: )x -> )*x, )( -> )*(
  s = s.replace(/(\))([a-zA-Z0-9(])/g, '$1*$2');
  // letter & (: x( -> x*(
  s = s.replace(/([a-zA-Z])(\()/g, '$1*$2');
  // ^ -> **
  s = s.replace(/\^/g, '**');
  return s;
}

/**
 * Extract sorted unique variable names (up to 4 variables to keep truth table <= 16 rows).
 */
function extractVars(expr) {
  const vars = [...new Set(expr.match(/[a-zA-Z]/g) || [])].sort();
  if (vars.length > 4) {
    throw new Error('Please use at most 4 variables (e.g., x, y, z, w) for Boole development.');
  }
  return vars;
}

/**
 * Evaluate numerator / denominator if expression is a top-level fraction A/B,
 * otherwise evaluate directly. Returns { num, den }.
 */
function splitTopLevelDivision(expr) {
  let depth = 0;
  let divIndex = -1;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0) {
      if (ch === '+' || ch === '-') {
        // Not a single top-level fraction
        return null;
      }
      if (ch === '/') {
        if (divIndex !== -1) return null;
        divIndex = i;
      }
    }
  }
  if (divIndex !== -1) {
    return [expr.slice(0, divIndex), expr.slice(divIndex + 1)];
  }
  return null;
}

function makeEvaluator(jsExpr, vars) {
  // jsExpr has been strictly whitelisted to [a-zA-Z0-9+\-*/().]
  const fn = new Function(...vars, `"use strict"; return (${jsExpr});`);
  return (vals) => fn(...vars.map((v) => vals[v]));
}

function constituentParts(vars, assignment) {
  const plain = vars.map((v) => (assignment[v] ? v : `(1-${v})`)).join('');
  const latex = vars.map((v) => (assignment[v] ? v : `(1-${v})`)).join('');
  return { plain: plain || '1', latex: latex || '1' };
}

export function evaluateBoolean(inputExpr, options = {}) {
  const raw = String(inputExpr || '').trim();
  // Support equations like "x = yz" by converting to "x - (yz)" when mode is 'equation',
  // or solving if formatted as "w = expr"
  let equationNote = null;
  let targetExpr = raw;
  if (raw.includes('=')) {
    const parts = raw.split('=');
    if (parts.length !== 2) throw new Error('Equations must contain exactly one "=" sign.');
    const lhs = parts[0].trim();
    const rhs = parts[1].trim();
    targetExpr = `(${lhs}) - (${rhs})`;
    equationNote = `Rewritten equation "${raw}" into V = ${targetExpr} = 0`;
  }

  const preprocessed = preprocessExpression(targetExpr);
  const vars = extractVars(preprocessed);
  const frac = splitTopLevelDivision(preprocessed);

  let evalNum, evalDen;
  if (frac) {
    evalNum = makeEvaluator(frac[0], vars);
    evalDen = makeEvaluator(frac[1], vars);
  } else {
    evalNum = makeEvaluator(preprocessed, vars);
    evalDen = () => 1;
  }

  const total = 1 << vars.length;
  const rows = [];
  const A = [], B = [], C = [], D = [];

  for (let mask = total - 1; mask >= 0; mask--) {
    const assignment = {};
    for (let i = 0; i < vars.length; i++) {
      assignment[vars[i]] = (mask >> (vars.length - 1 - i)) & 1;
    }
    const num = evalNum(assignment);
    const den = evalDen(assignment);
    if (typeof num !== 'number' || typeof den !== 'number' || Number.isNaN(num) || Number.isNaN(den)) {
      throw new Error('Expression did not evaluate to a valid number.');
    }
    const coeff = formatRatio(num, den);
    const { plain, latex } = constituentParts(vars, assignment);
    rows.push({ assignment, constituent: plain, constituent_latex: latex, coeff: coeff.label, coeff_latex: coeff.latex, kind: coeff.kind });
    if (coeff.kind === 'one') A.push(latex);
    else if (coeff.kind === 'zero') B.push(latex);
    else if (coeff.kind === 'indefinite') C.push(latex);
    else D.push(latex);
  }

  // Build LaTeX development string with clean signs
  const devTerms = rows
    .filter((r) => r.kind !== 'zero')
    .map((r, idx) => {
      if (r.coeff_latex === '1') return (idx > 0 ? '+ ' : '') + r.constituent_latex;
      if (r.coeff_latex === '-1') return (idx > 0 ? '- ' : '-') + r.constituent_latex;
      if (r.coeff_latex.startsWith('-')) return (idx > 0 ? '- ' : '-') + r.coeff_latex.slice(1) + '\\,' + r.constituent_latex;
      return (idx > 0 ? '+ ' : '') + `${r.coeff_latex}\\,${r.constituent_latex}`;
    });
  const development_latex = devTerms.length ? devTerms.join(' ') : '0';

  // Law of Duality check: V(1 - V) = 0 iff every coefficient is 0 or 1
  const satisfies_duality = rows.every((r) => r.kind === 'one' || r.kind === 'zero');

  // Optional elimination of a variable (Chapter VII: f(1)*f(0) = 0)
  let elimination = null;
  if (options.eliminate && vars.includes(options.eliminate)) {
    const elimVar = options.eliminate;
    const remVars = vars.filter((v) => v !== elimVar);
    const remTotal = 1 << remVars.length;
    const forbidden = [];
    for (let mask = remTotal - 1; mask >= 0; mask--) {
      const a1 = { [elimVar]: 1 };
      const a0 = { [elimVar]: 0 };
      for (let i = 0; i < remVars.length; i++) {
        const bit = (mask >> (remVars.length - 1 - i)) & 1;
        a1[remVars[i]] = bit;
        a0[remVars[i]] = bit;
      }
      const v1 = evalNum(a1);
      const v0 = evalNum(a0);
      if (v1 !== 0 && v0 !== 0) {
        forbidden.push(constituentParts(remVars, a1).latex);
      }
    }
    elimination = {
      variable: elimVar,
      result_latex: forbidden.length ? `${forbidden.join(' + ')} = 0` : '0 = 0 \\;(\\text{no residual relation})',
      forbidden_constituents: forbidden,
    };
  }

  return {
    input: raw,
    equation_note: equationNote,
    variables: vars,
    development_latex,
    satisfies_duality,
    canons: {
      whole_class_A: A,
      excluded_B: B,
      indefinite_C: C,
      impossible_D: D,
    },
    truth_table: rows,
    elimination,
  };
}
