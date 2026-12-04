import { useEffect, useMemo, useState } from 'react';
import type { VaultHandle } from '@crypt/core';
import { CURRENT_TEMPERATURE, FORECAST, FORECAST_CITY } from './forecastData';
import { createHoldTimer, createRevealHandlers } from './revealGesture';
import { SearchField } from './SearchField';
import './weather.css';

export interface WeatherProps {
  vault: VaultHandle;
  /** Called after the vault unlocked (Disguise's requestUnlockedMode). */
  onUnlocked: () => void;
  /** Opens the Setup_Screen. */
  onOpenSetup: () => void;
}

/**
 * Decoy weather screen: current temperature, a 7-day forecast, and a search
 * field that only exists after a long press on the temperature.
 */
export function Weather({ vault, onUnlocked, onOpenSetup }: WeatherProps) {
  const [revealed, setRevealed] = useState(false);
  const timer = useMemo(() => createHoldTimer({ onReveal: () => setRevealed(true) }), []);
  const handlers = useMemo(() => createRevealHandlers(timer), [timer]);

  useEffect(() => () => timer.cancel(), [timer]);

  return (
    <main className="wx-weather">
      <h1 className="wx-city">{FORECAST_CITY}</h1>
      <button
        type="button"
        className="wx-temperature"
        aria-label={`Current temperature ${CURRENT_TEMPERATURE}°C`}
        onPointerDown={handlers.onPointerDown}
        onPointerUp={handlers.onPointerUp}
        onPointerLeave={handlers.onPointerLeave}
        onPointerCancel={handlers.onPointerCancel}
        onKeyDown={handlers.onKeyDown}
        onKeyUp={handlers.onKeyUp}
        onBlur={handlers.onBlur}
        onContextMenu={(event) => event.preventDefault()}
      >
        {CURRENT_TEMPERATURE}°C
      </button>
      {revealed ? (
        <SearchField vault={vault} onUnlocked={onUnlocked} onOpenSetup={onOpenSetup} />
      ) : null}
      <section aria-labelledby="wx-forecast-heading">
        <h2 id="wx-forecast-heading" className="wx-forecast-heading">
          7-day forecast
        </h2>
        <ul className="wx-forecast">
          {FORECAST.map((day) => (
            <li key={day.weekday} className="wx-row">
              <span className="wx-weekday">{day.weekday}</span>
              <span className="wx-condition">{day.condition}</span>
              <span className="wx-temps">
                <span>High {day.high}°</span> <span>Low {day.low}°</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
