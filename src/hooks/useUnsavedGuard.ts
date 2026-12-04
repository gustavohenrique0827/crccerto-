import { useCallback, useEffect } from 'react';

/** Pergunta "fechar sem salvar?" ao fechar um formulário alterado, inclusive ao fechar/recarregar a aba. */
export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  return useCallback((close: () => void) => {
    if (!dirty || window.confirm('Fechar sem salvar? As informações digitadas serão perdidas.')) close();
  }, [dirty]);
}
