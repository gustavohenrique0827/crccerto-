import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SaleDetails, PAYMENT_METHODS, money, brl, itemsTotal, paymentsTotal, closedTotal } from '@/src/lib/sale';
import { PROCEDURES } from '@/src/lib/procedures';

interface Props {
  sale: SaleDetails;
  onChange: (sale: SaleDetails) => void;
  onSave: () => void;
  saving: boolean;
  dirty: boolean;
}

const field = 'bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-blue-500 dark:text-white';
const title = 'text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center justify-between';
const addButton = 'flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 dark:bg-blue-900/30 text-blue-600 rounded-lg hover:bg-blue-100 text-[11px] font-bold normal-case tracking-normal cursor-pointer';
const removeButton = 'p-2 text-slate-300 hover:text-rose-500 cursor-pointer';

export default function SalePanel({ sale, onChange, onSave, saving, dirty }: Props) {
  const setItem = (i: number, patch: Partial<SaleDetails['items'][number]>) =>
    onChange({ ...sale, items: sale.items.map((it, n) => (n === i ? { ...it, ...patch } : it)) });
  const setPayment = (i: number, patch: Partial<SaleDetails['payments'][number]>) =>
    onChange({ ...sale, payments: sale.payments.map((p, n) => (n === i ? { ...p, ...patch } : p)) });

  const total = closedTotal(sale);
  const rest = total - paymentsTotal(sale);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h3 className={title}>
          Procedimentos e valores
          <button type="button" onClick={() => onChange({ ...sale, items: [...sale.items, { name: '', value: '' }] })} className={addButton}>
            <Plus size={13} /> Procedimento
          </button>
        </h3>
        <datalist id="sale-procedures">
          {PROCEDURES.map(p => <option key={p.name} value={p.name} />)}
        </datalist>
        {sale.items.length === 0 && <p className="text-[11px] text-slate-400">Nenhum procedimento adicionado.</p>}
        {sale.items.map((item, i) => (
          <div key={i} className="flex gap-2 items-center">
            <input list="sale-procedures" value={item.name} onChange={e => setItem(i, { name: e.target.value })} placeholder="Procedimento" aria-label="Procedimento" className={`${field} flex-1 min-w-0`} />
            <input inputMode="decimal" value={item.value} onChange={e => setItem(i, { value: e.target.value })} placeholder="Valor (R$)" aria-label="Valor do procedimento" className={`${field} w-28`} />
            <button type="button" onClick={() => onChange({ ...sale, items: sale.items.filter((_, n) => n !== i) })} title="Remover procedimento" className={removeButton}><Trash2 size={14} /></button>
          </div>
        ))}
        {sale.items.length > 0 && <p className="text-[11px] text-slate-500 text-right">Soma dos procedimentos: <strong>{brl(itemsTotal(sale))}</strong></p>}
      </div>

      <label className="block space-y-1">
        <span className={title}>Valor fechado (R$)</span>
        <input inputMode="decimal" value={sale.closedValue} onChange={e => onChange({ ...sale, closedValue: e.target.value })} placeholder={itemsTotal(sale) ? `${brl(itemsTotal(sale))} (soma dos procedimentos)` : 'Ex.: 3.500,00'} className={`${field} w-full font-bold`} />
      </label>

      <div className="space-y-2">
        <h3 className={title}>
          Forma de pagamento{sale.payments.length > 1 ? ' (misto)' : ''}
          <button type="button" onClick={() => onChange({ ...sale, payments: [...sale.payments, { method: 'Pix', amount: rest > 0 ? rest.toFixed(2).replace('.', ',') : '', installments: '1' }] })} className={addButton}>
            <Plus size={13} /> Pagamento
          </button>
        </h3>
        {sale.payments.length === 0 && <p className="text-[11px] text-slate-400">Adicione uma forma. Para pagamento misto, adicione duas ou mais.</p>}
        {sale.payments.map((p, i) => (
          <div key={i} className="flex gap-2 items-center">
            <select value={p.method} onChange={e => setPayment(i, { method: e.target.value })} aria-label="Forma de pagamento" className={`${field} flex-1 min-w-0`}>
              {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <input inputMode="decimal" value={p.amount} onChange={e => setPayment(i, { amount: e.target.value })} placeholder="Valor (R$)" aria-label="Valor do pagamento" className={`${field} w-28`} />
            <input type="number" min={1} max={60} value={p.installments} onChange={e => setPayment(i, { installments: e.target.value })} aria-label="Número de parcelas" title="Número de parcelas" className={`${field} w-16`} />
            <span className="text-[10px] text-slate-400">x</span>
            <button type="button" onClick={() => onChange({ ...sale, payments: sale.payments.filter((_, n) => n !== i) })} title="Remover pagamento" className={removeButton}><Trash2 size={14} /></button>
          </div>
        ))}
        {sale.payments.length > 0 && Math.abs(rest) >= 0.01 && (
          <p className="text-[11px] text-amber-600 text-right">{rest > 0 ? `Faltam ${brl(rest)} para fechar o valor.` : `Pagamentos passam ${brl(money(-rest))} do valor fechado.`}</p>
        )}
      </div>

      <textarea rows={2} value={sale.notes} onChange={e => onChange({ ...sale, notes: e.target.value })} placeholder="Observações (ex.: 1º boleto dia 10)" className={`${field} w-full resize-none`} />

      <button type="button" onClick={onSave} disabled={saving || !dirty} className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer">
        {saving ? 'Salvando...' : `Salvar venda${total ? ` (${brl(total)})` : ''}`}
      </button>
    </div>
  );
}
