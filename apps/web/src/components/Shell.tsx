/**
 * Shell — the operations console: navy rail, quiet topbar, cream canvas, phone tab bar.
 * Ported from the Estate Ops console (design/estate-ops-ui.html) and governed by
 * docs/ESTATE_OPS_INTEGRATION_PROMPT.md §4. Presentational + navigation only: it
 * receives the brand, the user and the "Needs you today" count from its layout.
 *
 * Nav entries appear only when their page exists — no dead links, ever.
 */
"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AvatarPhoto } from "./AvatarPhoto";

/* ── Icons: 17px line icons, one path set each, no emoji ─────────────────── */
const I = {
  today:     <path d="M3 12l9-9 9 9M5 10v10h14V10" />,
  people:    <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0113 0M16 4a3.5 3.5 0 010 7M21.5 20a6.5 6.5 0 00-5-6.3" /></>,
  properties: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 20V9" /></>,
  rent:      <><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
  repairs:   <path d="M14 6a4 4 0 00-5 5l-6 6 3 3 6-6a4 4 0 005-5l-2 2-2-2 2-2z" />,
  sessions:  <><path d="M4 5h16v11H8l-4 4z" /></>,
  handovers: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  messages:  <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  risk:      <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18h.01" /></>,
  reports:   <><path d="M4 4h13l3 3v13H4z" /><path d="M8 11h8M8 15h5" /></>,
  analytics: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  ai:        <><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>,
  paperwork: <><path d="M9 12l2 2 4-4" /><rect x="4" y="3" width="16" height="18" rx="2" /></>,
  laws:      <><path d="M4 4h13l3 3v13H4z" /><path d="M8 11h8M8 15h5" /></>,
  audit:     <><path d="M9 12l2 2 4-4" /><circle cx="12" cy="12" r="9" /></>,
  settings:  <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" /></>,
  more:      <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>,
  leads:     <><path d="M3 4h18l-7 8v6l-4 2v-8z" /></>,
  diary:     <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  support:   <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 015 0c0 1.5-2.5 2-2.5 3.5M12 17h.01" /></>,
  notes:     <><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h4" /></>,
  team:      <><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" /></>,
  files:     <><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" /></>,
  chevron:   <path d="M6 9l6 6 6-6" />,
  signout:   <path d="M10 17l5-5-5-5M15 12H3M21 4v16" />,
};
type IconKey = keyof typeof I;

export interface NavItem {
  href: string;
  label: string;
  icon: IconKey;
  /** Shown in the phone tab bar (max five). */
  mobile?: boolean;
  /** Short label for the tab bar. */
  short?: string;
  /** Core 5-item rail vs secondary operations/finance group. */
  section?: "core" | "more";
  /** If set, only shown to these roles. Undefined = all staff roles. */
  roles?: Array<"admin" | "manager" | "support_worker">;
}

/**
 * The staff console nav — harmonised around the 5-item core workflow
 * (Dashboard, Properties, Tenants, Notes QA, Team) so managers have zero
 * visual clutter, while keeping Finance, Compliance, Repairs and Audit one
 * click away under "Operations & Finance".
 */
export const STAFF_NAV: NavItem[] = [
  { href: "/dashboard",   label: "Dashboard",           icon: "today",      mobile: true, section: "core" },
  { href: "/properties",  label: "Properties",          icon: "properties", mobile: true, section: "core" },
  { href: "/tenants",     label: "Tenants",             icon: "people",     mobile: true, section: "core" },
  { href: "/notes",       label: "Notes QA",            icon: "notes",      mobile: true, short: "Notes", section: "core", roles: ["admin", "manager"] },
  { href: "/notes",       label: "Notes",               icon: "notes",      mobile: true, short: "Notes", section: "core", roles: ["support_worker"] },
  { href: "/team",        label: "Team",                icon: "team",       mobile: true, section: "core", roles: ["admin", "manager"] },
  { href: "/financials",  label: "Financials",          icon: "rent",       short: "Money", section: "more", roles: ["admin", "manager"] },
  { href: "/diary",       label: "Diary",               icon: "diary",      section: "more" },
  { href: "/leads",       label: "Leads",               icon: "leads",      section: "more", roles: ["admin", "manager"] },
  { href: "/paperwork",   label: "Paperwork",           icon: "paperwork",  section: "more" },
  { href: "/maintenance", label: "Repairs",             icon: "repairs",    section: "more" },
  { href: "/reports",     label: "Reports",             icon: "reports",    section: "more", roles: ["admin", "manager"] },
  { href: "/files",       label: "Files",               icon: "files",      section: "more" },
  { href: "/new-laws",    label: "New laws",            icon: "laws",       section: "more", roles: ["admin", "manager"] },
  { href: "/audit",       label: "What the system did", icon: "audit",      short: "Log", section: "more", roles: ["admin", "manager"] },
];

export function navForRole(role: string | undefined): NavItem[] {
  if (!role) return STAFF_NAV;
  return STAFF_NAV.filter((item) => !item.roles || item.roles.includes(role as "admin" | "manager" | "support_worker"));
}

export const CONTRACTOR_NAV: NavItem[] = [
  { href: "/jobs", label: "My jobs", icon: "repairs", mobile: true },
];

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin access",
  manager: "Manager access",
  support_worker: "Support worker",
  contractor: "Contractor access",
  tenant: "Tenant",
};

const Icon = ({ k }: { k: IconKey }) => (
  <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {I[k]}
  </svg>
);

export interface Workspace { id: string; name: string }

export interface ShellProps {
  children: ReactNode;
  nav: NavItem[];
  /** The organisation / letterhead shown at the top of the rail. */
  brand: string;
  brandSub?: string;
  logoUrl?: string | null;
  /** The Managing Agent (the signed-in person's organisation): "Matty's Place",
   * "Green Gates", "Reliance Housing". Rendered as the leading chip at the top-
   * left of the topbar so a staff member always sees whose software they are
   * signed into — the name they bought the subscription under (Matlub,
   * 2026-10-24: "when I log in it should say Matty's Place at the top"). */
  orgName?: string;
  user: string;
  role: string;
  /** Every organisation this person can work in (kept for the menu's "Switch workspace"). */
  workspaces?: Workspace[];
  activeWorkspaceId?: string | null;
  onSwitchWorkspace?: (orgId: string) => Promise<boolean>;
  /** The signed-in person's own photo (migration 055): shown on the topbar button; viewable/changeable from the menu. */
  avatar?: { src: string; onUpload: (file: File) => Promise<void>; onRemove: () => Promise<void> };
  /** Every landlord this person can work for — the topbar chip (migration 054). Null active = all landlords. */
  landlords?: Workspace[];
  activeLandlordId?: string | null;
  onSwitchLandlord?: (landlordId: string | null) => Promise<boolean>;
  /** Count of decisions waiting on Today. Hidden when 0. */
  needsYou?: number;
  /**
   * Agent runtime health for the topbar pill. `null` hides the pill (no runtime
   * yet); `true` = System live; `false` = Agents paused.
   */
  live?: boolean | null;
  /** Simulated connections to name in the practice-mode pill. */
  practice?: string[];
  /** Primary action in the topbar (one, amber). */
  primaryAction?: { href: string; label: string };
  /** Secondary action in the topbar (one, outlined, sits left of the primary). */
  secondaryAction?: { href: string; label: string };
  settingsHref?: string | null;
  onSignOut: () => void;
}

export function Shell({
  children, nav, brand, brandSub = "Tenant Hub", logoUrl, orgName, user, role,
  workspaces = [], activeWorkspaceId = null, onSwitchWorkspace,
  landlords = [], activeLandlordId = null, onSwitchLandlord, avatar,
  needsYou = 0, live = null, practice = [], primaryAction, secondaryAction, settingsHref = "/settings", onSignOut,
}: ShellProps) {
  const path = usePathname() ?? "";
  const on = (h: string) => path === h || path.startsWith(h + "/");
  const [moreOpen, setMoreOpen] = useState(false);
  const [meOpen, setMeOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const moreItems = nav.filter((n) => n.section === "more");
  const inMoreRoute = moreItems.some((n) => on(n.href));
  const [toolsExpanded, setToolsExpanded] = useState(inMoreRoute);
  useEffect(() => {
    setMoreOpen(false);
    setMeOpen(false);
    if (inMoreRoute) setToolsExpanded(true);
  }, [path, inMoreRoute]);
  const canSwitch = workspaces.length > 1 && Boolean(onSwitchWorkspace);

  const home = nav[0]?.href ?? "/dashboard";
  const tabs = nav.filter((n) => n.mobile).slice(0, 5);
  const overflow = nav.filter((n) => !tabs.includes(n));
  const crumb = nav.find((n) => on(n.href))?.label ?? (settingsHref && on(settingsHref) ? "Settings" : on("/landlords") ? "Landlords" : brand);
  const initials = user.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>

      <aside className="rail">
        {/* The rail header IS the Managing Agent chip now (Rume, 2026-10-25). It used
            to repeat as a navy pill in the topbar; one place only, read as the leading
            identity, with "Managing agent · Rume Dev" so you know whose software you
            are in without doubling up. The landlord name sits as the subtitle so the
            portfolio-you-are-viewing is still named here. */}
        <Link href={home} className="brand brand-ma" title={orgName ? `Managing agent · ${orgName}` : brand}>
          {logoUrl ? <Image className="mark" src={logoUrl} alt="" width={34} height={34} /> : <div className="mark" aria-hidden="true">{((orgName ?? brand)[0] ?? "?").toUpperCase()}</div>}
          <div>
            {orgName ? <small className="eyebrow-ma">Managing agent</small> : null}
            <b>{orgName ?? brand}</b>
            <span>{orgName ? (brand && brand !== orgName ? `Landlord · ${brand}` : brandSub) : brandSub}</span>
          </div>
        </Link>

        <nav className="nav" aria-label="Main">
          {nav.filter((n) => n.section !== "more").map((n) => (
            <Link key={n.href} href={n.href} className={on(n.href) ? "on" : ""} aria-current={on(n.href) ? "page" : undefined}>
              <Icon k={n.icon} />{n.label}
              {n.href === "/dashboard" && needsYou > 0 && (
                <span className="badge" aria-label={`${needsYou} decisions waiting`}>{needsYou}</span>
              )}
            </Link>
          ))}
          {moreItems.length > 0 && (
            <>
              <button
                type="button"
                className={`nav-toggle ${toolsExpanded ? "open" : ""}`}
                aria-expanded={toolsExpanded}
                onClick={() => setToolsExpanded((v) => !v)}
              >
                <span>More tools</span>
                <Icon k="chevron" />
              </button>
              {toolsExpanded && (
                <div className="nav-more-list">
                  {moreItems.map((n) => (
                    <Link key={n.href} href={n.href} className={on(n.href) ? "on" : ""} aria-current={on(n.href) ? "page" : undefined}>
                      <Icon k={n.icon} />{n.label}
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}
        </nav>

        <div className="rail-foot-links">
          <Link href="/support" className={on("/support") ? "on" : ""}>
            <Icon k="support" />Help desk
          </Link>
          {settingsHref && (
            <Link href={settingsHref} className={on(settingsHref) ? "on" : ""}>
              <Icon k="settings" />Settings
            </Link>
          )}
        </div>

      </aside>

      <div className="main">
        <div className="topbar">
          {/* The topbar is scope + navigation + identity now (Rume, 2026-10-25). The
              Managing Agent moved into the rail header. Here: the current page name,
              the landlord picker, pills and actions, and the signed-in person on the
              right. */}
          <div className="crumb crumb-page">{crumb}</div>
          {landlords.length > 0 && onSwitchLandlord ? (
            <label className="wschip" title="Switch landlord">
              <Icon k="people" />
              <select
                value={activeLandlordId ?? ""}
                disabled={switching}
                aria-label="Landlord"
                onChange={async (e) => {
                  const id = e.target.value || null;
                  if (id === activeLandlordId) return;
                  setSwitching(true);
                  try { await onSwitchLandlord(id); } finally { setSwitching(false); }
                }}
              >
                <option value="">All landlords</option>
                {landlords.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <span aria-hidden="true">{switching ? "…" : "▾"}</span>
            </label>
          ) : null}
          {practice.length > 0 && (
            <Link href={`${settingsHref ?? "/settings"}#connections`} className="pill practice" title="These connections are simulated until you add their credentials">
              Practice mode · {practice.join(", ")}
            </Link>
          )}
          {live === true && <span className="pill live"><span className="dot" /> System live</span>}
          {live === false && (
            <Link href="/audit" className="pill paused" title="No agent has checked in for over two minutes"><span className="dot" /> Agents paused</Link>
          )}
          {secondaryAction && <Link href={secondaryAction.href} className="act ghost topact">{secondaryAction.label}</Link>}
          {primaryAction && <Link href={primaryAction.href} className="act topact">{primaryAction.label}</Link>}
          {/* Who's signed in — at the top, where every other console puts it
              ("that profile should be up there, not down at the bottom"). */}
          <div className="me">
            <button type="button" className="mebtn" aria-haspopup="menu" aria-expanded={meOpen} onClick={() => setMeOpen((v) => !v)}>
              {avatar ? <AvatarPhoto src={avatar.src} name={user} size={32} interactive={false} /> : <span className="avatar" aria-hidden="true">{initials}</span>}
              <span className="who"><b>{user}</b><small>{ROLE_LABEL[role] ?? role}</small></span>
            </button>
            {meOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setMeOpen(false)} />
                <div className="menu" role="menu">
                  {/* Three things only (Rume, 2026-10-14): Settings, Switch landlord, Sign out.
                      The organisation switch lives on the landlord picker, not here. */}
                  <div className="menu-head">
                    {avatar ? <AvatarPhoto src={avatar.src} name={user} size={56} editable onUpload={avatar.onUpload} onRemove={avatar.onRemove} /> : <span className="avatar" style={{ width: 56, height: 56, fontSize: 18 }} aria-hidden="true">{initials}</span>}
                    <div className="menu-who">
                      <b>{user}</b>
                      <span className="menu-role">{ROLE_LABEL[role] ?? role}</span>
                      <span className="menu-ws"><Icon k="people" />{brand}</span>
                    </div>
                  </div>
                  {settingsHref && <Link href={settingsHref} role="menuitem"><Icon k="settings" />Settings</Link>}
                  <Link href="/choose-workspace" role="menuitem"><Icon k="people" />Switch landlord</Link>
                  <div className="menu-sep" />
                  <button type="button" role="menuitem" onClick={onSignOut}><Icon k="signout" />Sign out</button>
                </div>
              </>
            )}
          </div>
        </div>
        <main id="main" className="canvas">{children}</main>
      </div>

      <nav className="tabbar" aria-label="Main">
        {tabs.map((n) => (
          <Link key={n.href} href={n.href} className={on(n.href) ? "on" : ""} aria-current={on(n.href) ? "page" : undefined}>
            <Icon k={n.icon} /><span>{n.short ?? n.label.split(" ")[0]}</span>
            {n.href === "/dashboard" && needsYou > 0 && <i className="badge">{needsYou}</i>}
          </Link>
        ))}
        {(overflow.length > 0 || settingsHref) && (
          <button type="button" className={moreOpen ? "on" : ""} aria-expanded={moreOpen} aria-controls="more-sheet" onClick={() => setMoreOpen((v) => !v)}>
            <Icon k="more" /><span>More</span>
          </button>
        )}
      </nav>

      {moreOpen && (
        <div className="sheet-backdrop" onClick={() => setMoreOpen(false)}>
          <div id="more-sheet" className="sheet" role="dialog" aria-label="More" onClick={(e) => e.stopPropagation()}>
            {overflow.map((n) => (
              <Link key={n.href} href={n.href} className={on(n.href) ? "on" : ""}><Icon k={n.icon} />{n.label}</Link>
            ))}
            {settingsHref && <Link href={settingsHref}><Icon k="settings" />Settings</Link>}
            <button type="button" onClick={onSignOut}><Icon k="signout" />Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}
