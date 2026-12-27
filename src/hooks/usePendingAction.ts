import { useRef, useState } from 'react';
import type { Mutation } from './useFolio';

// 같은 렌더 안에서 제출이 반복돼도 첫 요청만 보냅니다. 오류는 mutate가 화면에 표시합니다.
export function usePendingAction() {
  const running = useRef(false);
  const [pending, setPending] = useState(false);

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    try {
      await action();
    } catch {
      // 실패한 폼은 값을 보존하고 다시 입력할 수 있게 둡니다.
    } finally {
      running.current = false;
      setPending(false);
    }
  }
  return { pending, run };
}

// 입력값을 그대로 유지하는 양식에서는 오류도 해당 양식 안에 표시합니다.
export function useFormSave(mutate: Mutation) {
  const action = usePendingAction();
  const [error, setError] = useState('');
  const clearError = () => setError('');
  async function request<T>(label: string, send: () => Promise<T>) {
    clearError();
    return mutate(label, send, { onError: setError });
  }
  return { ...action, request, error, clearError };
}
