"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FolderPlus, Loader2, Lock, Plus } from "lucide-react";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { addToCollection, createCollection, getUserCollections, removeFromCollection } from "@/lib/collections";
import type { Collection } from "@/types";

export interface AddToCollectionSheetProps {
  open: boolean;
  onClose: () => void;
  workId: string;
}

/** Missing Features sprint, Part 2: the bottom-sheet the bookmark flow opens instead of (or
 * alongside) the plain "Add to Library" toggle — lists every collection the signed-in user owns
 * with a checkbox for whether `workId` is already in it, and a "New Collection +" row that creates
 * one inline without leaving the sheet. A work can sit in any number of collections at once. */
export default function AddToCollectionSheet({ open, onClose, workId }: AddToCollectionSheetProps) {
  const { user } = useAuth();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !user) return;
    setLoading(true);
    getUserCollections(user.uid)
      .then(setCollections)
      .finally(() => setLoading(false));
  }, [open, user]);

  async function toggle(c: Collection) {
    if (busyId) return;
    const inIt = c.workIds.includes(workId);
    setBusyId(c.id);
    setCollections((prev) =>
      prev.map((x) => (x.id === c.id ? { ...x, workIds: inIt ? x.workIds.filter((w) => w !== workId) : [...x.workIds, workId] } : x))
    );
    try {
      if (inIt) await removeFromCollection(c.id, workId);
      else await addToCollection(c.id, workId);
    } catch {
      toast.error("Couldn't update that collection.");
      setCollections((prev) =>
        prev.map((x) => (x.id === c.id ? { ...x, workIds: inIt ? [...x.workIds, workId] : x.workIds.filter((w) => w !== workId) } : x))
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreate() {
    if (!user || !newName.trim() || creating) return;
    setCreating(true);
    try {
      const id = await createCollection(user.uid, newName.trim());
      await addToCollection(id, workId);
      setCollections((prev) => [{ id, uid: user.uid, name: newName.trim(), workIds: [workId], isPublic: false, createdAt: "", updatedAt: "" }, ...prev]);
      setNewName("");
      toast.success("Collection created.");
    } catch {
      toast.error("Couldn't create that collection.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add to collection">
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-muted" />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {collections.length === 0 && (
            <p className="mb-2 font-noto text-sm text-muted">No collections yet — create your first one below.</p>
          )}
          {collections.map((c) => {
            const checked = c.workIds.includes(workId);
            return (
              <label
                key={c.id}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-bg4 px-3 py-2.5 hover:border-clay"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busyId === c.id}
                  onChange={() => toggle(c)}
                  className="h-4 w-4 accent-clay"
                />
                <span className="min-w-0 flex-1 truncate font-noto text-sm text-text">{c.name}</span>
                {!c.isPublic && <Lock className="h-3.5 w-3.5 shrink-0 text-muted" />}
                <span className="shrink-0 font-noto text-[11px] text-muted">{c.workIds.length}</span>
              </label>
            );
          })}

          <div className="mt-2 flex items-center gap-2 border-t border-bg4 pt-3">
            <FolderPlus className="h-4 w-4 shrink-0 text-muted" />
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value.slice(0, 80))}
              onKeyDown={(e) => e.key === "Enter" && handleCreate()}
              placeholder="New collection name"
              className="input-base flex-1"
            />
            <button
              type="button"
              onClick={handleCreate}
              disabled={!newName.trim() || creating}
              aria-label="Create collection"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-clay text-ivory disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
