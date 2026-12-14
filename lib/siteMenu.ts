/**
 * The site's right-click menu, decided per page. Pure (no DOM, no React) so it can be unit-tested:
 * the component in components/layout/SiteContextMenu.tsx gathers what's under the pointer and
 * which page controls are on screen, and this module turns that into menu sections.
 *
 * Page controls opt in with `data-menu-action="<id>"` (and optionally `data-menu-label`). An action
 * only appears when its control is actually on screen, so the menu never offers something the page
 * can't do right now (e.g. "Next chapter" on the last chapter, "Jump to latest" when already there).
 * Tab rows marked `data-menu-tabs` show up as a "Go to" list.
 */

export type MenuIcon =
  | "back" | "forward" | "reload" | "link" | "share" | "print" | "external" | "copy" | "image" | "video"
  | "download" | "play" | "pause" | "search" | "paste" | "select" | "plus" | "sparkles" | "users"
  | "home" | "compass" | "film" | "list" | "up" | "down" | "left" | "right" | "message" | "phone"
  | "camera" | "info" | "paperclip" | "filter" | "palette" | "settings" | "book" | "bookmark"
  | "fullscreen" | "user" | "tab" | "refresh" | "megaphone" | "shield" | "arrowUp" | "sun";

export type MenuCommand =
  | { type: "go"; href: string }
  | { type: "newTab"; href: string }
  | { type: "press"; action: string }
  | { type: "tab"; index: number }
  | { type: "key"; key: "ArrowDown" | "ArrowUp" }
  | { type: "copy"; text: string; what: string }
  | { type: "share"; url: string; title: string }
  | { type: "back" } | { type: "forward" } | { type: "reload" } | { type: "print" }
  | { type: "fullscreen" } | { type: "top" }
  | { type: "saveMedia" } | { type: "toggleMedia" } | { type: "selectAll" } | { type: "paste" };

export interface MenuItem {
  id: string;
  label: string;
  icon: MenuIcon;
  command: MenuCommand;
  /** Marks the page/tab you're already on. */
  current?: boolean;
}

export interface MenuSection {
  title?: string;
  items: MenuItem[];
}

export interface SiteMenu {
  /** Shown in the menu header, e.g. "Feed", "Messages", "Reader". */
  title: string;
  /** Back / Forward / Reload as a compact icon row. */
  nav: MenuItem[];
  sections: MenuSection[];
}

export interface PageAction {
  id: string;
  /** The control's own label (data-menu-label) when it depends on state, e.g. Follow / Unfollow. */
  label?: string;
}

export interface MenuInput {
  /** Full page URL (origin + path + query). */
  pageUrl: string;
  pathname: string;
  search: string;
  pageTitle: string;
  signedIn: boolean;
  actions: PageAction[];
  tabs: { label: string; selected: boolean }[];
  link: string | null;
  media: { url: string; kind: "image" | "video" | "audio"; paused: boolean | null } | null;
  selection: string;
  editable: boolean;
  fullscreen: boolean;
  scrolled: boolean;
}

export type PageKind =
  | "feed" | "post" | "messages" | "reader" | "work" | "animation" | "watch" | "profile" | "myProfile"
  | "admin" | "ads" | "studio" | "document" | "discover" | "general";

export function pageKind(pathname: string): PageKind {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/feed" || p.startsWith("/feed/tag/") || p.startsWith("/feed/search") || p.startsWith("/feed/series/") || p.startsWith("/sound/")) return "feed";
  if (p.startsWith("/feed/")) return "post";
  if (p === "/messages" || p.startsWith("/messages/")) return "messages";
  if (p === "/reader" || /^\/story\/[^/]+\/read\//.test(p)) return "reader";
  if (/^\/(manga|story|collection)\/[^/]+$/.test(p)) return "work";
  if (/^\/animation\/[^/]+\/watch\//.test(p)) return "watch";
  if (p === "/animation" || p.startsWith("/animation/")) return "animation";
  if (p === "/profile") return "myProfile";
  if (/^\/(creator|profile)\/[^/]+$/.test(p) && !p.startsWith("/creator/studio") && !p.startsWith("/creator/certificate")) return "profile";
  if (p === "/admin" || p.startsWith("/admin/")) return "admin";
  if (p === "/advertise" || p.startsWith("/advertise/")) return p === "/advertise/policy" ? "document" : "ads";
  if (p === "/creator" || p.startsWith("/creator/studio")) return "studio";
  if (["/terms", "/privacy", "/cookies", "/creator-agreement", "/help", "/about", "/contact"].includes(p) || p.startsWith("/creator/certificate/")) return "document";
  if (["/", "/explore", "/search", "/classics", "/members", "/pricing", "/packs", "/stickers"].includes(p)) return "discover";
  return "general";
}

const TITLES: Record<PageKind, string> = {
  feed: "Feed", post: "Post", messages: "Messages", reader: "Reader", work: "Series", animation: "Animation",
  watch: "Watch", profile: "Profile", myProfile: "Your profile", admin: "Admin panel", ads: "ÍléOtaku Ads",
  studio: "Creator studio", document: "ÍléOtaku", discover: "ÍléOtaku", general: "ÍléOtaku",
};

/** Page controls the menu knows how to offer, with their default label and icon. */
export const PAGE_ACTIONS: Record<string, { label: string; icon: MenuIcon }> = {
  // Feed
  "feed-create": { label: "Create a post", icon: "plus" },
  "feed-search": { label: "Search the feed", icon: "search" },
  // Messages
  "dm-new": { label: "New message", icon: "plus" },
  "dm-search": { label: "Search chats", icon: "search" },
  "dm-filter-all": { label: "All chats", icon: "filter" },
  "dm-filter-unread": { label: "Unread only", icon: "filter" },
  "dm-filter-groups": { label: "Groups only", icon: "users" },
  "dm-voice-call": { label: "Voice call", icon: "phone" },
  "dm-video-call": { label: "Video call", icon: "camera" },
  "dm-search-thread": { label: "Search in this chat", icon: "search" },
  "dm-info": { label: "Chat info", icon: "info" },
  "dm-latest": { label: "Jump to latest", icon: "down" },
  "dm-attach": { label: "Send a photo or file", icon: "paperclip" },
  "dm-back": { label: "Back to chats", icon: "left" },
  // Reader
  "reader-prev": { label: "Previous chapter", icon: "left" },
  "reader-next": { label: "Next chapter", icon: "right" },
  "reader-theme": { label: "Reading theme", icon: "palette" },
  "reader-settings": { label: "Text settings", icon: "settings" },
  "reader-details": { label: "Series details & chat", icon: "info" },
  // Series pages
  "work-read": { label: "Start reading", icon: "book" },
  "work-library": { label: "Add to library", icon: "bookmark" },
  "work-collection": { label: "Add to a collection", icon: "list" },
  // Profiles
  "profile-follow": { label: "Follow", icon: "user" },
  // Admin
  "admin-refresh": { label: "Refresh data", icon: "refresh" },
};

const nav = (): MenuItem[] => [
  { id: "back", label: "Back", icon: "back", command: { type: "back" } },
  { id: "forward", label: "Forward", icon: "forward", command: { type: "forward" } },
  { id: "reload", label: "Reload", icon: "reload", command: { type: "reload" } },
];

function pressable(input: MenuInput, ids: string[]): MenuItem[] {
  const byId = new Map(input.actions.map((a) => [a.id, a]));
  return ids.flatMap((id) => {
    const present = byId.get(id);
    const known = PAGE_ACTIONS[id];
    if (!present || !known) return [];
    return [{ id, label: present.label?.trim() || known.label, icon: known.icon, command: { type: "press", action: id } as MenuCommand }];
  });
}

const go = (id: string, label: string, icon: MenuIcon, href: string, current = false): MenuItem =>
  ({ id, label, icon, command: { type: "go", href }, current });

/** What kind of thing an in-site link points at, so the menu can say "Open series" etc. */
export function linkLabel(href: string, origin: string): { label: string; icon: MenuIcon; internal: boolean } {
  let url: URL;
  try { url = new URL(href, origin); } catch { return { label: "Open link", icon: "external", internal: false }; }
  if (url.origin !== origin) return { label: "Open link", icon: "external", internal: false };
  const kind = pageKind(url.pathname);
  const labels: Partial<Record<PageKind, [string, MenuIcon]>> = {
    work: ["Open series", "book"], reader: ["Open chapter", "book"], post: ["Open post", "image"],
    profile: ["View profile", "user"], myProfile: ["Open your profile", "user"], animation: ["Open show", "film"],
    watch: ["Watch episode", "play"], feed: ["Open in feed", "sparkles"], messages: ["Open chat", "message"],
  };
  const [label, icon] = labels[kind] ?? ["Open link", "link"];
  return { label, icon, internal: true };
}

function targetSections(input: MenuInput, origin: string): MenuSection[] {
  const out: MenuSection[] = [];
  if (input.link) {
    const { label, icon, internal } = linkLabel(input.link, origin);
    out.push({ items: [
      internal ? go("link-open", label, icon, input.link) : { id: "link-open", label, icon, command: { type: "newTab", href: input.link } },
      ...(internal ? [{ id: "link-tab", label: "Open in new tab", icon: "external" as MenuIcon, command: { type: "newTab", href: input.link } as MenuCommand }] : []),
      { id: "link-copy", label: "Copy link", icon: "link", command: { type: "copy", text: input.link, what: "Link" } },
    ] });
  }
  if (input.media) {
    const noun = input.media.kind === "image" ? "image" : input.media.kind;
    const items: MenuItem[] = [
      { id: "media-open", label: `Open ${noun} in new tab`, icon: input.media.kind === "image" ? "image" : "video", command: { type: "newTab", href: input.media.url } },
      { id: "media-copy", label: `Copy ${noun} address`, icon: "copy", command: { type: "copy", text: input.media.url, what: "Media link" } },
      { id: "media-save", label: `Save ${noun}`, icon: "download", command: { type: "saveMedia" } },
    ];
    if (input.media.paused !== null) items.unshift({ id: "media-toggle", label: input.media.paused ? "Play" : "Pause", icon: input.media.paused ? "play" : "pause", command: { type: "toggleMedia" } });
    out.push({ items });
  }
  if (input.selection) {
    const short = input.selection.length > 24 ? input.selection.slice(0, 23).trimEnd() + "…" : input.selection;
    out.push({ items: [
      { id: "sel-copy", label: "Copy", icon: "copy", command: { type: "copy", text: input.selection, what: "Text" } },
      ...(input.editable ? [] : [go("sel-search", `Search ÍléOtaku for “${short}”`, "search", `/search?q=${encodeURIComponent(input.selection.slice(0, 120))}`)]),
    ] });
  }
  if (input.editable) {
    out.push({ items: [
      { id: "edit-paste", label: "Paste", icon: "paste", command: { type: "paste" } },
      { id: "edit-select", label: "Select all", icon: "select", command: { type: "selectAll" } },
    ] });
  }
  return out;
}

function pageSections(kind: PageKind, input: MenuInput): MenuSection[] {
  const params = new URLSearchParams(input.search);
  const path = input.pathname.replace(/\/+$/, "") || "/";
  const share = (what: string): MenuItem[] => [
    { id: "page-copy", label: `Copy ${what} link`, icon: "link", command: { type: "copy", text: input.pageUrl, what: `${what[0].toUpperCase()}${what.slice(1)} link` } },
    { id: "page-share", label: `Share ${what}`, icon: "share", command: { type: "share", url: input.pageUrl, title: input.pageTitle } },
  ];
  const tabs: MenuSection[] = input.tabs.length > 1
    ? [{ title: "Go to", items: input.tabs.map((t, index) => ({ id: `tab-${index}`, label: t.label, icon: "tab" as MenuIcon, command: { type: "tab", index } as MenuCommand, current: t.selected })) }]
    : [];
  const top: MenuItem[] = input.scrolled ? [{ id: "top", label: "Back to top", icon: "arrowUp", command: { type: "top" } }] : [];

  switch (kind) {
    case "feed": {
      const onMain = path === "/feed";
      const tab = params.get("tab");
      const sections: MenuSection[] = [];
      if (onMain) {
        sections.push({ title: "Feeds", items: [
          go("feed-foryou", "For You", "sparkles", "/feed", tab !== "following" && tab !== "ai"),
          go("feed-following", "Following", "users", "/feed?tab=following", tab === "following"),
          go("feed-ai", "AI Shorts", "film", "/feed?tab=ai", tab === "ai"),
        ] });
        sections.push({ items: [
          { id: "feed-next", label: "Next post", icon: "down", command: { type: "key", key: "ArrowDown" } },
          { id: "feed-prev", label: "Previous post", icon: "up", command: { type: "key", key: "ArrowUp" } },
        ] });
      } else {
        sections.push({ items: [go("feed-home", "Back to the feed", "sparkles", "/feed")] });
      }
      const create = pressable(input, ["feed-create"]);
      sections.push({ items: [
        ...(create.length ? create : input.signedIn ? [go("feed-create", "Create a post", "plus", "/feed?create=1")] : []),
        ...(pressable(input, ["feed-search"]).length ? pressable(input, ["feed-search"]) : [go("feed-search", "Search the feed", "search", "/feed/search")]),
        ...(input.signedIn ? [go("feed-saved", "Saved posts", "bookmark", "/profile?tab=library")] : []),
      ] });
      if (!onMain) sections.push({ items: share("page") });
      return sections;
    }
    case "post":
      return [
        { items: [go("feed-home", "Back to the feed", "sparkles", "/feed"), ...(input.signedIn ? [go("feed-create", "Create a post", "plus", "/feed?create=1")] : [])] },
        { items: share("post") },
      ];
    case "messages": {
      const chats = pressable(input, ["dm-new", "dm-search", "dm-filter-all", "dm-filter-unread", "dm-filter-groups"]);
      const thread = pressable(input, ["dm-voice-call", "dm-video-call", "dm-search-thread", "dm-info", "dm-latest", "dm-attach", "dm-back"]);
      return [
        ...(thread.length ? [{ title: "This chat", items: thread }] : []),
        ...(chats.length ? [{ title: "Chats", items: chats }] : []),
        { items: [go("dm-home", "Home", "home", "/"), go("dm-feed", "Feed", "sparkles", "/feed")] },
      ];
    }
    case "reader": {
      const controls = pressable(input, ["reader-prev", "reader-next", "reader-theme", "reader-settings", "reader-details"]);
      return [
        ...(controls.length ? [{ items: controls }] : []),
        { items: [
          { id: "fullscreen", label: input.fullscreen ? "Exit full screen" : "Full screen", icon: "fullscreen", command: { type: "fullscreen" } },
          ...top,
        ] },
        { items: share("chapter") },
      ];
    }
    case "work": {
      // On a series page the follow button is for the series' creator.
      const controls = pressable(input, ["work-read", "work-library", "work-collection", "profile-follow"])
        .map((item) => (item.id === "profile-follow" ? { ...item, label: `${item.label} creator` } : item));
      return [...(controls.length ? [{ items: controls }] : []), { items: share("series") }];
    }
    case "animation":
    case "watch":
      return [
        { title: "Animation", items: [
          go("anim-home", "Animation home", "film", "/animation", path === "/animation"),
          go("anim-browse", "Browse all shows", "compass", "/animation/browse", path === "/animation/browse"),
          ...(input.signedIn ? [go("anim-list", "My List", "list", "/animation/my-list", path === "/animation/my-list")] : []),
        ] },
        ...(kind === "watch" || /^\/animation\/[^/]+$/.test(path) && !["/animation/browse", "/animation/my-list"].includes(path)
          ? [{ items: [...(kind === "watch" ? [{ id: "fullscreen", label: input.fullscreen ? "Exit full screen" : "Full screen", icon: "fullscreen" as MenuIcon, command: { type: "fullscreen" } as MenuCommand }] : []), ...share(kind === "watch" ? "episode" : "show")] }]
          : []),
      ];
    case "profile":
      return [
        ...(pressable(input, ["profile-follow"]).length ? [{ items: pressable(input, ["profile-follow"]) }] : []),
        ...tabs,
        { items: share("profile") },
      ];
    case "myProfile":
      return [
        ...tabs,
        { items: [go("me-settings", "Settings", "settings", "/profile?tab=settings"), go("me-studio", "Creator studio", "palette", "/creator")] },
      ];
    case "admin":
      return [
        ...tabs,
        { items: [
          ...pressable(input, ["admin-refresh"]),
          { id: "page-copy", label: "Copy link to this tab", icon: "link", command: { type: "copy", text: input.pageUrl, what: "Tab link" } },
          ...top,
        ] },
      ];
    case "ads":
      return [
        { title: "Ads", items: [
          go("ads-new", "New campaign", "plus", "/advertise/new", path === "/advertise/new"),
          go("ads-home", "Your campaigns", "megaphone", "/advertise", path === "/advertise"),
          go("ads-policy", "Ad policy", "shield", "/advertise/policy"),
        ] },
        ...tabs,
      ];
    case "studio":
      return [
        ...tabs,
        { items: [go("studio-home", "Creator studio", "palette", "/creator", path === "/creator"), go("studio-profile", "Your profile", "user", "/profile")] },
      ];
    case "document":
      return [
        { items: [...top, { id: "print", label: "Print page", icon: "print", command: { type: "print" } }] },
        { items: share("page") },
      ];
    case "discover":
    case "general":
      return [
        ...tabs,
        { items: [
          go("go-search", "Search", "search", "/search", path === "/search"),
          go("go-explore", "Browse", "compass", "/explore", path === "/explore"),
          go("go-feed", "Feed", "sparkles", "/feed"),
          go("go-animation", "Animation", "film", "/animation"),
          ...(path === "/" ? [] : [go("go-home", "Home", "home", "/")]),
          ...top,
        ] },
        { items: share("page") },
      ];
  }
}

export function buildSiteMenu(input: MenuInput): SiteMenu {
  const origin = (() => { try { return new URL(input.pageUrl).origin; } catch { return ""; } })();
  const kind = pageKind(input.pathname);
  const sections = [...targetSections(input, origin), ...pageSections(kind, input)].filter((s) => s.items.length > 0);
  return { title: TITLES[kind], nav: nav(), sections };
}
