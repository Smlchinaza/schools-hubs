import type { ResultBatchStatus } from "@prisma/client";

export type ResultBatchAction =
  | "SUBMIT"
  | "VET_APPROVE"
  | "VET_REJECT"
  | "APPROVE"
  | "REJECT"
  | "PUBLISH";

export type ResultBatchTransition = {
  fromStatus: ResultBatchStatus;
  toStatus: ResultBatchStatus;
  stage: string;
  decision: string;
  eventType: string;
};

const transitions: Record<ResultBatchAction, ResultBatchTransition> = {
  SUBMIT: {
    fromStatus: "DRAFT",
    toStatus: "PENDING_VETTING",
    stage: "SUBMISSION",
    decision: "SUBMITTED",
    eventType: "batch.submitted_for_vetting",
  },
  VET_APPROVE: {
    fromStatus: "PENDING_VETTING",
    toStatus: "PENDING_APPROVAL",
    stage: "VETTING",
    decision: "APPROVED",
    eventType: "batch.vetted",
  },
  VET_REJECT: {
    fromStatus: "PENDING_VETTING",
    toStatus: "DRAFT",
    stage: "VETTING",
    decision: "REJECTED",
    eventType: "batch.vetting_rejected",
  },
  APPROVE: {
    fromStatus: "PENDING_APPROVAL",
    toStatus: "APPROVED",
    stage: "APPROVAL",
    decision: "APPROVED",
    eventType: "batch.approved",
  },
  REJECT: {
    fromStatus: "PENDING_APPROVAL",
    toStatus: "DRAFT",
    stage: "APPROVAL",
    decision: "REJECTED",
    eventType: "batch.rejected",
  },
  PUBLISH: {
    fromStatus: "APPROVED",
    toStatus: "PUBLISHED",
    stage: "PUBLICATION",
    decision: "PUBLISHED",
    eventType: "results.published",
  },
};

export function getResultBatchTransition(
  currentStatus: ResultBatchStatus,
  action: ResultBatchAction,
): ResultBatchTransition | null {
  const transition = transitions[action];
  return transition.fromStatus === currentStatus ? transition : null;
}
