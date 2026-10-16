export const MAX_EDITOR_CLIPS = 8;
export const MAX_EDITOR_SECONDS = 180;
export const MAX_EDITOR_SOURCE_BYTES = 200 * 1024 * 1024;
export const MAX_EDITOR_BYTES = 100 * 1024 * 1024;
export type VideoAspect = "original" | "9:16" | "1:1" | "16:9";
export type VideoLook = "none" | "mono" | "warm" | "cool";
export interface EditorClip {
  id: string; file: File; url: string; duration: number; width: number; height: number;
  start: number; end: number; speed: number; muted: boolean;
}
export interface ClipProject {
  clips: EditorClip[]; aspect: VideoAspect; fit: "contain" | "cover"; look: VideoLook;
  text: string; textPosition: "top" | "center" | "bottom"; volume: number;
  coverClipId: string; coverTime: number;
}
export const VIDEO_LOOKS: Record<VideoLook, string> = {
  none: "none", mono: "grayscale(1)", warm: "sepia(0.25) saturate(1.15)", cool: "saturate(0.85) hue-rotate(12deg)",
};
export function projectDuration(project: Pick<ClipProject, "clips">): number {
  return project.clips.reduce((sum, clip) => sum + (clip.end - clip.start) / clip.speed, 0);
}
export function validateClipProject(project: ClipProject): void {
  if (!project.clips.length || project.clips.length > MAX_EDITOR_CLIPS) throw new Error("Choose 1–8 clips.");
  for (const clip of project.clips) {
    if (![clip.duration, clip.width, clip.height, clip.start, clip.end, clip.speed].every(Number.isFinite)
      || clip.duration <= 0 || clip.width <= 0 || clip.height <= 0 || clip.start < 0 || clip.end > clip.duration + 0.02
      || clip.end - clip.start < 0.25 || ![0.5, 1, 1.5, 2].includes(clip.speed))
      throw new Error("Each clip needs at least 0.25 seconds and a valid trim range.");
  }
  if (project.clips.reduce((sum, clip) => sum + (clip.file?.size ?? 0), 0) > MAX_EDITOR_SOURCE_BYTES) throw new Error("Source clips together must be under 200 MB.");
  const duration = projectDuration(project);
  if (!Number.isFinite(duration) || duration > MAX_EDITOR_SECONDS) throw new Error("Trim your edit to 3 minutes or less.");
  if (project.text.length > 80 || !Number.isFinite(project.volume) || project.volume < 0 || project.volume > 1)
    throw new Error("Invalid text or audio settings.");
}
export function needsVideoRender(project: ClipProject): boolean {
  const clip = project.clips[0];
  return project.clips.length !== 1 || clip.start > 0.01 || clip.end < clip.duration - 0.02
    || clip.speed !== 1 || clip.muted || project.aspect !== "original" || project.look !== "none"
    || !!project.text.trim() || project.volume !== 1;
}
export function editorDimensions(project: ClipProject): { width: number; height: number } {
  const first = project.clips[0];
  const ratio = project.aspect === "original" ? first.width / first.height
    : project.aspect === "9:16" ? 9 / 16 : project.aspect === "16:9" ? 16 / 9 : 1;
  const maxWidth = ratio >= 1 ? 1920 : 1080;
  const maxHeight = ratio >= 1 ? 1080 : 1920;
  const width = Math.min(maxWidth, maxHeight * ratio, first.width, first.height * ratio);
  return { width: Math.max(2, Math.floor(width / 2) * 2), height: Math.max(2, Math.floor(width / ratio / 2) * 2) };
}
export function moveEditorClip(clips: EditorClip[], from: number, to: number): EditorClip[] {
  if (from < 0 || from >= clips.length || to < 0 || to >= clips.length) return clips;
  const result = [...clips]; const [clip] = result.splice(from, 1); result.splice(to, 0, clip); return result;
}
export function formatClipTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}
