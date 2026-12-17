BEGIN;
ALTER TABLE crm.deals DROP CONSTRAINT deals_stage_check;
ALTER TABLE crm.deals ADD CONSTRAINT deals_stage_check CHECK (stage ~ '^[a-z][a-z0-9_]{0,39}$');
UPDATE crm.workspace_settings
SET value = (SELECT jsonb_agg(jsonb_build_object('key', item.key, 'label', item.value) ORDER BY
                 CASE item.key WHEN 'new' THEN 1 WHEN 'qualified' THEN 2 WHEN 'proposal_draft' THEN 3
                   WHEN 'proposal_sent' THEN 4 WHEN 'negotiation' THEN 5 WHEN 'won' THEN 6 WHEN 'lost' THEN 7 ELSE 5 END,
                 item.key)
             FROM jsonb_each_text(value) AS item)
WHERE key = 'pipeline' AND jsonb_typeof(value) = 'object';
COMMIT;
