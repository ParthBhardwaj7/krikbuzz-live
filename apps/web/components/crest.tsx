import { useId } from 'react';

/** Each club's badge, drawn here because the clubs are made up. Colours match the ground at night and by day. */
const CLUBS: Record<string, { field: string; ink: string; art: string }> = {
  RIS: { field: '#b3261e', ink: '#ffd98a', art: 'M20 13a7 7 0 0 1 7 7H13a7 7 0 0 1 7-7ZM10 23h20v2H10Zm3 5h14v2H13ZM19 6h2v4h-2ZM9.6 10.4 11 9l2.8 2.8-1.4 1.4ZM30.4 10.4 29 9l-2.8 2.8 1.4 1.4Z' },
  COM: { field: '#155a9c', ink: '#e8f2ff', art: 'M26 10a5 5 0 1 1-3.6 8.5L10 30l8.2-13.2L11 21l9.6-9.2A5 5 0 0 1 26 10Z' },
  MAV: { field: '#5b2a86', ink: '#ffe08a', art: 'M12 9c0 5 3 6 8 6s8-1 8-6c3 5 1 9-3 10l-1 7-4 5-4-5-1-7c-4-1-6-5-3-10Z' },
  CHA: { field: '#0f6b4f', ink: '#f6efdc', art: 'M22 7 11 22h7l-2 11 13-16h-8Z' },
};
export function Crest({ code, className = 'size-9' }: { code: string; className?: string }) {
  const id = useId();
  const c = CLUBS[code] ?? { field: '#3d5a52', ink: '#f3ead6', art: 'M20 11a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z' };
  return (
    <svg viewBox="0 0 40 42" className={`shrink-0 ${className}`} aria-hidden data-club={code}>
      <defs><clipPath id={id}><path d="M4 4h32v17c0 9-7 14-16 18C11 35 4 30 4 21Z" /></clipPath></defs>
      <path d="M4 4h32v17c0 9-7 14-16 18C11 35 4 30 4 21Z" fill={c.field} />
      <path clipPath={`url(#${id})`} d="M20 4h16v40H20Z" fill="#000" opacity="0.16" />
      <path d={c.art} fill={c.ink} />
      <path d="M4 4h32v17c0 9-7 14-16 18C11 35 4 30 4 21Z" fill="none" stroke={c.ink} strokeWidth="2" />
    </svg>
  );
}
