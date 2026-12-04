"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";

type Session = {
  accessToken: string;
};

type Assignment = {
  id: string;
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
  entries: BatchEntry[];
  teacherAssignment: Assignment;
  gradingScheme: GradingScheme;
};

type ApiError = { message?: string; code?: string };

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
  const [assignmentId, setAssignmentId] = useState("");
  const [schemeId, setSchemeId] = useState("");
  const [batch, setBatch] = useState<DraftBatch | null>(null);
  const [importErrors, setImportErrors] = useState<ImportError[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<"import" | "review">("import");
  const [editEntry, setEditEntry] = useState<BatchEntry | null>(null);
  const [editScores, setEditScores] = useState<Record<string, string>>({});
  const [editReason, setEditReason] = useState("");
  const [query, setQuery] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedAssignment = assignments.find((item) => item.id === assignmentId);
  const selectedScheme = schemes.find((item) => item.id === schemeId);

  const filteredEntries = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (batch?.entries ?? []).filter((entry) =>
      `${entry.student.name} ${entry.student.admissionNumber}`.toLowerCase().includes(term),
    );
  }, [batch, query]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    Promise.all([
      api<Assignment[]>("/api/v1/academic/teacher-assignments", session.accessToken),
      api<GradingScheme[]>("/api/v1/academic/grading-schemes", session.accessToken),
    ])
      .then(([nextAssignments, nextSchemes]) => {
        if (!active) return;
        setAssignments(nextAssignments);
        setSchemes(nextSchemes);
        if (nextAssignments.length) setAssignmentId(nextAssignments[0].id);
        if (nextSchemes.length) setSchemeId(nextSchemes[0].id);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load school data.");
      });
    return () => { active = false; };
  }, [session]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<Session>("/api/v1/auth/login", undefined, {
        method: "POST",
        body: JSON.stringify({ email, password, deviceName: "Schools Hubs Web" }),
      });
      setSession(result);
      setPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const loadBatch = async (id: string) => {
    if (!session) return;
    const result = await api<DraftBatch>(`/api/v1/results/batches/${id}`, session.accessToken);
    setBatch(result);
    setActiveTab("review");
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
        <nav className="side-nav">
          <button><Icon name="grid" /> Overview</button>
          <button><Icon name="users" /> Students</button>
          <button><Icon name="book" /> Academics</button>
          <button className="selected"><Icon name="chart" /> Results <span className="nav-dot" /></button>
        </nav>
        <p className="nav-label nav-label-lower">MANAGE</p>
        <nav className="side-nav">
          <button><Icon name="settings" /> Settings</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-spark">✳</span><strong>Need a hand?</strong><small>Visit the help centre for tips and guides.</small><button>Get support <Icon name="arrow" size={15} /></button></div>
          <button className="profile" onClick={() => { setSession(null); setBatch(null); setAssignments([]); setSchemes([]); }}>
            <span className="profile-avatar">{email.slice(0, 1).toUpperCase() || "A"}</span><span className="profile-text"><strong>{email || "School admin"}</strong><small>School administrator</small></span><Icon name="logout" size={17} />
          </button>
        </div>
      </aside>
      <main className="main-panel">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> Results <span>/</span> <strong>{activeTab === "review" && batch ? "Draft review" : "Import results"}</strong></div><div className="top-actions"><span className="term-indicator"><span className="green-dot" /> {selectedAssignment ? `${selectedAssignment.term.session.name} Academic session` : "School academic session"}</span><button aria-label="Notifications" className="icon-button"><Icon name="bell" /></button><span className="top-avatar">{email.slice(0, 1).toUpperCase() || "A"}</span></div></header>
        <div className="content">
          <div className="page-heading"><div><p className="eyebrow">ASSESSMENT WORKSPACE</p><h1>Results management</h1><p className="subtitle">Bring your marks in, check every score, and move results forward with confidence.</p></div><button className="button button-quiet" onClick={() => fileInput.current?.click()}><Icon name="upload" size={17} /> Import scores</button></div>
          {(error || notice) && <div className={error ? "notice notice-error" : "notice notice-success"} role={error ? "alert" : "status"}><span>{error || notice}</span><button onClick={() => { setError(""); setNotice(""); }} aria-label="Dismiss"><Icon name="close" size={16} /></button></div>}
          <section className="workflow-steps" aria-label="Results workflow">
            <button className={`workflow-step ${activeTab === "import" ? "step-current" : batch ? "step-done" : ""}`} onClick={() => setActiveTab("import")}><span className="step-number">{batch && activeTab !== "import" ? <Icon name="check" size={15} /> : "1"}</span><span><strong>Import scores</strong><small>Upload a score sheet</small></span></button>
            <span className="step-connector" />
            <button className={`workflow-step ${activeTab === "review" ? "step-current" : ""}`} onClick={() => batch && setActiveTab("review")} disabled={!batch}><span className="step-number">2</span><span><strong>Review draft</strong><small>Check and correct entries</small></span></button>
            <span className="step-connector" />
            <div className="workflow-step"><span className="step-number">3</span><span><strong>Submit for vetting</strong><small>Send for approval</small></span></div>
          </section>
          {activeTab === "import" || !batch ? (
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
          ) : (
            <section className="card review-card">
              <div className="review-toolbar"><div><div className="card-title-row"><span className="section-icon"><Icon name="file" /></span><div><h2>Review draft scores</h2><p>{batch.teacherAssignment.subject.name} · {batch.teacherAssignment.classArm.schoolClass.name} {batch.teacherAssignment.classArm.name} · {batch.teacherAssignment.term.name}</p></div></div></div><div className="draft-status"><span className={batch.status === "DRAFT" ? "status-dot" : "status-dot status-submitted"} />{batch.status.replaceAll("_", " ")}</div></div>
              <div className="review-summary"><div><strong>{batch.entries.length}</strong><span>students in draft</span></div><div><strong>{batch.gradingScheme.components.length}</strong><span>score components</span></div><div><strong>{batch.entries.length ? formatScore(batch.entries.reduce((sum, entry) => sum + Number(entry.totalScore), 0) / batch.entries.length) : "—"}</strong><span>class average</span></div><div className="summary-scheme"><small>GRADING SCHEME</small><strong>{batch.gradingScheme.name}</strong></div></div>
              <div className="table-actions"><div className="search-box"><Icon name="search" size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search students..." /></div><button className="button button-quiet" onClick={() => fileInput.current?.click()}><Icon name="upload" size={16} /> Add more scores</button></div>
              <div className="table-wrap"><table><thead><tr><th>STUDENT</th><th>ADMISSION NO.</th>{batch.gradingScheme.components.map((component) => <th key={component.id}>{component.code.toUpperCase()} <span className="th-max">/ {formatScore(component.maxScore)}</span></th>)}<th>TOTAL</th><th /></tr></thead><tbody>{filteredEntries.map((entry) => <tr key={entry.id}><td><span className="student-avatar">{entry.student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><strong>{entry.student.name}</strong></td><td className="admission">{entry.student.admissionNumber}</td>{batch.gradingScheme.components.map((component) => <td key={component.id}>{formatScore(entry.scores.find((item) => item.gradingComponent.id === component.id)?.score ?? 0)}</td>)}<td><span className="total-score">{formatScore(entry.totalScore)}</span></td><td><button className="edit-button" onClick={() => openEditor(entry)}>Edit</button></td></tr>)}</tbody></table>{filteredEntries.length === 0 && <div className="empty-table">No students match your search.</div>}</div>
              {batch.status === "DRAFT" && <div className="review-footer"><span><Icon name="check" size={16} /> Changes are saved with a record of who made them.</span><button className="button button-primary" disabled={busy || batch.entries.length === 0} onClick={submitDraft}>Submit for vetting <Icon name="arrow" size={17} /></button></div>}
              {batch.status !== "DRAFT" && <div className="review-footer"><span className="muted-status">This batch has moved on to the approval workflow.</span><button className="button button-quiet" onClick={() => setActiveTab("import")}>Import another batch</button></div>}
              <input ref={fileInput} className="visually-hidden" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleFile} />
            </section>
          )}
        </div>
      </main>
      {editEntry && batch && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditEntry(null); }}><section className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-title"><div className="modal-heading"><div><span className="eyebrow">DRAFT SCORE CORRECTION</span><h2 id="edit-title">Edit student score</h2></div><button className="icon-button" onClick={() => setEditEntry(null)} aria-label="Close"><Icon name="close" /></button></div><div className="student-ident"><span className="student-avatar large-avatar">{editEntry.student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><span><strong>{editEntry.student.name}</strong><small>{editEntry.student.admissionNumber}</small></span></div><form onSubmit={saveCorrection}><div className="score-inputs">{batch.gradingScheme.components.map((component) => <label className="field" key={component.id}><span>{component.name || component.code} <small>Max {formatScore(component.maxScore)}</small></span><input type="number" min="0" max={Number(component.maxScore)} step="0.01" value={editScores[component.id] ?? ""} onChange={(event) => setEditScores({ ...editScores, [component.id]: event.target.value })} required /></label>)}</div><label className="field"><span>Reason for correction</span><textarea value={editReason} onChange={(event) => setEditReason(event.target.value)} minLength={5} maxLength={500} placeholder="Briefly explain why this score is being changed" required /></label><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setEditEntry(null)}>Cancel</button><button className="button button-primary" disabled={busy || editReason.trim().length < 5}>{busy ? "Saving..." : "Save correction"} <Icon name="check" size={16} /></button></div></form></section></div>}
    </div>
  );
}
