WITH company AS (
    INSERT INTO crm.companies (name, source)
    VALUES ('Демонстрационная компания', 'demo')
    RETURNING id
), contact AS (
    INSERT INTO crm.contacts (company_id, name, position, source)
    SELECT id, 'Демонстрационный контакт', 'Менеджер по закупкам', 'demo'
    FROM company
    RETURNING id, company_id
)
INSERT INTO crm.deals (company_id, primary_contact_id, title, equipment, stage, closed_at)
SELECT company_id, id, 'Листогиб', 'Листогибочный пресс', 'qualified', NULL
FROM contact
UNION ALL
SELECT company_id, id, 'Фрезерный центр', 'Фрезерный станок', 'won', now()
FROM contact;
