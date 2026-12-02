"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ROUTES } from "@/lib/access";
import type {
  ImportErrorCode,
  ImportStats,
  ImportTotals,
  WorkerInMessage,
  WorkerOutMessage,
} from "@/lib/import/messages";
import { validateImportFile, type FileProblem } from "@/lib/import/validate-file";

type Status =
  | { name: "idle" }
  | { name: "running"; phase: "starting" }
  | { name: "running"; phase: "reading"; pass: 1 | 2; percent: number }
  | { name: "running"; phase: "uploading"; batch: number; batches: number }
  | { name: "cancelling" }
  | { name: "cancelled" }
  | { name: "done"; totals: ImportTotals; stats: ImportStats }
  | { name: "error"; code: ImportErrorCode };

/** If the worker does not confirm a cancel in this time, it is stopped. */
const CANCEL_GRACE_MS = 3000;
const KINDS = ["workouts", "dailyMetrics", "series"] as const;

export function ImportForm() {
  const t = useTranslations("import");
  const [status, setStatus] = useState<Status>({ name: "idle" });
  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<FileProblem | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const cancelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function clearCancelTimer() {
    if (cancelTimer.current) clearTimeout(cancelTimer.current);
    cancelTimer.current = null;
  }

  function stopWorker() {
    clearCancelTimer();
    workerRef.current?.terminate();
    workerRef.current = null;
  }

  // Stop the worker if the user leaves the page.
  useEffect(() => {
    return () => {
      if (cancelTimer.current) clearTimeout(cancelTimer.current);
      cancelTimer.current = null;
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    setFile(chosen);
    setFileProblem(chosen ? validateImportFile(chosen) : null);
  }

  function handleMessage(message: WorkerOutMessage) {
    switch (message.type) {
      case "progress":
        // Late progress messages must not undo a cancel.
        setStatus((current) =>
          current.name === "cancelling"
            ? current
            : message.phase === "reading"
              ? { name: "running", phase: "reading", pass: message.pass, percent: message.percent }
              : { name: "running", phase: "uploading", batch: message.batch, batches: message.batches },
        );
        return;
      case "done":
        stopWorker();
        setStatus({ name: "done", totals: message.totals, stats: message.stats });
        return;
      case "error":
        stopWorker();
        setStatus({ name: "error", code: message.code });
        return;
      case "cancelled":
        stopWorker();
        setStatus({ name: "cancelled" });
        return;
    }
  }

  function start(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    const problem = validateImportFile(file);
    setFileProblem(problem);
    if (problem) return;

    stopWorker();
    setStatus({ name: "running", phase: "starting" });
    const worker = new Worker(new URL("../../workers/health-import.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (e: MessageEvent<WorkerOutMessage>) => handleMessage(e.data);
    worker.onerror = () => {
      stopWorker();
      setStatus({ name: "error", code: "unknown" });
    };
    worker.postMessage({ type: "start", file } satisfies WorkerInMessage);
  }

  function cancel() {
    if (!workerRef.current) return;
    setStatus({ name: "cancelling" });
    workerRef.current.postMessage({ type: "cancel" } satisfies WorkerInMessage);
    clearCancelTimer();
    cancelTimer.current = setTimeout(() => {
      stopWorker();
      setStatus({ name: "cancelled" });
    }, CANCEL_GRACE_MS);
  }

  function reset() {
    setStatus({ name: "idle" });
    setFile(null);
    setFileProblem(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  const busy = status.name === "running" || status.name === "cancelling";

  if (status.name === "done") {
    const { totals, stats } = status;
    return (
      <div className="stack">
        <div role="status">
          <h2>{t("doneTitle")}</h2>
          <p className="muted" style={{ margin: 0 }}>
            {t("doneIntro")}
          </p>
        </div>
        <div className="table-scroll">
          <table className="summary">
            <caption className="sr-only">{t("summary.caption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("summary.kind")}</th>
                <th scope="col">{t("summary.new")}</th>
                <th scope="col">{t("summary.updated")}</th>
                <th scope="col">{t("summary.unchanged")}</th>
              </tr>
            </thead>
            <tbody>
              {KINDS.map((kind) => (
                <tr key={kind}>
                  <th scope="row">{t(`summary.${kind}`)}</th>
                  <td>{totals[kind].inserted}</td>
                  <td>{totals[kind].updated}</td>
                  <td>{totals[kind].skipped}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {stats.skippedWorkouts > 0 && (
          <p className="muted small" style={{ margin: 0 }}>
            {t("skippedWorkouts", { count: stats.skippedWorkouts })}
          </p>
        )}
        <div className="actions">
          <Link href={ROUTES.dashboard} className="button primary">
            {t("toDashboard")}
          </Link>
          <button type="button" className="link" onClick={reset}>
            {t("importAnother")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={start} className="stack" noValidate>
      <div className="stack" style={{ gap: 8 }}>
        <label htmlFor="health-file">{t("fileLabel")}</label>
        <input
          ref={inputRef}
          id="health-file"
          type="file"
          accept=".xml,text/xml,application/xml"
          disabled={busy}
          onChange={onFileChange}
          aria-invalid={fileProblem ? true : undefined}
          aria-describedby={fileProblem ? "health-file-error" : undefined}
        />
        {fileProblem && (
          <p id="health-file-error" className="error small" role="alert" style={{ margin: 0 }}>
            {t(`fileErrors.${fileProblem}`)}
          </p>
        )}
      </div>

      {status.name === "error" && (
        <p className="error" role="alert" style={{ margin: 0 }}>
          {t(`errors.${status.code}`)}
        </p>
      )}
      {status.name === "cancelled" && (
        <p className="notice" role="status" style={{ margin: 0 }}>
          {t("cancelled")}
        </p>
      )}

      {busy && <ProgressView status={status} />}

      <div className="actions">
        {busy ? (
          <button type="button" className="secondary" onClick={cancel} disabled={status.name === "cancelling"}>
            {t("cancel")}
          </button>
        ) : (
          <button type="submit" className="primary" disabled={!file || fileProblem !== null}>
            {status.name === "error" ? t("tryAgain") : t("start")}
          </button>
        )}
        <Link href={ROUTES.dashboard} className="muted small">
          {t("toDashboard")}
        </Link>
      </div>
    </form>
  );
}

function ProgressView({ status }: { status: Status }) {
  const t = useTranslations("import");

  let text: string;
  let value: number | undefined;
  if (status.name === "cancelling") {
    text = t("cancelling");
  } else if (status.name === "running" && status.phase === "reading") {
    text = t(status.pass === 1 ? "readingPass1" : "readingPass2", { percent: status.percent });
    value = status.percent;
  } else if (status.name === "running" && status.phase === "uploading") {
    text = t("uploading", { batch: status.batch, batches: status.batches });
    value = Math.round(((status.batch - 1) / status.batches) * 100);
  } else {
    text = t("starting");
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      {/* No value means an indeterminate bar. */}
      <progress className="progress" max={100} value={value} aria-label={t("progressLabel")} />
      <p role="status" style={{ margin: 0 }}>
        {text}
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        {t("keepOpen")}
      </p>
    </div>
  );
}
