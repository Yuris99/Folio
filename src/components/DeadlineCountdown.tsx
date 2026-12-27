import { useSyncExternalStore } from 'react';

const windowMs = 48 * 60 * 60 * 1000;
const listeners = new Set<() => void>();
let timer: number | undefined;
let now = Date.now();

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (timer === undefined) {
    now = Date.now();
    timer = window.setInterval(() => {
      now = Date.now();
      listeners.forEach(listener => listener());
    }, 1000);
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

function deadlineTime(value: string): number {
  return new Date(value.includes('T') ? value : `${value}T23:59:59`).getTime();
}

export function DeadlineCountdown({ deadline, compact = false }: { deadline?: string; compact?: boolean }) {
  const end = deadline ? deadlineTime(deadline) : 0;
  const remaining = useSyncExternalStore(subscribe, () => {
    const ms = end - now;
    return ms > 0 && ms <= windowMs ? ms : 0;
  });
  if (!remaining) return null;
  const totalSeconds = Math.floor(remaining / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const time = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return <span className={`deadline-timer ${compact ? 'compact' : ''}`}><small>마감까지</small><b>{time}</b></span>;
}
