/** Text typed in a terminal ends at its first line break: briefs, messages and names go on one line. */
export const oneLine = (value: string) => value.replace(/\s*[\r\n\v\f\u0085\u2028\u2029]+\s*/g, " ").trim();
