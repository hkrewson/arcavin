-- Preserve replay of P1-03 table/schema responses after adding dataset metadata.
UPDATE metadata.command_receipts
SET result=jsonb_set(result,'{dataset_id}',result->'workspace_id')
WHERE result ? 'fields' AND result ? 'workspace_id' AND NOT result ? 'dataset_id';
