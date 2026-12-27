import { useEffect, useRef, type ReactNode } from 'react';

export function PageHead({ title, description, actions }: { kicker?: string; title: string; description: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1><p>{description}</p></div>
      {actions || <span className="date-chip">{new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date())}</span>}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><strong>{title}</strong><p>{description}</p>{action}</div>;
}

export function FormSaveError({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) alert.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);
  if (!message) return null;
  return <div className="form-save-error" role="alert" ref={alert}>
    <span>{message}</span>
    <button type="button" className="text-button" onClick={onDismiss}>오류 닫기</button>
  </div>;
}
