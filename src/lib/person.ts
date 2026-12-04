/** Utilidades de cadastro de pessoa: idade, máscara de CEP e busca de endereço. */
export function ageFrom(birthDate?: string | null, today = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birthDate || ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < mo || (today.getMonth() + 1 === mo && today.getDate() < d)) age--;
  return age >= 0 && age < 130 ? age : null;
}

export const ageLabel = (birthDate?: string | null) => {
  const a = ageFrom(birthDate);
  return a === null ? '' : `${a} ${a === 1 ? 'ano' : 'anos'}`;
};

export const formatCep = (val: string) => {
  const d = val.replace(/\D/g, '').slice(0, 8);
  return d.length <= 5 ? d : `${d.slice(0, 5)}-${d.slice(5)}`;
};

/** "Rua, Bairro, Cidade - UF" pelo ViaCEP; null se o CEP estiver incompleto ou não existir. */
export async function lookupCep(cep: string): Promise<{ address: string; city: string; state: string } | null> {
  const raw = cep.replace(/\D/g, '');
  if (raw.length !== 8) return null;
  try {
    const data = await (await fetch(`https://viacep.com.br/ws/${raw}/json/`)).json();
    if (data.erro) return null;
    const city = data.localidade || '';
    const state = data.uf || '';
    const address = [data.logradouro, data.bairro, [city, state].filter(Boolean).join(' - ')].filter(Boolean).join(', ');
    return { address, city, state };
  } catch {
    return null;
  }
}
