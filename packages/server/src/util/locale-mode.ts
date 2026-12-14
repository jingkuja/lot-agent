/** Whether international UI / locale mode is enabled via `globle`. */
export function isInternationalMode(): boolean {
  const value = Number(process.env.globle);
  return Number.isFinite(value) && value > 0;
}
