// A clean file for the CRAP script test: lizard reads it whole, and the test of the small repository runs every line.
export function clamp(value: number, low: number, high: number): number {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

console.log(clamp(5, 0, 3), clamp(-1, 0, 3), clamp(1, 0, 3));
