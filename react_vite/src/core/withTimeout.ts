/**
 * Rejects if [work] has not settled within [ms]. A request on a dead link can
 * hang for minutes. A plain race rather than AbortController, which the oldest
 * TV WebViews this app runs on (Chrome 61) do not have.
 */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    const done = () => clearTimeout(timer);
    work.then(resolve, reject).then(done, done);
  });
}
