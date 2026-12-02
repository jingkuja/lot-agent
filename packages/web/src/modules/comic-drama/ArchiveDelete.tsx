import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.js";

type ArchiveEntry = { id: string; name: string; parentId?: string };
type DeleteFailure = { id: string; name: string; reason: string };

export function useArchiveDelete<T extends ArchiveEntry>({
  scope, entries, remove, afterDelete, describeError, blocked = false, confirmMessage,
}: {
  scope: string;
  entries: readonly T[];
  remove: (entry: T) => Promise<unknown>;
  afterDelete: (removed: ReadonlySet<string>) => void;
  describeError: (error: unknown) => string;
  blocked?: boolean;
  confirmMessage?: (entries: readonly T[], batch: boolean) => string;
}) {
  const { t } = useI18n();
  const [selection, setSelection] = useState({ scope, ids: new Set<string>(), failures: [] as DeleteFailure[] });
  const [pending, setPending] = useState(false);
  const deleting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  if (selection.scope !== scope) setSelection({ scope, ids: new Set(), failures: [] });

  const busy = pending || blocked;
  const selected = selection.scope === scope ? entries.filter(entry => selection.ids.has(entry.id)) : [];
  const toggle = (id: string, checked: boolean) => {
    if (busy || deleting.current) return;
    setSelection(current => {
      const ids = new Set(current.ids);
      if (checked) ids.add(id);
      else ids.delete(id);
      return { ...current, ids };
    });
  };

  const perform = async (chosen: readonly T[], batch: boolean) => {
    if (busy || deleting.current || !chosen.length) return;
    const message = confirmMessage?.(chosen, batch) ?? (batch
      ? t("确定删除所选 {0} 项？删除后无法恢复。", [chosen.length])
      : t("确定永久删除“{0}”吗？删除后无法恢复。", [chosen[0].name]));
    if (!window.confirm(message)) return;

    const chosenIds = new Set(chosen.map(entry => entry.id));
    const removed = new Set<string>();
    const failures: DeleteFailure[] = [];
    deleting.current = true;
    setPending(true);
    setSelection(current => ({ ...current, failures: [] }));
    try {
      for (const entry of chosen) {
        if (!mounted.current) return;
        if (entry.parentId && chosenIds.has(entry.parentId)) continue;
        try {
          await remove(entry);
          removed.add(entry.id);
        } catch (reason) {
          failures.push({ id: entry.id, name: entry.name, reason: describeError(reason) });
        }
      }
      if (!mounted.current) return;
      for (const entry of entries) {
        if (entry.parentId && removed.has(entry.parentId)) removed.add(entry.id);
      }
      setSelection(current => current.scope === scope
        ? { ...current, ids: new Set([...current.ids].filter(id => !removed.has(id))), failures }
        : current);
      afterDelete(removed);
    } finally {
      deleting.current = false;
      if (mounted.current) setPending(false);
    }
  };

  return {
    busy,
    pending,
    selectedIds: selection.ids,
    count: selected.length,
    failures: selection.failures,
    toggle,
    deleteOne: (id: string) => perform(entries.filter(entry => entry.id === id), false),
    deleteSelected: () => perform(selected, true),
  };
}

type ArchiveDeletion = ReturnType<typeof useArchiveDelete>;

export function ArchiveDeleteButton({ deletion }: { deletion: ArchiveDeletion }) {
  const { t } = useI18n();
  return <button type="button" className="comic-btn-danger" disabled={deletion.busy || deletion.count === 0}
    onClick={() => void deletion.deleteSelected()}>
    {deletion.pending ? t("删除中…") : deletion.count > 0 ? t("批量删除（{0}）", [deletion.count]) : t("批量删除")}
  </button>;
}

export function ArchiveDeleteItem({ id, name, deletion, label = "删除" }: {
  id: string;
  name: string;
  deletion: ArchiveDeletion;
  label?: string;
}) {
  const { t } = useI18n();
  return <>
    <input type="checkbox" className="comic-archive-checkbox" aria-label={t("选择「{0}」", [name])}
      checked={deletion.selectedIds.has(id)} disabled={deletion.busy} onChange={event => deletion.toggle(id, event.target.checked)} />
    <button type="button" className="comic-btn-danger" aria-label={t("删除「{0}」", [name])}
      disabled={deletion.busy} onClick={() => void deletion.deleteOne(id)}>{t(label)}</button>
  </>;
}

export function ArchiveDeleteErrors({ deletion }: { deletion: ArchiveDeletion }) {
  const { t } = useI18n();
  if (!deletion.failures.length) return null;
  return <ul className="comic-error comic-archive-errors" role="alert">
    {deletion.failures.map(({ id, name, reason }) => <li key={id}>{t("「{0}」删除失败。{1}", [name, t(reason)])}</li>)}
  </ul>;
}
