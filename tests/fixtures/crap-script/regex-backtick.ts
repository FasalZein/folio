// lizard 1.24.1 loses its place at a backtick in a regular expression: it does not list regexAfter.
export function fenceOf(line: string): string | undefined {
  return /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
}

export function regexAfter(count: number): number {
  return count > 0 ? count : 0;
}
