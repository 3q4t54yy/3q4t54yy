// Safe recursive-descent arithmetic evaluator — zero eval() / Function().

const FUNCTIONS: Record<string, (arg: number) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  tan: (x) => Math.tan((x * Math.PI) / 180),
  ln: Math.log,
  log: Math.log10,
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' };

function normalizeExpression(raw: string): string {
  return raw
    .replace(/,/g, '.')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/умножить\s+на/gi, '*')
    .replace(/разделить\s+на/gi, '/')
    .replace(/поделить\s+на/gi, '/')
    .replace(/плюс/gi, '+')
    .replace(/минус/gi, '-')
    .replace(/в\s+степени/gi, '^')
    .replace(/\s+/g, '');
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];

    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dotSeen = false;
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') {
          if (dotSeen) {
            throw new Error('Некорректный формат числа.');
          }
          dotSeen = true;
        }
        numStr += expr[i];
        i++;
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) {
        throw new Error('Некорректное число.');
      }
      tokens.push({ type: 'number', value });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z]/.test(expr[i])) {
        ident += expr[i].toLowerCase();
        i++;
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }

    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }

    throw new Error(`Неподдерживаемый символ в выражении: "${ch}"`);
  }

  return tokens;
}

export function safeCalculate(rawExpression: string): {
  expression: string;
  result: number;
  formatted: string;
} {
  const normalized = normalizeExpression(rawExpression.slice(0, 200));
  if (!normalized) {
    throw new Error('Пустое математическое выражение.');
  }

  const tokens = tokenize(normalized);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[*/%]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('Деление на ноль невозможно.');
      }
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '^') {
      consume();
      const exponent = parsePower();
      base = Math.pow(base, exponent);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op') {
      const op = (peek() as { type: 'op'; value: string }).value;
      if (op === '+') {
        consume();
        return parseUnary();
      }
      if (op === '-') {
        consume();
        return -parseUnary();
      }
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const token = peek();
    if (!token) {
      throw new Error('Незавершённое выражение.');
    }

    if (token.type === 'number') {
      consume();
      return token.value;
    }

    if (token.type === 'ident') {
      consume();
      if (token.value in CONSTANTS) {
        return CONSTANTS[token.value];
      }
      if (token.value in FUNCTIONS) {
        const next = consume();
        if (!next || next.type !== 'paren' || next.value !== '(') {
          throw new Error(`Ожидалась скобка после функции ${token.value}.`);
        }
        const arg = parseExpression();
        const close = consume();
        if (!close || close.type !== 'paren' || close.value !== ')') {
          throw new Error(`Не закрыта скобка функции ${token.value}.`);
        }
        return FUNCTIONS[token.value](arg);
      }
      throw new Error(`Неизвестная функция или константа: ${token.value}.`);
    }

    if (token.type === 'paren' && token.value === '(') {
      consume();
      const val = parseExpression();
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') {
        throw new Error('Не закрыта скобка.');
      }
      return val;
    }

    throw new Error('Некорректный синтаксис выражения.');
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new Error('Лишние символы в конце выражения.');
  }
  if (!Number.isFinite(result)) {
    throw new Error('Результат вышел за допустимые числовые пределы.');
  }

  const rounded = Math.abs(result) < 1e-12 ? 0 : Number(result.toPrecision(12));
  const formatted = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 }).format(rounded);

  return { expression: normalized, result: rounded, formatted };
}
