import React, { useState } from 'react';
import { Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ParsedImport, readLeadFile } from '../../lib/importLeads';
import { isPdfOrPhoto, readLeadsFromPdfOrPhoto } from '../../lib/extractLeads';
import { importLeadsToDb, isUuid } from '../../lib/supabase';
import { stageLabel } from '../../lib/funnelConfig';
import { exportToCSV } from '../../lib/exportUtils';
import { Button } from '../ui/Button';

const MODEL = [{ nome: 'Maria Silva', telefone: '(63) 99999-0000', email: '', origem: 'WhatsApp', etapa: 'Novo lead', procedimento: 'Implante', observacao: '' }];

/** Sobe leads (planilha .xlsx/.csv, PDF ou foto) para a clínica escolhida. */
export default function ImportLeadsModal({ initialClinicId, onClose }: { initialClinicId: string; onClose: () => void }) {
  const { clinics, addToast } = useApp();
  const [clinicId, setClinicId] = useState(isUuid(initialClinicId) ? initialClinicId : '');
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [summary, setSummary] = useState('');
  const [reading, setReading] = useState(false);
  const [byAi, setByAi] = useState(false); // lido de PDF/foto: mostra todas as linhas para conferência

  const pick = async (file?: File) => {
    if (!file || reading || busy) return;
    const ai = isPdfOrPhoto(file);
    setFileName(file.name); setParsed(null); setError(''); setSummary(''); setByAi(ai); setReading(true);
    try { setParsed(ai ? await readLeadsFromPdfOrPhoto(file) : await readLeadFile(file)); }
    catch (e: any) { setError(e?.message || 'Não consegui ler o arquivo.'); }
    finally { setReading(false); }
  };

  const run = async () => {
    if (!parsed || !clinicId) return;
    setBusy(true); setDone(0);
    const r = await importLeadsToDb(clinicId, parsed.rows.map(x => ({
      name: x.name, phone: x.phone, whatsapp: x.phone, email: x.email, status: x.status,
      sourceId: x.origin || 'Manual / CRM', procedureType: x.procedure, notes: x.notes, tags: x.tags,
      responsibleName: x.responsible, estimatedValue: x.value, priority: 'medium' as const
    })), setDone);
    setBusy(false);
    setParsed(null);
    const text = `${r.criados} lead(s) importado(s), ${r.jaExistiam} já existiam${r.falhas ? `, ${r.falhas} não foram gravados${r.erro ? ` (${r.erro})` : ''}` : ''}.`;
    setSummary(text);
    addToast(text, r.falhas ? 'error' : 'success');
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-label="Importar leads" onClick={e => e.stopPropagation()} className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white">Importar leads</h2>
          <button onClick={onClose} disabled={busy} aria-label="Fechar" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"><X size={18} /></button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">Envie uma planilha Excel (.xlsx), um CSV, um PDF ou uma foto da lista. Na planilha, a primeira linha precisa ter os títulos. Só <strong>Telefone</strong> é obrigatório; também entram Nome, E-mail, Origem, Etapa, Procedimento, Observação, Tags, Responsável e Valor. Quem já está no CRM não é duplicado.</p>
        <button onClick={() => exportToCSV(MODEL, 'modelo-importacao-leads')} className="flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"><Download size={13} />Baixar planilha modelo</button>

        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase text-slate-400">Clínica</span>
          <select value={clinicId} onChange={e => setClinicId(e.target.value)} disabled={busy} className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm dark:text-white">
            <option value="">Escolha a clínica</option>
            {clinics.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>

        <label className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
          <FileSpreadsheet size={28} className="text-slate-400" />
          <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{fileName || 'Clique ou arraste o arquivo aqui'}</span>
          {reading && <span className="flex items-center gap-1.5 text-[11px] font-bold text-blue-600"><Loader2 size={13} className="animate-spin" />Lendo o arquivo…</span>}
          <input type="file" accept=".xlsx,.csv,.txt,.pdf,image/*" disabled={busy || reading} className="hidden" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>

        {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
        {summary && <p className="text-xs font-semibold text-emerald-600">{summary}</p>}
        {parsed && (
          <div className="space-y-2">
            <p className="text-xs text-slate-600 dark:text-slate-300"><strong>{parsed.rows.length}</strong> de {parsed.total} linha(s) prontas para importar. {parsed.semTelefone > 0 && `${parsed.semTelefone} sem telefone válido. `}{parsed.repetidos > 0 && `${parsed.repetidos} repetidas no arquivo.`}</p>
            {byAi && <p className="text-xs font-semibold text-amber-600">Leitura automática: confira nomes e telefones com o original antes de importar.</p>}
            <div className="overflow-auto max-h-56 rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-[11px] text-left text-slate-700 dark:text-slate-200">
                <thead><tr className="text-slate-400"><th className="px-2 py-1.5">Nome</th><th className="px-2 py-1.5">Telefone</th><th className="px-2 py-1.5">Etapa</th></tr></thead>
                <tbody>{(byAi ? parsed.rows : parsed.rows.slice(0, 5)).map(r => <tr key={r.phone} className="border-t border-slate-100 dark:border-slate-800"><td className="px-2 py-1.5">{r.name || '—'}</td><td className="px-2 py-1.5">{r.phone}</td><td className="px-2 py-1.5">{stageLabel(r.status)}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>Fechar</Button>
          <Button variant="primary" size="sm" onClick={run} disabled={busy || !clinicId || !parsed?.rows.length}>
            {busy ? <><Loader2 size={14} className="animate-spin" />Importando {done}…</> : <><Upload size={14} />Importar {parsed?.rows.length || ''}</>}
          </Button>
        </div>
      </div>
    </div>
  );
}
