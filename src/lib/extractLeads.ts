/** PDF e foto: o servidor lê o arquivo e a resposta passa pelas mesmas regras da planilha. */
import { ParsedImport, toImportRows } from './importLeads';
import { getSupabase } from './supabase';

const MAX_BYTES = 3 * 1024 * 1024; // a Vercel aceita até 4,5 MB por pedido, e o base64 aumenta o arquivo
const COLUMNS: [string, string][] = [['nome', 'Nome'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['origem', 'Origem'], ['etapa', 'Etapa'], ['procedimento', 'Procedimento'], ['observacao', 'Observação'], ['valor', 'Valor']];

export const isPdfOrPhoto = (file: File) => /\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name) || /^(application\/pdf|image\/)/.test(file.type);

export const itemsToImport = (items: Record<string, unknown>[]): ParsedImport =>
  toImportRows([COLUMNS.map(c => c[1]), ...items.map(it => COLUMNS.map(c => String(it?.[c[0]] ?? '')))]);

/** Fotos de celular são grandes: reduz para JPEG antes de enviar. Se o navegador não abrir o formato, envia o original. */
async function shrink(file: File): Promise<Blob> {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>(ok => canvas.toBlob(ok, 'image/jpeg', 0.85));
    return out || file;
  } catch {
    return file;
  }
}

const toBase64 = (blob: Blob) => new Promise<string>((ok, no) => {
  const reader = new FileReader();
  reader.onload = () => ok(String(reader.result).split(',')[1] || '');
  reader.onerror = () => no(new Error('Não consegui abrir o arquivo.'));
  reader.readAsDataURL(blob);
});

export async function readLeadsFromPdfOrPhoto(file: File): Promise<ParsedImport> {
  const pdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const blob = pdf ? file : await shrink(file);
  if (blob.size > MAX_BYTES) throw new Error('Arquivo maior que 3 MB. Divida o PDF em partes ou envie uma foto menor.');
  const ext = file.name.split('.').pop()?.toLowerCase();
  const mimeType = pdf ? 'application/pdf' : blob.type || (ext === 'heif' ? 'image/heif' : 'image/heic');
  const sb = getSupabase();
  const { data } = (await sb?.auth.getSession()) || { data: { session: null } };
  const token = data.session?.access_token;
  if (!token) throw new Error('Entre no sistema para importar.');
  const res = await fetch('/api/leads/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ mimeType, data: await toBase64(blob) })
  });
  const j = await res.json().catch(() => null);
  if (!j?.ok) throw new Error(j?.message || `O servidor respondeu ${res.status}.`);
  return itemsToImport(j.items);
}
