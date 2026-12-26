"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "./modal";
import { useI18n } from "@/lib/i18n/context";
import { refreshTransferredRoutines } from "@/lib/offline-sync";
import { downloadRoutines, uploadRoutines } from "@/lib/routine-transfer-actions";
import {
  MAX_FILE_ROUTINES, MAX_ROUTINE_FILE_BYTES, parseRoutineFile, type RoutineFile,
} from "@/lib/routine-file";

type Choice = { id: string; title: string; exercise_count: number };

function needsAppUpdate() {
  return (/ForteAndroid\//.test(navigator.userAgent) && !Reflect.get(window, "ForteRoutineFiles")) ||
    (/ForteIOS\//.test(navigator.userAgent) && !Reflect.get(window, "webkit")?.messageHandlers?.forteRoutineFile);
}

function download(contents: string) {
  const android = Reflect.get(window, "ForteRoutineFiles") as { save: (text: string) => void } | undefined;
  const ios = Reflect.get(window, "webkit")?.messageHandlers?.forteRoutineFile;
  if (android) return android.save(contents);
  if (ios) return ios.postMessage(contents);

  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "routines-" + new Date().toISOString().slice(0, 10) + ".forte.json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function RoutineFiles({ ownerId, routines, exportOnly = false }: {
  ownerId: string;
  routines: Choice[];
  exportOnly?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<RoutineFile | "export" | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const exporting = dialog === "export";
  const choices = dialog && !exporting
    ? dialog.routines.map((r, i) => ({ id: String(i), title: r.title, exercise_count: r.exercises.length }))
    : routines;

  function openExport() {
    if (needsAppUpdate()) return setError(t("routines.files.update"));
    setSelected(routines.length === 1 ? [routines[0].id] : []);
    setNotice("");
    setError("");
    setDialog("export");
  }

  async function preview(file: File) {
    setError("");
    setNotice("");
    if (file.size > MAX_ROUTINE_FILE_BYTES) {
      setError(t("routines.files.tooLarge"));
      return;
    }
    setBusy(true);
    try {
      const data = parseRoutineFile(await file.text());
      if (!data) {
        setError(t("routines.files.invalid"));
        return;
      }
      setSelected(data.routines.map((_, i) => String(i)));
      setDialog(data);
    } catch {
      setError(t("routines.files.invalid"));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (busy || !dialog || !selected.length) return;
    setBusy(true);
    setError("");
    try {
      const ids = choices.filter((c) => selected.includes(c.id)).map((c) => c.id);
      if (dialog === "export") {
        const result = await downloadRoutines(ids);
        if (!result.contents) return setError(result.error ?? t("routines.files.exportError"));
        download(result.contents);
      } else {
        const form = new FormData();
        form.set("expectedOwner", ownerId);
        form.set("contents", JSON.stringify({ ...dialog, routines: ids.map((id) => dialog.routines[Number(id)]) }));
        const result = await uploadRoutines(form);
        if ("error" in result) return setError(result.error);
        const cached = await refreshTransferredRoutines(ownerId, result.ids);
        setNotice([
          result.created ? t("routines.files.added", { count: result.created }) : "",
          result.skipped ? t("routines.files.skipped", { count: result.skipped }) : "",
          cached ? "" : t("routines.files.offlinePending"),
        ].filter(Boolean).join(" "));
        if (result.created) router.refresh();
      }
      setDialog(null);
    } catch {
      setError(t(exporting ? "routines.files.exportError" : "routines.files.importError"));
    } finally {
      setBusy(false);
    }
  }

  const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 text-sm font-medium hover:bg-[var(--bg-surface-hover)] disabled:opacity-50";
  const alert = error && <p role="alert" className="mt-3 text-sm text-[var(--danger-text)]">{error}</p>;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {!exportOnly && (
          <>
            <input
              type="file" accept=".json,application/json" ref={input} hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void preview(file);
              }}
            />
            <button type="button" disabled={busy}
              onClick={() => needsAppUpdate() ? setError(t("routines.files.update")) : input.current?.click()} className={button}>
              <span aria-hidden="true" className="text-lg text-[var(--accent-text)]">↓</span>
              {t("routines.files.import")}
            </button>
          </>
        )}
        {routines.length > 0 && (
          <button type="button" disabled={busy} onClick={openExport} className={button + (exportOnly ? " w-full" : "")}>
            <span aria-hidden="true" className="text-lg text-[var(--accent-text)]">↑</span>
            {t(exportOnly ? "routines.files.single" : "routines.files.export")}
          </button>
        )}
      </div>
      {notice && <p role="status" className="mt-3 text-sm text-[var(--accent-text)]">{notice}</p>}
      {!dialog && alert}
      {dialog && (
        <Modal
          title={t(exporting ? "routines.files.export" : "routines.files.import")}
          variant="training"
          panelClassName="training-picker-modal max-w-md"
          onClose={() => { if (!busy) { setDialog(null); setError(""); } }}
        >
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {t(exporting ? "routines.files.exportHint" : "routines.files.importHint")}
          </p>
          {choices.length > 1 && choices.length <= MAX_FILE_ROUTINES && (
            <button type="button" className="mt-1 min-h-10 self-start text-sm font-medium text-[var(--accent-text)]"
              disabled={busy}
              onClick={() => setSelected(selected.length === choices.length ? [] : choices.map((c) => c.id))}>
              {t(selected.length === choices.length ? "routines.files.clear" : "routines.files.all")}
            </button>
          )}
          <div className="my-3 min-h-0 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-xl border border-[var(--border-subtle)]">
            {choices.map((c) => {
              const checked = selected.includes(c.id);
              return (
                <label key={c.id} className="flex cursor-pointer items-center gap-3 px-3 py-3 hover:bg-[var(--bg-surface-hover)]">
                  <input type="checkbox" checked={checked} className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                    disabled={busy || (!checked && selected.length >= MAX_FILE_ROUTINES)}
                    onChange={() => setSelected(checked ? selected.filter((id) => id !== c.id) : [...selected, c.id])} />
                  <span className="min-w-0">
                    <span className="block break-words text-sm font-semibold">{c.title}</span>
                    <span className="block text-xs text-[var(--text-muted)]">
                      {t("common.plural.exercises", { count: c.exercise_count })}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {alert}
          <button type="button" onClick={confirm} disabled={busy || !selected.length}
            className="training-action min-h-12 w-full rounded-xl px-4 text-sm font-semibold disabled:opacity-50">
            {busy ? t("routines.files.working") :
              t(exporting ? "routines.files.download" : "routines.files.confirm", { count: selected.length })}
          </button>
        </Modal>
      )}
    </div>
  );
}
