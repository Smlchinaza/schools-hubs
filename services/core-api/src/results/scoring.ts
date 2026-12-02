import { Prisma } from "@prisma/client";

export type ComponentDefinition = {
  id: string;
  code: string;
  maxScore: Prisma.Decimal;
  weight: Prisma.Decimal;
};

export type ScoredComponent = {
  gradingComponentId: string;
  score: Prisma.Decimal;
};

export type ScoredEntry = {
  components: ScoredComponent[];
  scoreSnapshot: Record<string, number>;
  totalScore: Prisma.Decimal;
};

export type ScoreValidationError = {
  code: "UNKNOWN_COMPONENT" | "MISSING_COMPONENT" | "INVALID_SCORE" | "SCORE_OUT_OF_RANGE";
  message: string;
  field?: string;
};

export function scoreEntry(
  submittedScores: Record<string, number>,
  components: readonly ComponentDefinition[],
): { result: ScoredEntry; error?: never } | { error: ScoreValidationError; result?: never } {
  const scoresByCode = new Map<string, number>();
  for (const [submittedCode, score] of Object.entries(submittedScores)) {
    const code = submittedCode.trim().toUpperCase();
    if (!components.some((component) => component.code === code)) {
      return {
        error: {
          code: "UNKNOWN_COMPONENT",
          field: submittedCode,
          message: `Unknown assessment component "${submittedCode}".`,
        },
      };
    }
    if (scoresByCode.has(code)) {
      return {
        error: {
          code: "UNKNOWN_COMPONENT",
          field: submittedCode,
          message: `Assessment component "${submittedCode}" was supplied more than once.`,
        },
      };
    }
    scoresByCode.set(code, score);
  }

  const missingComponent = components.find(
    (component) => !scoresByCode.has(component.code),
  );
  if (missingComponent) {
    return {
      error: {
        code: "MISSING_COMPONENT",
        field: missingComponent.code,
        message: `A score for ${missingComponent.code} is required.`,
      },
    };
  }

  let totalScore = new Prisma.Decimal(0);
  const scoredComponents: ScoredComponent[] = [];
  const scoreSnapshot: Record<string, number> = {};

  for (const component of components) {
    const numericScore = scoresByCode.get(component.code);
    if (
      numericScore === undefined ||
      !Number.isFinite(numericScore) ||
      Number(numericScore.toFixed(2)) !== numericScore
    ) {
      return {
        error: {
          code: "INVALID_SCORE",
          field: component.code,
          message: `${component.code} must be a finite number with at most two decimal places.`,
        },
      };
    }

    const score = new Prisma.Decimal(numericScore);
    if (score.isNegative() || score.greaterThan(component.maxScore)) {
      return {
        error: {
          code: "SCORE_OUT_OF_RANGE",
          field: component.code,
          message: `${component.code} must be between 0 and ${component.maxScore.toString()}.`,
        },
      };
    }

    totalScore = totalScore.plus(
      score.dividedBy(component.maxScore).mul(component.weight),
    );
    scoredComponents.push({ gradingComponentId: component.id, score });
    scoreSnapshot[component.code] = score.toNumber();
  }

  return {
    result: {
      components: scoredComponents,
      scoreSnapshot,
      totalScore: totalScore.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    },
  };
}

