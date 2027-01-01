/**
 * Making a formatter takes far longer than using it, and one page shows
 * hundreds of times. The few kinds in use are kept.
 */
const formats = new Map<string, Intl.DateTimeFormat>();

/** Without a locale it is the browser's. */
export function dateFormat(
  options: Intl.DateTimeFormatOptions,
  locale?: string,
): Intl.DateTimeFormat {
  // The computer can move to another zone while the console is open.
  const key = `${new Date().getTimezoneOffset()} ${locale ?? ""} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    formats.set(key, format);
  }
  return format;
}
