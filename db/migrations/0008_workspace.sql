BEGIN;
CREATE TABLE crm.workspace_settings (
 key text PRIMARY KEY,
 value jsonb NOT NULL,
 version bigint NOT NULL DEFAULT 1
);
INSERT INTO crm.workspace_settings(key,value) VALUES
('pipeline','{"new":"Новый контакт","qualified":"Потребность уточнена","proposal_draft":"КП готовится","proposal_sent":"КП отправлено","negotiation":"Согласование","won":"Выиграна","lost":"Закрыта с отказом"}'),
('store','{"title":"Оборудование, которое работает на ваш результат.","description":"Подбираем станки под вашу задачу. Поставка, запуск и сервис.","products":{}}');
COMMIT;
