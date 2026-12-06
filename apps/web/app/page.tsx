"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";

type StaffRole =
  | "SCHOOL_ADMIN"
  | "SUBJECT_TEACHER"
  | "EXAM_OFFICER"
  | "HOD";

type Session = {
  accessToken: string;
  userId: string;
  role: StaffRole;
};

type Assignment = {
  id: string;
  teacher?: { name: string };
  subject: { name: string };
  classArm: { name: string; schoolClass: { name: string } };
  term: { name: string; session: { name: string } };
};

type GradingComponent = {
  id: string;
  code: string;
  name: string;
  maxScore: number | string;
};

type GradingScheme = {
  id: string;
  name: string;
  components: GradingComponent[];
};

type ImportError = {
  row: number;
  line?: number;
  field?: string;
  code: string;
  message: string;
};

type BatchEntry = {
  id: string;
  version: number;
  totalScore: number | string;
  student: { name: string; admissionNumber: string };
  scores: Array<{
    score: number | string;
    gradingComponent: { id: string; code: string; name?: string; maxScore?: number | string };
  }>;
};

type DraftBatch = {
  id: string;
  status: string;
  uploaderId: string;
  entries: BatchEntry[];
  teacherAssignment: Assignment;
  gradingScheme: GradingScheme;
};

type WorkflowMode = "vetting" | "approval" | "publishing";

type PublishedEntry = {
  id: string;
  version: number;
  totalScore: number | string;
  grade: string | null;
  student: { id: string; name: string; admissionNumber: string };
  scores: Array<{
    score: number | string;
    gradingComponent: {
      id: string;
      code: string;
      name: string;
      maxScore: number | string;
    };
  }>;
};

type CorrectionQueueItem = {
  id: string;
  status: "PENDING_REVIEW" | "PENDING_APPROVAL";
  reason: string;
  expectedVersion: number;
  totalScore: number | string;
  grade: string;
  scoreSnapshot: Record<string, { gradingComponentId: string; score: number }>;
  createdAt: string;
  requester: { id: string; name: string };
  reviewer: { id: string; name: string } | null;
  entry: {
    id: string;
    student: { name: string; admissionNumber: string };
    batch: { teacherAssignment: Assignment };
  };
};

type WorkflowQueueItem = {
  id: string;
  status: string;
  createdAt: string;
  uploaderId: string;
  teacherAssignment: Assignment;
  _count: { entries: number };
};

type DecisionPrompt = {
  mode: "vetting" | "approval";
  decision: "APPROVE" | "REJECT";
};

type CorrectionDecisionPrompt = {
  id: string;
  stage: "review" | "approve";
  decision: "APPROVE" | "REJECT";
};

type ApiError = { message?: string; code?: string };

function getStaffIdentity(accessToken: string): Pick<Session, "userId" | "role"> {
  const encodedPayload = accessToken.split(".")[1];
  if (!encodedPayload) throw new Error("The sign-in response did not contain a valid access token.");
  try {
    const unpadded = encodedPayload.replace(/-/g, "+").replace(/_/g, "/");
    const base64 = unpadded.padEnd(Math.ceil(unpadded.length / 4) * 4, "=");
    const payload = JSON.parse(atob(base64)) as { sub?: unknown; role?: unknown };
    const roles: StaffRole[] = ["SCHOOL_ADMIN", "SUBJECT_TEACHER", "EXAM_OFFICER", "HOD"];
    const role = roles.find((candidate) => candidate === payload.role);
    if (typeof payload.sub !== "string" || !role) {
      throw new Error("Your account does not have a supported staff role.");
    }
    return { userId: payload.sub, role };
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("supported staff role")) throw cause;
    throw new Error("The sign-in response could not be read.");
  }
}

const api = async <T,>(
  path: string,
  token?: string,
  init?: RequestInit,
): Promise<T> => {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiError | null;
    const message =
      typeof body?.message === "string"
        ? body.message
        : `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return response.json() as Promise<T>;
};

const formatScore = (value: number | string) =>
  Number(value).toLocaleString("en-NG", { maximumFractionDigits: 2 });

function Icon({
  name,
  size = 20,
}: {
  name: "grid" | "book" | "users" | "chart" | "settings" | "bell" | "upload" | "file" | "check" | "arrow" | "logout" | "close" | "search";
  size?: number;
}) {
  const paths: Record<typeof name, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /></>,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z" /><path d="M4 5.5V21M8 7h8M8 11h8" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    chart: <><path d="M3 3v18h18" /><path d="m19 9-5 5-4-4-5 5" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.7-1.4-2.4L8 15a8 8 0 0 1 0-1.8l-1.4-1.1L8 9.7l1.7.7a8 8 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.5.9l1.7-.7 1.4 2.4-1.4 1.1a8 8 0 0 1-.4 1.8Z" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5M12 3v12" /></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h8" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
    logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5M21 12H9" /></>,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [schemes, setSchemes] = useState<GradingScheme[]>([]);
  const [queues, setQueues] = useState<Record<WorkflowMode, WorkflowQueueItem[]>>({
    vetting: [],
    approval: [],
    publishing: [],
  });
  const [assignmentId, setAssignmentId] = useState("");
  const [schemeId, setSchemeId] = useState("");
  const [batch, setBatch] = useState<DraftBatch | null>(null);
  const [importErrors, setImportErrors] = useState<ImportError[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"import" | "review" | WorkflowMode | "corrections">("import");
  const [batchMode, setBatchMode] = useState<"draft" | WorkflowMode>("draft");
  const [editEntry, setEditEntry] = useState<BatchEntry | null>(null);
  const [editScores, setEditScores] = useState<Record<string, string>>({});
  const [editReason, setEditReason] = useState("");
  const [decisionPrompt, setDecisionPrompt] = useState<DecisionPrompt | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [correctionQueue, setCorrectionQueue] = useState<CorrectionQueueItem[]>([]);
  const [correctionAssignmentId, setCorrectionAssignmentId] = useState("");
  const [publishedEntries, setPublishedEntries] = useState<PublishedEntry[]>([]);
  const [correctionLoading, setCorrectionLoading] = useState(false);
  const [correctionEntry, setCorrectionEntry] = useState<PublishedEntry | null>(null);
  const [correctionScores, setCorrectionScores] = useState<Record<string, string>>({});
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionDecisionPrompt, setCorrectionDecisionPrompt] = useState<CorrectionDecisionPrompt | null>(null);
  const [correctionDecisionReason, setCorrectionDecisionReason] = useState("");
  const [query, setQuery] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedAssignment = assignments.find((item) => item.id === assignmentId);
  const selectedScheme = schemes.find((item) => item.id === schemeId);
  const canImport = session?.role === "SCHOOL_ADMIN" || session?.role === "SUBJECT_TEACHER";
  const queueMode: WorkflowMode | null =
    activeTab === "vetting"
      ? "vetting"
      : activeTab === "approval"
        ? "approval"
        : activeTab === "publishing"
          ? "publishing"
          : null;
  const isWorkflowTab = queueMode !== null;
  const queueItems = queueMode ? queues[queueMode] : [];
  const pageTitle =
    activeTab === "review"
      ? "Draft review"
      : activeTab === "vetting"
        ? "Vetting queue"
        : activeTab === "approval"
          ? "Approval queue"
          : activeTab === "publishing"
            ? "Ready to publish"
            : activeTab === "corrections"
              ? "Result corrections"
            : "Import results";
  const roleLabel = {
    SCHOOL_ADMIN: "School administrator",
    SUBJECT_TEACHER: "Subject teacher",
    EXAM_OFFICER: "Exam officer",
    HOD: "Head of department",
  }[session?.role ?? "SCHOOL_ADMIN"];

  const filteredEntries = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (batch?.entries ?? []).filter((entry) =>
      `${entry.student.name} ${entry.student.admissionNumber}`.toLowerCase().includes(term),
    );
  }, [batch, query]);

  const filteredQueue = useMemo(() => {
    const term = query.trim().toLowerCase();
    return queueItems.filter((item) =>
      [
        item.teacherAssignment.subject.name,
        item.teacherAssignment.classArm.schoolClass.name,
        item.teacherAssignment.classArm.name,
        item.teacherAssignment.term.name,
        item.teacherAssignment.teacher?.name ?? "",
      ].join(" ").toLowerCase().includes(term),
    );
  }, [queueItems, query]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    setWorkspaceLoading(true);
    const requests: Array<Promise<void>> = [];
    if (session.role === "SCHOOL_ADMIN" || session.role === "SUBJECT_TEACHER") {
      requests.push(
        Promise.all([
          api<Assignment[]>("/api/v1/academic/teacher-assignments", session.accessToken),
          api<GradingScheme[]>("/api/v1/academic/grading-schemes", session.accessToken),
        ]).then(([nextAssignments, nextSchemes]) => {
          if (!active) return;
          setAssignments(nextAssignments);
          setSchemes(nextSchemes);
          if (nextAssignments.length) setAssignmentId(nextAssignments[0].id);
          if (nextAssignments.length) setCorrectionAssignmentId(nextAssignments[0].id);
          if (nextSchemes.length) setSchemeId(nextSchemes[0].id);
        }),
      );
    }
    if (session.role === "EXAM_OFFICER" || session.role === "HOD") {
      requests.push(
        api<WorkflowQueueItem[]>("/api/v1/workflow/vetting/queue", session.accessToken)
          .then((items) => {
            if (active) setQueues((current) => ({ ...current, vetting: items }));
          }),
      );
    }
    if (session.role === "SCHOOL_ADMIN") {
      requests.push(
        Promise.all([
          api<WorkflowQueueItem[]>("/api/v1/workflow/approvals/queue", session.accessToken),
          api<WorkflowQueueItem[]>("/api/v1/workflow/publishing/queue", session.accessToken),
          api<CorrectionQueueItem[]>("/api/v1/results/corrections/queue", session.accessToken),
        ]).then(([approval, publishing, corrections]) => {
          if (active) {
            setQueues((current) => ({ ...current, approval, publishing }));
            setCorrectionQueue(corrections);
          }
        }),
      );
    }
    Promise.all(requests)
      .then(() => {
        if (!active) return;
        if (session.role === "EXAM_OFFICER" || session.role === "HOD") {
          setActiveTab("vetting");
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load school data.");
      })
      .finally(() => {
        if (active) setWorkspaceLoading(false);
      });
    return () => { active = false; };
  }, [session]);

  useEffect(() => {
    if (!session || session.role !== "SCHOOL_ADMIN" || activeTab !== "corrections" || !correctionAssignmentId) {
      setPublishedEntries([]);
      return;
    }
    let active = true;
    setCorrectionLoading(true);
    api<PublishedEntry[]>(
      `/api/v1/results/assignments/${correctionAssignmentId}/published-entries`,
      session.accessToken,
    )
      .then((entries) => {
        if (active) setPublishedEntries(entries);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Published results could not be loaded.");
      })
      .finally(() => {
        if (active) setCorrectionLoading(false);
      });
    return () => { active = false; };
  }, [session, activeTab, correctionAssignmentId]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ accessToken: string }>("/api/v1/auth/login", undefined, {
        method: "POST",
        body: JSON.stringify({ email, password, deviceName: "Schools Hubs Web" }),
      });
      setSession({ accessToken: result.accessToken, ...getStaffIdentity(result.accessToken) });
      setPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const loadBatch = async (id: string, mode: "draft" | WorkflowMode = "draft") => {
    if (!session) return;
    const result = await api<DraftBatch>(`/api/v1/results/batches/${id}`, session.accessToken);
    setBatch(result);
    setBatchMode(mode);
    setActiveTab(mode === "draft" ? "review" : mode);
  };

  const refreshQueue = async (mode: WorkflowMode) => {
    if (!session) return;
    const path = {
      vetting: "/api/v1/workflow/vetting/queue",
      approval: "/api/v1/workflow/approvals/queue",
      publishing: "/api/v1/workflow/publishing/queue",
    }[mode];
    const items = await api<WorkflowQueueItem[]>(path, session.accessToken);
    setQueues((current) => ({ ...current, [mode]: items }));
  };

  const refreshCorrectionQueue = async () => {
    if (!session) return;
    const items = await api<CorrectionQueueItem[]>(
      "/api/v1/results/corrections/queue",
      session.accessToken,
    );
    setCorrectionQueue(items);
  };

  const reloadPublishedEntries = async () => {
    if (!session || !correctionAssignmentId) return;
    const entries = await api<PublishedEntry[]>(
      `/api/v1/results/assignments/${correctionAssignmentId}/published-entries`,
      session.accessToken,
    );
    setPublishedEntries(entries);
  };

  const openCorrectionRequest = (entry: PublishedEntry) => {
    setCorrectionEntry(entry);
    setCorrectionReason("");
    setCorrectionScores(
      Object.fromEntries(
        entry.scores.map(({ score, gradingComponent }) => [
          gradingComponent.id,
          String(score),
        ]),
      ),
    );
  };

  const requestPublishedCorrection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || !correctionEntry) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/results/entries/${correctionEntry.id}/corrections`, session.accessToken, {
        method: "POST",
        body: JSON.stringify({
          expectedVersion: correctionEntry.version,
          reason: correctionReason,
          scores: Object.fromEntries(
            correctionEntry.scores.map(({ gradingComponent }) => [
              gradingComponent.code,
              Number(correctionScores[gradingComponent.id]),
            ]),
          ),
        }),
      });
      setCorrectionEntry(null);
      setNotice("Correction request submitted for independent review and approval.");
      try {
        await Promise.all([refreshCorrectionQueue(), reloadPublishedEntries()]);
      } catch {
        setError("The correction request was saved, but the result list could not refresh.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The correction request could not be submitted.");
    } finally {
      setBusy(false);
    }
  };

  const decideCorrection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || !correctionDecisionPrompt) return;
    const reason = correctionDecisionReason.trim();
    if (correctionDecisionPrompt.decision === "REJECT" && reason.length < 5) {
      setError("Enter a rejection reason of at least 5 characters.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const path = `/api/v1/results/corrections/${correctionDecisionPrompt.id}/${correctionDecisionPrompt.stage}`;
      const result = await api<{ status: string }>(path, session.accessToken, {
        method: "POST",
        body: JSON.stringify({
          decision: correctionDecisionPrompt.decision,
          ...(reason ? { reason } : {}),
        }),
      });
      setCorrectionDecisionPrompt(null);
      setCorrectionDecisionReason("");
      setNotice(
        result.status === "PENDING_APPROVAL"
          ? "First-stage review approved. The correction is waiting for a different administrator."
          : result.status === "APPROVED"
            ? "Correction approved and applied to the published result."
            : result.status === "STALE"
              ? "The published result changed while this correction was pending. The request was closed without applying it."
              : "Correction request rejected with your reason recorded.",
      );
      try {
        await Promise.all([refreshCorrectionQueue(), reloadPublishedEntries()]);
      } catch {
        setError("The decision was saved, but the correction queue could not refresh.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The correction decision could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const processFile = async (file?: File) => {
    if (!file || !session) return;
    setError("");
    setNotice("");
    setImportErrors([]);
    if (!assignmentId || !schemeId) {
      setError("Choose a class, subject, term, and grading scheme first.");
      return;
    }
    if (file.size > 1_000_000) {
      setError("This file is larger than 1 MB. Please use a smaller score sheet.");
      return;
    }
    const isCsv = file.name.toLowerCase().endsWith(".csv");
    const isXlsx = file.name.toLowerCase().endsWith(".xlsx");
    if (!isCsv && !isXlsx) {
      setError("Choose a CSV or XLSX file.");
      return;
    }
    setBusy(true);
    try {
      let payload: Record<string, string> = {
        teacherAssignmentId: assignmentId,
        gradingSchemeId: schemeId,
      };
      if (isCsv) {
        payload = { ...payload, csv: await file.text() };
      } else {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error("The selected workbook could not be read."));
          reader.onload = () => {
            const result = reader.result;
            if (typeof result !== "string") {
              reject(new Error("The selected workbook could not be read."));
              return;
            }
            resolve(result.slice(result.indexOf(",") + 1));
          };
          reader.readAsDataURL(file);
        });
        payload = { ...payload, xlsxBase64: base64 };
      }
      const result = await api<{
        batchId: string | null;
        importedCount: number;
        rejectedCount: number;
        errors: ImportError[];
      }>(isCsv ? "/api/v1/results/import" : "/api/v1/results/import/xlsx", session.accessToken, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setImportErrors(result.errors);
      setNotice(`${result.importedCount} row${result.importedCount === 1 ? "" : "s"} added to draft${result.rejectedCount ? ` · ${result.rejectedCount} need${result.rejectedCount === 1 ? "s" : ""} attention` : ""}.`);
      if (result.batchId) await loadBatch(result.batchId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The file could not be imported.");
    } finally {
      setBusy(false);
    }
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void processFile(file);
  };

  const openEditor = (entry: BatchEntry) => {
    setEditEntry(entry);
    setEditReason("");
    setEditScores(Object.fromEntries(entry.scores.map(({ score, gradingComponent }) => [gradingComponent.id, String(score)])));
  };

  const saveCorrection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || !batch || !editEntry) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/results/batches/${batch.id}/entries/${editEntry.id}`, session.accessToken, {
        method: "PATCH",
        body: JSON.stringify({
          expectedVersion: editEntry.version,
          reason: editReason,
          scores: Object.fromEntries(
            batch.gradingScheme.components.map((component) => [component.code, Number(editScores[component.id])]),
          ),
        }),
      });
      await loadBatch(batch.id);
      setEditEntry(null);
      setNotice("Draft score updated and recorded.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The score could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const submitDraft = async () => {
    if (!session || !batch) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ status: string }>(`/api/v1/workflow/batches/${batch.id}/submit`, session.accessToken, { method: "POST" });
      setBatch({ ...batch, status: result.status });
      setNotice("Your result batch has been sent for vetting.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The batch could not be submitted.");
    } finally {
      setBusy(false);
    }
  };

  const openQueueBatch = async (item: WorkflowQueueItem, mode: WorkflowMode) => {
    setBusy(true);
    setError("");
    try {
      await loadBatch(item.id, mode);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The result batch could not be opened.");
    } finally {
      setBusy(false);
    }
  };

  const decideBatch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || !batch || !decisionPrompt) return;
    const reason = decisionReason.trim();
    if (decisionPrompt.decision === "REJECT" && reason.length < 5) {
      setError("Enter a rejection reason of at least 5 characters.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const path = `/api/v1/workflow/batches/${batch.id}/${decisionPrompt.mode === "vetting" ? "vet" : "approve"}`;
      const result = await api<{ status: string }>(path, session.accessToken, {
        method: "POST",
        body: JSON.stringify({
          decision: decisionPrompt.decision,
          ...(reason ? { reason } : {}),
        }),
      });
      setBatch({ ...batch, status: result.status });
      setDecisionPrompt(null);
      setDecisionReason("");
      setNotice(
        decisionPrompt.decision === "REJECT"
          ? "The batch was returned to draft with your reason recorded."
          : decisionPrompt.mode === "vetting"
            ? "Vetting approved. The batch is now waiting for School Admin approval."
            : "The batch was approved and is ready to publish.",
      );
      try {
        await refreshQueue(decisionPrompt.mode);
        if (result.status === "APPROVED") await refreshQueue("publishing");
      } catch {
        setError("Your decision was saved, but the queue could not refresh. Reload it to confirm the latest status.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The workflow decision could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const publishBatch = async () => {
    if (!session || !batch) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ status: string }>(
        `/api/v1/workflow/batches/${batch.id}/publish`,
        session.accessToken,
        { method: "POST" },
      );
      setBatch({ ...batch, status: result.status });
      setNotice("Results published successfully.");
      try {
        await refreshQueue("publishing");
      } catch {
        setError("Results were published, but the queue could not refresh. Reload it to confirm the latest status.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The results could not be published.");
    } finally {
      setBusy(false);
    }
  };

  const showQueue = (mode: WorkflowMode) => {
    setBatch(null);
    setActiveTab(mode);
    setError("");
    setNotice("");
    void refreshQueue(mode).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "The queue could not be refreshed.");
    });
  };

  if (!session) {
    return (
      <main className="login-shell">
        <section className="login-panel">
          <div className="brand-mark">S<span>H</span></div>
          <p className="eyebrow">SCHOOLS HUBS · STAFF PORTAL</p>
          <h1>Better school days<br />start with clarity.</h1>
          <p className="login-copy">Sign in to manage your school’s assessments, results, and reporting.</p>
          <form onSubmit={handleLogin} className="login-form">
            <label htmlFor="email">Work email</label>
            <input id="email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@school.edu.ng" required />
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" required />
            {error && <p className="error-banner" role="alert">{error}</p>}
            <button className="button button-primary login-button" disabled={busy}>{busy ? "Signing in..." : "Sign in"} <Icon name="arrow" size={18} /></button>
          </form>
          <p className="login-foot">Secure access for your school team</p>
        </section>
        <aside className="login-art">
          <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
          <div className="art-note"><span className="note-icon"><Icon name="check" /></span><div><strong>Every score, accounted for.</strong><small>Accurate results begin with a careful review.</small></div></div>
          <div className="art-footer"><span>01 — RESULTS MANAGEMENT</span><span>Made for better learning outcomes</span></div>
        </aside>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="Schools Hubs home"><span className="brand-mark">S<span>H</span></span><span>schools<span className="brand-light">hubs</span></span></a>
        <div className="school-switch"><span className="school-avatar">S</span><span><strong>Your school</strong><small>School workspace</small></span><span className="chevron">⌄</span></div>
        <p className="nav-label">WORKSPACE</p>
        <nav className="side-nav" aria-label="Results workspace">
          {canImport && <button className={activeTab === "import" || activeTab === "review" ? "selected" : ""} onClick={() => { setBatch(null); setActiveTab("import"); }}><Icon name="chart" /> Import & drafts</button>}
          {(session.role === "EXAM_OFFICER" || session.role === "HOD") && <button className={activeTab === "vetting" ? "selected" : ""} onClick={() => showQueue("vetting")}><Icon name="check" /> Vetting queue<span className="nav-count">{queues.vetting.length}</span></button>}
          {session.role === "SCHOOL_ADMIN" && <>
            <button className={activeTab === "approval" ? "selected" : ""} onClick={() => showQueue("approval")}><Icon name="check" /> Approval queue<span className="nav-count">{queues.approval.length}</span></button>
            <button className={activeTab === "publishing" ? "selected" : ""} onClick={() => showQueue("publishing")}><Icon name="chart" /> Ready to publish<span className="nav-count">{queues.publishing.length}</span></button>
            <button className={activeTab === "corrections" ? "selected" : ""} onClick={() => { setBatch(null); setActiveTab("corrections"); setError(""); setNotice(""); }}><Icon name="file" /> Corrections<span className="nav-count">{correctionQueue.length}</span></button>
          </>}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-spark">✳</span><strong>Need a hand?</strong><small>Visit the help centre for tips and guides.</small><button>Get support <Icon name="arrow" size={15} /></button></div>
          <button className="profile" onClick={() => { setSession(null); setBatch(null); setAssignments([]); setSchemes([]); }}>
            <span className="profile-avatar">{email.slice(0, 1).toUpperCase() || "A"}</span><span className="profile-text"><strong>{email || "Staff account"}</strong><small>{roleLabel}</small></span><Icon name="logout" size={17} />
          </button>
        </div>
      </aside>
      <main className="main-panel">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> Results <span>/</span> <strong>{pageTitle}</strong></div><div className="top-actions"><span className="term-indicator"><span className="green-dot" /> {selectedAssignment ? `${selectedAssignment.term.session.name} Academic session` : "School academic session"}</span><span className="top-avatar">{email.slice(0, 1).toUpperCase() || "A"}</span></div></header>
        <div className="content">
          <div className="page-heading"><div><p className="eyebrow">ASSESSMENT WORKSPACE</p><h1>{activeTab === "review" && batch ? "Review draft scores" : pageTitle}</h1><p className="subtitle">{activeTab === "corrections" ? "Request and independently approve changes to results that have already been published." : isWorkflowTab ? "Review assigned result batches and record a clear decision." : "Bring your marks in, check every score, and move results forward with confidence."}</p></div>{canImport && !isWorkflowTab && activeTab !== "corrections" && <button className="button button-quiet" onClick={() => fileInput.current?.click()}><Icon name="upload" size={17} /> Import scores</button>}</div>
          {(error || notice) && <div className={error ? "notice notice-error" : "notice notice-success"} role={error ? "alert" : "status"}><span>{error || notice}</span><button onClick={() => { setError(""); setNotice(""); }} aria-label="Dismiss"><Icon name="close" size={16} /></button></div>}
          {canImport && !isWorkflowTab && activeTab !== "corrections" && <section className="workflow-steps" aria-label="Results workflow">
            <button className={`workflow-step ${activeTab === "import" ? "step-current" : batch ? "step-done" : ""}`} onClick={() => setActiveTab("import")}><span className="step-number">{batch && activeTab !== "import" ? <Icon name="check" size={15} /> : "1"}</span><span><strong>Import scores</strong><small>Upload a score sheet</small></span></button>
            <span className="step-connector" />
            <button className={`workflow-step ${activeTab === "review" ? "step-current" : ""}`} onClick={() => batch && setActiveTab("review")} disabled={!batch}><span className="step-number">2</span><span><strong>Review draft</strong><small>Check and correct entries</small></span></button>
            <span className="step-connector" />
            <div className="workflow-step"><span className="step-number">3</span><span><strong>Submit for vetting</strong><small>Send for approval</small></span></div>
          </section>}
          {workspaceLoading && <div className="card loading-card" role="status">Loading your authorized workspace…</div>}
          {!workspaceLoading && activeTab === "corrections" && session.role === "SCHOOL_ADMIN" ? (
            <div className="workspace-grid">
              <section className="card queue-card">
                <div className="queue-toolbar">
                  <div><h2>Correction approvals</h2><p>{correctionQueue.length} correction{correctionQueue.length === 1 ? "" : "s"} waiting for review or approval</p></div>
                </div>
                {correctionQueue.length === 0 ? (
                  <div className="queue-empty"><span className="queue-empty-icon"><Icon name="check" size={22} /></span><strong>You’re all caught up</strong><p>New correction requests will appear here.</p></div>
                ) : (
                  <div className="table-wrap">
                    <table><thead><tr><th>STUDENT & SUBJECT</th><th>REQUESTED BY</th><th>PROPOSED RESULT</th><th>STAGE</th><th /></tr></thead>
                      <tbody>{correctionQueue.map((item) => {
                        const assignment = item.entry.batch.teacherAssignment;
                        const canAct = item.requester.id !== session.userId &&
                          (item.status === "PENDING_REVIEW" || item.reviewer?.id !== session.userId);
                        return <tr key={item.id}>
                          <td><strong>{item.entry.student.name}</strong><span className="queue-subline">{assignment.classArm.schoolClass.name} {assignment.classArm.name} · {assignment.subject.name}</span><span className="queue-subline">{item.reason}</span></td>
                          <td>{item.requester.name}{item.reviewer && <span className="queue-subline">Reviewed by {item.reviewer.name}</span>}</td>
                          <td><strong>{formatScore(item.totalScore)} · {item.grade}</strong><span className="queue-subline">{Object.entries(item.scoreSnapshot).map(([code, value]) => `${code}: ${formatScore(value.score)}`).join(" · ")}</span></td>
                          <td>{item.status === "PENDING_REVIEW" ? "First review" : "Final approval"}</td>
                          <td><div className="decision-actions">
                            <button className="button button-quiet danger-button" disabled={busy || !canAct} onClick={() => { setCorrectionDecisionReason(""); setCorrectionDecisionPrompt({ id: item.id, stage: item.status === "PENDING_REVIEW" ? "review" : "approve", decision: "REJECT" }); }}>Reject</button>
                            <button className="edit-button" disabled={busy || !canAct} onClick={() => { setCorrectionDecisionReason(""); setCorrectionDecisionPrompt({ id: item.id, stage: item.status === "PENDING_REVIEW" ? "review" : "approve", decision: "APPROVE" }); }}>{item.status === "PENDING_REVIEW" ? "Approve stage 1" : "Approve & apply"}</button>
                          </div></td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </div>
                )}
              </section>
              <section className="card queue-card">
                <div className="queue-toolbar">
                  <div><h2>Published results</h2><p>Choose an assignment and request a correction for a student’s result.</p></div>
                  <label className="field"><span>Class, subject & term</span><select value={correctionAssignmentId} onChange={(event) => setCorrectionAssignmentId(event.target.value)}><option value="">Select an assignment</option>{assignments.map((item) => <option key={item.id} value={item.id}>{item.classArm.schoolClass.name} {item.classArm.name} · {item.subject.name} · {item.term.name}</option>)}</select></label>
                </div>
                {correctionLoading ? <div className="empty-table">Loading published results…</div> : publishedEntries.length === 0 ? (
                  <div className="queue-empty"><span className="queue-empty-icon"><Icon name="file" size={22} /></span><strong>No published results found</strong><p>Select an assignment that has published results to request a correction.</p></div>
                ) : (
                  <div className="table-wrap">
                    <table><thead><tr><th>STUDENT</th><th>ADMISSION NO.</th><th>COMPONENT SCORES</th><th>TOTAL / GRADE</th><th /></tr></thead>
                      <tbody>{publishedEntries.map((entry) => {
                        const alreadyPending = correctionQueue.some((item) => item.entry.id === entry.id);
                        return <tr key={entry.id}>
                          <td><strong>{entry.student.name}</strong></td><td className="admission">{entry.student.admissionNumber}</td>
                          <td>{entry.scores.map(({ score, gradingComponent }) => `${gradingComponent.code}: ${formatScore(score)}`).join(" · ")}</td>
                          <td><span className="total-score">{formatScore(entry.totalScore)} · {entry.grade ?? "—"}</span></td>
                          <td><button className="edit-button" disabled={busy || alreadyPending} onClick={() => openCorrectionRequest(entry)}>{alreadyPending ? "Request pending" : "Request correction"}</button></td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : !workspaceLoading && activeTab === "import" && canImport ? (
            <div className="workspace-grid">
              <section className="card import-card">
                <div className="card-heading"><div><span className="section-icon"><Icon name="upload" /></span><div><h2>Import a score sheet</h2><p>Choose the class and assessment details for this set of results.</p></div></div><span className="step-tag">STEP 01</span></div>
                <div className="selection-grid">
                  <label className="field"><span>Class, subject & term</span><select value={assignmentId} onChange={(event) => setAssignmentId(event.target.value)}><option value="">Select an assignment</option>{assignments.map((item) => <option key={item.id} value={item.id}>{item.classArm.schoolClass.name} {item.classArm.name} · {item.subject.name} · {item.term.name}</option>)}</select></label>
                  <label className="field"><span>Grading scheme</span><select value={schemeId} onChange={(event) => setSchemeId(event.target.value)}><option value="">Select a scheme</option>{schemes.map((scheme) => <option key={scheme.id} value={scheme.id}>{scheme.name}</option>)}</select></label>
                </div>
                {selectedAssignment && <div className="assignment-summary"><span><strong>{selectedAssignment.subject.name}</strong><small>{selectedAssignment.classArm.schoolClass.name} {selectedAssignment.classArm.name} · {selectedAssignment.term.name}, {selectedAssignment.term.session.name}</small></span><span className="summary-check"><Icon name="check" size={16} /></span></div>}
                <input ref={fileInput} className="visually-hidden" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleFile} />
                <button className={`drop-zone ${busy ? "is-busy" : ""}`} onClick={() => fileInput.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void processFile(event.dataTransfer.files[0]); }} disabled={busy || !assignmentId || !schemeId}>
                  <span className="upload-circle"><Icon name="upload" size={21} /></span><strong>{busy ? "Working on your score sheet..." : "Choose a file or drag it here"}</strong><span>CSV or XLSX · maximum file size 1 MB</span><span className="browse-button">{busy ? "Please wait" : "Browse files"}</span>
                </button>
                <div className="import-foot"><span><Icon name="check" size={15} /> Your original file is never changed</span><button onClick={() => setNotice("Use admission_number followed by each grading component code as the column headers.")}>View file requirements</button></div>
                {importErrors.length > 0 && <div className="import-errors"><div className="error-list-heading"><strong>Rows needing attention</strong><span>{importErrors.length} issue{importErrors.length === 1 ? "" : "s"}</span></div>{importErrors.slice(0, 8).map((item, index) => <div key={`${item.line ?? item.row}-${index}`} className="import-error-row"><span>Line {item.line ?? item.row}</span><span>{item.message}</span></div>)}{importErrors.length > 8 && <small className="more-errors">And {importErrors.length - 8} more rows with issues</small>}</div>}
                <div className="format-hint"><span className="file-format-icon">CSV</span><div><strong>Set up your file in a few seconds</strong><p>Start with <code>admission_number</code>, then add one column per component in your grading scheme.</p></div><button onClick={() => setNotice("Template format: admission_number," + (selectedScheme?.components.map((component) => component.code.toLowerCase()).join(",") || "ca1,ca2,exam"))}>See example <Icon name="arrow" size={14} /></button></div>
              </section>
              <aside className="side-column">
                <section className="card guide-card"><div className="guide-top"><span className="guide-mark">✳</span><span className="guide-label">QUICK GUIDE</span></div><h3>From spreadsheet<br />to results, simply.</h3><div className="guide-item"><span>01</span><p><strong>Choose your class</strong><small>Match the score sheet to the right class and term.</small></p></div><div className="guide-item"><span>02</span><p><strong>Upload your marks</strong><small>CSV and Excel files are ready to go.</small></p></div><div className="guide-item"><span>03</span><p><strong>Review every entry</strong><small>Fix anything that needs a second look.</small></p></div></section>
                <section className="card format-card"><div className="format-header"><span className="mini-file"><Icon name="file" size={17} /></span><div><strong>Need a template?</strong><small>Use the exact column names your scheme expects.</small></div></div><button className="text-link" onClick={() => setNotice("Template format: admission_number," + (selectedScheme?.components.map((component) => component.code.toLowerCase()).join(",") || "ca1,ca2,exam"))}>View CSV format <Icon name="arrow" size={14} /></button></section>
              </aside>
            </div>
          ) : !workspaceLoading && isWorkflowTab && !batch ? (
            <section className="card queue-card">
              <div className="queue-toolbar">
                <div>
                  <h2>{pageTitle}</h2>
                  <p>{queueItems.length} batch{queueItems.length === 1 ? "" : "es"} waiting for your action</p>
                </div>
                <div className="search-box"><Icon name="search" size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search class, subject, or teacher" /></div>
              </div>
              {workspaceLoading ? <div className="empty-table">Loading queue…</div> : filteredQueue.length === 0 ? (
                <div className="queue-empty"><span className="queue-empty-icon"><Icon name="check" size={22} /></span><strong>{query ? "No matching batches" : "You're all caught up"}</strong><p>{query ? "Try another search." : "New batches will appear here when they're ready for your review."}</p></div>
              ) : (
                <div className="table-wrap">
                  <table><thead><tr><th>CLASS & SUBJECT</th><th>TERM</th><th>SUBMITTED BY</th><th>STUDENTS</th><th>SUBMITTED</th><th /></tr></thead>
                    <tbody>{filteredQueue.map((item) => <tr key={item.id}>
                      <td><strong>{item.teacherAssignment.classArm.schoolClass.name} {item.teacherAssignment.classArm.name}</strong><span className="queue-subline">{item.teacherAssignment.subject.name}</span></td>
                      <td>{item.teacherAssignment.term.name}<span className="queue-subline">{item.teacherAssignment.term.session.name}</span></td>
                      <td>{item.teacherAssignment.teacher?.name ?? "School staff"}</td>
                      <td>{item._count.entries}</td>
                      <td>{new Date(item.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}</td>
                      <td><button className="edit-button" disabled={busy} onClick={() => void openQueueBatch(item, queueMode ?? "vetting")}>Review batch</button></td>
                    </tr>)}</tbody>
                  </table>
                </div>
              )}
            </section>
          ) : !workspaceLoading && batch ? (
            <section className="card review-card">
              <div className="review-toolbar"><div className="card-title-row"><span className="section-icon"><Icon name="file" /></span><div><h2>{batchMode === "draft" ? "Review draft scores" : batchMode === "vetting" ? "Vetting review" : batchMode === "approval" ? "Approval review" : "Publish results"}</h2><p>{batch.teacherAssignment.subject.name} · {batch.teacherAssignment.classArm.schoolClass.name} {batch.teacherAssignment.classArm.name} · {batch.teacherAssignment.term.name}</p></div></div><div className="review-toolbar-actions"><div className="draft-status"><span className={batch.status === "DRAFT" ? "status-dot" : "status-dot status-submitted"} />{batch.status.replaceAll("_", " ")}</div>{batchMode !== "draft" && <button className="button button-quiet" onClick={() => { setBatch(null); setActiveTab(batchMode); }}>Back to queue</button>}</div></div>
              <div className="review-summary"><div><strong>{batch.entries.length}</strong><span>students in draft</span></div><div><strong>{batch.gradingScheme.components.length}</strong><span>score components</span></div><div><strong>{batch.entries.length ? formatScore(batch.entries.reduce((sum, entry) => sum + Number(entry.totalScore), 0) / batch.entries.length) : "—"}</strong><span>class average</span></div><div className="summary-scheme"><small>GRADING SCHEME</small><strong>{batch.gradingScheme.name}</strong></div></div>
              <div className="table-actions"><div className="search-box"><Icon name="search" size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search students..." /></div>{batchMode === "draft" && <button className="button button-quiet" onClick={() => fileInput.current?.click()}><Icon name="upload" size={16} /> Add more scores</button>}</div>
              <div className="table-wrap"><table><thead><tr><th>STUDENT</th><th>ADMISSION NO.</th>{batch.gradingScheme.components.map((component) => <th key={component.id}>{component.code.toUpperCase()} <span className="th-max">/ {formatScore(component.maxScore)}</span></th>)}<th>TOTAL</th>{batchMode === "draft" && <th />}</tr></thead><tbody>{filteredEntries.map((entry) => <tr key={entry.id}><td><span className="student-avatar">{entry.student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><strong>{entry.student.name}</strong></td><td className="admission">{entry.student.admissionNumber}</td>{batch.gradingScheme.components.map((component) => <td key={component.id}>{formatScore(entry.scores.find((item) => item.gradingComponent.id === component.id)?.score ?? 0)}</td>)}<td><span className="total-score">{formatScore(entry.totalScore)}</span></td>{batchMode === "draft" && <td><button className="edit-button" onClick={() => openEditor(entry)}>Edit</button></td>}</tr>)}</tbody></table>{filteredEntries.length === 0 && <div className="empty-table">No students match your search.</div>}</div>
              {batchMode === "draft" && batch.status === "DRAFT" && <div className="review-footer"><span><Icon name="check" size={16} /> Changes are saved with a record of who made them.</span><button className="button button-primary" disabled={busy || batch.entries.length === 0} onClick={submitDraft}>Submit for vetting <Icon name="arrow" size={17} /></button></div>}
              {batchMode === "vetting" && batch.status === "PENDING_VETTING" && <div className="review-footer"><span>{batch.uploaderId === session.userId ? "You submitted this batch; another officer must vet it." : "Check the class, subject, term, and student scores before deciding."}</span><div className="decision-actions"><button className="button button-quiet danger-button" disabled={busy || batch.uploaderId === session.userId} onClick={() => { setDecisionReason(""); setDecisionPrompt({ mode: "vetting", decision: "REJECT" }); }}>Reject</button><button className="button button-primary" disabled={busy || batch.uploaderId === session.userId} onClick={() => { setDecisionReason(""); setDecisionPrompt({ mode: "vetting", decision: "APPROVE" }); }}>Approve for admin review <Icon name="arrow" size={16} /></button></div></div>}
              {batchMode === "approval" && batch.status === "PENDING_APPROVAL" && <div className="review-footer"><span>{batch.uploaderId === session.userId ? "You submitted this batch; another administrator must approve it." : "Confirm these scores before approving publication."}</span><div className="decision-actions"><button className="button button-quiet danger-button" disabled={busy || batch.uploaderId === session.userId} onClick={() => { setDecisionReason(""); setDecisionPrompt({ mode: "approval", decision: "REJECT" }); }}>Reject</button><button className="button button-primary" disabled={busy || batch.uploaderId === session.userId} onClick={() => { setDecisionReason(""); setDecisionPrompt({ mode: "approval", decision: "APPROVE" }); }}>Approve <Icon name="check" size={16} /></button></div></div>}
              {batchMode === "publishing" && batch.status === "APPROVED" && <div className="review-footer"><span>Publishing makes these results available to authorized readers.</span><button className="button button-primary" disabled={busy} onClick={publishBatch}>Publish results <Icon name="arrow" size={16} /></button></div>}
              {batch.status === "PUBLISHED" && <div className="review-footer"><span className="muted-status">These results have been published and can no longer be changed as a draft.</span></div>}
              {batchMode === "draft" && <input ref={fileInput} className="visually-hidden" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleFile} />}
            </section>
          ) : !workspaceLoading ? <div className="card loading-card">No batch is selected. Choose a queue or return to your results workspace.</div> : null}
        </div>
      </main>
      {correctionEntry && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setCorrectionEntry(null); }}><section className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="published-correction-title"><div className="modal-heading"><div><span className="eyebrow">PUBLISHED RESULT CORRECTION</span><h2 id="published-correction-title">Request a score change</h2></div><button className="icon-button" onClick={() => setCorrectionEntry(null)} aria-label="Close" disabled={busy}><Icon name="close" /></button></div><div className="student-ident"><span className="student-avatar large-avatar">{correctionEntry.student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><span><strong>{correctionEntry.student.name}</strong><small>{correctionEntry.student.admissionNumber} · Current version {correctionEntry.version}</small></span></div><form onSubmit={requestPublishedCorrection}><div className="score-inputs">{correctionEntry.scores.map(({ score, gradingComponent }) => <label className="field" key={gradingComponent.id}><span>{gradingComponent.name || gradingComponent.code} <small>Max {formatScore(gradingComponent.maxScore)}</small></span><input type="number" min="0" max={Number(gradingComponent.maxScore)} step="0.01" value={correctionScores[gradingComponent.id] ?? String(score)} onChange={(event) => setCorrectionScores({ ...correctionScores, [gradingComponent.id]: event.target.value })} required /></label>)}</div><label className="field"><span>Reason for correction</span><textarea value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} minLength={5} maxLength={500} placeholder="Explain why this published score needs to change" required /></label><p className="decision-copy">The published result will not change until two different administrators approve this request.</p><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setCorrectionEntry(null)} disabled={busy}>Cancel</button><button className="button button-primary" disabled={busy || correctionReason.trim().length < 5}>{busy ? "Submitting request..." : "Submit for review"} <Icon name="arrow" size={16} /></button></div></form></section></div>}
      {correctionDecisionPrompt && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setCorrectionDecisionPrompt(null); }}><section className="edit-modal decision-modal" role="dialog" aria-modal="true" aria-labelledby="correction-decision-title"><div className="modal-heading"><div><span className="eyebrow">{correctionDecisionPrompt.stage === "review" ? "CORRECTION · STAGE 1" : "CORRECTION · STAGE 2"}</span><h2 id="correction-decision-title">{correctionDecisionPrompt.decision === "REJECT" ? "Reject this correction?" : correctionDecisionPrompt.stage === "review" ? "Approve for final review?" : "Approve and apply correction?"}</h2></div><button className="icon-button" onClick={() => setCorrectionDecisionPrompt(null)} aria-label="Close" disabled={busy}><Icon name="close" /></button></div><p className="decision-copy">{correctionDecisionPrompt.decision === "REJECT" ? "A rejection reason will be recorded in the audit trail." : correctionDecisionPrompt.stage === "review" ? "A different administrator must make the final approval." : "This will update the published scores and create a new result version."}</p><form onSubmit={decideCorrection}>{correctionDecisionPrompt.decision === "REJECT" ? <label className="field"><span>Reason for rejection <small>Required</small></span><textarea value={correctionDecisionReason} onChange={(event) => setCorrectionDecisionReason(event.target.value)} minLength={5} maxLength={500} placeholder="Explain why the request is being rejected" required /></label> : <label className="field"><span>Review note <small>Optional</small></span><textarea value={correctionDecisionReason} onChange={(event) => setCorrectionDecisionReason(event.target.value)} minLength={correctionDecisionReason ? 5 : undefined} maxLength={500} placeholder="Add a note for the audit record" /></label>}<div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setCorrectionDecisionPrompt(null)} disabled={busy}>Cancel</button><button className={`button ${correctionDecisionPrompt.decision === "REJECT" ? "button-danger" : "button-primary"}`} disabled={busy || (correctionDecisionPrompt.decision === "REJECT" && correctionDecisionReason.trim().length < 5)}>{busy ? "Saving decision..." : correctionDecisionPrompt.decision === "REJECT" ? "Confirm rejection" : correctionDecisionPrompt.stage === "review" ? "Approve stage 1" : "Approve & apply"} <Icon name={correctionDecisionPrompt.decision === "REJECT" ? "close" : "check"} size={16} /></button></div></form></section></div>}
      {editEntry && batch && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditEntry(null); }}><section className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-title"><div className="modal-heading"><div><span className="eyebrow">DRAFT SCORE CORRECTION</span><h2 id="edit-title">Edit student score</h2></div><button className="icon-button" onClick={() => setEditEntry(null)} aria-label="Close"><Icon name="close" /></button></div><div className="student-ident"><span className="student-avatar large-avatar">{editEntry.student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><span><strong>{editEntry.student.name}</strong><small>{editEntry.student.admissionNumber}</small></span></div><form onSubmit={saveCorrection}><div className="score-inputs">{batch.gradingScheme.components.map((component) => <label className="field" key={component.id}><span>{component.name || component.code} <small>Max {formatScore(component.maxScore)}</small></span><input type="number" min="0" max={Number(component.maxScore)} step="0.01" value={editScores[component.id] ?? ""} onChange={(event) => setEditScores({ ...editScores, [component.id]: event.target.value })} required /></label>)}</div><label className="field"><span>Reason for correction</span><textarea value={editReason} onChange={(event) => setEditReason(event.target.value)} minLength={5} maxLength={500} placeholder="Briefly explain why this score is being changed" required /></label><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setEditEntry(null)}>Cancel</button><button className="button button-primary" disabled={busy || editReason.trim().length < 5}>{busy ? "Saving..." : "Save correction"} <Icon name="check" size={16} /></button></div></form></section></div>}
      {decisionPrompt && batch && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDecisionPrompt(null); }}><section className="edit-modal decision-modal" role="dialog" aria-modal="true" aria-labelledby="decision-title"><div className="modal-heading"><div><span className="eyebrow">{decisionPrompt.mode === "vetting" ? "GATE 1 · VETTING" : "GATE 2 · APPROVAL"}</span><h2 id="decision-title">{decisionPrompt.decision === "REJECT" ? "Return this batch?" : decisionPrompt.mode === "vetting" ? "Approve for admin review?" : "Approve this batch?"}</h2></div><button className="icon-button" onClick={() => setDecisionPrompt(null)} aria-label="Close" disabled={busy}><Icon name="close" /></button></div><p className="decision-copy">{decisionPrompt.decision === "REJECT" ? "The batch will return to draft so the owner can correct and resubmit it." : decisionPrompt.mode === "vetting" ? "This batch will move to the School Admin approval queue." : "This batch will move to the publishing queue."}</p><form onSubmit={decideBatch}>{decisionPrompt.decision === "REJECT" ? <label className="field"><span>Reason for rejection <small>Required</small></span><textarea value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} minLength={5} maxLength={500} placeholder="Explain what needs to be corrected" required /></label> : <label className="field"><span>Review note <small>Optional</small></span><textarea value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} minLength={decisionReason ? 5 : undefined} maxLength={500} placeholder="Add a note for the audit record" /></label>}<div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setDecisionPrompt(null)} disabled={busy}>Cancel</button><button className={`button ${decisionPrompt.decision === "REJECT" ? "button-danger" : "button-primary"}`} disabled={busy || (decisionPrompt.decision === "REJECT" && decisionReason.trim().length < 5)}>{busy ? "Saving decision..." : decisionPrompt.decision === "REJECT" ? "Confirm rejection" : "Confirm approval"} <Icon name={decisionPrompt.decision === "REJECT" ? "close" : "check"} size={16} /></button></div></form></section></div>}
    </div>
  );
}
