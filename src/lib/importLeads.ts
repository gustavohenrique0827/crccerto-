/** Lê uma planilha de leads (.xlsx ou .csv) no navegador, sem biblioteca externa. */
import { LeadStatus } from '../types';

export interface ImportRow {
  name: string; phone: string; email: string; origin: string; status: LeadStatus;
  procedure: string; notes: string; tags: string[]; responsible: string; value: number;
}
export interface ParsedImport { rows: ImportRow[]; total: number; semTelefone: number; repetidos: number; columns: string[] }

const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const ALIASES: Record<keyof Omit<ImportRow, never>, string[]> = {
  name: ['nome', 'nomecompleto', 'nomedolead', 'nomedopaciente', 'paciente', 'lead', 'cliente', 'name', 'contato'],
  phone: ['telefone', 'whatsapp', 'celular', 'fone', 'numero', 'telefonecelular', 'numerodetelefone', 'phone', 'tel'],
  email: ['email'],
  origin: ['origem', 'fonte', 'canal', 'sourceid'],
  status: ['etapa', 'status', 'fase', 'etapadofunil'],
  procedure: ['procedimento', 'interesse', 'servico', 'tratamento', 'proceduretype'],
  notes: ['observacao', 'observacoes', 'obs', 'notas', 'anotacoes', 'notes'],
  tags: ['tags', 'etiquetas', 'etiqueta', 'tag'],
  responsible: ['responsavel', 'atendente', 'responsiblename'],
  value: ['valor', 'valorestimado', 'estimatedvalue']
};

const STATUS_WORDS: [RegExp, LeadStatus][] = [
  [/paciente/, LeadStatus.PATIENT],
  [/desqualific|perdid/, LeadStatus.DISQUALIFIED],
  [/faltou|naoveio/, LeadStatus.MISSED],
  [/comprou|vendid|vendafeita/, LeadStatus.SOLD],
  [/compareceu|orcamento|avaliacaofeita/, LeadStatus.ATTENDED],
  [/agendad|agendamento|agendou/, LeadStatus.APPOINTMENT],
  [/interagiu/, LeadStatus.INTERACTED],
  [/follow|2contato|3contato/, LeadStatus.SECOND_CONTACT],
  [/1contato|primeirocontato|contatado/, LeadStatus.FIRST_CONTACT]
];

/** Telefone só com dígitos, com o 55 do Brasil quando vier só com DDD. Vazio se for curto ou longo demais. */
export function cleanPhone(v: unknown): string {
  let s = String(v ?? '').trim();
  if (/^\d+([.,]\d+)?e\+?\d+$/i.test(s)) s = String(Number(s.replace(',', '.'))); // Excel: 6.39E+10
  let d = s.replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d.length >= 8 && d.length <= 15 ? d : '';
}

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const first = clean.split(/\r?\n/, 1)[0] || '';
  const delim = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"') { if (clean[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const unxml = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const textOf = (xml: string) => unxml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));

/** Abre o .xlsx (um zip) e devolve os arquivos pedidos como texto. */
async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean): Promise<Record<string, string>> {
  const view = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Este arquivo não é um Excel .xlsx válido.');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const skip = view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    if (wanted(name)) {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, size);
      if (method === 0) out[name] = new TextDecoder().decode(data);
      else out[name] = await new Response(new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46 + nameLen + skip;
  }
  return out;
}

/** Primeira aba da planilha. */
export async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buf, n => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1]));
  const sheetName = Object.keys(files).filter(n => n.includes('worksheets')).sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')))[0];
  if (!sheetName) throw new Error('A planilha está vazia.');
  const rows: string[][] = [];
  for (const r of files[sheetName].matchAll(/<row(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    let next = 0;
    for (const c of r[1].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] || '', inner = c[2] || '';
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '';
      row[col] = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? textOf(inner) : unxml(v);
      next = col + 1;
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows;
}

/** Transforma as linhas da planilha em leads: reconhece o cabeçalho, ignora sem telefone e repetidos. */
export function toImportRows(table: string[][]): ParsedImport {
  const filled = table.filter(r => r.some(c => String(c).trim()));
  const headerAt = filled.slice(0, 10).findIndex(r => r.some(c => ALIASES.phone.includes(norm(c))));
  if (headerAt < 0) throw new Error('Não achei a coluna de telefone. A primeira linha precisa ter os títulos, por exemplo: Nome; Telefone.');
  const header = filled[headerAt].map(norm);
  const at = {} as Record<keyof ImportRow, number>;
  (Object.keys(ALIASES) as (keyof ImportRow)[]).forEach(k => {
    at[k] = ALIASES[k].map(a => header.indexOf(a)).find(i => i >= 0) ?? -1;
  });
  // planilha com "Telefone" e "WhatsApp": usa a outra quando a primeira estiver vazia
  const phoneCols = ALIASES.phone.map(a => header.indexOf(a)).filter(i => i >= 0);
  const seen = new Set<string>();
  const out: ImportRow[] = [];
  let semTelefone = 0, repetidos = 0;
  const data = filled.slice(headerAt + 1);
  for (const r of data) {
    const get = (k: keyof ImportRow) => (at[k] >= 0 ? String(r[at[k]] ?? '').trim() : '');
    const phone = phoneCols.map(i => cleanPhone(r[i])).find(Boolean) || '';
    if (!phone) { semTelefone++; continue; }
    const key = phone.slice(-8);
    if (seen.has(key)) { repetidos++; continue; }
    seen.add(key);
    const st = norm(get('status'));
    const raw = get('value').replace(/[^\d,.-]/g, '');
    const value = Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw) || 0;
    out.push({
      name: get('name'), phone, email: get('email'), origin: get('origin'),
      status: STATUS_WORDS.find(([re]) => re.test(st))?.[1] || LeadStatus.NEW,
      procedure: get('procedure'), notes: get('notes'),
      tags: get('tags').split(/[,|]/).map(t => t.trim()).filter(Boolean),
      responsible: get('responsible'), value
    });
  }
  return { rows: out, total: data.length, semTelefone, repetidos, columns: filled[headerAt].filter(Boolean) };
}

export async function readLeadFile(file: File): Promise<ParsedImport> {
  if (/\.xls$/i.test(file.name)) throw new Error('Formato .xls antigo. No Excel, use "Salvar como" e escolha .xlsx ou CSV.');
  const buf = await file.arrayBuffer();
  if (/\.xlsx$/i.test(file.name)) return toImportRows(await parseXlsx(buf));
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { text = new TextDecoder('windows-1252').decode(buf); } // CSV do Excel no Windows
  return toImportRows(parseCsv(text));
}
