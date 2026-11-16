// lizard 1.24.1 loses its place at a template literal nested in another: it does not list nestedAfter.
export function nestedLabel(name: string, note?: string): string {
  return `${name}${note ?? ` (${name})`}`;
}

export function nestedAfter(count: number): number {
  return count > 0 ? count : 0;
}
