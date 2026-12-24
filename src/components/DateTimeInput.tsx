import { useRef, useState } from 'react';
import { dateLabel, dateTimeInputValue } from '../utils';

type Props = {
  name?: string;
  value?: string;
  defaultValue?: string;
  required?: boolean;
  ariaLabel?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
};

const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));

export function DateTimeInput({ name, value, defaultValue, required, ariaLabel, onChange, disabled }: Props) {
  const hidden = useRef<HTMLInputElement>(null);
  const [localValue, setLocalValue] = useState(defaultValue ?? '');
  const current = value ?? localValue;
  // 표시에만 시간을 보충합니다. 날짜만 저장된 값과 빈 값은 그대로 제출합니다.
  const [date = '', time = '00:00'] = dateTimeInputValue(current).split('T');
  const [hour = '00', minute = '00'] = time.split(':');
  const showTime = Boolean(date);

  function update(nextDate: string, nextHour: string, nextMinute: string) {
    const next = nextDate ? `${nextDate}T${nextHour}:${nextMinute}` : '';
    // 부모 폼의 onChange 자동 저장은 React가 다시 그리기 전에 FormData를 읽습니다.
    if (hidden.current) hidden.current.value = next;
    if (value === undefined) setLocalValue(next);
    onChange?.(next);
  }

  return <div className="datetime-24" aria-label={ariaLabel}>
    {name && <input ref={hidden} type="hidden" name={name} value={disabled ? '' : current} />}
    <input aria-label={`${ariaLabel || '일시'} 날짜`} type="date" required={required && !disabled} disabled={disabled} min="2000-01-01" max="2100-12-31" value={date} onChange={(event) => update(event.target.value, hour, minute)} />
    <select aria-label={`${ariaLabel || '일시'} 시`} disabled={disabled || !showTime} value={showTime ? hour : ''} onChange={(event) => update(date, event.target.value, minute)}>{!showTime && <option value="">시</option>}{hours.map((item) => <option key={item} value={item}>{item}</option>)}</select>
    <select aria-label={`${ariaLabel || '일시'} 분`} disabled={disabled || !showTime} value={showTime ? minute : ''} onChange={(event) => update(date, hour, event.target.value)}>{!showTime && <option value="">분</option>}{minutes.map((item) => <option key={item} value={item}>{item}</option>)}</select>
    {date && !disabled && <small className="datetime-weekday">{dateLabel(date)}</small>}
  </div>;
}
