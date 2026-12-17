BEGIN;

ALTER TABLE crm.calls DROP CONSTRAINT calls_outcome_check;
ALTER TABLE crm.calls ADD CONSTRAINT calls_outcome_check
    CHECK (outcome IN ('agreed', 'no_date', 'unanswered', 'declined', 'note', 'scheduled'));
ALTER TABLE crm.calls ADD COLUMN due_on date;

CREATE INDEX calls_contact_recent_idx ON crm.calls (contact_id, created_at DESC);
CREATE INDEX callbacks_deal_due_idx ON crm.callbacks (deal_id, due_on) WHERE status = 'open';
CREATE INDEX deals_primary_contact_idx ON crm.deals (primary_contact_id);

-- Некоторые локальные базы созданы с SQL_ASCII и сортировкой C.
-- В них lower() меняет только латиницу, а русские буквы хранятся как байты UTF-8.
CREATE FUNCTION crm.search_text(value text) RETURNS text
LANGUAGE plpgsql STRICT STABLE AS $$
DECLARE
    result text := lower(value);
    letters text[] := ARRAY['А','Б','В','Г','Д','Е','Ё','Ж','З','И','Й','К','Л','М','Н','О','П','Р','С','Т','У','Ф','Х','Ц','Ч','Ш','Щ','Ъ','Ы','Ь','Э','Ю','Я'];
    small_letters text[] := ARRAY['а','б','в','г','д','е','ё','ж','з','и','й','к','л','м','н','о','п','р','с','т','у','ф','х','ц','ч','ш','щ','ъ','ы','ь','э','ю','я'];
BEGIN
    IF current_setting('server_encoding') = 'SQL_ASCII' THEN
        FOR i IN 1..array_length(letters, 1) LOOP
            result := replace(result, letters[i], small_letters[i]);
        END LOOP;
        RETURN result;
    END IF;
    RETURN translate(result, array_to_string(letters,''), array_to_string(small_letters,''));
END;
$$;

COMMIT;
