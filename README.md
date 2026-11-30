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

## База данных Supabase

Выполняйте файлы целиком в SQL Editor. Для новой базы начните с первого файла.
Если CRM уже работает и объединённое обновление применялось, начните с третьего.
Если восстановление собственников уже применялось, достаточно четвёртого файла.

1. [Базовая схема](supabase-full-schema.sql) создаёт таблицы для новой установки.
2. [Обновление CRM](supabase-crm-upgrade.sql) добавляет права доступа, подборки, задачи,
   аналитику, настройки Storage и переносит карточки собственников. Выполняется одной транзакцией.
3. [Ручной ввод и восстановление данных собственников](supabase-owner-manual-object-details.sql)
   возвращает сведения из прежних карточек. Указанные вручную поля и очищенные значения сохраняются.
4. [Индексы CRM](supabase-crm-performance.sql) ускоряют журнал карточек, уведомления
   и поиск. Их можно установить отдельно после первых необходимых обновлений.

История отдельных миграций и разовых исправлений доступна в Git до коммита
`60b78c1` включительно. Актуальные файлы рассчитаны на применение в описанном порядке.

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
