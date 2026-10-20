export type PrivateViewSettings = { mode: string; deleteAfterMinutes?: number; maxViews?: number; viewCount?: number; firstOpenedAt?: string; hiddenFor?: string[] };
export function validPrivateSettings(value: unknown): value is PrivateViewSettings {
  if (!value || typeof value !== 'object') return false;
  const s = value as PrivateViewSettings;
  if (s.viewCount !== undefined && (!Number.isInteger(s.viewCount) || s.viewCount < 0)) return false;
  if (s.firstOpenedAt !== undefined && !Number.isFinite(Date.parse(s.firstOpenedAt))) return false;
  if (s.hiddenFor !== undefined && (!Array.isArray(s.hiddenFor) || s.hiddenFor.some(uid => typeof uid !== 'string'))) return false;
  return s.mode === 'view_once' || s.mode === 'daily' ||
    (s.mode === 'timed' && Number.isInteger(s.deleteAfterMinutes) && s.deleteAfterMinutes! >= 1 && s.deleteAfterMinutes! <= 43200) ||
    (s.mode === 'multi_view' && Number.isInteger(s.maxViews) && s.maxViews! >= 1 && s.maxViews! <= 10);
}
export function privateViewAllowed(settings: PrivateViewSettings, uid: string, lastViewedAt: string | undefined, now: number) {
  if (!validPrivateSettings(settings) || settings.hiddenFor?.includes(uid)) return false;
  if (settings.mode === 'view_once') return !lastViewedAt;
  if (settings.mode === 'multi_view') return (settings.viewCount || 0) < settings.maxViews!;
  if (settings.mode === 'daily') return lastViewedAt?.slice(0, 10) !== new Date(now).toISOString().slice(0, 10);
  return !settings.firstOpenedAt || (Number.isFinite(Date.parse(settings.firstOpenedAt)) && now < Date.parse(settings.firstOpenedAt) + settings.deleteAfterMinutes! * 60000);
}
export function privateViewExpiry(settings: PrivateViewSettings, now: number) {
  return settings.mode === 'timed' ? (settings.firstOpenedAt ? Date.parse(settings.firstOpenedAt) : now) + settings.deleteAfterMinutes! * 60000 : Infinity;
}
