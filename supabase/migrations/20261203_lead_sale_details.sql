-- Venda concluída: procedimentos, valores e formas de pagamento do lead.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS sale_details JSONB;
NOTIFY pgrst, 'reload schema';
