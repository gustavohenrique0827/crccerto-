import { describe, it, expect } from 'vitest';
import { usefulTags } from '../src/lib/tags';

describe('tags úteis', () => {
  it('mantém interesse e esconde o ruído da conversa (caso real da ficha)', () => {
    const doAgente = ['implantes', 'protocolo', 'perda_dentaria', 'agendado', 'confirmacao_presenca', 'consulta', 'presenca', 'lembrete',
      'centro_empresarial_norte', 'agendamento', '15_30', 'confirmado', 'confirmação', 'localização', 'centro_empresarial', 'confirmada',
      'horário', 'chuva', 'presenca_confirmada', 'localizacao', 'atraso_possivel', 'transporte', 'itacoaralto', 'transporte_moto',
      'remarcacao', 'confirmacao', 'atendimento', 'clima', 'doutor_ricardo'];
    expect(usefulTags(doAgente)).toEqual(['implantes', 'protocolo', 'perda_dentaria']);
  });
  it('mantém tags digitadas por pessoas', () => {
    expect(usefulTags(['VIP', 'Alta Intenção', 'Implante Dentário', 'importado'])).toHaveLength(4);
  });
});
