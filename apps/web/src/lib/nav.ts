/** Full-page navigation. A function (not `location.assign` inline) so tests can observe it. */
export function go(url: string): void {
  location.assign(url);
}
