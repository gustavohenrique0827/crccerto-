/** Venda do lead: procedimentos com valores e formas de pagamento (uma ou várias = misto). */
export interface SaleItem { name: string; value: string }
export interface SalePayment { method: string; amount: string; installments: string }
export interface SaleDetails { items: SaleItem[]; payments: SalePayment[]; closedValue: string; notes: string }

export const PAYMENT_METHODS = ['Pix', 'Boleto', 'Entrada', 'Cartão de crédito', 'Cartão de débito', 'Dinheiro'];

export const emptySale = (): SaleDetails => ({ items: [], payments: [], closedValue: '', notes: '' });

/** Aceita "1.500,50", "1500,50", "1500.50" e "1.500". */
export const money = (v: string | number | undefined | null): number => {
  let s = String(v ?? '').replace(/[^\d.,-]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return Number(s) || 0;
};

export const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const itemsTotal = (s: SaleDetails) => s.items.reduce((sum, i) => sum + money(i.value), 0);
export const paymentsTotal = (s: SaleDetails) => s.payments.reduce((sum, p) => sum + money(p.amount), 0);
/** Valor fechado digitado; em branco, vale a soma dos procedimentos. */
export const closedTotal = (s: SaleDetails) => (s.closedValue.trim() ? money(s.closedValue) : itemsTotal(s));

export function saleSummary(s: SaleDetails): string {
  const lines = [`Venda registrada: ${brl(closedTotal(s))}`];
  s.items.filter(i => i.name.trim()).forEach(i => lines.push(`• ${i.name.trim()}: ${brl(money(i.value))}`));
  if (s.payments.length) {
    lines.push(`Pagamento${s.payments.length > 1 ? ' (misto)' : ''}: ` + s.payments
      .map(p => `${p.method} ${brl(money(p.amount))}${Number(p.installments) > 1 ? ` em ${p.installments}x` : ''}`)
      .join(' + '));
  }
  if (s.notes.trim()) lines.push(s.notes.trim());
  return lines.join('\n');
}
