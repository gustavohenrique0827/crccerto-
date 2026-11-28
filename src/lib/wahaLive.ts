import { getSupabase } from './supabase';

export interface LiveChat {
  session: string;
  chatId: string;
  phone: string;
  name: string;
  leadId: string | null;
  leadName: string | null;
  status: string | null;
  last: { body: string; at: string | null; fromMe: boolean };
}
export interface LiveMessage { id: string; session: string; chatId: string; fromMe: boolean; text: string; caption: string; hasMedia: boolean; mediaType: string; mediaName: string; at: string }

interface LiveResult<T> { ok: boolean; source: 'waha' | 'none'; reason?: string; data: T }

async function call<T>(body: Record<string, unknown>, pick: (j: any) => T, empty: T): Promise<LiveResult<T>> {
  const sb = getSupabase();
  const { data } = (await sb?.auth.getSession()) || { data: { session: null } };
  const token = data.session?.access_token;
  if (!token) return { ok: false, source: 'none', reason: 'Sem sessão.', data: empty };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, source: 'none', reason: 'Sem internet.', data: empty };
  try {
    // Troca de rede (Wi-Fi/4G) derruba a chamada com ERR_NETWORK_CHANGED: tenta de novo uma vez
    const send = () => fetch('/api/whatsapp/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
    const res = await send().catch(async () => { await new Promise(r => setTimeout(r, 1500)); return send(); });
    const j = await res.json().catch(() => null);
    if (!j) return { ok: false, source: 'none', reason: `O servidor respondeu ${res.status}.`, data: empty };
    if (j.ok === false) return { ok: false, source: 'none', reason: j.message, data: empty };
    return { ok: true, source: j.source === 'waha' ? 'waha' : 'none', reason: j.reason, data: pick(j) };
  } catch (e: any) {
    return { ok: false, source: 'none', reason: e?.message || 'Sem conexão com o servidor.', data: empty };
  }
}

/** Uma página de conversas (mais recentes primeiro). */
export const fetchLiveChats = (clinicId: string, offset = 0, limit = 80) =>
  call<{ chats: LiveChat[]; hasMore: boolean }>({ action: 'chats', clinicId, offset, limit }, j => ({ chats: (j.chats || []) as LiveChat[], hasMore: !!j.hasMore }), { chats: [], hasMore: false });

export const fetchLiveMessages = (clinicId: string, target: { leadId?: string; phone?: string; chatId?: string; session?: string }, limit = 40) =>
  call<{ messages: LiveMessage[]; hasMore: boolean }>({ action: 'messages', clinicId, limit, ...target }, j => ({ messages: (j.messages || []) as LiveMessage[], hasMore: !!j.hasMore }), { messages: [], hasMore: false });

/** Baixa o arquivo (áudio, imagem, vídeo, documento) de uma mensagem. Devolve o Blob ou o motivo do erro. */
export async function fetchLiveMedia(clinicId: string, m: { session: string; chatId: string; messageId: string }): Promise<{ blob?: Blob; error?: string }> {
  const sb = getSupabase();
  const { data } = (await sb?.auth.getSession()) || { data: { session: null } };
  const token = data.session?.access_token;
  if (!token) return { error: 'Sem sessão.' };
  try {
    const res = await fetch('/api/whatsapp/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'media', clinicId, ...m })
    });
    if (!res.ok || (res.headers.get('content-type') || '').includes('application/json')) {
      const j = await res.json().catch(() => null);
      return { error: j?.message || `O servidor respondeu ${res.status}.` };
    }
    return { blob: await res.blob() };
  } catch (e: any) {
    return { error: e?.message || 'Sem conexão com o servidor.' };
  }
}

/** Envia a mensagem pelo WhatsApp da clínica (WAHA), sem sair do CRM. */
export async function sendLiveMessage(clinicId: string, target: { leadId?: string; phone?: string; chatId?: string; session?: string; text: string }): Promise<{ ok: boolean; error?: string }> {
  const r = await call<null>({ action: 'send', clinicId, ...target }, () => null, null);
  return r.ok ? { ok: true } : { ok: false, error: r.reason || 'Não foi possível enviar.' };
}
