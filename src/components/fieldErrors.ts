import type { FormEvent } from 'react';

export function explainFieldError(event: FormEvent<HTMLFormElement>) {
  const field = event.target;
  if (!(field instanceof HTMLInputElement)) return;
  if (field.name === 'company') field.setCustomValidity('회사명을 입력하세요. 공백만으로는 저장할 수 없어요.');
  if (field.name === 'role') field.setCustomValidity('직무명을 입력하세요. 공백만으로는 저장할 수 없어요.');
  if (field.type === 'url') field.setCustomValidity('https:// 또는 http://로 시작하는 전체 주소를 입력하세요.');
  if (field.type === 'date' && field.validity.valueMissing) field.setCustomValidity('날짜를 선택하세요.');
}

export function clearFieldError(event: FormEvent<HTMLFormElement>) {
  if (event.target instanceof HTMLInputElement) event.target.setCustomValidity('');
}
