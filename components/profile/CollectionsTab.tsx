"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { FolderOpen, Loader2, Lock, Plus, Trash2 } from "lucide-react";
import { EmptyState, Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { createCollection, deleteCollection, getUserCollections } from "@/lib/collections";
import { useMangaSummaries } from "@/hooks/useMangaSummaries";
import { proxyImg } from "@/lib/manga-api";
import type { Collection } from "@/types";

/** One collection card — its own tiny component so it can resolve its own cover art (the first
 * work's cover) independently instead of the whole tab waiting on every collection's lookup. */
function CollectionCard({ collection, onDeleted }: { collection: Collection; onDeleted: (id: string) => void }) {
  const coverId = collection.coverWorkId ?? collection.workIds[0];
  const { items } = useMangaSummaries(coverId ? [coverId] : []);
  const cover = items[0];
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleDelete() {
    setDeleting(true);
    try {
      await deleteCollection(collection.id);
      onDeleted(collection.id);
      toast.success("Collection deleted.");
    } catch {
      toast.error("Couldn't delete that collection.");
    } finally {
      setDeleting(false);
      setConfirmOpen(false);
    }
  }

  return (
    <div className="group relative overflow-hidden rounded-xl border border-bg4 bg-bg2">
      <Link href={`/collection/${collection.id}`}>
        <div className="aspect-[3/2] overflow-hidden bg-bg3">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              loading="lazy"
              src={proxyImg(cover.image)}
              alt=""
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted">
              <FolderOpen className="h-8 w-8" />
            </div>
          )}
        </div>
        <div className="p-3">
          <div className="flex items-center gap-1.5">
            <p className="truncate font-syne text-sm font-semibold text-text">{collection.name}</p>
            {!collection.isPublic && <Lock className="h-3 w-3 shrink-0 text-muted" />}
          </div>
          <p className="mt-0.5 font-noto text-[11px] text-muted">
            {collection.workIds.length} work{collection.workIds.length === 1 ? "" : "s"}
          </p>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => setConfirmOpen(true)}
        aria-label="Delete collection"
        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-ivory opacity-0 transition-opacity group-hover:opacity-100"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Delete this collection?">
        <div className="flex flex-col gap-4">
          <p className="font-noto text-sm text-text">
            &quot;{collection.name}&quot; will be removed. The works themselves stay in your library.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmOpen(false)} className="btn-ghost text-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="inline-flex items-center gap-2 rounded-full bg-clay px-5 py-2.5 font-syne text-sm font-semibold text-ivory hover:bg-clay2 disabled:opacity-50"
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** Missing Features sprint, Part 2 — profile "Collections" tab: cards for every reading list the
 * signed-in user has created via the bookmark flow's AddToCollectionSheet. */
export default function CollectionsTab() {
  const { user } = useAuth();
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!user) {
      setCollections([]);
      return;
    }
    getUserCollections(user.uid).then(setCollections);
  }, [user]);

  async function handleCreate() {
    if (!user || !name.trim() || creating) return;
    setCreating(true);
    try {
      const id = await createCollection(user.uid, name.trim(), undefined, isPublic);
      setCollections((prev) => [
        { id, uid: user.uid, name: name.trim(), workIds: [], isPublic, createdAt: "", updatedAt: "" },
        ...(prev ?? []),
      ]);
      setName("");
      setIsPublic(false);
      setCreateOpen(false);
      toast.success("Collection created.");
    } catch {
      toast.error("Couldn't create that collection.");
    } finally {
      setCreating(false);
    }
  }

  if (collections === null) {
    return (
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="aspect-[3/2] animate-pulse rounded-xl bg-bg3" />
        ))}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-syne text-sm font-semibold text-text">Your Collections</h3>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-full bg-clay px-3.5 py-1.5 font-syne text-xs font-semibold text-ivory hover:bg-clay2"
        >
          <Plus className="h-3.5 w-3.5" /> New Collection
        </button>
      </div>

      {collections.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="h-6 w-6 text-muted" />}
          title="No Collections Yet"
          description="Group your bookmarked titles into themed reading lists."
          action={
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary">
              Create a Collection
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {collections.map((c) => (
            <CollectionCard key={c.id} collection={c} onDeleted={(id) => setCollections((prev) => (prev ?? []).filter((x) => x.id !== id))} />
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New collection">
        <div className="flex flex-col gap-4">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 80))}
            placeholder="Collection name"
            autoFocus
            className="input-base w-full"
          />
          <label className="flex items-center gap-2 font-noto text-sm text-muted">
            <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="h-4 w-4 accent-clay" />
            Make this collection public (visible on your profile)
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-ghost text-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCreate}
              disabled={!name.trim() || creating}
              className="inline-flex items-center gap-2 rounded-full bg-clay px-5 py-2.5 font-syne text-sm font-semibold text-ivory hover:bg-clay2 disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
