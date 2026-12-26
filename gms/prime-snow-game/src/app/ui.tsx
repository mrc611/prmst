import type { ReactNode } from "react";

export type IconName =
  | "mic"
  | "flake"
  | "sound"
  | "mute"
  | "sliders"
  | "link"
  | "snowman"
  | "burst"
  | "wind"
  | "pause"
  | "play"
  | "trash"
  | "close"
  | "copy"
  | "check"
  | "jump"
  | "users"
  | "info"
  | "external"
  | "ball"
  | "shovel"
  | "tunnel"
  | "castle"
  | "rotate"
  | "eye"
  | "compass"
  | "lamp"
  | "view"
  | "smile"
  | "bolt"
  | "target";

const ICONS: Record<IconName, ReactNode> = {
  mic: <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10a7 7 0 0 0 14 0m-7 7v5m-4 0h8"/></>,
  flake: (
    <>
      <path d="M12 2.2v19.6M3.6 7.1l16.8 9.8M20.4 7.1L3.6 16.9" />
      <path d="M12 5.4l2-2M12 5.4L10 3.4M12 18.6l2 2M12 18.6l-2 2" />
      <path d="M6.6 9.2L4 9M7.9 17.1L5.4 18.4M17.4 9.2L20 9M16.1 17.1l2.5 1.3" />
    </>
  ),
  sound: (
    <>
      <path d="M4 9.5h3.1L12 6v12l-4.9-3.5H4z" />
      <path d="M15.3 9.2a4.1 4.1 0 010 5.6M17.9 6.6a7.7 7.7 0 010 10.8" />
    </>
  ),
  mute: (
    <>
      <path d="M4 9.5h3.1L12 6v12l-4.9-3.5H4z" />
      <path d="M15.8 9.6l4.6 4.8M20.4 9.6l-4.6 4.8" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h9M18.5 7H20M4 12h3.5M12.5 12H20M4 17h11M20 17h0" />
      <circle cx="16.2" cy="7" r="2.2" />
      <circle cx="10.2" cy="12" r="2.2" />
      <circle cx="18" cy="17" r="2.2" />
    </>
  ),
  link: (
    <>
      <path d="M10.6 13.4a4.3 4.3 0 006.1.4l2.2-2.2a4.3 4.3 0 00-6.1-6.1l-1.2 1.2" />
      <path d="M13.4 10.6a4.3 4.3 0 00-6.1-.4l-2.2 2.2a4.3 4.3 0 006.1 6.1l1.2-1.2" />
    </>
  ),
  snowman: (
    <>
      <circle cx="12" cy="16.4" r="4.7" />
      <circle cx="12" cy="9.1" r="3.2" />
      <path d="M7.7 6.3l8.6-2.1" />
      <path d="M10.8 8.7h.01M13.2 8.7h.01" strokeWidth="2.4" />
      <path d="M12 9.6l1.6.6-1.6.6" />
    </>
  ),
  burst: (
    <>
      <path d="M12 2.6l2.2 6.3 6.2 2.1-6.2 2.1L12 19.4l-2.2-6.3L3.6 11l6.2-2.1z" />
      <path d="M18.6 3l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5z" />
    </>
  ),
  wind: (
    <>
      <path d="M3 8h9.4a2.8 2.8 0 10-2.8-2.8" />
      <path d="M3 12.6h15.2a2.6 2.6 0 11-2.6 2.6" />
      <path d="M3 17h7.4" />
    </>
  ),
  pause: <path d="M9 5.6v12.8M15 5.6v12.8" strokeWidth="2.2" />,
  play: <path d="M8.4 5.6L19 12 8.4 18.4z" />,
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.8h5V7M6.6 7l.9 12.2h9L17.4 7" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.4" />
      <path d="M15.5 5.5h-8a3 3 0 00-3 3v8" />
    </>
  ),
  check: <path d="M5 12.6l4.4 4.4L19 7.4" />,
  jump: <path d="M12 19V6M6.6 11.4L12 6l5.4 5.4" />,
  users: (
    <>
      <circle cx="9" cy="8.4" r="3.2" />
      <path d="M3.6 19.6c0-3 2.4-5.1 5.4-5.1s5.4 2.1 5.4 5.1" />
      <path d="M16 5.8a3.2 3.2 0 010 5.6M17.6 14.8c1.8.6 3 2.1 3 4.8" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 11v5.6M12 7.7h.01" strokeWidth="2.2" />
    </>
  ),
  external: (
    <>
      <path d="M13 5h6v6M19 5l-8 8" />
      <path d="M11 6H6.8A2.8 2.8 0 004 8.8v8.4A2.8 2.8 0 006.8 20h8.4a2.8 2.8 0 002.8-2.8V13" />
    </>
  ),
  ball: (
    <>
      <circle cx="12" cy="12" r="7.8" />
      <path d="M8.5 8.2a4.6 4.6 0 013.8-1.5" />
    </>
  ),
  shovel: (
    <>
      <path d="M19.5 4.5l-9.2 9.2" />
      <path d="M16.5 3.5l4 4" />
      <path d="M10.3 13.7l-2.1-2.1-3.7 3.7a3 3 0 004.2 4.2l3.7-3.7-2.1-2.1z" />
    </>
  ),
  tunnel: (
    <>
      <path d="M3.5 19h17" />
      <path d="M5 19v-6a7 7 0 0114 0v6" />
      <path d="M9 19v-5a3 3 0 016 0v5" />
    </>
  ),
  castle: (
    <>
      <path d="M4 20h16V9h-3v2h-2V8h-2v2h-2V8H9v3H7V9H4v11z" />
      <path d="M10 20v-4a2 2 0 014 0v4" />
    </>
  ),
  rotate: (
    <>
      <path d="M20 12a8 8 0 11-2.3-5.6" />
      <path d="M20 4v5h-5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.8-6.2 9.5-6.2S21.5 12 21.5 12s-3.8 6.2-9.5 6.2S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M15.4 8.6l-2.2 5.6-5.6 2.2 2.2-5.6 5.6-2.2z" />
    </>
  ),
  lamp: (
    <>
      <path d="M9 20h6M12 16v4M8 7h8l1.2 6.5a2 2 0 01-2 2.5H8.8a2 2 0 01-2-2.5L8 7z" />
      <path d="M9.5 7V5a2.5 2.5 0 015 0v2" />
    </>
  ),
  view: (
    <>
      <path d="M3.5 7.6h3.1l1.4-2.1h8l1.4 2.1h3.1v11.2h-17z" />
      <circle cx="12" cy="13" r="3.3" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M8.3 14.1a4.4 4.4 0 007.4 0" />
      <path d="M9.1 9.6h.01M14.9 9.6h.01" strokeWidth="2.5" />
    </>
  ),
  bolt: <path d="M13.4 2.6L5.4 13.5h5.2l-1.1 7.9 8.1-11h-5.2z" />,
  target: (
    <>
      <circle cx="12" cy="12" r="7.4" />
      <circle cx="12" cy="12" r="2.2" />
      <path d="M12 2.3v3.1M12 18.6v3.1M2.3 12h3.1M18.6 12h3.1" />
    </>
  ),
};

export function Icon({ name, className = "h-4 w-4" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

export function Modal({ eyebrow, title, children, onClose }: {
  eyebrow: string; title: string; children: ReactNode; onClose: () => void;
}) {
  return <div className="curtain" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label={title} className="sheet">
      <div className="sheet-title">
        <div><small>{eyebrow}</small><h2>{title}</h2></div>
        <button aria-label="Закрыть" onClick={onClose}><Icon name="close" className="size-5"/></button>
      </div>
      {children}
    </section>
  </div>;
}
