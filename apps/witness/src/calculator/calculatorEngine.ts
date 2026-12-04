// Pure arithmetic for the decoy calculator. No DOM, no storage, no I/O.

export type Operator = '+' | '-' | '×' | '÷'
export type CalculatorKey =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
  | '.' | Operator | '=' | 'C'

export interface CalculatorState {
  /** Text typed so far. This is the buffer the Calculator hands to the passcode gate. */
  expression: string
  /** Last result, or "Error". "0" until the first `=`. */
  result: string
  /** True when the next digit should replace the expression instead of extending it. */
  fresh: boolean
}

export const ERROR_TEXT = 'Error'

export const INITIAL_STATE: CalculatorState = { expression: '0', result: '0', fresh: true }

const OPERATORS = '+-×÷'
const isOperator = (char: string | undefined): char is Operator =>
  char !== undefined && char.length === 1 && OPERATORS.includes(char)
const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char.length === 1 && char >= '0' && char <= '9'

type Token = number | Operator

function tokenize(expression: string): Token[] | null {
  const tokens: Token[] = []
  let index = 0
  while (index < expression.length) {
    const char = expression[index]
    if (isOperator(char)) {
      tokens.push(char)
      index += 1
    } else if (isDigit(char) || char === '.') {
      let end = index
      while (end < expression.length && (isDigit(expression[end]) || expression[end] === '.')) end += 1
      const text = expression.slice(index, end)
      if (text.split('.').length > 2 || text === '.') return null
      tokens.push(Number(text))
      index = end
    } else {
      return null
    }
  }
  return tokens
}

/**
 * Evaluates an expression with normal precedence (× ÷ before + -).
 * A leading `-`, or a `-` right after another operator, is a negative sign.
 * Returns null when the expression has no defined result.
 */
export function evaluate(expression: string): number | null {
  const tokens = tokenize(expression)
  if (tokens === null || tokens.length === 0) return null
  let position = 0

  const parseOperand = (): number | null => {
    let sign = 1
    while (tokens[position] === '-') {
      sign = -sign
      position += 1
    }
    const token = tokens[position]
    if (typeof token !== 'number') return null
    position += 1
    return sign * token
  }

  const parseTerm = (): number | null => {
    let value = parseOperand()
    while (value !== null && (tokens[position] === '×' || tokens[position] === '÷')) {
      const operator = tokens[position]
      position += 1
      const right = parseOperand()
      if (right === null) return null
      if (operator === '÷' && right === 0) return null
      value = operator === '×' ? value * right : value / right
    }
    return value
  }

  let total = parseTerm()
  while (total !== null && (tokens[position] === '+' || tokens[position] === '-')) {
    const operator = tokens[position]
    position += 1
    const right = parseTerm()
    if (right === null) return null
    total = operator === '+' ? total + right : total - right
  }
  if (total === null || position !== tokens.length || !Number.isFinite(total)) return null
  return total
}

/** Rounds away binary floating-point noise (0.1 + 0.2 shows as 0.3) like a handheld calculator. */
export function formatResult(value: number): string {
  if (Object.is(value, -0)) return '0'
  return String(Number(value.toPrecision(12)))
}

/** Evaluates an expression and returns display text: the result, or "Error". */
export function calculate(expression: string): string {
  const value = evaluate(expression)
  return value === null ? ERROR_TEXT : formatResult(value)
}

/** Applies one key press and returns the next state. */
export function pressKey(state: CalculatorState, key: CalculatorKey): CalculatorState {
  if (key === 'C') return INITIAL_STATE

  if (key === '=') {
    if (state.fresh) return state
    return { expression: state.expression, result: calculate(state.expression), fresh: true }
  }

  const afterError = state.result === ERROR_TEXT && state.fresh
  const lastChar = state.expression[state.expression.length - 1]

  if (isOperator(key)) {
    if (afterError) return { expression: `0${key}`, result: '0', fresh: false }
    if (state.fresh && state.result !== '0') {
      // Continue from the previous result.
      return { expression: `${state.result}${key}`, result: state.result, fresh: false }
    }
    if (isOperator(lastChar)) {
      // `-` after × or ÷ is a negative sign. Anything else replaces the operator.
      if (key === '-' && (lastChar === '×' || lastChar === '÷')) {
        return { ...state, expression: state.expression + key, fresh: false }
      }
      const base = state.expression.slice(0, -1)
      if (base.length === 0 || isOperator(base[base.length - 1])) return state
      return { ...state, expression: base + key, fresh: false }
    }
    return { ...state, expression: state.expression + key, fresh: false }
  }

  if (key === '.') {
    if (state.fresh) return { expression: '0.', result: '0', fresh: false }
    const currentNumber = state.expression.split(/[+\-×÷]/).pop() ?? ''
    if (currentNumber.includes('.')) return state
    const prefix = currentNumber === '' ? '0' : ''
    return { ...state, expression: state.expression + prefix + key }
  }

  // Digit. Leading zeros are kept once typing starts so digit-only passcodes stay intact.
  if (state.fresh) return { expression: key, result: '0', fresh: false }
  return { ...state, expression: state.expression + key }
}
