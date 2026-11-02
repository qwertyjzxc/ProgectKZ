# ProgectKZ — CRM агентства недвижимости (Шымкент)

Next.js 16 (App Router) + React 19 + Supabase (Postgres, Auth, Storage) + Tailwind 4.

Разделы: Главная → Клиенты (аренда/продажа, воронка статусов) → Объекты
(Krisha.kz — каталог и подборки клиентам, «Наши объекты», Собственники) → Сделки (admin) → Задачи →
Журнал → Аналитика/Профили (admin) → Настройки (справочники районов и ЖК).

Ключевой флоу: клиент → «Завершить сделку» → `PUT /api/clients/*` +
`POST /api/deals` + запись в `client_activity` + уведомления.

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
```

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
   на 1 час), `property-images` остаётся публичным для `/p/[id]`.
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
    «Отправить клиенту»; код синхронизации совместим и до запуска (колонки отбрасываются с warn)

## Правила для кода

- Категории сделок — канон `arenda | pokupka` (`normalizeDealCategory` в `lib/deal-types.ts`);
  `prodaja` — legacy-алиас только на входе. Клиенты — `arenda | prodaja` (таблицы).
- Подтверждения удалений — только `ConfirmDialog`, не `window.confirm`.
- GET-ручки не пишут в БД (чистка — в `GET /api/cleanup` по крону).
- Пароли — в Supabase Auth + обратимая копия `profiles.password_enc` (AES, `APP_PASSWORD_KEY`) для просмотра админом в «Управлении профилями».
- API-доступ: `requireUser` / `requireAdmin` / `requireCronOrAdmin` из `lib/route-auth.ts`.
- Файлы `app/**/route.ts` экспортируют только HTTP-методы (иначе падает `next build`): общие типы и константы — в `lib/`.
- Сроки задач без часового пояса — это Алматы (UTC+5): парсить только через `lib/almaty.ts`, не `Date.parse`.
- Значения фильтров Krisha (`condition`, `buildingType`, `seller`, slug-и новых типов) живут в `lib/krisha-filters.ts`;
  при смене разметки Krisha правится только он и парсер в `lib/krisha.ts`.

## Крон (vercel.json)

- `0 0 * * *` → `/api/objects/sync` (Krisha, до 300 сек)
- `30 1 * * *` → `/api/cleanup` (завершённые задачи, старые уведомления)
