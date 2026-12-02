export type GradeBoundary = {
  grade: string;
  minimumScore: number | { toNumber(): number };
};

function boundaryScore(boundary: GradeBoundary): number {
  return typeof boundary.minimumScore === "number"
    ? boundary.minimumScore
    : boundary.minimumScore.toNumber();
}

export function gradeForScore(
  score: number,
  boundaries: readonly GradeBoundary[],
): string | null {
  if (!Number.isFinite(score)) {
    throw new RangeError("A finite score is required to resolve a grade.");
  }
  return [...boundaries]
    .sort((left, right) => boundaryScore(left) - boundaryScore(right))
    .reduce<GradeBoundary | null>(
      (match, boundary) =>
        boundaryScore(boundary) <= score &&
        (!match || boundaryScore(boundary) > boundaryScore(match))
          ? boundary
          : match,
      null,
    )?.grade ?? null;
}
