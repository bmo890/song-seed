// Month and weekday names, looked up once per locale. Asking Intl for a name per list
// row is the slow path on Android (each call builds a formatter across the JNI bridge);
// twelve months and seven weekdays never change, so they are read once and indexed.

type NameStyle = "long" | "short" | "narrow";

const monthNames = new Map<string, string[]>();
const weekdayNames = new Map<string, string[]>();

export function getMonthName(locale: string, monthIndex: number, style: NameStyle): string {
  const cacheKey = `${locale}|${style}`;
  let names = monthNames.get(cacheKey);
  if (!names) {
    names = Array.from({ length: 12 }, (_, month) =>
      new Date(2024, month, 15).toLocaleDateString(locale, { month: style })
    );
    monthNames.set(cacheKey, names);
  }
  return names[monthIndex] ?? "";
}

const dayMonths = new Map<string, string[]>();

/** A day and its short month the way the language writes them: "Sep 15", "15 בספט׳",
 *  "15. Sept.". Read once per month on the 15th, then only the day changes. */
export function getDayMonth(locale: string, date: Date): string {
  let shapes = dayMonths.get(locale);
  if (!shapes) {
    shapes = Array.from({ length: 12 }, (_, month) =>
      new Date(2024, month, 15).toLocaleDateString(locale, { month: "short", day: "numeric" })
    );
    dayMonths.set(locale, shapes);
  }
  return (shapes[date.getMonth()] ?? "").replace("15", String(date.getDate()));
}

/** `dayIndex` is Date#getDay(): 0 = Sunday. */
export function getWeekdayName(locale: string, dayIndex: number, style: NameStyle): string {
  const cacheKey = `${locale}|${style}`;
  let names = weekdayNames.get(cacheKey);
  if (!names) {
    // 2024-09-01 is a Sunday.
    names = Array.from({ length: 7 }, (_, day) =>
      new Date(2024, 8, 1 + day).toLocaleDateString(locale, { weekday: style })
    );
    weekdayNames.set(cacheKey, names);
  }
  return names[dayIndex] ?? "";
}
