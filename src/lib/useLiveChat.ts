import { useEffect, useState } from 'react';
import { LiveChat, LiveMessage, fetchLiveChats, fetchLiveMessages } from './wahaLive';

const PAGE = 100;
const MAX_CHATS = 2000;
const MSG_PAGE = 40;

// Guardado enquanto o sistema está aberto: voltar ao Chat ou a uma conversa mostra tudo na hora
const chatCache = new Map<string, LiveChat[]>();
const historyDone = new Set<string>();
const msgCache = new Map<string, { messages: LiveMessage[]; hasMore: boolean; limit: number }>();

const keyOf = (c: LiveChat) => (c.phone ? c.phone.slice(-8) : c.chatId);
function merge(old: LiveChat[], fresh: LiveChat[]): LiveChat[] {
  const map = new Map(old.map(c => [keyOf(c), c]));
  fresh.forEach(c => { const prev = map.get(keyOf(c)); if (!prev || (c.last.at || '') >= (prev.last.at || '')) map.set(keyOf(c), c); });
  return [...map.values()].sort((a, b) => (b.last.at || '').localeCompare(a.last.at || ''));
}

/** Conversas ao vivo: a primeira página aparece logo, o histórico antigo carrega em seguida. */
export function useLiveChats(clinicId: string) {
  const [data, setData] = useState<{ clinicId: string; chats: LiveChat[] }>({ clinicId: '', chats: [] });
  const [state, setState] = useState<{ ok: boolean; reason?: string }>({ ok: false });
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    if (!clinicId) return;
    let cancelled = false;
    let busy = false;
    setData({ clinicId, chats: chatCache.get(clinicId) || [] });
    setState({ ok: chatCache.has(clinicId) });
    setLoadingHistory(false);
    const add = (chats: LiveChat[]) => {
      const next = merge(chatCache.get(clinicId) || [], chats);
      chatCache.set(clinicId, next);
      if (!cancelled) setData({ clinicId, chats: next });
    };
    const history = async () => {
      setLoadingHistory(true);
      for (let offset = PAGE; !cancelled && offset < MAX_CHATS; offset += PAGE) {
        const r = await fetchLiveChats(clinicId, offset, PAGE);
        if (!r.ok || r.source !== 'waha') break; // tenta de novo na próxima atualização
        add(r.data.chats);
        if (!r.data.hasMore || offset + PAGE >= MAX_CHATS) { historyDone.add(clinicId); break; }
      }
      if (!cancelled) setLoadingHistory(false);
    };
    let loadingOld = false;
    const refresh = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const r = await fetchLiveChats(clinicId, 0, historyDone.has(clinicId) ? 30 : PAGE);
      busy = false;
      if (cancelled) return;
      setState({ ok: r.ok && r.source === 'waha', reason: r.reason });
      if (!r.ok || r.source !== 'waha') return;
      add(r.data.chats);
      if (!r.data.hasMore) historyDone.add(clinicId);
      if (!historyDone.has(clinicId) && !loadingOld) { loadingOld = true; history().finally(() => { loadingOld = false; }); }
    };
    refresh();
    const t = setInterval(refresh, 6000);
    return () => { cancelled = true; clearInterval(t); };
  }, [clinicId]);

  return { chats: data.clinicId === clinicId ? data.chats : [], state, loadingHistory };
}

/** Mensagens da conversa aberta: poucas primeiro (abre rápido), as anteriores sob pedido. */
export function useLiveMessages(clinicId: string, key: string, target: { leadId?: string; phone?: string; chatId?: string; session?: string } | null) {
  const cacheKey = `${clinicId}|${key}`;
  const [, setTick] = useState(0);
  const [wanted, setWanted] = useState({ key: cacheKey, limit: MSG_PAGE });
  const limit = wanted.key === cacheKey ? wanted.limit : msgCache.get(cacheKey)?.limit || MSG_PAGE;

  useEffect(() => {
    if (!target || !clinicId || !key) return;
    let cancelled = false;
    let busy = false;
    const run = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const r = await fetchLiveMessages(clinicId, target, limit);
      busy = false;
      if (r.ok && r.source === 'waha') {
        if ((msgCache.get(cacheKey)?.limit || 0) <= limit) msgCache.set(cacheKey, { ...r.data, limit });
        if (!cancelled) setTick(v => v + 1);
      }
    };
    run();
    const t = setInterval(run, 5000);
    return () => { cancelled = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, limit]);

  const cached = key ? msgCache.get(cacheKey) : undefined;
  return {
    messages: cached?.messages || null,
    hasMore: !!cached?.hasMore,
    loadingMore: !!cached && cached.limit < limit,
    loadMore: () => setWanted({ key: cacheKey, limit: Math.min(limit + 100, 1000) })
  };
}
