const STEPS = [1, 2, 3, 5];

/** Ganze, gut lesbare Achsenwerte von 0 bis knapp über das Maximum, höchstens fünf. */
export function axisTicks(max: number): number[] {
  let step = 1;
  for (let power = 1; ; power *= 10) {
    const fitting = STEPS.map((base) => base * power).find((candidate) => candidate * 4 >= max);
    if (fitting) {
      step = fitting;
      break;
    }
  }
  const count = Math.max(Math.ceil(max / step), 3);
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}
