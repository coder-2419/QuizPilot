import * as React from 'react';
import { Calculator, X } from 'lucide-react';
import { Button, Input } from '../../components/ui/index.js';

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'op'; value: string }
  | { kind: 'fn'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const s = expr.replace(/\s+/g, '');

  while (i < s.length) {
    const ch = s[i]!;
    if (/\d|\./.test(ch)) {
      let numStr = '';
      while (i < s.length && /[\d.eE]/.test(s[i]!)) {
        if ((s[i] === 'e' || s[i] === 'E') && (s[i + 1] === '+' || s[i + 1] === '-')) {
          numStr += s[i]! + s[i + 1]!;
          i += 2;
        } else {
          numStr += s[i]!;
          i++;
        }
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new Error('Invalid number');
      tokens.push({ kind: 'num', value: val });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < s.length && /[a-zA-Z]/.test(s[i]!)) {
        ident += s[i]!.toLowerCase();
        i++;
      }
      if (ident === 'pi') {
        tokens.push({ kind: 'num', value: Math.PI });
      } else if (ident === 'e') {
        tokens.push({ kind: 'num', value: Math.E });
      } else {
        tokens.push({ kind: 'fn', value: ident });
      }
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i++;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported character '${ch}'`);
  }

  return tokens;
}

/**
 * Safe recursive-descent math expression evaluator (no eval/Function).
 */
function evaluateSafeExpression(expr: string): number {
  const tokens = tokenize(expr);
  if (tokens.length === 0) throw new Error('Empty');
  let pos = 0;

  function peek(): Token | undefined {
    return tokens[pos];
  }

  function consume(): Token {
    return tokens[pos++]!;
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.kind === 'op' && (peek() as { value: string }).value === '+' || (peek()?.kind === 'op' && (peek() as { value: string }).value === '-')) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (
      peek()?.kind === 'op' &&
      ((peek() as { value: string }).value === '*' ||
        (peek() as { value: string }).value === '/')
    ) {
      const op = (consume() as { value: string }).value;
      const right = parsePower();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end');
    if (tok.kind === 'num') {
      consume();
      return tok.value;
    }
    if (tok.kind === 'fn') {
      const fn = (consume() as { value: string }).value;
      if (peek()?.kind !== 'lparen') throw new Error(`Expected '(' after ${fn}`);
      consume();
      const arg = parseExpression();
      if (peek()?.kind !== 'rparen') throw new Error("Expected ')'");
      consume();
      switch (fn) {
        case 'sqrt':
          return Math.sqrt(arg);
        case 'abs':
          return Math.abs(arg);
        case 'sin':
          return Math.sin(arg);
        case 'cos':
          return Math.cos(arg);
        case 'tan':
          return Math.tan(arg);
        case 'log':
          return Math.log10(arg);
        case 'ln':
          return Math.log(arg);
        default:
          throw new Error(`Unknown function ${fn}`);
      }
    }
    if (tok.kind === 'lparen') {
      consume();
      const val = parseExpression();
      if (peek()?.kind !== 'rparen') throw new Error("Expected ')'");
      consume();
      return val;
    }
    throw new Error('Syntax error');
  }

  const result = parseExpression();
  if (pos < tokens.length) throw new Error('Unexpected trailing input');
  if (!Number.isFinite(result)) throw new Error('Result is not finite');
  return Math.round(result * 1e10) / 1e10;
}

export function CalculatorWidget({
  onClose,
}: {
  onClose: () => void;
}): React.ReactElement {
  const [expr, setExpr] = React.useState('');
  const [output, setOutput] = React.useState<string>('');

  function evaluate() {
    try {
      const val = evaluateSafeExpression(expr);
      setOutput(String(val));
    } catch (err) {
      setOutput(err instanceof Error ? err.message : 'Error');
    }
  }

  const buttons = [
    '7', '8', '9', '/',
    '4', '5', '6', '*',
    '1', '2', '3', '-',
    '0', '.', '^', '+',
    '(', ')', 'sqrt(', 'pi',
  ];

  return (
    <div className="fixed bottom-4 right-4 z-40 w-72 rounded-xl border border-slate-300 bg-white p-3.5 shadow-xl space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Calculator className="h-3.5 w-3.5 text-indigo-600" />
          Scientific Calculator
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close calculator"
          className="rounded p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <Input
        aria-label="Calculator expression"
        placeholder="e.g. sqrt(16) + 3^2"
        value={expr}
        onChange={(e) => setExpr(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            evaluate();
          }
        }}
        className="font-mono text-xs"
      />

      {output ? (
        <div className="rounded bg-slate-100 px-2.5 py-1.5 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums">
          = {output}
        </div>
      ) : null}

      <div className="grid grid-cols-4 gap-1.5">
        {buttons.map((b) => (
          <Button
            key={b}
            variant="outline"
            size="sm"
            onClick={() => setExpr((prev) => prev + b)}
            className="font-mono text-xs h-8 px-1"
          >
            {b}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setExpr('');
            setOutput('');
          }}
        >
          Clear
        </Button>
        <Button size="sm" onClick={evaluate}>
          Calculate
        </Button>
      </div>
    </div>
  );
}
