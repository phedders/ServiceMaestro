import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { io, type Socket } from "socket.io-client";
import {
  DEFAULT_ADAPTER_PLACEMENTS,
  DEFAULT_LAYOUT_CONFIG,
  INTEGRATION_IDS,
  LAYOUT_PAGE_IDS,
  MODULE_PERMISSIONS,
  type AdapterPlacements,
  type IntegrationId,
  type BrandingSettings,
  type DisplayViewLink,
  type IntegrationSettings,
  type LayoutConfig,
  type LayoutPageId,
  type LayoutState,
  type LiveState,
  type PermissionModule,
  type PublicUser,
} from "@sm/shared";
import { AdapterProvider } from "./adapters";
import { api, ApiError } from "./api";
import { EMPTY_LIVE } from "./empty";
import { PageAccessProvider } from "./page-access";
import { MqttControls } from "./components/MqttControls";
import { PageLayoutController } from "./components/PageLayoutController";
import { AccountPanel } from "./components/AccountPanel";
import { ForcedPasswordChange } from "./components/ForcedPasswordChange";
import Login from "./components/Login";
import LivePage from "./pages/LivePage";
import AutomatePage from "./pages/AutomatePage";
import IntegrationPage from "./pages/IntegrationPage";
import MixerMaestroPage from "./pages/MixerMaestroPage";
import SetlistsPage from "./pages/SetlistsPage";
import SongsPage from "./pages/SongsPage";
import BiblePage from "./pages/BiblePage";
import MusiciansPage from "./pages/MusiciansPage";
import SettingsPage from "./pages/SettingsPage";
import HelpPage from "./pages/HelpPage";
import ChurchsuitePage from "./pages/ChurchsuitePage";
import ImagesPage from "./pages/ImagesPage";
import VideosPage from "./pages/VideosPage";
import BackgroundsPage from "./pages/BackgroundsPage";
import StingersPage from "./pages/StingersPage";
import UsersPage from "./pages/UsersPage";
import DeDupePage from "./pages/DeDupePage";
import OutputsPage from "./pages/OutputsPage";
import MqttPage from "./pages/MqttPage";
import MidiPage from "./pages/MidiPage";
import ArchivesPage from "./pages/ArchivesPage";
import ReportsPage from "./pages/ReportsPage";

const TarpPage = lazy(() => import("./pages/TarpPage"));
import {
  SHORTCUT_CHANGE_EVENT,
  findSectionPage,
  handleListNavigation,
  isTypingTarget,
  loadKeyboardShortcuts,
  shortcutMatches,
  type KeyboardShortcuts,
} from "./keyboard";

type Page =
  | "live"
  | "automate"
  | "mqtt-controls"
  | "obs-controls"
  | "x32-controls"
  | "avbridge-controls"
  | "midi-controls"
  | "setlists"
  | "songs"
  | "images"
  | "videos"
  | "tarp"
  | "bible"
  | "reports"
  | "churchsuite"
  | "settings"
  | "outputs"
  | "backgrounds"
  | "stingers"
  | "dedupe"
  | "users"
  | "mqtt"
  | "midi"
  | "archives"
  | "account"
  | "help"
  | "mixer-maestro";

type MenuSection = "features" | "external" | "experimental";

interface Toast {
  id: number;
  text: string;
  kind: "info" | "error";
}

const PAGE_MODULE: Partial<Record<Page, PermissionModule>> = {
  live: "live",
  automate: "live",
  "mqtt-controls": "live",
  "obs-controls": "live",
  "x32-controls": "live",
  "avbridge-controls": "live",
  "midi-controls": "live",
  setlists: "setlists",
  songs: "songs",
  images: "images",
  videos: "videos",
  tarp: "tarp",
  bible: "bible",
  reports: "reports",
  churchsuite: "churchsuite",
  settings: "settings",
  outputs: "settings",
  backgrounds: "backgrounds",
  stingers: "stingers",
  dedupe: "songs",
  mqtt: "settings",
  midi: "settings",
};

const NAV_ITEMS: Array<{
  id: LayoutPageId;
  label: string;
  icon: string;
  title: string;
}> = [
  {
    id: "live",
    label: "Live control",
    icon: "▶",
    title: "Open live control, transport and display settings",
  },
  {
    id: "automate",
    label: "Automate",
    icon: "⚡",
    title: "Open automation controls for connected systems",
  },
  {
    id: "mqtt-controls",
    label: "MQTT",
    icon: "⇄",
    title: "Open MQTT controls",
  },
  {
    id: "obs-controls",
    label: "OBS",
    icon: "◉",
    title: "Open OBS controls",
  },
  {
    id: "x32-controls",
    label: "X32",
    icon: "▤",
    title: "Open X32 audio controls",
  },
  {
    id: "avbridge-controls",
    label: "AV Bridge",
    icon: "⇋",
    title: "Open AV-WS-Bridge controls",
  },
  {
    id: "midi-controls",
    label: "MIDI controller",
    icon: "⌨",
    title: "Open MIDI controller status and recent events",
  },
  {
    id: "setlists",
    label: "Set lists",
    icon: "▤",
    title: "Open set lists to plan and publish services",
  },
  {
    id: "songs",
    label: "Songs",
    icon: "♫",
    title: "Open the song library and import tools",
  },
  {
    id: "images",
    label: "Images",
    icon: "▣",
    title: "Browse, upload and add images to set lists",
  },
  {
    id: "videos",
    label: "Videos",
    icon: "▶",
    title: "Browse, upload and add videos to set lists",
  },
  {
    id: "bible",
    label: "Bible",
    icon: "✝",
    title: "Look up a Bible passage to display or add to a set list",
  },
  {
    id: "reports",
    label: "Reports",
    icon: "▦",
    title: "Analyse song usage across set lists, including archived lists",
  },
  {
    id: "churchsuite",
    label: "ChurchSuite",
    icon: "⛪",
    title: "Pull ChurchSuite plans and create draft set lists",
  },
  {
    id: "help",
    label: "Help",
    icon: "?",
    title: "Open the service-day guide and troubleshooting reference",
  },
];

function refreshChangeSummaryText(summary: LiveState["refreshChangeSummary"]): string {
  if (!summary || summary.total <= 0) return "";
  const parts: string[] = [];
  if (summary.added) parts.push(`${summary.added} added`);
  if (summary.removed) parts.push(`${summary.removed} removed`);
  if (summary.changed) parts.push(`${summary.changed} changed`);
  if (summary.reordered) parts.push(`${summary.reordered} reordered`);
  return parts.join(", ");
}

export default function App() {
  const standaloneMusicians =
    typeof window !== "undefined" && /^\/musicians\/?$/.test(window.location.pathname);
  const musiciansOnlyListener =
    typeof document !== "undefined" &&
    Boolean(document.querySelector('meta[name="sm-musicians-only"]'));
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<Page>("live");
  const [live, setLive] = useState<LiveState>(EMPTY_LIVE);
  const [layoutState, setLayoutState] = useState<LayoutState>({
    config: DEFAULT_LAYOUT_CONFIG,
    source: "default",
  });
  const [layoutMode, setLayoutMode] = useState(false);
  const [layoutDraft, setLayoutDraft] = useState<LayoutConfig | null>(null);
  const [draggedNav, setDraggedNav] = useState<LayoutPageId | null>(null);
  const [branding, setBranding] = useState<BrandingSettings>({
    logoUrl: null,
    navBackground: null,
    logoUpdatedAt: null,
  });
  const [connected, setConnected] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [displayViews, setDisplayViews] = useState<DisplayViewLink[]>([]);
  const [adapters, setAdapters] = useState<IntegrationSettings>({
    songSelect: "off",
    churchSuite: "off",
    mqtt: "off",
    obs: "off",
    avBridge: "off",
    x32: "off",
    midi: "off",
  });
  const [adapterPlacements, setAdapterPlacements] = useState<AdapterPlacements>(
    DEFAULT_ADAPTER_PLACEMENTS,
  );
  const [mixerMaestroUrl, setMixerMaestroUrl] = useState("");
  const [churchSuiteConfigured, setChurchSuiteConfigured] = useState<boolean | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [compactMenuOpen, setCompactMenuOpen] = useState(false);
  const compactMenuRef = useRef<HTMLDivElement | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMenuPosition, setMobileMenuPosition] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  type NavItemMode = "full" | "icon" | "hidden";
  const [navItemMode, setNavItemMode] = useState<Record<string, NavItemMode>>({});
  const navItemsRef = useRef<HTMLDivElement | null>(null);
  const navButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const navWidthsRef = useRef<Record<string, { full: number; icon: number }>>({});
  const [openMenuSections, setOpenMenuSections] = useState<
    Record<MenuSection, boolean>
  >(() => {
    const roomy =
      typeof window !== "undefined" &&
      window.innerWidth > 900 &&
      window.innerHeight > 700;
    return {
      features: roomy,
      external: roomy,
      experimental: roomy,
    };
  });
  const [shortcuts, setShortcuts] = useState<KeyboardShortcuts>(loadKeyboardShortcuts);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem("sm-sidebar-collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [topbarMode, setTopbarMode] = useState(() => {
    try {
      return window.localStorage.getItem("sm-topbar-mode") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("sm-sidebar-collapsed", sidebarCollapsed ? "1" : "0");
      window.localStorage.setItem("sm-topbar-mode", topbarMode ? "1" : "0");
    } catch {
      // Storage can be unavailable in private browsing; layout still works for this session.
    }
  }, [sidebarCollapsed, topbarMode]);

  useEffect(() => {
    const loadBranding = () => {
      api
        .branding()
        .then((result) => setBranding(result.branding))
        .catch(() => undefined);
    };
    loadBranding();
    window.addEventListener("sm-branding-changed", loadBranding);
    return () => window.removeEventListener("sm-branding-changed", loadBranding);
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--nav-bg",
      branding.navBackground ?? "#0a1018",
    );
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) icon.href = branding.logoUrl ?? "/icon.svg";
  }, [branding]);

  useEffect(() => {
    const refresh = () => setShortcuts(loadKeyboardShortcuts());
    window.addEventListener(SHORTCUT_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(SHORTCUT_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const canWriteLive =
    !user ||
    user.role === "admin" ||
    (user.readPermissions.live === true && user.permissions.live === true);

  const notify = (text: string, kind: "info" | "error" = "info") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, text, kind }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4200);
  };

  useEffect(() => {
    api
      .me()
      .then((result) => setUser(result.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!user || standaloneMusicians) return;
    api
      .live()
      .then((result) => setLive(result.state))
      .catch(() => undefined);
    api
      .interfaceLayout()
      .then(setLayoutState)
      .catch(() => undefined);
  }, [user, standaloneMusicians]);

  function refreshDisplayViews() {
    if (!user || standaloneMusicians) return;
    api
      .displayViews()
      .then((result) => setDisplayViews(result.views))
      .catch(() => undefined);
  }

  async function refreshAdapters() {
    try {
      const result = await api.integrationSettings();
      setAdapters(result.settings);
      setAdapterPlacements(result.placements);
      setMixerMaestroUrl(result.mixerMaestroUrl);
    } catch {
      setAdapters({
        songSelect: "off",
        churchSuite: "off",
        mqtt: "off",
        obs: "off",
        avBridge: "off",
        x32: "off",
        midi: "off",
      });
      setAdapterPlacements(DEFAULT_ADAPTER_PLACEMENTS);
      setMixerMaestroUrl("");
    }
  }

  useEffect(() => {
    refreshDisplayViews();
  }, [user, standaloneMusicians]);

  useEffect(() => {
    if (!user || standaloneMusicians) return;
    void refreshAdapters();
    const refresh = () => void refreshAdapters();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [user, standaloneMusicians]);

  useEffect(() => {
    if (!user || standaloneMusicians || adapters.churchSuite === "off") {
      setChurchSuiteConfigured(null);
      return;
    }
    let cancelled = false;
    api
      .churchsuiteStatus()
      .then((result) => {
        if (!cancelled) setChurchSuiteConfigured(result.status.configured);
      })
      .catch(() => {
        if (!cancelled) setChurchSuiteConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, standaloneMusicians, adapters.churchSuite]);

  useEffect(() => {
    if (standaloneMusicians) return;
    const churchSuiteAvailable =
      adapters.churchSuite !== "off" &&
      churchSuiteConfigured === true &&
      Boolean(
        user &&
          (user.role === "admin" || user.readPermissions.churchsuite === true),
      );
    if (page === "churchsuite" && !churchSuiteAvailable) setPage("live");
    if (page === "mqtt" && adapters.mqtt === "off") setPage("live");
  }, [
    page,
    adapters.churchSuite,
    adapters.mqtt,
    churchSuiteConfigured,
    user,
    standaloneMusicians,
  ]);

  const adapterContext = useMemo(
    () => ({
      songSelectEnabled: adapters.songSelect !== "off",
      churchSuiteEnabled: adapters.churchSuite !== "off",
      mqttEnabled: adapters.mqtt !== "off",
      obsEnabled: adapters.obs !== "off",
      avBridgeEnabled: adapters.avBridge !== "off",
      x32Enabled: adapters.x32 !== "off",
      midiEnabled: adapters.midi !== "off",
      modes: adapters,
      placements: adapterPlacements,
      mixerMaestroUrl,
      refresh: refreshAdapters,
    }),
    [adapters, adapterPlacements, mixerMaestroUrl],
  );
  const churchSuiteAvailable =
    adapterContext.churchSuiteEnabled &&
    churchSuiteConfigured === true &&
    (user?.role === "admin" || user?.readPermissions.churchsuite === true);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    const close = () => setMenuOpen(false);
    const onScroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!compactMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!compactMenuRef.current?.contains(event.target as Node)) {
        setCompactMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCompactMenuOpen(false);
    };
    const close = () => setCompactMenuOpen(false);
    const onScroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        compactMenuRef.current?.contains(event.target)
      ) {
        return;
      }
      setCompactMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [compactMenuOpen]);

  useEffect(() => {
    if (!sidebarCollapsed || topbarMode) setCompactMenuOpen(false);
  }, [sidebarCollapsed, topbarMode]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!mobileMenuRef.current?.contains(event.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    const close = () => setMobileMenuOpen(false);
    const onScroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        mobileMenuRef.current?.contains(event.target)
      ) {
        return;
      }
      setMobileMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!user || standaloneMusicians) return;
    const socket: Socket = io({ withCredentials: true });
    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("live:snapshot", (state: LiveState) => setLive(state));
    socket.on("live:video", (playback: LiveState["videoPlayback"]) => {
      setLive((current) => ({ ...current, videoPlayback: playback }));
    });
    socket.on("live:backing", (playback: LiveState["backingPlayback"]) => {
      setLive((current) => ({ ...current, backingPlayback: playback }));
    });
    return () => {
      socket.disconnect();
    };
  }, [user, standaloneMusicians]);

  useEffect(() => {
    if (!user || standaloneMusicians || live.status === "idle" || !live.sessionId) return;
    let cancelled = false;
    const check = () => {
      api
        .live()
        .then((result) => {
          if (!cancelled) setLive(result.state);
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(check, 4000);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [user, standaloneMusicians, live.status, live.sessionId]);

  useEffect(() => {
    const shortTitle = (value: string) => {
      const text = value.replace(/\s+/g, " ").trim();
      return text.length > 220 ? `${text.slice(0, 217)}…` : text;
    };
    const labelText = (element: HTMLElement) => {
      const label = element.closest("label");
      if (!label) return "";
      const clone = label.cloneNode(true) as HTMLElement;
      clone
        .querySelectorAll("input, select, textarea, button, option")
        .forEach((node) => node.remove());
      return clone.textContent ?? "";
    };
    const applyTitles = () => {
      document
        .querySelectorAll<HTMLElement>("button, a.button, a.nav-link, a.image-thumb, label.button")
        .forEach((element) => {
          if (element.title) return;
          const label =
            element.getAttribute("aria-label") ||
            element.innerText.replace(/\s+/g, " ").trim() ||
            element.querySelector("img")?.alt;
          if (label) element.title = label;
        });
      document
        .querySelectorAll<HTMLElement>("input, select, textarea")
        .forEach((element) => {
          if (element.title) return;
          if (
            element instanceof HTMLInputElement && element.type === "hidden"
          ) {
            return;
          }
          const describedBy = element.getAttribute("aria-describedby");
          const description = describedBy
            ? document.getElementById(describedBy)?.textContent ?? ""
            : "";
          const label =
            element.getAttribute("aria-label") ||
            description ||
            labelText(element) ||
            element.getAttribute("placeholder") ||
            element.getAttribute("name") ||
            "";
          const title = shortTitle(label);
          if (title) element.title = title;
        });
    };
    applyTitles();
    const observer = new MutationObserver(applyTitles);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const command = async (payload: Record<string, unknown>) => {
    if (!canWriteLive) return;
    try {
      const result = await api.command(payload);
      setLive(result.state);
      if (payload.type === "appendItem") notify("Pages appended to the live queue");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Command failed", "error");
    }
  };

  useEffect(() => {
    if (!user || standaloneMusicians) return;

    const handler = (event: KeyboardEvent) => {
      if (!canWriteLive) return;
      if (handleListNavigation(event)) return;
      if (event.repeat || isTypingTarget(event.target)) return;
      if (live.status === "idle") return;

      if (shortcutMatches(event, shortcuts.toggleBlank)) {
        event.preventDefault();
        command({ type: "blank", value: !live.blank });
        return;
      }
      if (shortcutMatches(event, shortcuts.nextPage)) {
        event.preventDefault();
        command({ type: "page", delta: 1 });
        return;
      }
      if (shortcutMatches(event, shortcuts.previousPage)) {
        event.preventDefault();
        command({ type: "page", delta: -1 });
        return;
      }
      if (!live.items.length) return;
      const currentItem = Math.max(0, live.itemIndex);
      if (shortcutMatches(event, shortcuts.nextItem)) {
        const target = Math.min(live.items.length - 1, currentItem + 1);
        event.preventDefault();
        command({ type: "goto", itemIndex: target });
        return;
      }
      if (shortcutMatches(event, shortcuts.previousItem)) {
        const target = Math.max(0, currentItem - 1);
        event.preventDefault();
        command({ type: "goto", itemIndex: target });
        return;
      }
      if (shortcutMatches(event, shortcuts.jumpChorus)) {
        const pageIndex = findSectionPage(live.pages, "chorus");
        if (pageIndex != null) {
          event.preventDefault();
          command({ type: "goto", pageIndex });
        }
        return;
      }
      if (
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        /^[1-9]$/.test(event.key)
      ) {
        const pageIndex = findSectionPage(live.pages, Number(event.key));
        if (pageIndex != null) {
          event.preventDefault();
          command({ type: "goto", pageIndex });
        }
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [user, standaloneMusicians, shortcuts, live, command, canWriteLive]);

  const quickText = async (text: string) => {
    if (!canWriteLive) return;
    try {
      const result = await api.quickText(text, "direct");
      setLive(result.state);
      notify("Quick text added to the live queue");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not display text", "error");
    }
  };

  const quickTextNow = async (text: string) => {
    if (!canWriteLive) return;
    try {
      const result = await api.quickTextNow(text);
      setLive(result.state);
      notify("Text is now live");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not display text", "error");
    }
  };

  const quickSong = async (songId: string) => {
    if (!canWriteLive) return;
    try {
      const result = await api.quickSong(songId);
      setLive(result.state);
      notify("Song displayed");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not display song", "error");
    }
  };

  const appendSong = async (songId: string) => {
    if (!canWriteLive) return;
    try {
      const result = await api.quickSong(songId, "append");
      setLive(result.state);
      notify("Song appended to the live page queue");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not append song",
        "error",
      );
    }
  };

  const quickImage = async (path: string, title?: string) => {
    if (!canWriteLive) return;
    try {
      const result = await api.quickImage(path, title);
      setLive(result.state);
      notify("Image added to the live queue");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not display image", "error");
    }
  };

  const quickVideo = async (path: string, title?: string) => {
    if (!canWriteLive) return;
    try {
      const result = await api.quickVideo(path, title);
      setLive(result.state);
      notify("Video added to the live queue");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not display video", "error");
    }
  };

  const stopLive = async () => {
    try {
      const result = await api.stopLive();
      setLive(result.state);
      notify("Live session ended");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not stop session", "error");
    }
  };

  const refreshLiveSession = async () => {
    if (!canWriteLive) return;
    try {
      const result = await api.refreshLive();
      setLive(result.state);
      notify("Live session items refreshed");
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not refresh live session items",
        "error",
      );
    }
  };

  const logout = async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
    setLive(EMPTY_LIVE);
    setAdapters({
      songSelect: "off",
      churchSuite: "off",
      mqtt: "off",
      obs: "off",
      avBridge: "off",
      x32: "off",
      midi: "off",
    });
    setAdapterPlacements(DEFAULT_ADAPTER_PLACEMENTS);
    setMixerMaestroUrl("");
  };

  function toggleMenu() {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 276;
    const estimatedHeight = Math.min(760, window.innerHeight - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top =
      rect.bottom + 8 + estimatedHeight > window.innerHeight
        ? Math.max(12, rect.top - 8 - estimatedHeight)
        : rect.bottom + 8;
    const maxHeight = Math.max(240, window.innerHeight - top - 12);
    setMenuPosition({ top, left, maxHeight });
    setMenuOpen(true);
  }

  function toggleMobileMenu() {
    if (mobileMenuOpen) {
      setMobileMenuOpen(false);
      return;
    }
    const rect = mobileMenuRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 310;
    const left = Math.max(
      12,
      Math.min(rect.right - width, window.innerWidth - width - 12),
    );
    const top = rect.bottom + 8;
    setMobileMenuPosition({
      top,
      left,
      maxHeight: Math.max(240, window.innerHeight - top - 12),
    });
    setMobileMenuOpen(true);
  }

  function openSettings() {
    setPage("settings");
    setMenuOpen(false);
  }

  const pageTitle = useMemo(() => {
    switch (page) {
      case "live":
        return "Live control";
      case "automate":
        return "Automate";
      case "mqtt-controls":
        return "MQTT";
      case "obs-controls":
        return "OBS";
      case "x32-controls":
        return "X32";
      case "avbridge-controls":
        return "AV Bridge";
      case "midi-controls":
        return "MIDI controller";
      case "setlists":
        return "Set lists";
      case "songs":
        return "Songs";
      case "images":
        return "Images";
      case "videos":
        return "Videos";
      case "tarp":
        return "Tarp";
      case "bible":
        return "Bible";
      case "reports":
        return "Reports";
      case "churchsuite":
        return "ChurchSuite";
      case "settings":
        return "Settings";
      case "outputs":
        return "Outputs";
      case "backgrounds":
        return "Backgrounds";
      case "stingers":
        return "Stingers";
      case "dedupe":
        return "DeDupe";
      case "users":
        return "Users";
      case "mqtt":
        return "MQTT";
      case "midi":
        return "MIDI controller";
      case "archives":
        return "Archives";
      case "account":
        return "My account";
      case "help":
        return "Help";
      case "mixer-maestro":
        return "Mixer Maestro";
    }
  }, [page]);

  const pageModule = PAGE_MODULE[page];
  const canReadModule = (module?: PermissionModule | null) =>
    !module ||
    !user ||
    user.role === "admin" ||
    user.readPermissions?.[module] === true;
  const canReadPage = canReadModule(pageModule);
  const pageIsReadOnly = page === "reports";
  const canWritePage =
    pageIsReadOnly ||
    !pageModule ||
    !user ||
    user.role === "admin" ||
    (canReadPage && user.permissions[pageModule] === true);
  const pageModuleLabel = pageModule
    ? MODULE_PERMISSIONS.find((module) => module.id === pageModule)?.label ?? pageModule
    : null;
  const canUseArchives =
    user?.role === "admin" ||
    user?.readPermissions.songs === true ||
    user?.readPermissions.setlists === true ||
    user?.readPermissions.tarp === true;

  const integrationEnabled: Record<IntegrationId, boolean> = {
    mqtt: adapters.mqtt !== "off",
    obs: adapters.obs !== "off",
    x32: adapters.x32 !== "off",
    avBridge: adapters.avBridge !== "off",
    midi: adapters.midi !== "off",
  };
  const showIn = (id: IntegrationId, placement: "live" | "automate" | "self") =>
    integrationEnabled[id] && adapterPlacements[id].includes(placement);
  const automateVisible =
    canReadModule("live") &&
    INTEGRATION_IDS.some((id) => showIn(id, "automate"));
  const mixerMaestroAvailable = Boolean(
    user &&
      adapterContext.mixerMaestroUrl &&
      Object.values(user.mixerMaestro).some((level) => level !== "none"),
  );

  const navVisibility: Record<LayoutPageId, boolean> = {
    live: canReadModule("live"),
    automate: automateVisible,
    "mqtt-controls": canReadModule("live") && showIn("mqtt", "self"),
    "obs-controls": canReadModule("live") && showIn("obs", "self"),
    "x32-controls": canReadModule("live") && showIn("x32", "self"),
    "avbridge-controls": canReadModule("live") && showIn("avBridge", "self"),
    "midi-controls": canReadModule("live") && showIn("midi", "self"),
    setlists: canReadModule("setlists"),
    songs: canReadModule("songs"),
    images: canReadModule("images"),
    videos: canReadModule("videos"),
    bible: canReadModule("bible"),
    reports: canReadModule("reports"),
    churchsuite: churchSuiteAvailable,
    help: true,
  };
  const savedNavOrder = (layoutDraft ?? layoutState.config).navOrder;
  const activeNavOrder = [...savedNavOrder];
  for (const id of LAYOUT_PAGE_IDS) {
    if (activeNavOrder.includes(id)) continue;
    const canonical = LAYOUT_PAGE_IDS.indexOf(id);
    let insertAt = activeNavOrder.length;
    for (let index = canonical - 1; index >= 0; index -= 1) {
      const after = activeNavOrder.indexOf(LAYOUT_PAGE_IDS[index]);
      if (after >= 0) {
        insertAt = after + 1;
        break;
      }
    }
    activeNavOrder.splice(insertAt, 0, id);
  }
  const visibleNavItems = activeNavOrder
    .map((id) => NAV_ITEMS.find((item) => item.id === id))
    .filter((item): item is (typeof NAV_ITEMS)[number] => Boolean(item && navVisibility[item.id]));
  const barNavItems = visibleNavItems.filter((item) => item.id !== "reports");
  const navItemKey = barNavItems.map((item) => item.id).join("|");

  useLayoutEffect(() => {
    if (!topbarMode || layoutMode) return;
    const container = navItemsRef.current;
    if (!container) return;

    const measure = () => {
      const items = barNavItems;
      if (!items.length) return;
      const widths = navWidthsRef.current;
      for (const item of items) {
        const existing = widths[item.id];
        if (existing?.full) continue;
        const button = navButtonRefs.current.get(item.id);
        if (!button) continue;
        const full = button.getBoundingClientRect().width;
        const label = button.querySelector<HTMLElement>(".nav-label");
        const labelWidth = label?.getBoundingClientRect().width ?? 0;
        widths[item.id] = {
          full,
          icon: Math.max(30, full - labelWidth - 4),
        };
      }
      if (items.some((item) => !widths[item.id]?.full)) return;

      const available = container.clientWidth;
      if (!available) return;
      const gap = 4;
      let total =
        items.reduce((sum, item) => sum + widths[item.id].full, 0) +
        gap * Math.max(0, items.length - 1);
      const next: Record<string, NavItemMode> = {};
      for (const item of items) next[item.id] = "full";
      if (total > available) {
        for (let index = items.length - 1; index >= 0; index -= 1) {
          const item = items[index];
          const width = widths[item.id];
          next[item.id] = "icon";
          total -= Math.max(0, width.full - width.icon);
          if (total <= available) break;
          next[item.id] = "hidden";
          total -= width.icon;
          if (items.length > 1) total -= gap;
          if (total <= available) break;
        }
      }
      setNavItemMode((current) => {
        const changed = items.some(
          (item) => (current[item.id] ?? "full") !== next[item.id],
        );
        return changed ? next : current;
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    window.addEventListener("resize", measure);
    const frame = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [topbarMode, layoutMode, navItemKey]);

  function beginLayoutMode() {
    setLayoutDraft(
      (current) =>
        current ?? {
          version: 1,
          navOrder: [...layoutState.config.navOrder],
          pages: { ...layoutState.config.pages },
        },
    );
    setLayoutMode(true);
  }

  function finishLayoutMode() {
    setLayoutMode(false);
    setPage("settings");
  }

  function cancelLayoutMode() {
    setLayoutMode(false);
    setLayoutDraft(null);
  }

  function moveNav(id: LayoutPageId, targetId: LayoutPageId, after: boolean) {
    if (id === targetId) return;
    setLayoutDraft((current) => {
      const base = current ?? layoutState.config;
      const order = [...base.navOrder].filter((entry) => entry !== id);
      let index = order.indexOf(targetId);
      if (index < 0) index = order.length;
      else if (after) index += 1;
      order.splice(index, 0, id);
      return { ...base, version: 1, navOrder: order };
    });
  }

  function updatePageLayout(pageName: string, containerPath: string, order: number[]) {
    setLayoutDraft((current) => {
      const base = current ?? layoutState.config;
      return {
        ...base,
        pages: {
          ...base.pages,
          [pageName]: {
            ...(base.pages[pageName] ?? {}),
            [containerPath]: order,
          },
        },
      };
    });
  }

  function applySavedLayout(state: LayoutState) {
    setLayoutState(state);
    setLayoutDraft(null);
  }

  const readablePageOrder: Page[] = [
    "live",
    "mixer-maestro",
    "automate",
    "mqtt-controls",
    "obs-controls",
    "x32-controls",
    "avbridge-controls",
    "midi-controls",
    "setlists",
    "songs",
    "images",
    "videos",
    "bible",
    "reports",
    "churchsuite",
    "backgrounds",
    "stingers",
    "dedupe",
    "tarp",
    "outputs",
    "settings",
    "archives",
    "account",
    "help",
  ];
  function canOpenPage(candidate: Page): boolean {
    if (candidate === "help" || candidate === "account") return true;
    if (candidate === "archives") return canUseArchives;
    if (candidate === "churchsuite") return churchSuiteAvailable;
    if (candidate === "mixer-maestro") return mixerMaestroAvailable;
    if (
      candidate === "automate" ||
      candidate === "mqtt-controls" ||
      candidate === "obs-controls" ||
      candidate === "x32-controls" ||
      candidate === "avbridge-controls" ||
      candidate === "midi-controls"
    ) {
      return navVisibility[candidate];
    }
    return canReadModule(PAGE_MODULE[candidate]);
  }

  useEffect(() => {
    if (!user || standaloneMusicians) return;
    if (canOpenPage(page)) return;
    const fallback = readablePageOrder.find(canOpenPage) ?? "help";
    setPage(fallback);
  }, [
    user,
    page,
    canUseArchives,
    adapterPlacements,
    adapters,
    churchSuiteAvailable,
    adapterContext.mixerMaestroUrl,
  ]);
  const menuPageActive = (
    [
      "backgrounds",
      "stingers",
      "dedupe",
      "mqtt",
      "midi",
      "mixer-maestro",
      "archives",
      "tarp",
      "account",
    ] as Page[]
  ).includes(page);

  function menuSection(section: MenuSection, label: string, body: ReactNode) {
    const open = openMenuSections[section];
    return (
      <div className="nav-dropdown-section">
        <button
          type="button"
          className="nav-dropdown-section-toggle"
          aria-expanded={open}
          onClick={() =>
            setOpenMenuSections((current) => ({
              ...current,
              [section]: !current[section],
            }))
          }
        >
          <span>{label}</span>
          <span className="nav-dropdown-section-chevron" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
        </button>
        {open && <div className="nav-dropdown-section-body">{body}</div>}
      </div>
    );
  }

  function renderMoreMenu(close: () => void) {
    const externalViews = displayViews.filter(
      (view) =>
        view.kind !== "display" ||
        (view.showInOutputsMenu !== false && Boolean(view.menuTitle)),
    );
    return (
      <>
        {menuSection(
          "features",
          "Features",
          <>
            {canReadModule("backgrounds") && (
            <button
              type="button"
              className="nav-dropdown-link"
              role="menuitem"
              onClick={() => {
                setPage("backgrounds");
                close();
              }}
              title="Open the global background library"
            >
              <span>Backgrounds</span>
              <span className="nav-dropdown-external" aria-hidden="true">
                ◫
              </span>
            </button>
            )}
            {canReadModule("stingers") && (
            <button
              type="button"
              className="nav-dropdown-link"
              role="menuitem"
              onClick={() => {
                setPage("stingers");
                close();
              }}
              title="Open the transition stinger library"
            >
              <span>Stingers</span>
              <span className="nav-dropdown-external" aria-hidden="true">
                ✦
              </span>
            </button>
            )}
            {canReadModule("songs") && (
            <button
              type="button"
              className="nav-dropdown-link"
              role="menuitem"
              onClick={() => {
                setPage("dedupe");
                close();
              }}
              title="Find duplicate songs, preview differences and keep the best version"
            >
              <span>DeDupe</span>
              <span className="nav-dropdown-external" aria-hidden="true">
                ⧉
              </span>
            </button>
            )}
            {canUseArchives && (
              <button
                type="button"
                className="nav-dropdown-link"
                role="menuitem"
                onClick={() => {
                  setPage("archives");
                  close();
                }}
                title="Restore or permanently delete archived songs, set lists and Tarp presentations"
              >
                <span>Archives</span>
                <span className="nav-dropdown-external" aria-hidden="true">
                  ⌸
                </span>
              </button>
            )}
          </>,
        )}
        <div className="nav-dropdown-separator" />
        {menuSection(
          "external",
          "External links",
          <>
            {externalViews.map((view) => {
              const label = view.menuTitle || view.label;
              return (
                <a
                  key={view.id}
                  className="nav-dropdown-link"
                  href={view.url}
                  target="_blank"
                  rel="noreferrer"
                  role="menuitem"
                  onClick={close}
                  title={`Open ${label} in a new tab`}
                >
                  <span>{label}</span>
                  <span className="nav-dropdown-external" aria-hidden="true">
                    ↗
                  </span>
                </a>
              );
            })}
            {!externalViews.length && (
              <span className="nav-dropdown-empty">No views available</span>
            )}
            {mixerMaestroAvailable && (
              <button
                type="button"
                className="nav-dropdown-link"
                role="menuitem"
                onClick={() => {
                  setPage("mixer-maestro");
                  close();
                }}
                title="Open the embedded Mixer Maestro workspace"
              >
                <span>Mixer Maestro</span>
                <span className="nav-dropdown-external" aria-hidden="true">
                  ◫
                </span>
              </button>
            )}
            {adapterContext.mqttEnabled && (
              <MqttControls placement="menu" notify={notify} onPublished={close} />
            )}
          </>,
        )}
        <div className="nav-dropdown-separator" />
        {menuSection(
          "experimental",
          "Experimental",
          <>
            {canReadModule("tarp") && (
            <button
              type="button"
              className="nav-dropdown-link"
              role="menuitem"
              onClick={() => {
                setPage("tarp");
                close();
              }}
              title="Create Tarp themes and presentations"
            >
              <span>Tarp</span>
              <span className="nav-dropdown-external" aria-hidden="true">
                ▧
              </span>
            </button>
            )}
          </>,
        )}
        <div className="nav-dropdown-separator" />
        <div className="nav-dropdown-label">Main Configuration</div>
        <button
          type="button"
          className="nav-dropdown-link"
          role="menuitem"
          onClick={() => {
            setPage("account");
            close();
          }}
          title="Manage your password, passkeys and personal credentials"
        >
          <span>My account</span>
          <span className="nav-dropdown-external" aria-hidden="true">
            ⛉
          </span>
        </button>
        {user?.role === "admin" && (
          <button
            type="button"
            className={`nav-dropdown-link ${layoutMode ? "active" : ""}`}
            role="menuitem"
            onClick={() => {
              if (layoutMode) finishLayoutMode();
              else beginLayoutMode();
              close();
            }}
            title="Drag navigation tabs and page sections, rows, buttons, chips or fields to rearrange them"
          >
            <span>{layoutMode ? "Finish layout mode" : "Layout mode"}</span>
            <span className="nav-dropdown-external" aria-hidden="true">
              ▦
            </span>
          </button>
        )}
        {user?.role === "admin" && (
          <button
            type="button"
            className={`nav-dropdown-link ${page === "users" ? "active" : ""}`}
            role="menuitem"
            onClick={() => {
              setPage("users");
              close();
            }}
            title="Manage users, read and write permissions and activity"
          >
            <span>Users</span>
            <span className="nav-dropdown-external" aria-hidden="true">
              ⚇
            </span>
          </button>
        )}
        {user?.role === "admin" && adapterContext.mqttEnabled && (
          <button
            type="button"
            className="nav-dropdown-link"
            role="menuitem"
            onClick={() => {
              setPage("mqtt");
              close();
            }}
            title="Configure MQTT broker, commands and outgoing controls"
          >
            <span>MQTT settings</span>
            <span className="nav-dropdown-external" aria-hidden="true">
              ⇄
            </span>
          </button>
        )}
        {user?.role === "admin" && adapterContext.midiEnabled && (
          <button
            type="button"
            className="nav-dropdown-link"
            role="menuitem"
            onClick={() => {
              setPage("midi");
              close();
            }}
            title="Discover MIDI controller events and map them to API endpoints"
          >
            <span>MIDI settings</span>
            <span className="nav-dropdown-external" aria-hidden="true">
              ⌨
            </span>
          </button>
        )}
      </>
    );
  }

  function renderCompactNav(
    close: () => void,
    omitLive = false,
    hiddenOnly = false,
  ) {
    const available = visibleNavItems.filter(
      (item) => !(omitLive && item.id === "live"),
    );
    const hidden = available.filter(
      (item) =>
        item.id === "reports" || (navItemMode[item.id] ?? "full") === "hidden",
    );
    const items = hiddenOnly ? (hidden.length ? hidden : available) : available;
    return items.map((item) => (
      <button
        key={item.id}
        type="button"
        className={`nav-dropdown-link ${page === item.id ? "active" : ""}`}
        role="menuitem"
        onClick={() => {
          setPage(item.id);
          close();
        }}
        title={item.title}
      >
        <span>
          <span className="nav-icon" aria-hidden="true">
            {item.icon}
          </span>{" "}
          {item.label}
        </span>
        <span className="nav-dropdown-external" aria-hidden="true">
          {item.icon}
        </span>
      </button>
    ));
  }

  function renderBurgerMenu(
    close: () => void,
    includeShowSidebar: boolean,
    omitLive: boolean,
    hiddenOnly = false,
  ) {
    return (
      <>
        <div className="nav-dropdown-label">Navigate</div>
        {renderCompactNav(close, omitLive, hiddenOnly)}
        <div className="nav-dropdown-separator" />
        {renderMoreMenu(close)}
        <div className="nav-dropdown-separator" />
        {includeShowSidebar && (
          <button
            type="button"
            className="nav-dropdown-link"
            role="menuitem"
            onClick={() => {
              setSidebarCollapsed(false);
              close();
            }}
            title="Restore the sidebar navigation"
          >
            <span>Show sidebar</span>
            <span className="nav-dropdown-external" aria-hidden="true">
              ⇤
            </span>
          </button>
        )}
        <div className="compact-menu-status">
          <span className={`dot ${connected ? "online" : "offline"}`} />
          {connected ? "Connected" : "Reconnecting…"} · {user?.username ?? ""}
        </div>
        <button
          type="button"
          className="nav-dropdown-link danger-text"
          role="menuitem"
          onClick={() => {
            close();
            void logout();
          }}
          title="Sign out of Service Maestro"
        >
          <span>Sign out</span>
          <span className="nav-dropdown-external" aria-hidden="true">
            ⏻
          </span>
        </button>
      </>
    );
  }

  if (loading) {
    return <div className="boot">Loading Service Maestro…</div>;
  }

  if (!user) {
    return (
      <Login
        branding={branding}
        onLogin={(nextUser) => {
          setUser(nextUser);
          setPage("live");
        }}
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <ForcedPasswordChange
        user={user}
        onChanged={setUser}
        onLogout={logout}
        notify={notify}
      />
    );
  }

  if (standaloneMusicians) {
    return (
      <div className="standalone-shell">
        <header className="standalone-header">
          <div className="brand">
            <img
              className="brand-mark"
              src={branding.logoUrl ?? "/icon.svg"}
              alt="Service Maestro"
            />
            <div>
              <strong>Service Maestro</strong>
              <span>Musicians · read-only service view</span>
            </div>
          </div>
          <div className="standalone-header-actions">
            <span className="muted">
              {user.username} · {user.role}
            </span>
            {!musiciansOnlyListener && canWriteLive && (
              <a
                className="button ghost"
                href="/"
                title="Open the main Service Maestro control window"
              >
                Control
              </a>
            )}
            <button className="button ghost" onClick={logout} title="Sign out of Service Maestro">
              Sign out
            </button>
          </div>
        </header>
        <main className="standalone-main">
          <MusiciansPage notify={notify} />
        </main>
        <div className="toasts">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast ${toast.kind}`}>
              {toast.text}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <AdapterProvider value={adapterContext}>
      <div
        className={`app ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${topbarMode ? "topbar-mode" : ""} ${layoutMode ? "layout-mode" : ""}`}
      >
      {layoutMode && (
        <div className="layout-mode-bar" role="status">
          <strong>Layout mode</strong>
          <span>Drag navigation tabs and page sections, rows, buttons, chips or fields.</span>
          <div className="layout-mode-actions">
            <button type="button" className="button primary small" onClick={finishLayoutMode}>
              Done
            </button>
            <button type="button" className="button ghost small" onClick={cancelLayoutMode}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <PageLayoutController
        page={page}
        layoutMode={layoutMode}
        config={layoutDraft ?? layoutState.config}
        onChange={updatePageLayout}
      />
      <aside className="sidebar">
        <div className="brand">
          <img
            className="brand-mark"
            src={branding.logoUrl ?? "/icon.svg"}
            alt="Service Maestro"
          />
          <div>
            <strong>Service Maestro</strong>
            <span>Service control</span>
          </div>
        </div>

        <nav className="nav">
          {canReadModule("live") && (
          <div className="nav-quick-controls" role="group" aria-label="Live quick controls">
            <button
              type="button"
              className="nav-quick-button"
              onClick={() => void command({ type: "page", delta: -1 })}
              disabled={!canWriteLive || live.status === "idle"}
              title="Previous page (or previous item when continue-at-boundary is enabled)"
              aria-label="Previous page"
            >
              ◀
            </button>
            <button
              type="button"
              className={`nav-quick-button ${live.blank ? "blanked" : ""}`}
              onClick={() => void command({ type: "blank", value: !live.blank })}
              disabled={!canWriteLive || live.status === "idle"}
              title={live.blank ? "Show the live output" : "Hide the live output"}
              aria-label={live.blank ? "Show the live output" : "Hide the live output"}
            >
              ◐
            </button>
            <button
              type="button"
              className="nav-quick-button"
              onClick={() => void command({ type: "page", delta: 1 })}
              disabled={!canWriteLive || live.status === "idle"}
              title="Next page (or next item when continue-at-boundary is enabled)"
              aria-label="Next page"
            >
              ▶
            </button>
          </div>
          )}
          <div className="nav-items" ref={navItemsRef}>
            {barNavItems.map((item) => {
              const mode =
                topbarMode && !layoutMode
                  ? navItemMode[item.id] ?? "full"
                  : "full";
              if (mode === "hidden") return null;
              return (
                <button
                  key={item.id}
                  ref={(element) => {
                    if (element) navButtonRefs.current.set(item.id, element);
                    else navButtonRefs.current.delete(item.id);
                  }}
                  className={`${item.id === "live" ? "nav-live" : `nav-primary nav-${item.id}`} ${
                    page === item.id ? "active" : ""
                  } ${layoutMode ? "nav-layout-item" : ""} ${
                    mode === "icon" ? "nav-item-icon-only" : ""
                  }`.trim()}
                  onClick={() => setPage(item.id)}
                  title={item.title}
                  draggable={layoutMode}
                  onDragStart={(event) => {
                    if (!layoutMode) return;
                    setDraggedNav(item.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragEnd={() => setDraggedNav(null)}
                  onDragOver={(event) => {
                    if (layoutMode && draggedNav) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    if (!layoutMode || !draggedNav) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    const after = topbarMode
                      ? event.clientX > rect.left + rect.width / 2
                      : event.clientY > rect.top + rect.height / 2;
                    moveNav(draggedNav, item.id, after);
                    setDraggedNav(null);
                  }}
                >
                  {layoutMode && (
                    <span className="nav-layout-grip" aria-hidden="true">
                      ⠿
                    </span>
                  )}
                  <span className="nav-icon">{item.icon}</span>{" "}
                  <span className="nav-label">{item.label}</span>
                </button>
              );
            })}
          </div>
          {!topbarMode && (
            <div className="nav-more" ref={menuRef}>
              <button
                type="button"
                className={`nav-more-toggle ${menuOpen || menuPageActive ? "active" : ""}`}
                onClick={toggleMenu}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title="Open external display links, tools and account settings"
              >
                <span className="nav-icon">☰</span> Menu
              </button>
              {menuOpen && menuPosition && (
                <div
                  className="nav-dropdown"
                  role="menu"
                  style={{
                    top: menuPosition.top,
                    left: menuPosition.left,
                    maxHeight: menuPosition.maxHeight,
                  }}
                >
                  {renderMoreMenu(() => setMenuOpen(false))}
                </div>
              )}
            </div>
          )}
          <div className="nav-admin-actions" role="group" aria-label="Administration">
            {canReadModule("settings") && (
              <button
                type="button"
                className={`nav-icon-button ${page === "outputs" ? "active" : ""}`}
                onClick={() => setPage("outputs")}
                aria-label="Outputs"
                title="Configure display outputs, templates and transitions"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <line x1="8" y1="21" x2="16" y2="21" />
                  <line x1="12" y1="17" x2="12" y2="21" />
                </svg>
              </button>
            )}
            {canReadModule("settings") && (
              <button
                type="button"
                className={`nav-icon-button ${page === "settings" ? "active" : ""}`}
                onClick={() => setPage("settings")}
                aria-label="Settings"
                title="Open adapter, display, keyboard and Git settings"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            )}
          </div>
          <div className="nav-mobile-menu" ref={mobileMenuRef}>
            <button
              type="button"
              className={`nav-mobile-menu-toggle ${mobileMenuOpen ? "active" : ""}`}
              onClick={toggleMobileMenu}
              aria-haspopup="menu"
              aria-expanded={mobileMenuOpen}
              aria-label="Open navigation menu"
              title="Open navigation menu"
            >
              ☰
            </button>
            {mobileMenuOpen && mobileMenuPosition && (
              <div
                className="nav-dropdown mobile-menu-dropdown"
                role="menu"
                style={{
                  top: mobileMenuPosition.top,
                  left: mobileMenuPosition.left,
                  maxHeight: mobileMenuPosition.maxHeight,
                }}
              >
                {renderBurgerMenu(() => setMobileMenuOpen(false), false, true, true)}
              </div>
            )}
          </div>
        </nav>

        <div className="sidebar-footer">
          <div className="status-line">
            <span className={`dot ${connected ? "online" : "offline"}`} />
            {connected ? "Connected" : "Reconnecting…"}
          </div>
          <div className="user-line">
            <div>
              <strong>{user.username}</strong>
              <span>{user.role}</span>
            </div>
            <div className="user-line-actions">
              <button
                className="button ghost small"
                onClick={() => setPage("account")}
                title="Manage your password, passkeys and personal credentials"
              >
                Account
              </button>
              <button
                className="button ghost small"
                onClick={logout}
                title="Sign out of Service Maestro"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{pageTitle}</h1>
            <p className="muted">
              {live.status === "idle" ? "No live session" : `${live.setlistName} · ${live.status}`}
            </p>
          </div>
          <div className="topbar-actions">
            {!topbarMode &&
              (sidebarCollapsed ? (
                <div className="topbar-menu" ref={compactMenuRef}>
                  <button
                    className="button ghost small compact-menu-toggle"
                    onClick={() => setCompactMenuOpen((current) => !current)}
                    aria-haspopup="menu"
                    aria-expanded={compactMenuOpen}
                    aria-label="Open navigation menu"
                    title="Open navigation menu"
                  >
                    <span aria-hidden="true">☰</span>
                  </button>
                  {compactMenuOpen && (
                    <div className="nav-dropdown compact-menu-dropdown" role="menu">
                      {renderBurgerMenu(() => setCompactMenuOpen(false), true, false)}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  className="button ghost small layout-toggle"
                  onClick={() => setSidebarCollapsed(true)}
                  title="Collapse the left navigation"
                >
                  ⇤ Hide menu
                </button>
              ))}
            <button
              className="button ghost small layout-toggle"
              onClick={() => {
                if (topbarMode) {
                  setTopbarMode(false);
                  setSidebarCollapsed(false);
                } else {
                  setTopbarMode(true);
                }
              }}
              title={topbarMode ? "Use left sidebar" : "Move navigation to a top bar"}
            >
              {topbarMode ? "Side menu" : "Top menu"}
            </button>
            {live.status !== "idle" && live.refreshChangeCount > 0 && (
              <button
                className="button refresh-live-button"
                onClick={() => void refreshLiveSession()}
                disabled={!canWriteLive}
                title={
                  canWriteLive
                    ? `${
                        refreshChangeSummaryText(live.refreshChangeSummary)
                          ? `Set list changes: ${refreshChangeSummaryText(live.refreshChangeSummary)}. `
                          : "The set list has changed. "
                      }Refresh the live items list without changing the current page queue.`
                    : "Read-only access to live control"
                }
              >
                Refresh
                <span className="refresh-count">+{live.refreshChangeCount}</span>
              </button>
            )}
            {live.status !== "idle" && (
              <button
                className="button danger"
                onClick={stopLive}
                disabled={!canWriteLive}
                title={
                  canWriteLive
                    ? "End the live session and return all outputs to idle"
                    : "Read-only access to live control"
                }
              >
                End session
              </button>
            )}
          </div>
        </header>

        {canReadPage && pageModule && !canWritePage && (
          <div className="read-only-banner">
            You have read-only access to {pageModuleLabel}. An administrator can grant write access
            on the Users page.
          </div>
        )}

        <PageAccessProvider
          value={{
            canWrite: canWritePage,
            canWriteBackgrounds:
              user.role === "admin" ||
              (user.readPermissions.backgrounds === true &&
                user.permissions.backgrounds === true),
            canApproveSongs:
              user.role === "admin" || user.songApproval === true,
            moduleLabel: pageModuleLabel,
          }}
        >
          {!canReadPage ? (
            <section className="panel">
              <h2>Module unavailable</h2>
              <p className="muted">
                An administrator has not given you read access to {pageModuleLabel ?? "this module"}.
              </p>
            </section>
          ) : (
          <>
          {page === "live" && (
            <LivePage
              live={live}
              displayViews={displayViews}
              onCommand={command}
              onQuickText={quickText}
              onStarted={(state) => {
                setLive(state);
                notify("Live session started");
              }}
              notify={notify}
            />
          )}
          {page === "mixer-maestro" && <MixerMaestroPage />}
          {page === "automate" && <AutomatePage notify={notify} />}
          {page === "mqtt-controls" && (
            <IntegrationPage integration="mqtt" notify={notify} />
          )}
          {page === "obs-controls" && (
            <IntegrationPage integration="obs" notify={notify} />
          )}
          {page === "x32-controls" && (
            <IntegrationPage integration="x32" notify={notify} />
          )}
          {page === "avbridge-controls" && (
            <IntegrationPage integration="avBridge" notify={notify} />
          )}
          {page === "midi-controls" && (
            <IntegrationPage integration="midi" notify={notify} />
          )}
          {page === "setlists" && (
            <SetlistsPage
              live={live}
              onStarted={(state) => {
                setLive(state);
                setPage("live");
                notify("Live session started");
              }}
              notify={notify}
            />
          )}
          {page === "songs" && (
            <SongsPage
              live={live}
              onQuickSong={quickSong}
              onAppendSong={appendSong}
              notify={notify}
            />
          )}
          {page === "images" && (
            <ImagesPage live={live} notify={notify} onQuickImage={quickImage} />
          )}
          {page === "videos" && (
            <VideosPage live={live} notify={notify} onQuickVideo={quickVideo} />
          )}
          {page === "tarp" && (
            <Suspense fallback={<div className="panel">Loading Tarp…</div>}>
              <TarpPage notify={notify} />
            </Suspense>
          )}
          {page === "bible" && (
            <BiblePage
              live={live}
              onQuickText={quickText}
              onQuickTextNow={quickTextNow}
              notify={notify}
            />
          )}
          {page === "reports" && <ReportsPage />}
          {page === "churchsuite" && churchSuiteAvailable && (
            <ChurchsuitePage notify={notify} onOpenSetlists={() => setPage("setlists")} />
          )}
          {page === "settings" && (
            <SettingsPage
              user={user}
              notify={notify}
              layoutEditor={
                user.role === "admin"
                  ? {
                      layout: layoutState,
                      draft: layoutDraft,
                      onSaved: applySavedLayout,
                      onDiscard: () => setLayoutDraft(null),
                    }
                  : undefined
              }
            />
          )}
          {page === "outputs" && (
            <OutputsPage notify={notify} onChanged={refreshDisplayViews} />
          )}
          {page === "dedupe" && <DeDupePage notify={notify} />}
          {page === "users" && <UsersPage user={user} notify={notify} />}
          {page === "archives" && canUseArchives && (
            <ArchivesPage user={user} notify={notify} />
          )}
          {page === "mqtt" && user.role === "admin" && adapterContext.mqttEnabled && (
            <MqttPage notify={notify} />
          )}
          {page === "midi" && user.role === "admin" && adapterContext.midiEnabled && (
            <MidiPage notify={notify} />
          )}
          {page === "backgrounds" && <BackgroundsPage notify={notify} />}
          {page === "stingers" && <StingersPage notify={notify} />}
          {page === "account" && <AccountPanel user={user} notify={notify} />}
          {page === "help" && <HelpPage onOpenSettings={() => setPage("settings")} />}
          </>
          )}
        </PageAccessProvider>
      </main>

      <div className="toasts">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.kind}`}>
            {toast.text}
          </div>
        ))}
      </div>
      </div>
    </AdapterProvider>
  );
}
