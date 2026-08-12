# Telegram-бот продажи книг на кыргызком

Бот на Node.js (Telegraf): каталог из `book_list.txt`, анкета, оплата через Mbank, модерация чеков в группе и запись в Google Sheets.

Работает локально (polling) и на **Vercel** (webhook).

## Локальный запуск

1. `npm install`
2. Скопируйте `.env.example` → `.env` и заполните переменные
3. Положите `kitepkana_credentials.json` (или путь из `GOOGLE_CREDENTIALS_PATH`)
4. Заполните `book_list.txt`
5. `npm start` (скрипт `scripts/local-bot.js`)

Локальный режим сам снимает webhook с Telegram, чтобы polling получал апдейты.

На Vercel в корне проекта **не должно быть** `index.js` — иначе Vercel отдаёт его как страницу вместо webhook.

## Деплой на Vercel

### 1. Переменные окружения в Vercel

Project → Settings → Environment Variables:

| Переменная | Описание |
|---|---|
| `BOT_TOKEN` | токен BotFather |
| `ADMIN_GROUP_ID` | ID группы модерации |
| `ADMIN_THREAD_ID` | ветка форума для заявок (по умолчанию `2`) |
| `LOGS_THREAD_ID` | ветка форума для логов действий (по умолчанию `19`) |
| `GOOGLE_SHEET_ID` | ID Google-таблицы |
| `GOOGLE_CREDENTIALS_JSON` | **весь** JSON service account одной строкой |
| `WEBHOOK_SECRET` | (опционально) секрет webhook |

Как получить `GOOGLE_CREDENTIALS_JSON`:

```bash
node -e "console.log(JSON.stringify(require('./kitepkana_credentials.json')))"
```

Скопируйте вывод в переменную на Vercel (без переносов строк).

Таблица должна быть расшарена на `client_email` из credentials с правом **Редактор**.

### 2. Деплой

```bash
npx vercel login
npx vercel --prod
```

Или подключите GitHub-репозиторий в [vercel.com](https://vercel.com).

Webhook endpoint: `https://<ваш-проект>.vercel.app/api/webhook`

### 3. Привязать webhook Telegram

В `.env` (локально) укажите:

```env
WEBHOOK_URL=https://<ваш-проект>.vercel.app/api/webhook
WEBHOOK_SECRET=тот_же_что_на_Vercel
```

Затем:

```bash
npm run set-webhook
```

Проверка:

```bash
curl https://<ваш-проект>.vercel.app/api/webhook
# {"ok":true,"service":"book-bot"}
```

### Важно про serverless

- Заявки на подтверждение хранятся на листе **`pending`** в той же Google-таблице (создаётся автоматически) — кнопки в группе работают после cold start.
- Сессии анкеты в памяти инстанса: заполняйте анкету без долгих пауз (обычно ок на warm instance).

## Формат `book_list.txt`

```text
Название-Описание-Цена-https://ссылка-на-книгу
```

После подтверждения оплаты название книги в сообщении покупателю — markdown-гиперссылка.

## Поток

1. `/start` — каталог (по 5 книг)
2. Карточка книги → анкета → QR Mbank → чек
3. Админ-группа (ветка `ADMIN_THREAD_ID`): Подтвердить / Отклонить / Написать пользователю
4. Подтверждение → строка в Sheets со столбца B + ссылка на книгу покупателю

## Логи действий

Действия пользователей пишутся в консоль и дублируются в Telegram-группу (`ADMIN_GROUP_ID`) в ветку `LOGS_THREAD_ID` (по умолчанию `19`). В Google Sheets события не пишутся.

Формат:

```
Пользователь 1234567812 | @nickname | +48123123123 - запустил бота /start
Пользователь 1234567812 | @nickname | +48123123123 - выбрал книгу: Мүмкүнчүлүктөрдү кеңейтүү
Пользователь 1234567812 | @nickname | +48123123123 - нажал купить: …
Пользователь 1234567812 | @nickname | +48123123123 - ввел фио: Иванов Иван Иванович
```

Пока номер не известен, вместо телефона показывается `—`.

## Столбцы Google Sheets (с B)

| B | C | D | E | F | G | H | I |
|---|---|---|---|---|---|---|---|
| ФИО | Телефон | Почта | Место работы | Telegram ID | Nickname | Book | Сумма |
