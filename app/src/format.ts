/** Number formatting shared by the readouts and the preset list of the web tool. */

/** x.toFixed(digits), without the minus sign of a value that rounds to zero ("-0.00" reads "0.00"). */
export function fixed(x: number, digits: number): string {
  const text = x.toFixed(digits);
  return /^-0(\.0+)?$/.test(text) ? text.slice(1) : text;
}

/**
 * A length as the readouts show it: whole milliseconds under one second, else seconds with the given
 * number of decimals. Returns [value, unit].
 */
export function lengthParts(seconds: number, secondDecimals = 3): [string, string] {
  return seconds < 1 ? [(seconds * 1000).toFixed(0), "ms"] : [seconds.toFixed(secondDecimals), "s"];
}
