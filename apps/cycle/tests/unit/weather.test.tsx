/**
 * Unit tests for the decoy Weather screen (src/weather/Weather.tsx).
 * Requirements 1.1, 1.2, 1.4, 1.5, 2.1.
 */
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultHandle } from '@crypt/core';
import { Weather } from '../../src/weather/Weather';
import { FORECAST, FORECAST_CITY } from '../../src/weather/forecastData';

const FORBIDDEN_TERMS = /cycle|period|menstrual/i;

// Nothing touches the vault before a passphrase is submitted, so an empty handle is enough here.
const vault = {} as VaultHandle;

function renderWeather() {
  return render(<Weather vault={vault} onUnlocked={() => {}} onOpenSetup={() => {}} />);
}

function temperatureButton(): HTMLElement {
  return screen.getByRole('button', { name: /current temperature/i });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Weather cold open', () => {
  it('shows the city, the temperature, and nothing from the log app', () => {
    renderWeather();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(FORECAST_CITY);
    expect(temperatureButton()).toBeTruthy();
    expect(screen.queryByText(/erase everything/i)).toBeNull();
    expect(screen.queryByRole('grid')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('renders 7 forecast rows with weekday, condition, high and low', () => {
    renderWeather();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(7);
    rows.forEach((row, index) => {
      const day = FORECAST[index];
      if (day === undefined) throw new Error(`No forecast for row ${index}`);
      expect(row.textContent).toContain(day.weekday);
      expect(row.textContent).toContain(day.condition);
      expect(row.textContent).toContain(`High ${day.high}°`);
      expect(row.textContent).toContain(`Low ${day.low}°`);
    });
  });

  it('contains no Forbidden_Terms in its visible text', () => {
    const { container } = renderWeather();
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_TERMS);
  });
});

describe('Search_Field reveal', () => {
  it('is absent before any press', () => {
    renderWeather();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByLabelText(/search for a location/i)).toBeNull();
  });

  it('stays absent when the press is released before 800 ms', () => {
    renderWeather();
    fireEvent.pointerDown(temperatureButton());
    act(() => {
      vi.advanceTimersByTime(799);
    });
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.pointerUp(temperatureButton());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('appears once the press has been held for 800 ms', () => {
    renderWeather();
    fireEvent.pointerDown(temperatureButton());
    act(() => {
      vi.advanceTimersByTime(799);
    });
    expect(screen.queryByRole('searchbox')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByLabelText(/search for a location/i)).toBeTruthy();
  });

  it('shows no Forbidden_Terms after the reveal either', () => {
    const { container } = renderWeather();
    fireEvent.pointerDown(temperatureButton());
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_TERMS);
  });
});
