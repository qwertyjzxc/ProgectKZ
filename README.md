# ProgectKZ — CRM агентства недвижимости (Шымкент)

Next.js 16 (App Router) + React 19 + Supabase (Postgres, Auth, Storage) + Tailwind 4.

Разделы: Главная → Клиенты (аренда/продажа, воронка статусов) → Объекты
(Krisha.kz — каталог и подборки клиентам, «Наши объекты», Собственники) → Сделки → Задачи →
Журнал → Аналитика (администратор, руководитель) → Профили (администратор) → Настройки.

«Завершить сделку» в карточке клиента вызывает `POST /api/deals/complete`.
Сделка, статус клиента и запись в журнале сохраняются в одной транзакции.

## Запуск

```bash
npm install
npm run dev      # http://localhost:3000
npm run build
npm test         # vitest
```

## Переменные окружения (`.env.local`, в git не коммитить)

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=   # только сервер, никогда на клиент
YANDEX_API_KEY=              # подсказки адресов
CRON_SECRET=                 # Bearer-секрет для /api/objects/sync, /api/cleanup, /api/ping
KRISHA_IMPORT_ENABLED=false  # серверный импорт, включать при согласовании с Krisha.kz
```

## Обновление действующей базы

В Supabase → SQL Editor запустите целиком `supabase-crm-upgrade.sql` вместе с выкладкой
текущей версии CRM. Файл объединяет шаги 13–18 с необходимыми изменениями базовой схемы.
Он рассчитан на существующую базу проекта и применяет изменения в одной транзакции.
Последний запрос показывает число перенесённых собственников и связей в подборках.

## Миграции БД (Supabase → SQL Editor, по порядку)

1. `supabase-full-schema.sql` — канон схемы
2. `supabase-fix-rls.sql` (legacy) → затем `supabase-rls-hardening.sql` — настоящий RLS
3. `supabase-clients-rpc.sql` — поиск/пагинация клиентов
4. Остальные `supabase-*.sql` — инкрементальные поля (в т.ч. `supabase-deals-category-unify.sql`,
   `supabase-deals-status-sdelka.sql`)
5. `supabase-storage-policies.sql` — бакеты `property-images`, `deal-documents`, `attachments`
6. `supabase-rls-v2.sql` — границы в самой БД: сделки — только админам
   (`is_admin()`), колонки `clients_*.phone` / `profiles.password_enc` / `profiles.pin`
   закрыты для роли authenticated (column-level), RPC `get_clients_*` — только service_role.
   Телефоны клиентов читаются исключительно через API (маскирование `phone-visibility`)
7. `supabase-storage-private-docs.sql` — бакеты `deal-documents` и `attachments`
   приватные; вложения открываются через `/api/files/view` (сессия + подписанный URL
   на 5 минут после шага 17), `property-images` остаётся публичным для `/p/[id]`.
   Запускать ПОСЛЕ деплоя кода с роутом `/api/files/view`
8. `supabase-drop-clients-pokupka.sql` — удаление мёртвой легаси-таблицы
   (перед запуском проверить `select count(*) from clients_pokupka`)
9. `supabase-clients-card-v2.sql` — карточка по ТЗ: площадь от/до (`area_min/area_max`),
   дата заезда, животные, договор с клиентом (`contract_status/date/valid_until/file`),
   связь задач с клиентом (`tasks.client_id/client_table` — «Следующее действие»),
   дата/статус договора в сделках; RPC v4 — фильтр района/ЖК по вхождению
   (мультивыбор хранится строкой через запятую) и фильтр площади по диапазону.
   Код совместим и до запуска (новые колонки отбрасываются с warn)
10. `supabase-clients-grants.sql` — гранты роли authenticated на `clients_*` и
    `profiles`: пересчёт column-level SELECT по текущим колонкам (без
    `phone`/`password_enc`/`pin`) + явный INSERT/UPDATE/DELETE на клиентские
    таблицы. Запускать после rls-v2 и ПОСЛЕ каждой миграции, добавляющей
    колонки в `clients_*`/`profiles` — иначе `select("*")` под authenticated
    падает с «permission denied for table clients_arenda». Включает
    диагностику дрейфа (NOTICE + SELECT до/после)

11. `supabase-search-indexes.sql` — триграммные GIN-индексы под глобальный поиск
    (`/api/search`: ФИО клиента/собственника, телефон, адрес, ЖК, номер договора, ID сделки/объекта).
    Без них поиск работает, но полным проходом по таблицам; с ними — быстро и на больших базах
12. `supabase-krisha-clients.sql` — Krisha и подборки: `objects.removed_at` (дата снятия:
    объект не удаляется, а получает статус «снят»), `objects.district/complex_name/listing_updated`,
    таблица `client_objects` (связь «клиент ↔ объект»: подобран → отправлен → просмотрен;
    закрыта для браузера, доступ только через `/api/client-objects`). Запускать ДО использования
    «Добавить клиенту»; код синхронизации совместим и до запуска (колонки отбрасываются с warn)
13. `supabase-clients-list-filters.sql` — после `supabase-clients-card-v2.sql` и миграций RPC.
    В активном списке скрывает клиентов со статусом «Закрыт без сделки».
    Фильтр комнат учитывает варианты (например, «1, 3») и диапазоны («2–4»).
14. `supabase-complete-client-deal.sql` — применить до выкладки новой формы завершения,
    после `supabase-clients-card-v2.sql`, `supabase-deal-split.sql` и `supabase-krisha-clients.sql`.
    Сохраняет связи сделки, снимок условий и журнал в одной транзакции. Ручной ввод адреса
    создаёт внутренний объект со статусом «Сдано» или «Продано».
15. `supabase-client-object-viewings.sql` — после `supabase-krisha-clients.sql` и
    `supabase-clients-card-v2.sql`, до выкладки новой подборки. Добавляет данные просмотров,
    результаты, комментарии и избранное. Сохранение записи просмотра, привязанная задача
    и запись в журнале проходят в одной транзакции. Статус клиента управляется вручную.
16. `supabase-owners-and-task-context.sql` — после `supabase-clients-card-v2.sql` и
    актуального `supabase-complete-client-deal.sql` (в уже работающей базе повторно запускается
    актуальная версия файла завершения сделки, чтобы она принимала ID из `owners`).
    Применить перед выкладкой единого раздела. Миграция переносит каждую запись по паре
    «старая таблица + старый ID», сохраняет исходные поля целиком и переводит существующие
    ссылки объектов, сделок, задач и журнала на новую карточку. Старые ссылки с `?cat=...&view=...`
    продолжают открывать карточки через эту пару. В работу из старых таблиц после выкладки
    новые записи больше не добавляются. Повторный перенос по тем же ID не создаёт дублей.
17. `supabase-crm-record-access.sql` — после шагов 15–16 и `supabase-properties-district.sql`, до
    выкладки нового кода. Вводит доступ к карточкам, архив и правила чтения вложений.
    Руководитель видит записи команды. Брокер видит свои карточки, назначенные ему задачи и карточки,
    разрешённые администратором в «Профилях». Старые назначения сопоставляются только по однозначному
    имени активного профиля. Остальные записи доступны администратору и руководителю. Администратор
    может выдать к ним доступ вручную. Повторно применять `supabase-clients-grants.sql` только при добавлении клиентских колонок.
18. `supabase-crm-insights.sql` — после шага 17, до выкладки аналитики. Добавляет расходы по сделкам
    и историю изменения цен с момента установки. Если миграция завершения сделки уже применялась,
    повторите актуальный `supabase-complete-client-deal.sql`, чтобы сохранять расходы при закрытии.
    Прибыль считается по завершённым сделкам с указанными расходами, включая явно указанный ноль.

## Правила для кода

- Категории сделок — канон `arenda | pokupka` (`normalizeDealCategory` в `lib/deal-types.ts`);
  `prodaja` — legacy-алиас только на входе. Клиенты — `arenda | prodaja` (таблицы).
- Подтверждения удалений — только `ConfirmDialog`, не `window.confirm`.
- GET-ручки не пишут в БД.
- Пароли — в Supabase Auth + обратимая копия `profiles.password_enc` (AES, `APP_PASSWORD_KEY`) для просмотра админом в «Управлении профилями».
- API-доступ: `requireUser` / `requireAdmin` / `requireCronOrAdmin` из `lib/route-auth.ts`.
- Файлы `app/**/route.ts` экспортируют только HTTP-методы (иначе падает `next build`): общие типы и константы — в `lib/`.
- Сроки задач без часового пояса — это Алматы (UTC+5): парсить только через `lib/almaty.ts`, не `Date.parse`.
- Значения фильтров Krisha (`condition`, `buildingType`, `seller`, slug-и новых типов) живут в `lib/krisha-filters.ts`;
  при смене разметки Krisha правится только он и парсер в `lib/krisha.ts`.

## Крон (vercel.json)

- Чистку уведомлений старше 30 дней можно запустить по `POST /api/cleanup` от администратора
  или с заголовком `Authorization: Bearer <CRON_SECRET>`. Расписание Vercel отправляет GET,
  поэтому автоматический вызов убран.
- `/api/objects/sync` (Krisha, до 300 сек) не включён в расписание `vercel.json`.
- Каталог показывает выдачу Krisha.kz с резервом из сохранённых объявлений. Подборки хранят ссылки на объявления.
  Для работы с объявлениями
  компании в CRM есть переход в [кабинет Krisha.kz](https://krisha.kz/my/).
- При согласованном импорте включите `KRISHA_IMPORT_ENABLED=true`. Запуск — `POST /api/objects/sync`
  от администратора или с заголовком `Authorization: Bearer <CRON_SECRET>`.
  `GET /api/objects/sync` возвращает состояние импорта. Условия площадки описаны в
  [пользовательском соглашении Krisha.kz](https://krisha.kz/content/special/agreement).
