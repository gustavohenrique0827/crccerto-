/**
 * O agente de WhatsApp cria tags a cada conversa e só acumula ("chuva", "15_30", "confirmado"...).
 * Aqui ficam só as que dizem algo sobre o interesse do paciente. Nada é apagado do banco.
 */
const PREFIXES = [
  'implant', 'protocolo', 'protese', 'dentadura', 'ortodont', 'invisalign', 'aparelho', 'alinhador', 'clareamento',
  'lente', 'faceta', 'canal', 'endodont', 'harmonizacao', 'botox', 'preenchimento', 'limpeza', 'profilaxia',
  'extracao', 'siso', 'restauracao', 'carie', 'gengiv', 'periodont', 'coroa', 'bruxismo', 'enxerto', 'dentari',
  'estetic', 'sorriso', 'odontopediatr', 'urgen', 'emergencia', 'indicacao', 'convenio', 'orcamento'
];
const EXACT = ['dor', 'dente', 'dentes', 'importado'];

const plain = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function isUsefulTag(tag: string): boolean {
  // Digitada por uma pessoa (com maiúscula ou espaço): o agente grava tudo minúsculo e com "_"
  if (tag !== tag.toLowerCase() || /\s/.test(tag.trim())) return true;
  return plain(tag).split(/[_-]+/).some(w => EXACT.includes(w) || PREFIXES.some(p => w.startsWith(p)));
}

export const usefulTags = (tags?: string[] | null) => (tags || []).filter(isUsefulTag);
