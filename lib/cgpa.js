// Schools differ, so the class cut-offs are only starting values the student can change.
export const SCALES = {
  5: { grades: { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 }, cutoffs: [4.5, 3.5, 2.4, 1.5, 1] },
  4: { grades: { A: 4, B: 3, C: 2, D: 1, F: 0 }, cutoffs: [3.5, 3, 2, 1.5, 1] },
};
export const CLASSES = ["First Class", "Second Class Upper", "Second Class Lower", "Third Class", "Pass"];

// Units and quality points for the courses that have both a unit and a valid grade.
export function totals(courses, scale) {
  let units = 0, points = 0;
  for (const c of courses) {
    const u = Number(c.units), g = SCALES[scale].grades[c.grade];
    if (u > 0 && g !== undefined) { units += u; points += u * g; }
  }
  return { units, points };
}

export function overall({ scale, semesters, priorCgpa, priorUnits }) {
  const all = totals(semesters.flatMap((s) => s.courses), scale);
  const u = Number(priorUnits), g = Number(priorCgpa);
  if (u > 0 && g >= 0 && g <= Number(scale)) { all.units += u; all.points += u * g; }
  return { ...all, cgpa: all.units ? all.points / all.units : null };
}

export const classOf = (cgpa, cutoffs) => CLASSES[cutoffs.findIndex((c) => cgpa >= Number(c) - 1e-9)] || "Below Pass";

// The average needed over the remaining units to finish on the target.
export const needed = (target, { units, points }, remaining) => (target * (units + remaining) - points) / remaining;
