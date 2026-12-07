"use client";

import EarlyAccessToggle from "./EarlyAccessToggle";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import {
  ArrowDown, ArrowLeft, ArrowUp, BookOpen, Bold, CloudUpload,
  GripVertical, ImagePlus, Italic, Keyboard,
  Loader2, Maximize2, Minus, Plus, Save, ShieldCheck, Sparkles,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getCreatorWorks } from "@/lib/firestore";
import { isSuspended, suspensionMessage } from "@/lib/suspension";
import { canPriceChapters, FREE_CREATOR_CHAPTERS, MAX_CREATOR_CHAPTER_PRICE } from "@/lib/chapterPricing";
import { uploadImage } from "@/lib/cloudinary";
import {
  addChapter, countWords, estimateReadMinutes, getChapterDrafts, getSeriesChapters,
  publishChapterDraft, saveChapterDraft, setChapterStatus, updateChapter, updateChapterDraft,
} from "@/lib/publishedSeries";
import type { ChapterDraft, CreatorWork, PublishedChapter } from "@/types";

type PageItem = { id: string; name: string; url: string; file?: File };
type Mode = "write" | "split" | "preview";
type Recovery = { chapterNumber: number; title: string; content: string; coinPrice: number; storedAt: number };
const MAX_PAGES = 120;
const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

function inlineMarkup(text: string) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> :
    part.startsWith("*") && part.endsWith("*") ? <em key={i}>{part.slice(1, -1)}</em> :
    <span key={i}>{part}</span>
  );
}

function ProsePreview({ content, title }: { content: string; title: string }) {
  return (
    <article className="mx-auto max-w-[660px] px-5 py-10 sm:px-10 sm:py-14">
      <p className="mb-6 font-syne text-[10px] font-semibold uppercase tracking-[0.3em] text-clay2">Reader preview</p>
      <h2 className="mb-10 font-cinzel text-3xl leading-snug text-text">{title || "Untitled chapter"}</h2>
      {content.trim() ? content.trim().split(/\n\s*\n/).map((paragraph, i) => (
        paragraph.startsWith("## ") ?
          <h3 key={i} className="mb-5 mt-9 font-cinzel text-xl text-text">{inlineMarkup(paragraph.slice(3))}</h3> :
          paragraph.trim() === "---" ?
            <div key={i} className="my-9 text-center font-cinzel text-xl tracking-[0.5em] text-muted">✦ ✦ ✦</div> :
            <p key={i} className="mb-6 whitespace-pre-wrap font-serif text-lg leading-[1.95] text-text/90">{inlineMarkup(paragraph)}</p>
      )) : <p className="font-serif italic text-muted">Your story will appear here as readers see it.</p>}
    </article>
  );
}

export default function ChapterWorkspace({ workId }: { workId: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const { user, profile, loading: authLoading } = useAuth();
  const draftParam = search.get("draft");
  const chapterParam = search.get("chapter");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pagesRef = useRef<PageItem[]>([]);
  const [work, setWork] = useState<CreatorWork | null>(null);
  const [ready, setReady] = useState(false);
  const [chapterNumber, setChapterNumber] = useState(1);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [coinPrice, setCoinPrice] = useState(0);
  const [earlyAccess, setEarlyAccess] = useState(false);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [existingDraft, setExistingDraft] = useState<ChapterDraft | null>(null);
  const [existingChapter, setExistingChapter] = useState<PublishedChapter | null>(null);
  const [occupiedNumbers, setOccupiedNumbers] = useState<number[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"saving" | "publishing" | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [mode, setMode] = useState<Mode>("write");
  const [focusMode, setFocusMode] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const isProse = work?.format?.toLowerCase() === "prose";
  const words = useMemo(() => countWords(content), [content]);
  const paragraphs = useMemo(() => content.trim() ? content.trim().split(/\n\s*\n/).length : 0, [content]);
  const chaptersPriceable = work?.status === "published" && canPriceChapters(profile) && chapterNumber > FREE_CREATOR_CHAPTERS;
  const recoveryKey = user ? "ileotaku:writing-room:" + user.uid + ":" + workId + ":" + (draftParam || chapterParam || "new") : "";

  useEffect(() => { pagesRef.current = pages; }, [pages]);
  useEffect(() => () => { pagesRef.current.forEach(p => { if (p.file) URL.revokeObjectURL(p.url); }); }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace("/auth/login"); return; }
    let alive = true;
    setReady(false);
    (async () => {
      try {
        const works = await getCreatorWorks(user.uid);
        const selected = works.find(w => w.id === workId);
        if (!selected || !["published", "pending", "rejected"].includes(selected.status)) throw new Error("This work is not available to edit.");
        if (profile?.creatorAccessRevoked) throw new Error("Creator access was removed. Contact support to appeal.");
        if (isSuspended(profile)) throw new Error(suspensionMessage(profile));
        const [chapters, drafts] = await Promise.all([
          selected.status === "published" ? getSeriesChapters(workId, { includeDrafts: true }) : Promise.resolve([]),
          getChapterDrafts(workId),
        ]);
        if (!alive) return;
        const edited = chapterParam ? chapters.find(c => c.id === chapterParam) : undefined;
        const draft = draftParam ? drafts.find(d => d.id === draftParam) : undefined;
        if ((chapterParam && !edited) || (draftParam && !draft)) throw new Error("Chapter draft was not found.");
        const source = edited ?? draft;
        setWork(selected);
        setExistingChapter(edited ?? null);
        setExistingDraft(draft ?? null);
        setOccupiedNumbers([...chapters.filter(c => c.id !== edited?.id).map(c => c.chapterNumber), ...drafts.filter(d => d.id !== draft?.id).map(d => d.chapterNumber)]);
        setChapterNumber(source?.chapterNumber ?? Math.max(1, ...chapters.map(c => c.chapterNumber + 1), ...drafts.map(d => d.chapterNumber + 1), (selected.chapterCount ?? 0) + 1));
        setTitle(source?.title ?? "");
        setContent(source?.content ?? "");
        setCoinPrice(source?.coinPrice ?? 0);
        setEarlyAccess((source as { earlyAccess?: boolean } | undefined)?.earlyAccess === true);
        setPages((source?.images ?? []).map((url, i) => ({ id: "stored-" + i, url, name: "Page " + (i + 1) })));
        setDirty(false);
        if (recoveryKey && selected.format?.toLowerCase() === "prose") {
          try {
            const saved = sessionStorage.getItem(recoveryKey);
            if (saved) {
              const data = JSON.parse(saved) as Recovery;
              if (typeof data.content === "string" && data.content !== (source?.content ?? "") && Number.isFinite(data.storedAt)) setRecovery(data);
            }
          } catch { /* session storage disabled */ }
        }
      } catch (error) {
        if (alive) toast.error(error instanceof Error ? error.message : "Couldn't open the Writing Room.");
        if (alive) router.replace("/creator");
      } finally { if (alive) setReady(true); }
    })();
    return () => { alive = false; };
    // The route params and signed-in identity select which document to load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.uid, workId, draftParam, chapterParam, router]);

  useEffect(() => {
    if (!ready || !dirty || !isProse || !recoveryKey) return;
    const timer = setTimeout(() => {
      try { sessionStorage.setItem(recoveryKey, JSON.stringify({ chapterNumber, title, content, coinPrice, storedAt: Date.now() })); }
      catch { /* private mode or storage full */ }
    }, 1200);
    return () => clearTimeout(timer);
  }, [ready, dirty, isProse, chapterNumber, title, content, coinPrice, recoveryKey]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function restoreRecovery() {
    if (!recovery) return;
    setChapterNumber(recovery.chapterNumber);
    setTitle(recovery.title);
    setContent(recovery.content);
    setCoinPrice(recovery.coinPrice);
    setDirty(true);
    setRecovery(null);
    toast.success("Recovered your writing from this tab.");
  }
  function clearRecovery() {
    try { sessionStorage.removeItem(recoveryKey); } catch { /* disabled */ }
    setRecovery(null);
  }
  function leave() {
    if (busy || (dirty && !window.confirm("You have unsaved changes. Leave the Writing Room?"))) return;
    router.push("/creator");
  }
  function markContent(next: string) { setContent(next); setDirty(true); }

  const applyFormat = useCallback((before: string, after: string, placeholder: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart, end = el.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    markContent(content.slice(0, start) + before + selected + after + content.slice(end));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + before.length, start + before.length + selected.length); });
  }, [content]);

  function insertSceneBreak() {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart;
    markContent(content.slice(0, pos) + "\n\n---\n\n" + content.slice(pos));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos + 7, pos + 7); });
  }

  const filesAdded = useCallback((files: File[]) => {
    const valid = files.filter(f => ACCEPTED.has(f.type) && f.size <= MAX_BYTES && f.size > 0);
    if (valid.length !== files.length) toast.error("Use JPG, PNG, WebP or AVIF images under 15 MB each.");
    setPages(prev => {
      const free = Math.max(0, MAX_PAGES - prev.length);
      if (valid.length > free) toast.error("Maximum " + MAX_PAGES + " pages per chapter.");
      return [...prev, ...valid.slice(0, free).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(f => ({
        id: "new-" + crypto.randomUUID(), name: f.name, url: URL.createObjectURL(f), file: f,
      }))];
    });
    if (valid.length) setDirty(true);
  }, []);

  function removePage(index: number) {
    setPages(prev => { const p = prev[index]; if (p.file) URL.revokeObjectURL(p.url); return prev.filter((_, i) => i !== index); });
    setDirty(true);
  }
  function movePage(from: number, to: number) {
    if (from < 0 || to < 0 || to >= pages.length || from === to) return;
    setPages(prev => { const next = [...prev]; const [moving] = next.splice(from, 1); next.splice(to, 0, moving); return next; });
    setDirty(true);
  }

  async function persistImages(): Promise<string[]> {
    const pending = pages.filter(p => !!p.file);
    setProgress(pending.length ? { done: 0, total: pending.length } : null);
    const result: string[] = [];
    for (const page of pages) {
      if (!page.file) result.push(page.url);
      else {
        const uploaded = await uploadImage(page.file, "chapters/" + workId + "/ch" + chapterNumber);
        result.push(uploaded.secureUrl);
        setProgress(p => p ? { ...p, done: p.done + 1 } : null);
      }
    }
    // Existing uploaded URLs survive retries and subsequent saves without re-uploading.
    setPages(prev => prev.map((p, i) => {
      if (p.file) URL.revokeObjectURL(p.url);
      return { id: p.id, name: p.name, url: result[i] };
    }));
    return result;
  }
  function validate() {
    if (!Number.isSafeInteger(chapterNumber) || chapterNumber < 1) { toast.error("Choose a valid chapter number."); return false; }
    if (occupiedNumbers.includes(chapterNumber)) { toast.error("That chapter number is already used. Choose another."); return false; }
    if (isProse && !content.trim()) { toast.error("Write something before saving this chapter."); return false; }
    if (isProse && new Blob([content]).size > 750000) {
      toast.error("This chapter is too large for cloud drafts. Split it into multiple chapters.");
      return false;
    }
    if (!isProse && pages.length === 0) { toast.error("Add at least one comic page."); return false; }
    return true;
  }
  const effectivePrice = chaptersPriceable ? Math.max(0, Math.min(MAX_CREATOR_CHAPTER_PRICE, Math.floor(coinPrice || 0))) : 0;

  async function save(publish: boolean) {
    if (!validate() || busy) return;
    if (publish && work?.status !== "published") {
      toast.error("Sample chapters stay private until the work is approved.");
      return;
    }
    setBusy(publish ? "publishing" : "saving");
    try {
      const images = isProse ? [] : await persistImages();
      const data = { chapterNumber, title: title.trim(), coinPrice: effectivePrice, ...(earlyAccess ? { earlyAccess: true } : {}), ...(isProse ? { content } : { images }) };
      if (existingChapter) {
        await updateChapter(workId, existingChapter.id, {
          title: data.title, chapterNumber, coinPrice: effectivePrice,
          ...(isProse ? { content, wordCount: words, estimatedReadTime: estimateReadMinutes(words) } : { images }),
        });
        if (publish && existingChapter.status === "draft") await setChapterStatus(workId, existingChapter.id, "published");
      } else if (existingDraft) {
        await updateChapterDraft(workId, existingDraft.id, data);
        if (publish) await publishChapterDraft(workId, { ...existingDraft, ...data, images });
      } else if (publish) await addChapter(workId, data);
      else {
        const id = await saveChapterDraft(workId, data);
        // Replace the URL so another Save updates the same draft instead of creating copies.
        window.history.replaceState(null, "", "/creator/studio/" + encodeURIComponent(workId) + "?draft=" + encodeURIComponent(id));
        setExistingDraft({ id, ...data, images, savedAt: new Date().toISOString() });
      }
      setDirty(false);
      clearRecovery();
      toast.success(publish ? "Chapter published successfully." : existingChapter ? "Changes saved." : "Draft saved to your library.");
      if (publish) router.push("/creator");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Save failed. Nothing was published.");
    } finally { setBusy(null); setProgress(null); }
  }

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "s") { e.preventDefault(); if (ready && !busy) void save(false); }
      if (isProse && (key === "b" || key === "i") && document.activeElement === textareaRef.current) {
        e.preventDefault();
        applyFormat(key === "b" ? "**" : "*", key === "b" ? "**" : "*", "text");
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
    // Keyboard callbacks use the live component state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, busy, isProse, content, title, chapterNumber, coinPrice, pages, existingChapter, existingDraft]);

  if (authLoading || !ready || !work) return (
    <div className="flex min-h-[65vh] flex-col items-center justify-center gap-4 text-muted">
      <Loader2 className="h-8 w-8 animate-spin text-clay2" />
      <p className="font-syne text-sm">Preparing your Writing Room…</p>
    </div>
  );

  return (
    <div className={"min-h-screen bg-bg text-text " + (focusMode ? "fixed inset-0 z-[100] overflow-y-auto" : "")}>
      <div className="sticky top-0 z-30 border-b border-bg4 bg-bg/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={leave} aria-label="Back to Creator Studio" className="rounded-xl border border-bg4 p-2.5 text-muted hover:text-text"><ArrowLeft className="h-4 w-4" /></button>
            <div className="min-w-0">
              <p className="truncate font-syne text-[10px] font-semibold uppercase tracking-[0.2em] text-clay2">ÍléOtaku · Writing Room</p>
              <p className="max-w-[240px] truncate font-syne text-sm font-semibold sm:max-w-sm">{work.title}</p>
            </div>
            <span className={"hidden rounded-full px-2.5 py-1 text-[11px] sm:inline-flex " + (dirty ? "bg-gold/10 text-gold" : "bg-green/10 text-green2")}>{dirty ? "Unsaved changes" : "All changes saved"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isProse && (
              <div className="hidden items-center rounded-xl border border-bg4 bg-bg2 p-1 sm:flex" aria-label="Editor view">
                {(["write","split","preview"] as const).map(value => (
                  <button key={value} type="button" onClick={() => setMode(value)} aria-pressed={mode === value} className={"rounded-lg px-3 py-1.5 font-syne text-xs capitalize " + (mode === value ? "bg-clay text-ivory" : "text-muted hover:text-text")}>{value}</button>
                ))}
              </div>
            )}
            {isProse && <button type="button" onClick={() => setFocusMode(v => !v)} title="Distraction-free writing" className="rounded-xl border border-bg4 p-2.5 text-muted hover:text-text">{focusMode ? <Minus className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>}
            <button type="button" disabled={!!busy} onClick={() => void save(false)} className="btn-ghost text-xs sm:text-sm">{busy === "saving" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{existingChapter ? "Save edits" : "Save draft"}</button>
            {work.status === "published" && (existingChapter?.status !== "published") && (
              <button type="button" disabled={!!busy} onClick={() => void save(true)} className="btn-primary text-xs sm:text-sm">{busy === "publishing" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />} Publish</button>
            )}
          </div>
        </div>
        {progress && <div className="h-1 w-full bg-bg4"><div className="h-full bg-clay transition-all" style={{ width: ((progress.done / progress.total) * 100) + "%" }} /></div>}
      </div>
      {recovery && (
        <div className="mx-auto mt-5 flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm">
          <div><p className="font-syne font-semibold text-gold">Unsaved writing recovered</p><p className="text-xs text-muted">A newer version was found in this browser tab. It hasn&apos;t been uploaded to the cloud.</p></div>
          <div className="flex gap-2"><button type="button" onClick={clearRecovery} className="btn-ghost text-xs">Discard local copy</button><button type="button" onClick={restoreRecovery} className="btn-primary text-xs">Restore text</button></div>
        </div>
      )}
      <div className={"mx-auto grid max-w-[1600px] gap-6 px-4 py-6 lg:px-8 lg:py-9 " + (focusMode ? "lg:grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_300px]")}>
        <main className="min-w-0 space-y-5">
          <div className="rounded-[28px] border border-bg4 bg-bg2 p-5 shadow-xl shadow-black/10 sm:p-8">
            {work.status !== "published" && <p className="mb-5 rounded-xl border border-gold/30 bg-gold/10 p-4 font-noto text-sm text-gold">Private review copy. The admin can read these chapters, but readers cannot see them until approval and publication.</p>}
            <div className="mb-5 flex flex-wrap items-center gap-2 text-[11px] text-muted"><span className="rounded-full bg-clay/15 px-3 py-1 font-syne text-clay2">{isProse ? "Prose" : "Comic / manga"}</span><span>·</span><span>{existingChapter ? "Editing chapter" : existingDraft ? "Editing draft" : "New chapter"}</span></div>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="sm:w-28">
                <label htmlFor="chapter-number" className="mb-2 block font-syne text-[11px] font-bold uppercase tracking-widest text-muted">Chapter</label>
                <input id="chapter-number" type="number" min={1} max={99999} value={chapterNumber} disabled={!!existingChapter} onChange={e => { setChapterNumber(Number(e.target.value)); setDirty(true); }} className="input-base w-full text-lg font-semibold" />
              </div>
              <div className="flex-1">
                <label htmlFor="chapter-title" className="mb-2 block font-syne text-[11px] font-bold uppercase tracking-widest text-muted">Title</label>
                <input id="chapter-title" value={title} onChange={e => { setTitle(e.target.value); setDirty(true); }} maxLength={160} placeholder="Give this chapter a name..." className="w-full border-b border-bg4 bg-transparent pb-3 font-cinzel text-2xl outline-none placeholder:text-muted/60 focus:border-clay sm:text-3xl" />
              </div>
            </div>
            {isProse ? (
              <div className="mt-7">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-y border-bg4 py-3">
                  <div className="flex gap-1">
                    <button type="button" onClick={() => applyFormat("**","**","bold text")} title="Bold (Ctrl/Cmd+B)" aria-label="Bold selected text" className="rounded-lg p-2 text-muted hover:bg-bg4 hover:text-text"><Bold className="h-4 w-4" /></button>
                    <button type="button" onClick={() => applyFormat("*","*","italic text")} title="Italic (Ctrl/Cmd+I)" aria-label="Italic selected text" className="rounded-lg p-2 text-muted hover:bg-bg4 hover:text-text"><Italic className="h-4 w-4" /></button>
                    <button type="button" onClick={() => applyFormat("## ","","Section heading")} title="Heading" aria-label="Insert section heading" className="rounded-lg p-2 font-cinzel text-sm text-muted hover:bg-bg4 hover:text-text">H2</button>
                    <button type="button" onClick={insertSceneBreak} title="Scene break" className="rounded-lg px-3 py-2 font-cinzel text-muted hover:bg-bg4 hover:text-text">✦ ✦ ✦</button>
                  </div>
                  <div className="flex items-center gap-3 font-noto text-xs text-muted"><span>{words.toLocaleString()} words</span><span>~{estimateReadMinutes(words)} min</span></div>
                </div>
                <div className={"grid min-h-[64vh] overflow-hidden rounded-xl " + (mode === "split" ? "xl:grid-cols-2" : "")}>
                  {mode !== "preview" && (
                    <div className="relative flex min-w-0 flex-col">
                      <textarea ref={textareaRef} value={content} onChange={e => markContent(e.target.value)} aria-label="Chapter manuscript" spellCheck autoComplete="off" placeholder={"Start writing here…\n\nEvery remarkable story begins with a sentence."} className="min-h-[64vh] w-full resize-y border-none bg-transparent p-4 font-serif text-lg leading-[1.95] text-text outline-none placeholder:text-muted/40 sm:p-6" />
                    </div>
                  )}
                  {mode !== "write" && <div className={"min-w-0 overflow-auto rounded-xl bg-bg3 " + (mode === "split" ? "border-t border-bg4 xl:border-l xl:border-t-0" : "")}><ProsePreview content={content} title={title} /></div>}
                </div>
                <p className="mt-4 flex items-center gap-2 font-noto text-xs text-muted"><Keyboard className="h-3.5 w-3.5" /> Ctrl/Cmd+S saves · Ctrl/Cmd+B bold · Ctrl/Cmd+I italic · Use blank lines for paragraphs</p>
              </div>
            ) : (
              <div className="mt-7 space-y-5">
                <div onDragOver={e => { e.preventDefault(); setDragOver(true); }} onDragLeave={e => { e.preventDefault(); setDragOver(false); }} onDrop={e => { e.preventDefault(); setDragOver(false); filesAdded(Array.from(e.dataTransfer.files)); }} className={"flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors " + (dragOver ? "border-clay bg-clay/10" : "border-bg4 bg-bg3 hover:border-clay/60")}>
                  <div className="mb-4 rounded-2xl bg-clay/10 p-4 text-clay2"><ImagePlus className="h-8 w-8" /></div>
                  <p className="font-cinzel text-xl text-text">Drop your pages here</p>
                  <p className="mt-2 max-w-sm font-noto text-sm text-muted">Upload a whole chapter at once. Pages are ordered naturally by filename, then you can arrange them exactly how readers will scroll.</p>
                  <button type="button" onClick={() => fileInputRef.current?.click()} className="btn-primary mt-5"><Plus className="h-4 w-4" /> Browse pages</button>
                  <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple className="hidden" onChange={e => { filesAdded(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
                  <p className="mt-3 font-noto text-xs text-muted">JPG, PNG, WebP or AVIF · 15 MB each · up to {MAX_PAGES} pages</p>
                </div>
                {pages.length > 0 && (
                  <div>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-syne text-base font-semibold">Reading order</h3><p className="font-noto text-xs text-muted">{pages.length} pages · drag cards or use arrow controls</p></div><button type="button" onClick={() => fileInputRef.current?.click()} className="btn-ghost text-xs"><Plus className="h-4 w-4" /> Add more</button></div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                      {pages.map((p, i) => (
                        <div key={p.id} draggable onDragStart={e => { setDragIndex(i); e.dataTransfer.effectAllowed = "move"; }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (dragIndex !== null) movePage(dragIndex, i); setDragIndex(null); }} onDragEnd={() => setDragIndex(null)} className="group relative overflow-hidden rounded-xl border border-bg4 bg-bg3">
                          <div className="relative aspect-[3/4] overflow-hidden bg-bg4">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.url} alt={"Comic page " + (i + 1)} loading="lazy" className="h-full w-full object-contain" />
                            <span className="absolute left-2 top-2 rounded-lg bg-black/80 px-2 py-1 font-syne text-xs text-white">{i + 1}</span>
                            <GripVertical className="absolute right-2 top-2 h-4 w-4 text-white drop-shadow-md" />
                          </div>
                          <div className="flex items-center justify-between gap-1 p-2"><span className="min-w-0 flex-1 truncate font-noto text-[11px] text-muted" title={p.name}>{p.name}</span><button type="button" onClick={() => removePage(i)} aria-label={"Remove page " + (i + 1)} className="rounded p-1 text-muted hover:bg-clay/15 hover:text-clay2"><Trash2 className="h-4 w-4" /></button></div>
                          <div className="flex justify-center gap-2 border-t border-bg4 p-1">
                            <button type="button" onClick={() => movePage(i, i - 1)} disabled={i === 0} aria-label={"Move page " + (i + 1) + " earlier"} className="rounded p-1.5 text-muted hover:bg-bg4 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                            <button type="button" onClick={() => movePage(i, i + 1)} disabled={i === pages.length - 1} aria-label={"Move page " + (i + 1) + " later"} className="rounded p-1.5 text-muted hover:bg-bg4 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
        {!focusMode && (
          <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
            <section className="rounded-2xl border border-bg4 bg-bg2 p-5"><div className="mb-4 flex items-center gap-2"><BookOpen className="h-4 w-4 text-gold" /><h3 className="font-syne text-sm font-semibold">Chapter details</h3></div>
              <label htmlFor="chapter-price" className="mb-2 block font-syne text-xs text-muted">Unlock price</label>
              <div className="flex items-center gap-3"><input id="chapter-price" type="number" min={0} max={MAX_CREATOR_CHAPTER_PRICE} step={1} disabled={!chaptersPriceable} value={chaptersPriceable ? coinPrice : 0} onChange={e => { setCoinPrice(Number(e.target.value)); setDirty(true); }} className="input-base w-24" /><span className="text-xs text-muted">coins · 0 = free</span></div>
              <p className="mt-3 font-noto text-xs leading-relaxed text-muted">{!canPriceChapters(profile) ? "Chapter prices open once monetisation is on. See the checklist at the top of your Creator Studio." : chapterNumber <= FREE_CREATOR_CHAPTERS ? "Your first five chapters are always free for everyone." : "Set any price from 0 to 15 coins. Readers will see the price before unlocking."}</p>
              {!existingChapter && <div className="mt-4"><EarlyAccessToggle checked={earlyAccess} onChange={(v) => { setEarlyAccess(v); setDirty(true); }} /></div>}
            </section>
            <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
              <div className="mb-3 flex items-center gap-2"><Sparkles className="h-4 w-4 text-gold" /><h3 className="font-syne text-sm font-semibold">At a glance</h3></div>
              <div className="grid grid-cols-2 gap-3">{(isProse ? [["Words",words.toLocaleString()],["Paragraphs",String(paragraphs)],["Read time",estimateReadMinutes(words) + " min"],["Status",existingChapter?.status === "published" ? "Live" : "Draft"]] : [["Pages",String(pages.length)],["New uploads",String(pages.filter(p => p.file).length)],["Limit",String(MAX_PAGES)],["Status",existingChapter?.status === "published" ? "Live" : "Draft"]]).map(([label,value]) => <div key={label} className="rounded-xl bg-bg3 p-3"><p className="font-noto text-[11px] text-muted">{label}</p><p className="mt-1 font-syne text-sm font-semibold">{value}</p></div>)}</div>
            </section>
            <section className="rounded-2xl border border-gold/20 bg-gold/5 p-5"><div className="mb-2 flex items-center gap-2 text-gold"><ShieldCheck className="h-4 w-4" /><h3 className="font-syne text-sm font-semibold">Your work stays yours</h3></div><p className="font-noto text-xs leading-relaxed text-muted">Drafts are private to your creator account. Publishing makes the chapter available according to its rating and unlock price. Local text recovery is kept only in this browser tab until you save.</p></section>
          </aside>
        )}
      </div>
    </div>
  );
}
