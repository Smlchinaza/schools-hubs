import assert from "node:assert/strict";
import test from "node:test";
import {
  getResultBatchTransition,
  type ResultBatchAction,
} from "../src/workflow/result-batch-transitions";

const expected: Array<{
  status: "DRAFT" | "PENDING_VETTING" | "PENDING_APPROVAL" | "APPROVED" | "PUBLISHED";
  action: ResultBatchAction;
  next: "DRAFT" | "PENDING_VETTING" | "PENDING_APPROVAL" | "APPROVED" | "PUBLISHED";
}> = [
  { status: "DRAFT", action: "SUBMIT", next: "PENDING_VETTING" },
  { status: "PENDING_VETTING", action: "VET_APPROVE", next: "PENDING_APPROVAL" },
  { status: "PENDING_VETTING", action: "VET_REJECT", next: "DRAFT" },
  { status: "PENDING_APPROVAL", action: "APPROVE", next: "APPROVED" },
  { status: "PENDING_APPROVAL", action: "REJECT", next: "DRAFT" },
  { status: "APPROVED", action: "PUBLISH", next: "PUBLISHED" },
];

test("the workflow state machine permits only its declared transitions", () => {
  const statuses = [
    "DRAFT",
    "PENDING_VETTING",
    "PENDING_APPROVAL",
    "APPROVED",
    "PUBLISHED",
  ] as const;
  const actions: ResultBatchAction[] = [
    "SUBMIT",
    "VET_APPROVE",
    "VET_REJECT",
    "APPROVE",
    "REJECT",
    "PUBLISH",
  ];

  for (const status of statuses) {
    for (const action of actions) {
      const transition = getResultBatchTransition(status, action);
      const declared = expected.find(
        (candidate) =>
          candidate.status === status && candidate.action === action,
      );
      if (declared) {
        assert.equal(transition?.toStatus, declared.next);
      } else {
        assert.equal(transition, null, `${action} from ${status} must be denied`);
      }
    }
  }
});
