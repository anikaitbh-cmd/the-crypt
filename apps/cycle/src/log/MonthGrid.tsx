import { useState } from 'react';
import { adjacentMonth, buildMonthGrid } from './monthGridModel';
import type { DateKey, DayRecord, FlowLevel } from './dayRecordTypes';
import './monthGrid.css';

export interface MonthGridProps {
  /** Stored day records. A marker shows on a date if and only if a record has that dateKey. */
  records: readonly DayRecord[];
  /** Local "today". Cells after it are disabled. The grid opens on this date's month. */
  today: Date;
  /** The date shown in the day form. Its cell is marked as selected. */
  selected?: DateKey;
  /** Called with the date key of an enabled cell the user selects. */
  onSelectDate: (dateKey: DateKey) => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const FLOW_LABELS: Record<FlowLevel, string> = {
  none: 'No flow',
  light: 'Light flow',
  medium: 'Medium flow',
  heavy: 'Heavy flow',
};

/** Icon shapes differ per level so the level is not carried by color alone. */
const FLOW_ICONS: Record<FlowLevel, string> = {
  none: '○',
  light: '◔',
  medium: '◑',
  heavy: '●',
};

/** Symptom names as a comma-separated list; empty string when there are none. */
function symptomText(record: DayRecord): string {
  return (record.symptoms ?? []).join(', ');
}

/** Short marker text shown in the cell: flow, mood and any symptoms. */
function markerText(record: DayRecord): string {
  const symptoms = symptomText(record);
  const base = `${FLOW_LABELS[record.flowLevel]}, mood ${record.moodRating}`;
  return symptoms === '' ? base : `${base}, ${symptoms}`;
}

export function MonthGrid({ records, today, selected, onSelectDate }: MonthGridProps) {
  const [shown, setShown] = useState({
    year: today.getFullYear(),
    month: today.getMonth() + 1,
  });

  const cells = buildMonthGrid(shown.year, shown.month, today);
  const recordByDate = new Map<DateKey, DayRecord>();
  for (const record of records) {
    if (!recordByDate.has(record.dateKey)) recordByDate.set(record.dateKey, record);
  }

  const monthName = MONTH_NAMES[shown.month - 1];
  const heading = `${monthName} ${shown.year}`;
  const firstColumn = cells[0]?.weekdayColumn ?? 0;

  return (
    <section className="month-grid" aria-labelledby="month-grid-heading">
      <div className="month-grid-nav">
        <button
          type="button"
          className="month-grid-nav-button"
          onClick={() => setShown(adjacentMonth(shown.year, shown.month, -1))}
        >
          Previous month
        </button>
        <h2 id="month-grid-heading" className="month-grid-heading" aria-live="polite">
          {heading}
        </h2>
        <button
          type="button"
          className="month-grid-nav-button"
          onClick={() => setShown(adjacentMonth(shown.year, shown.month, 1))}
        >
          Next month
        </button>
      </div>

      <div className="month-grid-weekdays" aria-hidden="true">
        {WEEKDAY_NAMES.map((name) => (
          <span key={name} className="month-grid-weekday">
            {name}
          </span>
        ))}
      </div>

      <ul className="month-grid-cells">
        {cells.map((cell, index) => {
          const day = cell.date.getDate();
          const record = recordByDate.get(cell.dateKey);
          const dateLabel = `${WEEKDAY_NAMES[cell.weekdayColumn]} ${monthName} ${day}, ${shown.year}`;
          const style = index === 0 ? { gridColumnStart: firstColumn + 1 } : undefined;
          return (
            <li key={cell.dateKey} className="month-grid-item" style={style}>
              <button
                type="button"
                className="month-grid-cell"
                data-date-key={cell.dateKey}
                disabled={cell.disabled}
                aria-pressed={selected === cell.dateKey}
                // Each name starts with the cell's visible text so it contains the label (WCAG 2.5.3).
                aria-label={
                  cell.disabled
                    ? `${day} Unavailable, ${dateLabel}`
                    : record === undefined
                      ? `${dateLabel}, no entry`
                      : `${day} ${markerText(record)}, ${dateLabel}`
                }
                onClick={() => onSelectDate(cell.dateKey)}
              >
                <span className="month-grid-day" aria-hidden="true">
                  {day}
                </span>{' '}
                {selected === cell.dateKey && (
                  <span className="month-grid-selected-mark" aria-hidden="true">
                    ✓
                  </span>
                )}
                {cell.disabled && (
                  <span className="month-grid-unavailable" aria-hidden="true">
                    Unavailable
                  </span>
                )}
                {record !== undefined && (
                  <span className="day-marker" data-testid="day-marker">
                    <span className="day-marker-icon" aria-hidden="true">
                      {FLOW_ICONS[record.flowLevel]}
                    </span>
                    <span className="day-marker-text">{markerText(record)}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
