import { describe, expect, it } from 'vitest';
import { cleanPhone, parseCsv, parseXlsx, toImportRows } from '../src/lib/importLeads';
import { canMove, labelRule } from '../api/whatsapp/live';
import { itemsToImport } from '../src/lib/extractLeads';

describe('etiquetas do WhatsApp', () => {
  it('reconhece os nomes usados pelas clínicas', () => {
    expect(labelRule('Paciente da clínica')).toBe('paciente');
    expect(labelRule('Consulta Agendada')).toBe('agendamento');
    expect(labelRule('Avaliação agendada')).toBe('agendamento');
    expect(labelRule('Venda Feita ✅')).toBe('vendido');
    expect(labelRule('Orçamento em Aberto')).toBe('compareceu');
    expect(labelRule('Não veio')).toBe('faltou');
    ['Lead', 'Favoritos', 'Grupos', 'Não lidas', 'Tráfego Power', 'New order'].forEach(n => expect(labelRule(n)).toBeNull());
  });
  it('só avança o lead no funil', () => {
    expect(canMove('interagiu', 'agendamento')).toBe(true);
    expect(canMove('agendamento', 'compareceu')).toBe(true);
    expect(canMove('compareceu', 'vendido')).toBe(true);
    expect(canMove('compareceu', 'agendamento')).toBe(false);
    expect(canMove('vendido', 'paciente')).toBe(false);
  });
});

describe('importação de leads', () => {
  it('limpa telefones', () => {
    expect(cleanPhone('(63) 99965-3869')).toBe('5563999653869');
    expect(cleanPhone('6.3999653869E10')).toBe('5563999653869');
    expect(cleanPhone('123')).toBe('');
  });
  it('lê CSV com ponto e vírgula, ignora repetidos e sem telefone', () => {
    const r = toImportRows(parseCsv('﻿Nome;Telefone;Etapa;Valor\n"Ana; Souza";63 99965-3869;Agendado;1.500,50\nBia;(63) 9965-3869;;\nSem;;;\n'));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Ana; Souza', status: 'agendamento', value: 1500.5 });
    expect([r.repetidos, r.semTelefone]).toEqual([1, 1]);
  });
  it('lê um .xlsx', async () => {
    const { execFileSync } = await import('node:child_process');
    const py = `import zipfile,io,sys
b=io.BytesIO()
z=zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED)
z.writestr('xl/sharedStrings.xml','<sst><si><t>Nome</t></si><si><t>Telefone</t></si><si><r><t>João </t></r><r><t>&amp; Cia</t></r></si></sst>')
z.writestr('xl/worksheets/sheet1.xml','<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"/><c r="C1" t="s"><v>1</v></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>2</v></c><c r="C3"><v>63999653869</v></c></row></sheetData></worksheet>')
z.close()
sys.stdout.buffer.write(b.getvalue())`;
    const bytes = execFileSync('python3', ['-I', '-c', py]);
    const table = await parseXlsx(new Uint8Array(bytes).buffer);
    expect(toImportRows(table).rows[0]).toMatchObject({ name: 'João & Cia', phone: '5563999653869' });
  });
});

describe('importação de PDF e foto', () => {
  it('aplica as mesmas regras da planilha ao que foi lido', () => {
    const r = itemsToImport([{ nome: 'Ana', telefone: '(63) 99965-3869', etapa: 'Consulta agendada' }, { nome: 'Ilegível', telefone: '' }]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Ana', phone: '5563999653869', status: 'agendamento' });
    expect(r.semTelefone).toBe(1);
  });
});
