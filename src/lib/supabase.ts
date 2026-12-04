import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Lead, LeadStatus, Clinic, ModuleType } from '../types';
import { INITIAL_LEADS } from './mockData';
import { matchesBookingRule } from './bookingRule';

const readLocal = (key: string): string => {
  try {
    return (typeof localStorage !== 'undefined' && localStorage.getItem(key)) || '';
  } catch {
    return '';
  }
};

const getEnvVar = (key: string): string => {
  const metaEnv = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {};
  const procEnv = (typeof process !== 'undefined' && process.env) || {};

  return metaEnv[`VITE_${key}`] || metaEnv[key] || procEnv[`VITE_${key}`] || procEnv[key] || '';
};

// Env vars win; the localStorage keys are what the "Integrações > Supabase" panel writes.
const resolveUrl = () => getEnvVar('SUPABASE_URL') || readLocal('crm_supabase_url');
const resolveKey = () => getEnvVar('SUPABASE_ANON_KEY') || readLocal('crm_supabase_key');

let supabaseInstance: SupabaseClient | null = null;
let supabaseInstanceKey = '';

export function getSupabase(): SupabaseClient | null {
  const url = resolveUrl();
  const key = resolveKey();
  if (!url || !key) return null;

  if (supabaseInstance && supabaseInstanceKey === `${url}|${key}`) return supabaseInstance;

  try {
    supabaseInstance = createClient(url, key, {
      auth: {
        persistSession: typeof window !== 'undefined',
        autoRefreshToken: typeof window !== 'undefined'
      }
    });
    supabaseInstanceKey = `${url}|${key}`;
    return supabaseInstance;
  } catch (err) {
    console.warn('Failed to initialize Supabase client:', err);
    return null;
  }
}

export function isSupabaseConfigured(): boolean {
  return Boolean(resolveUrl() && resolveKey());
}

// ---------------------------------------------------------------------
// Mapeamento app <-> banco
// ---------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
export const newUuid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

// Valores antigos do enum lead_status -> etapas do funil do app.
// Os valores novos (1_contato, agendamento...) são iguais nos dois lados
// (ver supabase/migrations/20260929_lead_status_funnel.sql).
const STATUS_FROM_DB: Record<string, LeadStatus> = {
  novo: LeadStatus.NEW,
  contatado: LeadStatus.FIRST_CONTACT,
  '1_contato': LeadStatus.FIRST_CONTACT,
  '2_contato': LeadStatus.SECOND_CONTACT,
  '3_contato': LeadStatus.SECOND_CONTACT, // 2º e 3º contato viraram a etapa Follow-up
  interagiu: LeadStatus.INTERACTED,
  agendou: LeadStatus.APPOINTMENT,
  agendamento: LeadStatus.APPOINTMENT,
  compareceu: LeadStatus.ATTENDED,
  faltou: LeadStatus.MISSED,
  vendido: LeadStatus.SOLD,
  comprou: LeadStatus.SOLD,
  perdido: LeadStatus.DISQUALIFIED,
  desqualificado: LeadStatus.DISQUALIFIED,
  paciente: LeadStatus.PATIENT
};

const ORIGIN_LABEL: Record<string, string> = {
  meta: 'Meta Ads',
  google: 'Google Ads',
  instagram: 'Instagram',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  website: 'Site',
  referral: 'Indicação',
  manual: 'Manual / CRM'
};

const originToDb = (label?: string): string => {
  const s = (label || '').toLowerCase();
  if (s.includes('insta')) return 'instagram';
  if (s.includes('face')) return 'facebook';
  if (s.includes('meta')) return 'meta';
  if (s.includes('google')) return 'google';
  if (s.includes('whats') || s.includes('zap')) return 'whatsapp';
  if (s.includes('site') || s.includes('web') || s.includes('elementor')) return 'website';
  if (s.includes('indica') || s.includes('referral')) return 'referral';
  return 'manual';
};

/** Dia local (YYYY-MM-DD, horário do navegador) de um timestamp ISO. Datas simples (YYYY-MM-DD) passam como estão. */
export const localDay = (v?: string | null): string => {
  const t = String(v || '');
  if (!t) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const d = new Date(t);
  if (isNaN(d.getTime())) return t.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Só dígitos. */
export const phoneDigits = (v?: string | null) => String(v || '').replace(/\D/g, '');
/** Chave de comparação: os 8 últimos dígitos ignoram DDI, DDD, 9º dígito e formatação. */
export const phoneKey = (v?: string | null) => { const d = phoneDigits(v); return d.length >= 8 ? d.slice(-8) : ''; };

/** +55 (63) 99965-3869 — número brasileiro legível; outros formatos são devolvidos como vieram. */
export function formatPhoneBR(v?: string | null): string {
  const d = phoneDigits(v);
  if (!d) return '';
  const n = d.startsWith('55') && (d.length === 12 || d.length === 13) ? d.slice(2) : d;
  if (n.length === 11) return `+55 (${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `+55 (${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return String(v);
}

export type DbLead = Lead & { notes?: string };

export function rowToLead(row: any): DbLead {
  return {
    id: row.id,
    name: row.name || '',
    phone: row.phone || '',
    whatsapp: row.whatsapp || row.phone || '',
    email: row.email || '',
    clinicId: row.clinic_id,
    sourceId: ORIGIN_LABEL[row.origin] || row.origin || 'Manual / CRM',
    utmCampaign: row.campaign_name || undefined,
    status: STATUS_FROM_DB[row.status] ?? LeadStatus.NEW,
    responsibleName: row.responsible_name || undefined,
    estimatedValue: Number(row.estimated_value || 0),
    priority: row.priority || 'medium',
    procedureType: row.procedure_interest || undefined,
    notes: row.notes || '',
    cpf: row.cpf || undefined,
    birthDate: row.birth_date || undefined,
    cep: row.cep || undefined,
    address: row.address || undefined,
    tags: row.tags || [],
    saleDetails: row.sale_details || undefined,
    lastInteractionAt: row.updated_at || row.created_at,
    createdAt: row.created_at
  };
}

// Só inclui no payload o que foi informado (serve para insert e update parcial).
function leadToRow(lead: Partial<DbLead>): Record<string, any> {
  const row: Record<string, any> = {};
  if (lead.id !== undefined) row.id = lead.id;
  if (lead.clinicId !== undefined) row.clinic_id = lead.clinicId;
  if (lead.name !== undefined) row.name = lead.name;
  if (lead.phone !== undefined) row.phone = lead.phone;
  if (lead.whatsapp !== undefined) row.whatsapp = lead.whatsapp || null;
  if (lead.email !== undefined) row.email = lead.email || null;
  if (lead.status !== undefined) row.status = lead.status;
  if (lead.sourceId !== undefined) row.origin = originToDb(lead.sourceId);
  if (lead.utmCampaign !== undefined || lead.campaignId !== undefined) {
    row.campaign_name = lead.utmCampaign || lead.campaignId || null;
  }
  if (lead.procedureType !== undefined) row.procedure_interest = lead.procedureType || null;
  if (lead.estimatedValue !== undefined) row.estimated_value = lead.estimatedValue || 0;
  if (lead.priority !== undefined) row.priority = lead.priority;
  if (lead.responsibleName !== undefined) row.responsible_name = lead.responsibleName || null;
  if (lead.notes !== undefined) row.notes = lead.notes || null;
  if (lead.tags !== undefined) row.tags = lead.tags;
  if (lead.cpf !== undefined) row.cpf = lead.cpf || null;
  if (lead.birthDate !== undefined) row.birth_date = lead.birthDate || null;
  if (lead.cep !== undefined) row.cep = lead.cep || null;
  if (lead.address !== undefined) row.address = lead.address || null;
  return row;
}

const VALID_SYSTEMS = ['clinicorp', 'simples_dental', 'google_calendar', 'other', 'none'];
const MODULE_FLAG_TO_APP: Record<string, ModuleType[]> = {
  leads: ['crm'],
  patients: ['patients'],
  agenda: ['appointments'],
  tasks: ['tasks', 'followups'],
  marketing: ['analytics', 'analise-dados'],
  financial: ['reports']
};

export function rowToClinic(row: any): Clinic {
  let enabledModules: ModuleType[] = Array.isArray(row.metadata?.enabledModules) ? row.metadata.enabledModules : [];
  if (enabledModules.length === 0) {
    const flags = row.enabled_modules || {};
    const set = new Set<ModuleType>(['dashboard']);
    Object.keys(flags).forEach(k => flags[k] && (MODULE_FLAG_TO_APP[k] || []).forEach(m => set.add(m)));
    enabledModules = Array.from(set);
  }
  return {
    id: row.id,
    name: row.name,
    corporateName: row.corporate_name || '',
    cnpj: row.cnpj || '',
    phone: row.phone || '',
    whatsapp: row.whatsapp || '',
    email: row.email || '',
    address: row.address || '',
    city: row.city || '',
    state: row.state || '',
    responsible: row.responsible_name || '',
    status: row.status === 'inactive' || row.status === 'blocked' ? 'inactive' : 'active',
    system: VALID_SYSTEMS.includes(row.system) ? row.system : 'none',
    logo: row.logo_url || undefined,
    enabledModules,
    createdAt: row.created_at
  };
}

export function clinicToRow(c: Partial<Clinic>, existingMetadata: Record<string, any> = {}): Record<string, any> {
  const row: Record<string, any> = {};
  if (c.id !== undefined) row.id = c.id;
  if (c.name !== undefined) row.name = c.name;
  if (c.corporateName !== undefined) row.corporate_name = c.corporateName || null;
  if (c.cnpj !== undefined) row.cnpj = c.cnpj || null;
  if (c.phone !== undefined) row.phone = c.phone || null;
  if (c.whatsapp !== undefined) row.whatsapp = c.whatsapp || null;
  if (c.email !== undefined) row.email = c.email || null;
  if (c.address !== undefined) row.address = c.address || null;
  if (c.city !== undefined) row.city = c.city || null;
  if (c.state !== undefined) row.state = c.state || null;
  if (c.responsible !== undefined) row.responsible_name = c.responsible || null;
  if (c.status !== undefined) row.status = c.status;
  if (c.system !== undefined) row.system = c.system;
  if (c.logo !== undefined) row.logo_url = c.logo || null;
  if (c.enabledModules !== undefined) row.metadata = { ...existingMetadata, enabledModules: c.enabledModules };
  return row;
}

// ---------------------------------------------------------------------
// Clínicas
// ---------------------------------------------------------------------

/** null = Supabase indisponível/erro (o chamador mantém o cache local). */
export async function fetchClinicsFromDb(): Promise<Clinic[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb.from('clinics').select('*').order('created_at', { ascending: true });
  if (error) {
    console.error('Erro ao carregar clínicas do Supabase:', error.message);
    return null;
  }
  return (data || []).map(rowToClinic);
}

export async function insertClinicInDb(clinic: Clinic): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  const { error } = await sb.from('clinics').insert([clinicToRow(clinic)]);
  if (error) console.error('Erro ao criar clínica no Supabase:', error.message);
  return !error;
}

export async function updateClinicInDb(id: string, updates: Partial<Clinic>): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  let metadata: Record<string, any> = {};
  if (updates.enabledModules !== undefined) {
    const { data } = await sb.from('clinics').select('metadata').eq('id', id).maybeSingle();
    metadata = data?.metadata || {};
  }
  const { id: _ignored, ...rest } = updates;
  const { error } = await sb.from('clinics').update(clinicToRow(rest, metadata)).eq('id', id);
  if (error) console.error('Erro ao atualizar clínica no Supabase:', error.message);
  return !error;
}

export async function deleteClinicFromDb(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  const { error } = await sb.from('clinics').delete().eq('id', id);
  if (error) console.error('Erro ao excluir clínica no Supabase:', error.message);
  return !error;
}

// ---------------------------------------------------------------------
// Equipe (usuários do sistema = tabela profiles)
// ---------------------------------------------------------------------

export interface DbProfile {
  id: string;
  fullName: string;
  email: string;
  role: string;
  isActive: boolean;
  accessibleClinicIds: string[];
}

/** null = Supabase indisponível/erro. */
export async function fetchProfilesFromDb(): Promise<DbProfile[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb.from('profiles').select('*').order('created_at', { ascending: true });
  if (error) {
    console.error('Erro ao carregar equipe do Supabase:', error.message);
    return null;
  }
  return (data || []).map((r: any) => ({
    id: r.id,
    fullName: r.full_name || r.email,
    email: r.email || '',
    role: r.role || 'user',
    isActive: r.is_active !== false,
    accessibleClinicIds: r.accessible_clinic_ids || []
  }));
}

// ---------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------

const readLocalLeads = (): Lead[] => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('crm_leads_data') : null;
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return INITIAL_LEADS as Lead[];
};

const writeLocalLeads = (leads: Lead[]) => {
  try {
    localStorage.setItem('crm_leads_data', JSON.stringify(leads));
  } catch {}
};

// Colunas que só existem depois da migration 20260930_lead_profile_fields.sql
const EXTRA_LEAD_COLUMNS = ['cpf', 'birth_date', 'cep', 'address'];
const isMissingColumn = (error: any) =>
  error && (error.code === 'PGRST204' || /column .* (does not exist|of relation)|schema cache/i.test(error.message || ''));
const withoutExtraColumns = (row: Record<string, any>) => {
  const copy = { ...row };
  EXTRA_LEAD_COLUMNS.forEach(c => delete copy[c]);
  return copy;
};

/** null = Supabase não configurado ou com erro. Lista vazia é um resultado válido. */
export async function loadLeadsFromDb(clinicId?: string): Promise<DbLead[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Lê em páginas: o Supabase devolve no máximo 1000 linhas por consulta
    const rows = await fetchAllRows((a, b) => {
      let q = sb.from('leads').select('*').order('created_at', { ascending: false }).order('id').range(a, b);
      if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
      return q;
    });
    return rows.map(rowToLead);
  } catch (e: any) {
    console.error('Erro ao carregar leads do Supabase:', e?.message);
    return null;
  }
}

export async function fetchLeadsFromDb(clinicId?: string): Promise<Lead[]> {
  const fromDb = await loadLeadsFromDb(clinicId);
  if (fromDb) return fromDb;
  const local = readLocalLeads();
  return clinicId && clinicId !== 'all' ? local.filter(l => l.clinicId === clinicId) : local;
}

export async function updateLeadInDb(id: string, updates: Partial<DbLead>): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  const row = leadToRow({ ...updates, id: undefined });
  if (Object.keys(row).length === 0) return true;
  let { error } = await sb.from('leads').update(row).eq('id', id);
  if (isMissingColumn(error)) {
    console.warn('Colunas cpf/nascimento/cep/endereço ainda não existem no banco; salvando o restante. Rode a migration 20260930.');
    const basic = withoutExtraColumns(row);
    if (Object.keys(basic).length === 0) return true;
    ({ error } = await sb.from('leads').update(basic).eq('id', id));
  }
  if (error) console.error('Erro ao atualizar lead no Supabase:', error.message);
  return !error;
}

/** Atualiza banco + cache local + avisa a UI. Usado pela ficha do lead. */
export async function updateLeadEverywhere(id: string, updates: Partial<DbLead>): Promise<boolean> {
  const ok = await updateLeadInDb(id, updates);
  if (!ok) return false;
  try {
    writeLocalLeads(readLocalLeads().map(l => (l.id === id ? { ...l, ...updates } : l)));
    window.dispatchEvent(new CustomEvent('crm_leads_updated'));
  } catch {}
  if (!isSupabaseConfigured()) {
    try {
      fetch(`/api/leads/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates) }).catch(() => {});
    } catch {}
  }
  return true;
}

/** Grava procedimentos/pagamento. 'sem-coluna' = falta rodar a migration 20261203. */
export async function saveLeadSale(id: string, sale: unknown): Promise<'ok' | 'sem-coluna' | 'erro'> {
  const sb = getSupabase();
  if (!sb) {
    writeLocalLeads(readLocalLeads().map(l => (l.id === id ? { ...l, saleDetails: sale as any } : l)));
    return 'ok';
  }
  const { data, error } = await sb.from('leads').update({ sale_details: sale }).eq('id', id).select('id');
  if (isMissingColumn(error)) return 'sem-coluna';
  if (error) console.error('Erro ao salvar venda no Supabase:', error.message);
  return !error && data?.length ? 'ok' : 'erro';
}

/** Exclui o lead no banco e na tela. false se o banco recusou (ex.: sem permissão). */
export async function deleteLeadEverywhere(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (sb) {
    // O RLS não devolve erro quando bloqueia: confere se a linha foi mesmo apagada
    const { data, error } = await sb.from('leads').delete().eq('id', id).select('id');
    if (error || !data?.length) {
      console.error('Erro ao excluir lead no Supabase:', error?.message || 'nenhuma linha excluída');
      return false;
    }
  } else {
    fetch(`/api/leads/${id}`, { method: 'DELETE' }).catch(() => {});
  }
  writeLocalLeads(readLocalLeads().filter(l => l.id !== id));
  window.dispatchEvent(new CustomEvent('crm_leads_updated'));
  return true;
}

export async function deleteLeadFromDb(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  const { error } = await sb.from('leads').delete().eq('id', id);
  if (error) console.error('Erro ao excluir lead no Supabase:', error.message);
  return !error;
}

/** O id do lead precisa ser UUID quando o Supabase está ativo (use newUuid()). */
export async function saveLeadToDb(lead: DbLead): Promise<boolean> {
  const sb = getSupabase();

  // Cache local para resposta instantânea da UI (outros componentes leem daqui)
  if (typeof window !== 'undefined') {
    try {
      const updatedList = [lead, ...readLocalLeads().filter(l => l.id !== lead.id)];
      writeLocalLeads(updatedList);
      // Aparece no funil na hora. O recarregamento do banco só acontece DEPOIS da gravação
      // (antes ele rodava cedo demais, não achava o lead novo e o apagava da tela).
      window.dispatchEvent(new CustomEvent('crm_lead_optimistic', { detail: lead }));
    } catch (e) {
      console.error('Error saving lead to localStorage:', e);
    }
  }

  if (!sb) {
    // Sem Supabase: servidor Express local (dev)
    try {
      fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lead)
      }).catch(() => {});
    } catch {}
    window.dispatchEvent(new CustomEvent('crm_leads_updated'));
    return true;
  }

  if (!isUuid(lead.id)) {
    console.error('Lead com id inválido para o Supabase:', lead.id);
    window.dispatchEvent(new CustomEvent('crm_leads_updated'));
    return false;
  }
  const row = leadToRow(lead);
  let { error } = await sb.from('leads').upsert([row]);
  if (isMissingColumn(error)) {
    ({ error } = await sb.from('leads').upsert([withoutExtraColumns(row)]));
  }
  if (error) console.error('Erro ao salvar lead no Supabase:', error.message);
  // Gravou (ou falhou): agora sim a lista é recarregada, e some o lead que não foi salvo
  window.dispatchEvent(new CustomEvent('crm_leads_updated'));
  return !error;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  duplicateField?: 'phone' | 'email';
  existingLead?: any;
  message?: string;
}

export async function checkLeadDuplicateInDb(
  param1: string | { clinicId?: string; email?: string; phone?: string; whatsapp?: string },
  param2?: string
): Promise<DuplicateCheckResult> {
  let phone = '';
  let email = '';
  let clinicId = param2;

  if (typeof param1 === 'object' && param1 !== null) {
    phone = (param1.phone || param1.whatsapp || '').replace(/\D/g, '');
    email = (param1.email || '').trim().toLowerCase();
    clinicId = param1.clinicId || clinicId;
  } else if (typeof param1 === 'string') {
    phone = param1.replace(/\D/g, '');
  }

  if (!phone && !email) {
    return { isDuplicate: false };
  }

  const sb = getSupabase();

  // Sem Supabase: confere o cache local
  if (!sb) {
    const match = readLocalLeads().find((l: any) => {
      if (clinicId && clinicId !== 'all' && l.clinicId && l.clinicId !== clinicId) return false;
      const lPhone = (l.phone || l.whatsapp || '').replace(/\D/g, '');
      const lEmail = (l.email || '').trim().toLowerCase();
      return Boolean((phone && lPhone && phone === lPhone) || (email && lEmail && email === lEmail));
    });
    return match
      ? { isDuplicate: true, existingLead: match, message: `Já existe um lead com este contato nesta unidade: ${match.name}` }
      : { isDuplicate: false };
  }

  try {
    // Compara pelos 8 últimos dígitos (o telefone está gravado em formatos diferentes) e pelo e-mail
    const key = phoneKey(phone);
    for (let from = 0; ; from += 1000) {
      let q = sb.from('leads').select('id,name,phone,whatsapp,email,status,responsible_name,clinic_id').range(from, from + 999);
      if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
      const { data } = await q;
      const hit = (data || []).find((r: any) =>
        (key && (phoneKey(r.phone) === key || phoneKey(r.whatsapp) === key)) ||
        (email && (r.email || '').trim().toLowerCase() === email));
      if (hit) {
        const byPhone = key && (phoneKey(hit.phone) === key || phoneKey(hit.whatsapp) === key);
        return {
          isDuplicate: true,
          existingLead: { ...hit, responsibleName: hit.responsible_name },
          message: `Já existe um lead com ${byPhone ? 'este telefone' : 'este e-mail'}: ${hit.name} (${formatPhoneBR(hit.phone) || hit.email}).`,
          duplicateField: byPhone ? 'phone' : 'email'
        } as DuplicateCheckResult;
      }
      if (!data || data.length < 1000) break;
    }
  } catch {}

  return { isDuplicate: false };
}

export function useSupabaseLeads(clinicId?: string) {
  const [leads, setLeads] = useState<Lead[]>(() => {
    const local = readLocalLeads();
    return clinicId && clinicId !== 'all' ? local.filter(l => l.clinicId === clinicId) : local;
  });
  const [loading, setLoading] = useState(false);
  const loadedOnce = useRef(false);
  const inflight = useRef(0);

  const inScope = useCallback((l: Lead) => !clinicId || clinicId === 'all' || l.clinicId === clinicId, [clinicId]);

  /** `silent`: atualização em segundo plano (sem piscar o funil, sem atrapalhar um arrasto em andamento). */
  const refresh = useCallback(async (silent = false) => {
    if (silent && (inflight.current > 0 || document.body.dataset.crmDragging === '1')) return;
    if (!silent && !loadedOnce.current) setLoading(true);
    const fromDb = await loadLeadsFromDb(clinicId);
    if (silent && (inflight.current > 0 || document.body.dataset.crmDragging === '1')) return;
    if (fromDb) {
      setLeads(fromDb);
      // O cache completo (usado por outros componentes) só é gravado quando não há filtro
      if (!clinicId || clinicId === 'all') writeLocalLeads(fromDb);
    } else {
      const local = readLocalLeads();
      setLeads(clinicId && clinicId !== 'all' ? local.filter(l => l.clinicId === clinicId) : local);
    }
    loadedOnce.current = true;
    setLoading(false);
  }, [clinicId]);

  const updateLeadStatus = useCallback(async (leadId: string, newStatus: LeadStatus) => {
    inflight.current++;
    setLeads(prev => prev.map(l => (l.id === leadId ? { ...l, status: newStatus } : l)));
    const all = readLocalLeads().map(l => (l.id === leadId ? { ...l, status: newStatus } : l));
    writeLocalLeads(all);

    const ok = await updateLeadInDb(leadId, { status: newStatus });
    inflight.current--;
    if (!ok) {
      // Não deixa a UI mentir: recarrega o estado real do banco
      refresh(true);
      return;
    }
    if (!isSupabaseConfigured()) {
      try {
        fetch(`/api/leads/${leadId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: newStatus })
        }).catch(() => {});
      } catch {}
    }
    window.dispatchEvent(new CustomEvent('crm_leads_updated'));
  }, [refresh]);

  useEffect(() => {
    refresh();

    const onOptimistic = (e: Event) => {
      const lead = (e as CustomEvent).detail as Lead | undefined;
      if (lead && inScope(lead)) setLeads(prev => [lead, ...prev.filter(l => l.id !== lead.id)]);
    };
    const onUpdate = () => refresh(true);
    const onVisible = () => { if (!document.hidden) refresh(true); };

    window.addEventListener('crm_lead_optimistic', onOptimistic);
    window.addEventListener('crm_leads_updated', onUpdate);
    window.addEventListener('storage', onUpdate);
    window.addEventListener('focus', onUpdate);
    document.addEventListener('visibilitychange', onVisible);

    // Leads novos e mudanças de etapa feitos por fora (n8n, outro atendente) entram sozinhos:
    // sondagem a cada 15s + tempo real do Supabase (quando a tabela está na publicação realtime)
    const timer = window.setInterval(() => { if (!document.hidden) refresh(true); }, 15000);
    const sb = getSupabase();
    let debounce: number | undefined;
    const channel = sb
      ? sb.channel(`leads-live-${clinicId || 'all'}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, () => {
            window.clearTimeout(debounce);
            debounce = window.setTimeout(() => refresh(true), 400);
          })
          .subscribe()
      : null;

    return () => {
      window.removeEventListener('crm_lead_optimistic', onOptimistic);
      window.removeEventListener('crm_leads_updated', onUpdate);
      window.removeEventListener('storage', onUpdate);
      window.removeEventListener('focus', onUpdate);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
      window.clearTimeout(debounce);
      if (sb && channel) sb.removeChannel(channel);
    };
  }, [refresh, inScope]);

  return { leads, loading, refresh, updateLeadStatus };
}

// ---------------------------------------------------------------------
// Conversas / histórico do lead (gravados pelo agente do n8n)
// ---------------------------------------------------------------------

export interface LeadTimelineItem {
  id: string;
  kind: 'client' | 'team' | 'event' | 'note';
  title: string;
  text: string;
  channel: string;
  date: string;
  /** Só para notas: id em lead_interactions (para excluir) e quem escreveu. */
  noteId?: string;
  author?: string;
}

/** Anotação da equipe sobre a conversa com o lead (aparece no Histórico, com a data escolhida). */
export async function addLeadNote(leadId: string, text: string, day: string, userId?: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isUuid(leadId)) return false;
  const today = new Date().toISOString().slice(0, 10);
  // Data de hoje = agora; outro dia = meio-dia local (evita virar o dia por fuso)
  const createdAt = day === today ? new Date().toISOString() : new Date(`${day}T12:00:00`).toISOString();
  const { error } = await sb.from('lead_interactions').insert([{
    lead_id: leadId,
    user_id: isUuid(userId) ? userId : null,
    channel: 'manual',
    message: text.trim(),
    interaction_type: 'nota',
    created_at: createdAt
  }]);
  if (error) console.error('Erro ao salvar anotação do lead:', error.message);
  return !error;
}

export async function deleteLeadNote(noteId: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isUuid(noteId)) return false;
  const { error } = await sb.from('lead_interactions').delete().eq('id', noteId).eq('interaction_type', 'nota');
  if (error) console.error('Erro ao excluir anotação do lead:', error.message);
  return !error;
}

const INTERACTION_LABEL: Record<string, string> = {
  mensagem_cliente: 'Mensagem do paciente',
  mensagem_responsavel: 'Resposta do atendimento',
  mudanca_etapa: 'Etapa alterada pela automação',
  message: 'Mensagem'
};

/** Junta lead_interactions (por lead_id) e interacoes (por telefone) em uma linha do tempo. */
export async function fetchLeadTimelineFromDb(lead: Pick<Lead, 'id' | 'phone' | 'whatsapp'>): Promise<LeadTimelineItem[]> {
  const sb = getSupabase();
  if (!sb || !isUuid(lead.id)) return [];

  const phones = new Set<string>();
  [lead.phone, lead.whatsapp].forEach(raw => {
    if (!raw) return;
    const digits = raw.replace(/\D/g, '');
    phones.add(raw);
    if (digits) { phones.add(digits); phones.add(`+${digits}`); }
  });

  const [events, chat] = await Promise.all([
    sb.from('lead_interactions').select('id,channel,message,interaction_type,created_at,user:profiles(full_name)').eq('lead_id', lead.id),
    phones.size > 0
      ? sb.from('interacoes').select('id,telefone,direcao,texto,criado_em').in('telefone', Array.from(phones))
      : Promise.resolve({ data: [] as any[], error: null })
  ]);
  if (events.error) console.error('Erro ao carregar lead_interactions:', events.error.message);
  if (chat.error) console.error('Erro ao carregar interacoes:', chat.error.message);

  const items: LeadTimelineItem[] = [];
  (chat.data || []).forEach((r: any) => {
    const fromClient = /cliente|inbound|paciente/i.test(r.direcao || '');
    items.push({
      id: `i_${r.id}`,
      kind: fromClient ? 'client' : 'team',
      title: fromClient ? 'Mensagem do paciente' : 'Resposta do atendimento',
      text: r.texto || '',
      channel: 'whatsapp',
      date: r.criado_em
    });
  });
  (events.data || []).forEach((r: any) => {
    const isNote = r.interaction_type === 'nota';
    items.push({
      id: `e_${r.id}`,
      noteId: isNote ? r.id : undefined,
      author: isNote ? (r.user?.full_name || undefined) : undefined,
      kind: isNote ? 'note' : /cliente/.test(r.interaction_type) ? 'client' : /responsavel/.test(r.interaction_type) ? 'team' : 'event',
      title: isNote ? 'Anotação' : (INTERACTION_LABEL[r.interaction_type] || r.interaction_type || 'Interação'),
      text: r.message || '',
      channel: r.channel || 'whatsapp',
      date: r.created_at
    });
  });

  // lead_interactions e interacoes registram a mesma conversa: só mostra o evento vazio
  // quando não há texto real correspondente, e nunca duplica mensagem com texto.
  const withText = items.filter(i => i.text.trim());
  const emptyEvents = items.filter(i => !i.text.trim() && i.id.startsWith('e_'));
  const hasChatText = withText.length > 0;
  return [...withText, ...(hasChatText ? [] : emptyEvents)].sort((a, b) => +new Date(b.date) - +new Date(a.date));
}

// ---------------------------------------------------------------------
// Pacientes (tabela patients; separada de leads)
// ---------------------------------------------------------------------

export interface PatientRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  lastVisit: string;
  nextAppointment?: string;
  status: 'active' | 'inactive';
  clinicId: string;
  fromClinicorp: boolean;
  createdAt?: string;
}

async function fetchAllRows(build: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** null = Supabase indisponível/erro. Última visita e próxima consulta vêm da agenda. */
export async function fetchPatientsFromDb(clinicId?: string): Promise<PatientRow[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const filterClinic = clinicId && clinicId !== 'all' ? clinicId : null;
  try {
    const [patients, apts] = await Promise.all([
      fetchAllRows((a, b) => {
        let q = sb.from('patients').select('id,clinic_id,name,email,phone,status,last_visit_at,created_at,clinicorp_id').order('name').range(a, b);
        return filterClinic ? q.eq('clinic_id', filterClinic) : q;
      }),
      fetchAllRows((a, b) => {
        let q = sb.from('appointments').select('patient_id,appointment_date,status').not('patient_id', 'is', null).neq('status', 'cancelled').range(a, b);
        return filterClinic ? q.eq('clinic_id', filterClinic) : q;
      })
    ]);

    const today = new Date().toISOString().slice(0, 10);
    const last = new Map<string, string>();
    const next = new Map<string, string>();
    apts.forEach((x: any) => {
      const d = String(x.appointment_date).slice(0, 10);
      if (d <= today) { if (!last.get(x.patient_id) || d > last.get(x.patient_id)!) last.set(x.patient_id, d); }
      else if (!next.get(x.patient_id) || d < next.get(x.patient_id)!) next.set(x.patient_id, d);
    });

    return patients.map((r: any) => ({
      id: r.id,
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      lastVisit: last.get(r.id) || (r.last_visit_at ? String(r.last_visit_at).slice(0, 10) : ''),
      nextAppointment: next.get(r.id),
      status: r.status === 'inactive' ? 'inactive' : 'active',
      clinicId: r.clinic_id,
      fromClinicorp: Boolean(r.clinicorp_id),
      createdAt: r.created_at
    }));
  } catch (e: any) {
    console.error('Erro ao carregar pacientes do Supabase:', e?.message);
    return null;
  }
}

export async function insertPatientInDb(p: { id: string; clinicId: string; name: string; email?: string; phone: string }): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  const { error } = await sb.from('patients').insert([{ id: p.id, clinic_id: p.clinicId, name: p.name, email: p.email || null, phone: p.phone || '' }]);
  if (error) console.error('Erro ao cadastrar paciente no Supabase:', error.message);
  return !error;
}

// ---------------------------------------------------------------------
// Agenda: agendamentos e profissionais
// ---------------------------------------------------------------------

const APT_STATUS_FROM_DB: Record<string, string> = {
  pending: 'pending', confirmed: 'confirmed', attended: 'completed',
  missed: 'missed', cancelled: 'cancelled', rescheduled: 'pending'
};
const APT_STATUS_TO_DB: Record<string, string> = {
  pending: 'pending', confirmed: 'confirmed', in_progress: 'confirmed',
  completed: 'attended', missed: 'missed', cancelled: 'cancelled'
};

const addMinutes = (hhmm: string, minutes: number) => {
  const [h, m] = hhmm.split(':').map(Number);
  const total = ((h * 60 + m + minutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

export function rowToAppointment(r: any) {
  return {
    id: r.id,
    patient: r.patient_name || '',
    phone: r.patient_phone || '',
    date: String(r.appointment_date || '').slice(0, 10),
    time: String(r.start_time || '').slice(0, 5),
    duration: r.duration_minutes || 45,
    procedure: r.procedure_name || 'Consulta',
    status: (APT_STATUS_FROM_DB[r.status] || 'pending') as any,
    clinicId: r.clinic_id,
    clinicName: r.clinic_name || '',
    professional: r.professional_name || '',
    price: Number(r.estimated_value || 0),
    notes: r.notes || '',
    googleSyncStatus: r.google_sync_status || undefined,
    googleEventId: r.google_event_id || undefined,
    source: (r.source === 'google_calendar' ? 'google_calendar' : 'crm') as 'crm' | 'google_calendar',
    kind: (r.kind === 'blocked' ? 'blocked' : 'appointment') as 'appointment' | 'blocked',
    category: r.category || undefined,
    categoryColor: r.category_color || undefined,
    tags: (Array.isArray(r.tags) ? r.tags : []) as { name: string; color?: string | null }[],
    bookedBy: r.booked_by || undefined,
    bookedAt: r.booked_at || undefined,
    clinicorp: r.clinicorp_raw || undefined
  };
}

function appointmentToRow(a: any): Record<string, any> {
  const time = String(a.time || '09:00').slice(0, 5);
  const duration = Number(a.duration) || 45;
  return {
    id: a.id,
    clinic_id: a.clinicId,
    lead_id: isUuid(a.leadId) ? a.leadId : null,
    patient_name: a.patient,
    patient_phone: a.phone || '',
    procedure_name: a.procedure || 'Consulta',
    professional_name: a.professional || null,
    clinic_name: a.clinicName || null,
    appointment_date: a.date,
    start_time: time,
    duration_minutes: duration,
    end_time: addMinutes(time, duration),
    status: APT_STATUS_TO_DB[a.status] || 'pending',
    notes: a.notes || null,
    estimated_value: a.price || 0,
    google_event_id: a.googleEventId || null,
    google_sync_status: a.googleSyncStatus || null,
    source: a.source === 'google_calendar' ? 'google_calendar' : 'crm'
  };
}

/** null = Supabase indisponível/erro (o chamador mantém o cache local). */
export async function fetchAppointmentsFromDb(clinicId?: string) {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Lê em páginas: o Supabase devolve no máximo 1000 linhas por consulta
    const rows = await fetchAllRows((a, b) => {
      let q = sb.from('appointments').select('*').order('appointment_date', { ascending: false }).order('start_time', { ascending: true }).order('id').range(a, b);
      if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
      return q;
    });
    return rows.map(rowToAppointment);
  } catch (e: any) {
    console.error('Erro ao carregar agenda do Supabase:', e?.message);
    return null;
  }
}

export async function saveAppointmentsToDb(apts: any[]): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  const valid = apts.filter(a => isUuid(a.id) && isUuid(a.clinicId));
  if (valid.length === 0) return apts.length === 0;
  const { error } = await sb.from('appointments').upsert(valid.map(appointmentToRow));
  if (error) console.error('Erro ao salvar agendamento no Supabase:', error.message);
  return !error;
}

export interface DbProfessional { id: string; name: string; specialty: string; clinicId: string }

export async function fetchProfessionalsFromDb(clinicId?: string): Promise<DbProfessional[]> {
  const sb = getSupabase();
  if (!sb) return [];
  let q = sb.from('professionals').select('id,name,specialty,clinic_id').eq('is_active', true).order('name');
  if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
  const { data, error } = await q;
  if (error) {
    console.error('Erro ao carregar profissionais do Supabase:', error.message);
    return [];
  }
  return (data || []).map((r: any) => ({ id: r.id, name: r.name, specialty: r.specialty, clinicId: r.clinic_id }));
}

export async function insertProfessionalInDb(p: { clinicId: string; name: string; email?: string; specialty?: string }): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isUuid(p.clinicId)) return false;
  const { error } = await sb.from('professionals').insert([{
    clinic_id: p.clinicId, name: p.name, email: p.email || null, specialty: p.specialty || 'Clínica Geral'
  }]);
  if (error) console.error('Erro ao cadastrar profissional no Supabase:', error.message);
  return !error;
}


/** Grupo de status usado nas análises (aceita os status do banco e textos antigos guardados no navegador). */
export function statusBucket(raw?: string | null): 'attended' | 'confirmed' | 'cancelled' | 'missed' | 'pending' {
  const s = String(raw || '').toLowerCase();
  if (/cancel/.test(s)) return 'cancelled';
  if (/falt|missed|no.?show/.test(s)) return 'missed';
  if (/attended|completed|realiz|conclu|compare|atendid/.test(s)) return 'attended';
  if (/confirm|in_progress|andamento/.test(s)) return 'confirmed';
  return 'pending';
}

/** Pacientes e agendamentos reais (banco/Clinicorp) para Relatórios e Análises. */
export function useClinicDataset(clinicId?: string) {
  const [patients, setPatients] = useState<any[]>([]);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      if (isSupabaseConfigured()) {
        const [pats, apts] = await Promise.all([fetchPatientsFromDb(clinicId), fetchAppointmentsFromDb(clinicId)]);
        if (cancelled) return;
        setPatients(pats || []);
        setAppointments((apts || []).filter((a: any) => a.kind !== 'blocked'));
      } else {
        try { setPatients(JSON.parse(localStorage.getItem('crm_patients_data') || '[]')); } catch { setPatients([]); }
        try { setAppointments(JSON.parse(localStorage.getItem('crm_appointments_data') || '[]')); } catch { setAppointments([]); }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [clinicId]);

  return { patients, appointments, loading };
}

// ---------------------------------------------------------------------
// Agendamentos / métricas
// ---------------------------------------------------------------------

let hasKindCol = true; // false enquanto a migration de etiquetas/horários bloqueados não foi rodada
let hasBookingCols = true; // vira false se a migration das colunas booked_at/booked_by ainda não foi rodada

async function loadAppointments(clinicId?: string): Promise<any[]> {
  const sb = getSupabase();
  if (sb) {
    if (hasBookingCols) {
      const probe = await sb.from('appointments').select('booked_at').limit(1);
      if (probe.error) hasBookingCols = false;
    }
    if (hasKindCol) {
      const probe = await sb.from('appointments').select('kind').limit(1);
      if (probe.error) hasKindCol = false;
    }
    // O Supabase devolve no máximo 1000 linhas por consulta: lê em páginas até acabar
    try {
      return await fetchAllRows((a, b) => {
        let q = sb.from('appointments').select(`id,status,appointment_date,clinic_id,professional_name${hasBookingCols ? ',booked_at,booked_by' : ''}${hasKindCol ? ',kind' : ''}`).order('id').range(a, b);
        if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
        return q;
      });
    } catch (e: any) {
      console.error('Erro ao carregar agendamentos do Supabase:', e?.message);
      return [];
    }
  }
  try {
    const raw = localStorage.getItem('crm_appointments_data');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const APPOINTED = new Set([LeadStatus.APPOINTMENT, LeadStatus.ATTENDED, LeadStatus.MISSED, LeadStatus.SOLD]);
const ATTENDED = new Set([LeadStatus.ATTENDED, LeadStatus.SOLD]);

export interface ChannelConversionMetric {
  channel: string;
  subTitle: string;
  totalLeads: number;
  appointments: number;
  appointmentRate: number;
  attended: number;
  convertedCount: number;
  conversionRate: number;
  revenue: number;
}

const pct = (a: number, b: number) => (b > 0 ? Number(((a / b) * 100).toFixed(1)) : 0);

export async function fetchChannelConversionRatesFromDb(clinicId?: string): Promise<ChannelConversionMetric[]> {
  const leads = await fetchLeadsFromDb(clinicId);
  const map: Record<string, ChannelConversionMetric> = {};
  leads.forEach(l => {
    const ch = l.sourceId || 'Outros';
    const m = (map[ch] ||= {
      channel: ch, subTitle: 'Canal de origem', totalLeads: 0, appointments: 0, appointmentRate: 0,
      attended: 0, convertedCount: 0, conversionRate: 0, revenue: 0
    });
    m.totalLeads++;
    if (APPOINTED.has(l.status)) m.appointments++;
    if (ATTENDED.has(l.status)) m.attended++;
    if (l.status === LeadStatus.SOLD) {
      m.convertedCount++;
      m.revenue += Number(l.estimatedValue || 0);
    }
  });
  return Object.values(map).map(m => ({
    ...m,
    appointmentRate: pct(m.appointments, m.totalLeads),
    conversionRate: pct(m.convertedCount, m.totalLeads)
  }));
}

const CHANNEL_SUB: Record<string, string> = {
  'Meta Ads': 'Instagram / Facebook',
  'Instagram': 'Instagram',
  'Facebook': 'Facebook',
  'Google Ads': 'Rede de Pesquisa & Maps',
  'WhatsApp': 'Captação Direta / Chatbot',
  'Site': 'Formulários do site',
  'Indicação': 'Boca a boca & Parceiros',
  'Manual / CRM': 'Cadastro manual'
};

const dayKey = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** O dia de atendimento termina às 00h30: leads entre 00h00 e 00h30 ainda contam no dia anterior. */
export const DAY_END_MINUTES = 30;

/** Dia de atendimento de um lead (horário local). */
export const businessDay = (iso?: string | null): string => {
  const t = String(iso || '');
  const d = new Date(t);
  if (!t || isNaN(d.getTime()) || /^\d{4}-\d{2}-\d{2}$/.test(t)) return localDay(t);
  d.setMinutes(d.getMinutes() - DAY_END_MINUTES);
  return localDay(d.toISOString());
};

/**
 * Leads NOVOS: o contato escreveu primeiro e não é paciente da clínica. Quem a clínica chamou primeiro e
 * pacientes antigos continuam no funil, mas não entram na contagem de "leads novos".
 */
async function filterNewLeads(leads: Lead[], clinicId?: string): Promise<Lead[]> {
  const sb = getSupabase();
  if (!sb || leads.length === 0) return leads;

  // quem escreveu primeiro
  const firstFrom = new Map<string, string>();
  const ids = leads.map(l => l.id).filter(isUuid);
  for (let i = 0; i < ids.length; i += 80) {
    const { data } = await sb
      .from('lead_interactions')
      .select('lead_id,interaction_type,created_at')
      .in('lead_id', ids.slice(i, i + 80))
      .in('interaction_type', ['mensagem_cliente', 'mensagem_responsavel'])
      .order('created_at', { ascending: true })
      .limit(5000);
    (data || []).forEach((r: any) => { if (!firstFrom.has(r.lead_id)) firstFrom.set(r.lead_id, r.interaction_type); });
  }

  // pacientes da clínica (comparação pelos 8 últimos dígitos)
  const patientKeys = new Set<string>();
  for (let from = 0; ; from += 1000) {
    let q = sb.from('patients').select('phone').range(from, from + 999);
    if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
    const { data } = await q;
    (data || []).forEach((r: any) => { const k = phoneKey(r.phone); if (k) patientKeys.add(k); });
    if (!data || data.length < 1000) break;
  }

  return leads.filter(l => {
    if (firstFrom.get(l.id) !== 'mensagem_cliente') return false;
    const k = phoneKey(l.whatsapp || l.phone);
    if (k && patientKeys.has(k)) return false;
    return true;
  });
}

const ymdLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Limites (YYYY-MM-DD) de cada opção do seletor de período do dashboard.
 * Ids: hoje, ontem, 7d, 30d, 90d, semana, semana_ant, mes, mes_ant, ano, ou custom:AAAA-MM-DD:AAAA-MM-DD.
 * "Hoje" segue o dia de atendimento (vai até 00h30).
 */
export function rangeBounds(range?: string): [string, string] {
  const now = new Date();
  now.setMinutes(now.getMinutes() - DAY_END_MINUTES);
  const at = (offset: number) => { const d = new Date(now); d.setDate(d.getDate() + offset); return ymdLocal(d); };
  const today = at(0);

  if (range?.startsWith('custom:')) {
    const [, from, to] = range.split(':');
    const f = from || to || today, t = to || from || today;
    return f <= t ? [f, t] : [t, f];
  }
  const dow = now.getDay(); // 0 = domingo
  switch (range) {
    case 'hoje': return [today, today];
    case 'ontem': return [at(-1), at(-1)];
    case '7d': return [at(-6), today];
    case '90d': return [at(-89), today];
    case 'semana': return [at(-dow), today];
    case 'semana_ant': return [at(-dow - 7), at(-dow - 1)];
    case 'mes': return [ymdLocal(new Date(now.getFullYear(), now.getMonth(), 1)), today];
    case 'mes_ant': return [ymdLocal(new Date(now.getFullYear(), now.getMonth() - 1, 1)), ymdLocal(new Date(now.getFullYear(), now.getMonth(), 0))];
    case 'ano': return [`${now.getFullYear()}-01-01`, today];
    default: return [at(-29), today];
  }
}

const EMPTY_STATS = {
  leads: 0,
  appointments: 0,
  confirmations: 0,
  followups: 0,
  todayPendingConfirmations: 0,
  todayConfirmedAppointments: 0,
  tomorrowPendingConfirmations: 0,
  tomorrowConfirmedAppointments: 0,
  yesterdayNoShows: 0,
  yesterdayAttendance: 0,
  yesterdayClosings: 0,
  channelsPerformance: [] as any[],
  channelHighlights: [] as any[],
  funnel: { leads: 0, appointed: 0, attended: 0, sold: 0 },
  attendedApts: 0,
  pipelineValue: 0,
  revenue: 0,
  avgTicket: 0
};

export function useSupabaseDashboardStats(clinicId?: string, range?: string) {
  const [stats, setStats] = useState(EMPTY_STATS);
  const [health, setHealth] = useState({
    integrationStatus: isSupabaseConfigured() ? 'Conectado (Supabase)' : 'Modo local (sem Supabase)',
    syncLatencyMs: 0,
    activeWebhooks: 0,
    summaryText: 'Carregando indicadores...',
    recommendation: ''
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const started = performance.now();
        const sb = getSupabase();
        const [allLeads, aptsAllRaw] = await Promise.all([fetchLeadsFromDb(clinicId), loadAppointments(clinicId)]);
        const aptsAll = aptsAllRaw.filter(a => a.kind !== 'blocked'); // horários bloqueados não são atendimentos

        // Período escolhido no topo do dashboard (leads pela data de entrada, consultas pela data da consulta)
        const [rangeFrom, rangeTo] = rangeBounds(range);
        const inRange = (d: string) => {
          const day = localDay(d);
          return !!day && day >= rangeFrom && day <= rangeTo;
        };
        // Leads sem telefone (restos de erros do fluxo) não contam como lead
        const leads = await filterNewLeads(allLeads.filter(l => inRange(businessDay(l.createdAt)) && phoneKey(l.whatsapp || l.phone)), clinicId);
        const apts = aptsAll.filter(a => inRange(a.appointment_date || a.date));

        let followups = 0;
        let activeWebhooks = 0;
        if (sb) {
          let fq = sb.from('follow_ups').select('id', { count: 'exact', head: true }).not('status', 'in', '(done,completed,cancelled)');
          if (clinicId && clinicId !== 'all') fq = fq.eq('clinic_id', clinicId);
          followups = (await fq).count || 0;
          activeWebhooks = (await sb.from('webhooks').select('id', { count: 'exact', head: true }).eq('status', 'active')).count || 0;
        }
        const latency = Math.round(performance.now() - started);

        const today = dayKey(0), tomorrow = dayKey(1), yesterday = dayKey(-1);
        const on = (day: string, statuses: string[]) =>
          aptsAll.filter(a => String(a.appointment_date || a.date || '').slice(0, 10) === day && statuses.includes(String(a.status))).length;

        const soldLeads = leads.filter(l => l.status === LeadStatus.SOLD);
        const sold = soldLeads.length;
        const revenue = soldLeads.reduce((acc, l) => acc + Number(l.estimatedValue || 0), 0);
        const pipelineValue = leads
          .filter(l => l.status !== LeadStatus.SOLD && l.status !== LeadStatus.DISQUALIFIED)
          .reduce((acc, l) => acc + Number(l.estimatedValue || 0), 0);
        const funnel = {
          leads: leads.length,
          appointed: leads.filter(l => APPOINTED.has(l.status)).length,
          attended: leads.filter(l => ATTENDED.has(l.status)).length,
          sold
        };

        const byChannel: Record<string, any> = {};
        const byCampaign: Record<string, any> = {};
        leads.forEach(l => {
          const ch = l.sourceId || 'Outros';
          const c = (byChannel[ch] ||= { name: ch, sub: CHANNEL_SUB[ch] || 'Origem', leads: 0, appointments: 0, attendance: 0, misses: 0, sales: 0 });
          c.leads++;
          if (APPOINTED.has(l.status)) c.appointments++;
          if (ATTENDED.has(l.status)) c.attendance++;
          if (l.status === LeadStatus.MISSED) c.misses++;
          if (l.status === LeadStatus.SOLD) c.sales++;

          const camp = l.utmCampaign || 'Sem campanha';
          const k = `${ch}|${camp}`;
          const h = (byCampaign[k] ||= {
            channel: ch, tag: /meta|insta|face/i.test(ch) ? 'Meta' : /google/i.test(ch) ? 'Google' : 'Direto',
            ad: camp, leads: 0, appointments: 0, attendance: 0
          });
          h.leads++;
          if (APPOINTED.has(l.status)) h.appointments++;
          if (ATTENDED.has(l.status)) h.attendance++;
        });

        const total = leads.length;
        const highlights = Object.values(byCampaign)
          .sort((a: any, b: any) => b.leads - a.leads)
          .slice(0, 4)
          .map((h: any) => ({ ...h, percentage: `${Math.round((h.leads / Math.max(total, 1)) * 100)}%` }));

        const confirmations = apts.filter(a => ['confirmed', 'attended'].includes(String(a.status)) || /confirm|realiz|compare/i.test(String(a.status))).length;

        if (cancelled) return;
        setStats({
          leads: total,
          appointments: hasBookingCols
            ? aptsAll.filter(a => a.booked_at && inRange(a.booked_at) && matchesBookingRule(a)).length
            : apts.length,
          confirmations,
          followups,
          todayPendingConfirmations: on(today, ['pending']),
          todayConfirmedAppointments: on(today, ['confirmed']),
          tomorrowPendingConfirmations: on(tomorrow, ['pending']),
          tomorrowConfirmedAppointments: on(tomorrow, ['confirmed']),
          yesterdayNoShows: on(yesterday, ['missed']),
          yesterdayAttendance: on(yesterday, ['attended']),
          yesterdayClosings: sold,
          channelsPerformance: Object.values(byChannel).sort((a: any, b: any) => b.leads - a.leads),
          channelHighlights: highlights,
          funnel,
          attendedApts: apts.filter(a => ['attended', 'completed'].includes(String(a.status))).length,
          pipelineValue,
          revenue,
          avgTicket: sold > 0 ? revenue / sold : 0
        });
        setHealth({
          integrationStatus: sb ? 'Conectado (Supabase)' : 'Modo local (sem Supabase)',
          syncLatencyMs: latency,
          activeWebhooks,
          summaryText: total > 0
            ? `${total} leads, ${sold} vendas e ${apts.length} agendamentos registrados.`
            : 'Ainda não há leads registrados nesta visão.',
          recommendation: total > 0 && sold === 0
            ? 'Nenhuma venda registrada ainda: priorize o follow-up dos leads agendados.'
            : 'Mantenha as confirmações via WhatsApp com 24h de antecedência.'
        });
      } catch (e) {
        console.error('Erro ao montar indicadores do dashboard:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    window.addEventListener('crm_leads_updated', load);
    return () => {
      cancelled = true;
      window.removeEventListener('crm_leads_updated', load);
    };
  }, [clinicId, range]);

  return { stats, health, loading };
}

// ---------------------------------------------------------------------
// Chat (conversas de WhatsApp registradas pelo agente n8n/WAHA)
// ---------------------------------------------------------------------

export interface ConversationRow {
  id: string;
  leadId: string;
  type: 'mensagem_cliente' | 'mensagem_responsavel' | 'nota' | 'mudanca_etapa';
  message: string;
  createdAt: string;
  /** Arquivo da mensagem (só nas conversas lidas ao vivo do WhatsApp) */
  media?: { type: string; name: string; session: string; chatId: string; messageId: string };
}

/** Todas as mensagens, notas e mudanças de etapa (a RLS limita ao que o usuário pode ver). */
export async function fetchConversationRows(): Promise<ConversationRow[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const rows = await fetchAllRows((a, b) =>
      sb.from('lead_interactions')
        .select('id,lead_id,interaction_type,message,created_at')
        .in('interaction_type', ['mensagem_cliente', 'mensagem_responsavel', 'nota', 'mudanca_etapa'])
        .order('created_at', { ascending: false })
        .order('id')
        .range(a, b)
    );
    return rows.map((r: any) => ({
      id: r.id, leadId: r.lead_id, type: r.interaction_type, message: r.message || '', createdAt: r.created_at
    }));
  } catch (e: any) {
    console.error('Erro ao carregar conversas:', e?.message);
    return null;
  }
}

/** Registra no histórico uma mensagem enviada pela equipe. */
export async function addOutgoingMessage(leadId: string, text: string, userId?: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isUuid(leadId) || !text.trim()) return false;
  const { error } = await sb.from('lead_interactions').insert([{
    lead_id: leadId,
    user_id: isUuid(userId) ? userId : null,
    channel: 'whatsapp',
    message: text.trim(),
    interaction_type: 'mensagem_responsavel'
  }]);
  if (error) console.error('Erro ao registrar mensagem enviada:', error.message);
  return !error;
}

/** Sessões de WhatsApp (WAHA) cadastradas para o agente. */
export async function fetchWhatsappSessions(clinicId?: string): Promise<{ id: string; name: string; session: string; active: boolean; clinicId: string }[]> {
  const sb = getSupabase();
  if (!sb) return [];
  let q = sb.from('waha_tenants').select('id,nome,waha_session,ativo,clinic_id');
  if (clinicId && clinicId !== 'all') q = q.eq('clinic_id', clinicId);
  const { data, error } = await q;
  if (error) return [];
  return (data || []).map((r: any) => ({ id: r.id, name: r.nome, session: r.waha_session, active: !!r.ativo, clinicId: r.clinic_id }));
}

// ---------------------------------------------------------------------
// Alertas operacionais (sino do topo): calculados dos dados reais
// ---------------------------------------------------------------------

export interface OperationalAlert {
  id: string;
  title: string;
  desc: string;
  type: 'alert' | 'info';
  at: string; // ISO
  tab?: string; // aba que resolve o alerta
}

export async function fetchOperationalAlerts(): Promise<OperationalAlert[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const out: OperationalAlert[] = [];
  const now = Date.now();

  // 1) Conversas em que o cliente escreveu por último e ninguém respondeu há mais de 15 min
  const since = new Date(now - 48 * 3600 * 1000).toISOString();
  const { data: msgs } = await sb.from('lead_interactions')
    .select('lead_id,interaction_type,created_at')
    .in('interaction_type', ['mensagem_cliente', 'mensagem_responsavel'])
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1500);
  const lastByLead = new Map<string, { type: string; at: string }>();
  (msgs || []).forEach((m: any) => { if (!lastByLead.has(m.lead_id)) lastByLead.set(m.lead_id, { type: m.interaction_type, at: m.created_at }); });
  const waiting = [...lastByLead.values()].filter(v => v.type === 'mensagem_cliente' && now - new Date(v.at).getTime() > 15 * 60000);
  if (waiting.length > 0) {
    const oldest = waiting.reduce((a, b) => (a.at < b.at ? a : b));
    const hours = Math.floor((now - new Date(oldest.at).getTime()) / 3600000);
    out.push({
      id: 'unanswered',
      title: `${waiting.length} ${waiting.length === 1 ? 'conversa aguardando' : 'conversas aguardando'} resposta`,
      desc: `A mais antiga espera há ${hours >= 1 ? `${hours} h` : 'menos de 1 h'}. Abra o Chat para responder.`,
      type: 'alert', at: oldest.at, tab: 'mensageria'
    });
  }

  // 1b) O agente do WhatsApp parou de gravar mensagens
  const { data: newest } = await sb.from('lead_interactions').select('created_at').in('interaction_type', ['mensagem_cliente', 'mensagem_responsavel']).order('created_at', { ascending: false }).limit(1);
  const newestAt = newest?.[0]?.created_at as string | undefined;
  if (newestAt && now - new Date(newestAt).getTime() > 12 * 3600000) {
    out.push({
      id: 'agent-silent',
      title: 'Agente do WhatsApp sem registrar mensagens',
      desc: `A última mensagem gravada é de ${new Date(newestAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. Confira a sessão do WAHA e o fluxo do n8n.`,
      type: 'alert', at: newestAt, tab: 'mensageria'
    });
  }

  // 2) Sincronização do Clinicorp antiga
  const { data: last } = await sb.from('appointments').select('updated_at').not('clinicorp_id', 'is', null).order('updated_at', { ascending: false }).limit(1);
  const lastSync = last?.[0]?.updated_at as string | undefined;
  if (lastSync && now - new Date(lastSync).getTime() > 48 * 3600000) {
    out.push({
      id: 'clinicorp-stale',
      title: 'Agenda do Clinicorp desatualizada',
      desc: `Última sincronização em ${new Date(lastSync).toLocaleDateString('pt-BR')}. Sincronize em Integrações.`,
      type: 'info', at: lastSync, tab: 'integracoes'
    });
  }
  return out;
}

// ---------------------------------------------------------------------
// Consumo do agente (estimativa pelas mensagens gravadas)
// ---------------------------------------------------------------------

export interface AgentUsageRow { clinicId: string; day: string; messages: number }

export async function fetchAgentUsage(sinceISO: string): Promise<AgentUsageRow[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const [msgs, leads] = await Promise.all([
      fetchAllRows((a, b) => sb.from('lead_interactions').select('lead_id,created_at').in('interaction_type', ['mensagem_cliente', 'mensagem_responsavel']).gte('created_at', sinceISO).order('created_at').order('id').range(a, b)),
      fetchAllRows((a, b) => sb.from('leads').select('id,clinic_id').order('id').range(a, b))
    ]);
    const clinicOf = new Map<string, string>(leads.map((l: any) => [l.id, l.clinic_id]));
    const acc = new Map<string, number>();
    msgs.forEach((m: any) => {
      const c = clinicOf.get(m.lead_id);
      if (!c) return;
      const k = `${c}|${localDay(m.created_at)}`;
      acc.set(k, (acc.get(k) || 0) + 1);
    });
    return [...acc].map(([k, messages]) => { const [clinicId, day] = k.split('|'); return { clinicId, day, messages }; });
  } catch (e: any) {
    console.error('Erro ao calcular consumo do agente:', e?.message);
    return null;
  }
}

export interface AgentBudget { costPerMessageUsd: number; monthlyLimitUsd: number; usdBrl: number }
export const DEFAULT_AGENT_BUDGET: AgentBudget = { costPerMessageUsd: 0.002, monthlyLimitUsd: 8, usdBrl: 5.5 };

export async function fetchAgentBudgets(): Promise<Record<string, AgentBudget>> {
  const sb = getSupabase();
  if (!sb) return {};
  const { data } = await sb.from('clinics').select('id,metadata');
  const out: Record<string, AgentBudget> = {};
  (data || []).forEach((c: any) => { out[c.id] = { ...DEFAULT_AGENT_BUDGET, ...(c.metadata?.agent_budget || {}) }; });
  return out;
}

export async function saveAgentBudget(clinicId: string, budget: AgentBudget): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isUuid(clinicId)) return false;
  const { data } = await sb.from('clinics').select('metadata').eq('id', clinicId).maybeSingle();
  const { error } = await sb.from('clinics').update({ metadata: { ...(data?.metadata || {}), agent_budget: budget } }).eq('id', clinicId);
  if (error) console.error('Erro ao salvar orçamento do agente:', error.message);
  return !error;
}

/** Importação em lote: pula quem já existe na clínica (mesmos 8 últimos dígitos do telefone). */
export async function importLeadsToDb(clinicId: string, leads: Partial<DbLead>[], onProgress?: (done: number) => void): Promise<{ criados: number; jaExistiam: number; falhas: number; erro?: string }> {
  const sb = getSupabase();
  if (!sb || !isUuid(clinicId)) return { criados: 0, jaExistiam: 0, falhas: leads.length, erro: 'Escolha uma clínica conectada ao banco.' };
  let existing: any[];
  try {
    existing = await fetchAllRows((a, b) => sb.from('leads').select('phone,whatsapp').eq('clinic_id', clinicId).order('id').range(a, b));
  } catch (e: any) {
    return { criados: 0, jaExistiam: 0, falhas: leads.length, erro: e?.message };
  }
  const known = new Set(existing.flatMap((l: any) => [phoneKey(l.phone), phoneKey(l.whatsapp)]).filter(Boolean));
  const fresh = leads.filter(l => !known.has(phoneKey(l.phone)));
  const result = { criados: 0, jaExistiam: leads.length - fresh.length, falhas: 0, erro: undefined as string | undefined };
  const rows = fresh.map(l => withoutExtraColumns(leadToRow({ ...l, id: newUuid(), clinicId })));
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error } = await sb.from('leads').insert(chunk);
    if (!error) result.criados += chunk.length;
    else {
      // um registro recusado derruba o lote: grava um por um para salvar os demais
      for (const row of chunk) {
        const { error: one } = await sb.from('leads').insert([row]);
        if (!one) result.criados++;
        else if (one.code === '23505') result.jaExistiam++;
        else { result.falhas++; result.erro = one.message; if (result.criados === 0 && result.falhas >= 5) break; }
      }
      if (result.criados === 0 && result.falhas >= 5) { result.falhas = rows.length - result.jaExistiam; break; }
    }
    onProgress?.(Math.min(i + chunk.length, rows.length));
  }
  window.dispatchEvent(new CustomEvent('crm_leads_updated'));
  return result;
}
