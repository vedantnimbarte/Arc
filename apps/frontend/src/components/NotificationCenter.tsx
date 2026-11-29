import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellOff, Check, Settings2, X } from 'lucide-react';
import {
  NOTIFICATION_SOURCES,
  SOURCE_LABELS,
  unreadCount,
  useNotifications,
  type ArcNotification,
  type NotificationSource,
} from '../state/notifications';
import { useSettings } from '../state/settings';
import { useFiles } from '../state/files';
import { useWorkspace } from '../state/workspace';
import { askConfirm } from '../state/confirm';
import { Tooltip } from './Tooltip';
import { EmptyState } from './ui';
import { cn } from '../lib/cn';
import { useFocusTrap } from '../lib/focus';

const PANEL_W = 340;
/** Approximate rendered height, used only to keep the panel on screen. */
const PANEL_H = 460;

/** Per-source dot: filled while unread, a ring once read. Theme tokens, so the
 *  dots follow the palette. Written out in full for Tailwind's scanner. */
const SOURCE_DOT: Record<NotificationSource, { fill: string; ring: string }> = {
  agent: { fill: 'bg-accent', ring: 'ring-accent/60' },
  command: { fill: 'bg-fg-muted', ring: 'ring-fg-subtle' },
  checks: { fill: 'bg-status-warn', ring: 'ring-status-warn/60' },
  git: { fill: 'bg-status-merged', ring: 'ring-status-merged/60' },
  update: { fill: 'bg-status-ok', ring: 'ring-status-ok/60' },
};

/** "just now", "4 min ago", "2 hr ago" — a notification list is read by
 *  recency, not clock time. */
export function relativeTime(at: number, now = Date.now()): string {
  const secs = Math.max(0, Math.round((now - at) / 1000));
  if (secs < 45) return 'just now';
  const mins = Math.max(1, Math.round(secs / 60));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/**
 * The bell in the top bar and the panel behind it.
 *
 * Notifications are session-only by design: this answers "what happened while
 * I was looking elsewhere", and an agent run from three days ago is not that.
 */
export function NotificationCenter() {
  const items = useNotifications((s) => s.items);
  const markAllRead = useNotifications((s) => s.markAllRead);
  const markRead = useNotifications((s) => s.markRead);
  const dismiss = useNotifications((s) => s.dismiss);
  const clear = useNotifications((s) => s.clear);
  const setActive = useWorkspace((s) => s.setActive);
  const showSidebarView = useFiles((s) => s.showSidebarView);

  const [open, setOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open && !!pos);
  const unread = unreadCount(items);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      setManaging(false);
      return;
    }
    const update = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      setPos({
        top: Math.max(8, Math.min(r.bottom + 6, window.innerHeight - PANEL_H - 8)),
        // Right-aligned to the bell: it sits near the window's right edge, so
        // anchoring left would run the panel off-screen.
        left: Math.max(8, Math.min(r.right - PANEL_W, window.innerWidth - PANEL_W - 8)),
      });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (panelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (managing) setManaging(false);
      else setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, managing]);

  // Opening the panel is reading it. Deferred a beat so the unread accents are
  // still visible on the frame the user actually looks at.
  useEffect(() => {
    if (!open || unread === 0) return;
    const t = setTimeout(markAllRead, 1200);
    return () => clearTimeout(t);
  }, [open, unread, markAllRead]);

  /** Go to whatever the notification is about, and close. */
  const goTo = (n: ArcNotification) => {
    markRead(n.id);
    if (n.target?.kind === 'tab') setActive(n.target.tabId);
    else if (n.target?.kind === 'sidebar') showSidebarView(n.target.view);
    setOpen(false);
  };

  // Notifications aren't kept anywhere else, so clearing is for good.
  const clearAll = async () => {
    const ok = await askConfirm({
      title: `Clear all ${items.length} notification${items.length === 1 ? '' : 's'}?`,
      body: "They can't be brought back.",
      confirmLabel: 'Clear all',
      destructive: true,
    });
    if (ok) clear();
  };

  return (
    <>
      <Tooltip
        align="end"
        label={unread > 0 ? `${unread} unread notification${unread === 1 ? '' : 's'}` : 'Notifications'}
      >
        <button
          ref={btnRef}
          onClick={() => setOpen((o) => !o)}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cn(
            'group relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
            'transition-all duration-200 ease-apple',
            open
              ? 'bg-surface-3 text-fg-base'
              : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base active:bg-surface-3',
          )}
        >
          <Bell size={14} strokeWidth={1.9} />
          {unread > 0 && (
            // A count past nine stops being a number you read and becomes a
            // shape you notice, so it caps.
            <span
              aria-hidden
              className={cn(
                'absolute -right-0.5 -top-0.5 flex h-[13px] min-w-[13px] items-center justify-center',
                'rounded-full bg-accent px-[3px] font-display text-[9px] font-bold leading-none',
                'text-[#0d1a26] tabular-nums',
              )}
            >
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      </Tooltip>
      {/* Spoken when the count changes; mounted always so the first one is. */}
      <span role="status" className="sr-only">
        {unread > 0 ? `${unread} unread notification${unread === 1 ? '' : 's'}` : ''}
      </span>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Notifications"
            style={{ position: 'fixed', top: pos.top, left: pos.left, width: PANEL_W }}
            className="z-50 flex max-h-[calc(100vh-16px)] animate-popover-in flex-col overflow-hidden rounded-lg bg-bg-panel shadow-sheet"
          >
            <header className="flex shrink-0 items-center gap-1.5 px-3 pb-1 pt-2.5">
              <h2 className="flex-1 font-display text-sm font-semibold tracking-tight text-fg-base">
                Notifications
              </h2>
              <button
                onClick={() => setManaging((m) => !m)}
                aria-label="Manage notifications"
                aria-pressed={managing}
                title="Choose what notifies you"
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                  managing
                    ? 'bg-surface-3 text-fg-base'
                    : 'text-fg-muted hover:bg-surface-2 hover:text-fg-base',
                )}
              >
                <Settings2 size={12} strokeWidth={2} />
              </button>
              {items.length > 0 && (
                <button
                  onClick={() => void clearAll()}
                  className="rounded-md px-2 py-1 font-display text-xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg-base"
                >
                  Clear all
                </button>
              )}
            </header>

            {managing ? (
              <SourceSettings />
            ) : items.length === 0 ? (
              <EmptyState
                icon={Bell}
                title="You're all caught up"
                body="When an agent finishes, a long command ends, a check runs or a git action completes, it shows up here."
                className="h-auto px-5 py-8"
              />
            ) : (
              <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto py-1">
                {items.map((n) => (
                  <Row key={n.id} n={n} onGo={goTo} onDismiss={dismiss} />
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

function Row({
  n,
  onGo,
  onDismiss,
}: {
  n: ArcNotification;
  onGo: (n: ArcNotification) => void;
  onDismiss: (id: number) => void;
}) {
  const clickable = !!n.target;
  return (
    <div
      className={cn(
        'group/row flex items-start gap-2 px-3 py-2 transition-colors',
        clickable && 'cursor-pointer hover:bg-surface-2 focus-visible:bg-surface-2',
      )}
      onClick={clickable ? () => onGo(n) : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onGo(n);
              }
            }
          : undefined
      }
    >
      {/* Unread is carried by a filled dot in the source's hue; read rows keep
          the hue but hollow, so the list stays scannable by source either way. */}
      <span
        aria-hidden
        className={cn(
          'mt-[5px] h-2 w-2 shrink-0 rounded-full',
          n.read
            ? cn('ring-[1.5px] ring-inset', n.tone === 'error' ? 'ring-status-err/60' : SOURCE_DOT[n.source].ring)
            : n.tone === 'error'
              ? 'bg-status-err'
              : SOURCE_DOT[n.source].fill,
        )}
      />
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            'font-display text-xs leading-snug tracking-tight',
            n.read ? 'text-fg-muted' : 'text-fg-base',
          )}
        >
          {n.title}
        </div>
        {n.body && (
          <div className="truncate font-display text-2xs text-fg-muted" title={n.body}>
            {n.body}
          </div>
        )}
      </div>
      {/* Dismiss swaps in over the time on hover or focus. It stays in the
          layout (opacity, not display) so Tab can always reach it. */}
      <span className="relative flex shrink-0 justify-end pt-0.5">
        <span className="font-display text-2xs tabular-nums text-fg-muted transition-opacity group-focus-within/row:opacity-0 group-hover/row:opacity-0">
          {relativeTime(n.at)}
        </span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDismiss(n.id);
          }}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label={`Dismiss: ${n.title}`}
          title="Dismiss"
          className="absolute -top-0.5 right-0 flex h-5 w-5 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-3 hover:text-fg-base focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
        >
          <X size={11} strokeWidth={2.4} />
        </button>
      </span>
    </div>
  );
}

/** Which sources notify, and which may interrupt with an OS notification. */
function SourceSettings() {
  const muted = useSettings((s) => s.notifyMuted);
  const os = useSettings((s) => s.notifyOs);
  const setSourceMuted = useSettings((s) => s.setSourceMuted);
  const setSourceOs = useSettings((s) => s.setSourceOs);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
      <p className="pb-2 font-display text-2xs leading-relaxed text-fg-muted">
        Choose what shows up here. Sources with Alert on also pop up a system
        notification, but only while Arc is in the background.
      </p>
      <div className="flex items-center gap-2 pb-1 font-display text-2xs text-fg-muted">
        <span className="flex-1">Source</span>
        <span className="w-10 text-center">Show</span>
        <span className="w-10 text-center">Alert</span>
      </div>
      {NOTIFICATION_SOURCES.map((source) => {
        const isMuted = muted.includes(source);
        const isOs = os.includes(source);
        return (
          <div key={source} className="flex items-center gap-2 py-1">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className={cn('h-2 w-2 rounded-full', SOURCE_DOT[source].fill)} />
            </span>
            <span className="flex-1 font-display text-xs text-fg-base">
              {SOURCE_LABELS[source]}
            </span>
            <Toggle
              on={!isMuted}
              onClick={() => setSourceMuted(source, !isMuted)}
              label={`${SOURCE_LABELS[source]} in the panel`}
              icon={isMuted ? <BellOff size={11} strokeWidth={2} /> : <Check size={11} strokeWidth={2.4} />}
            />
            <Toggle
              on={isOs && !isMuted}
              disabled={isMuted}
              onClick={() => setSourceOs(source, !isOs)}
              label={`${SOURCE_LABELS[source]} as a system notification`}
              icon={<Bell size={10} strokeWidth={2.2} />}
            />
          </div>
        );
      })}
    </div>
  );
}

function Toggle({
  on,
  disabled,
  onClick,
  label,
  icon,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={on}
      className={cn(
        'flex h-6 w-10 items-center justify-center rounded-md transition-colors duration-150 ease-apple',
        'disabled:opacity-30',
        on
          ? 'bg-accent text-[#0d1a26] hover:bg-accent-bright'
          : 'bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg-base',
      )}
    >
      {icon}
    </button>
  );
}
