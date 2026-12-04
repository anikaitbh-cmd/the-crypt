import { useRef, useState } from 'react'
import type { VaultHandle } from '@crypt/core'
import { INITIAL_STATE, pressKey } from './calculatorEngine'
import type { CalculatorKey, CalculatorState } from './calculatorEngine'
import { classifyEqualsPress } from './PasscodeGate'

export interface CalculatorProps {
  vault: VaultHandle
  /** Called after vault.unlock succeeded from an `=` press. */
  onUnlocked: () => void
  /** False until first-run setup has created the vault. No unlock is attempted while false. */
  setupComplete: boolean
  /** Boot shell: all keys disabled. */
  disabled?: boolean
}

interface KeySpec {
  key: CalculatorKey
  label: string
  name: string
  kind?: 'operator' | 'equals' | 'clear' | 'zero'
}

const KEYS: KeySpec[] = [
  { key: 'C', label: 'C', name: 'Clear', kind: 'clear' },
  { key: '÷', label: '÷', name: 'Divide', kind: 'operator' },
  { key: '×', label: '×', name: 'Multiply', kind: 'operator' },
  { key: '-', label: '−', name: 'Subtract', kind: 'operator' },
  { key: '7', label: '7', name: '7' },
  { key: '8', label: '8', name: '8' },
  { key: '9', label: '9', name: '9' },
  { key: '+', label: '+', name: 'Add', kind: 'operator' },
  { key: '4', label: '4', name: '4' },
  { key: '5', label: '5', name: '5' },
  { key: '6', label: '6', name: '6' },
  { key: '=', label: '=', name: 'Equals', kind: 'equals' },
  { key: '1', label: '1', name: '1' },
  { key: '2', label: '2', name: '2' },
  { key: '3', label: '3', name: '3' },
  { key: '0', label: '0', name: '0', kind: 'zero' },
  { key: '.', label: '.', name: 'Decimal point' },
]

export function Calculator({ vault, onUnlocked, setupComplete, disabled = false }: CalculatorProps) {
  const [state, setState] = useState<CalculatorState>(INITIAL_STATE)
  const busy = useRef(false)

  const press = async (key: CalculatorKey) => {
    if (disabled || busy.current) return
    if (key !== '=') {
      setState((current) => pressKey(current, key))
      return
    }
    if (state.fresh) return
    const intent = classifyEqualsPress(state.expression)
    if (intent.kind === 'attemptUnlock' && setupComplete) {
      busy.current = true
      try {
        await vault.unlock(intent.passcode)
        setState(INITIAL_STATE)
        onUnlocked()
        return
      } catch {
        // Any failure looks like an ordinary calculation.
      } finally {
        busy.current = false
      }
    }
    setState((current) => pressKey(current, '='))
  }

  const shown = state.fresh ? state.result : state.expression

  return (
    <div className="calc">
      <output className="calc-display" aria-label="Display" aria-live="polite">
        {shown}
      </output>
      <div className="calc-keys">
        {KEYS.map(({ key, label, name, kind }) => (
          <button
            key={key}
            type="button"
            className={`calc-key${kind ? ` calc-key-${kind}` : ''}`}
            aria-label={name}
            disabled={disabled}
            onClick={() => void press(key)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
