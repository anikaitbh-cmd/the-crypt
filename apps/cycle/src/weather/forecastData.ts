export interface DailyForecast {
  weekday: string;
  condition: string;
  /** Degrees Celsius. */
  high: number;
  /** Degrees Celsius. */
  low: number;
}

/** The one fixed city shown by the decoy. */
export const FORECAST_CITY = 'Portland';

/** Current temperature in degrees Celsius. */
export const CURRENT_TEMPERATURE = 17;

/** Static, bundled 7-day forecast. Nothing here is fetched. */
export const FORECAST: readonly DailyForecast[] = [
  { weekday: 'Monday', condition: 'Partly cloudy', high: 19, low: 11 },
  { weekday: 'Tuesday', condition: 'Light rain', high: 16, low: 10 },
  { weekday: 'Wednesday', condition: 'Overcast', high: 15, low: 9 },
  { weekday: 'Thursday', condition: 'Sunny', high: 21, low: 10 },
  { weekday: 'Friday', condition: 'Sunny', high: 23, low: 12 },
  { weekday: 'Saturday', condition: 'Showers', high: 18, low: 11 },
  { weekday: 'Sunday', condition: 'Mostly sunny', high: 20, low: 10 },
];

/** Current conditions shown under the temperature. */
export const CURRENT_CONDITION = 'Partly cloudy';

export interface HourlyForecast {
  label: string;
  condition: string;
  /** Degrees Celsius. */
  temperature: number;
}

/** Static, bundled hourly strip for the rest of today. */
export const HOURLY: readonly HourlyForecast[] = [
  { label: 'Now', condition: 'Partly cloudy', temperature: 17 },
  { label: '1 PM', condition: 'Partly cloudy', temperature: 18 },
  { label: '2 PM', condition: 'Mostly sunny', temperature: 19 },
  { label: '3 PM', condition: 'Mostly sunny', temperature: 19 },
  { label: '4 PM', condition: 'Partly cloudy', temperature: 18 },
  { label: '5 PM', condition: 'Overcast', temperature: 16 },
];
