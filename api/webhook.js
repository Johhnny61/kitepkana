/*
 * Карта файла:
 * - handler — Vercel serverless webhook для Telegram updates
 * - buildHealth — диагностика env / books / bot.getMe
 */

import { getBot, getBotConfig } from '../src/instance.js';
import { loadBooks } from '../src/books.js';

/** Собирает диагностику для GET /api/webhook. */
async function buildHealth() {
  const env = {
    BOT_TOKEN: Boolean(process.env.BOT_TOKEN),
    ADMIN_GROUP_ID: Boolean(process.env.ADMIN_GROUP_ID),
    GOOGLE_SHEET_ID: Boolean(process.env.GOOGLE_SHEET_ID),
    GOOGLE_CREDENTIALS_JSON: Boolean(process.env.GOOGLE_CREDENTIALS_JSON),
    GOOGLE_CREDENTIALS_PATH: Boolean(process.env.GOOGLE_CREDENTIALS_PATH),
    WEBHOOK_SECRET: Boolean(process.env.WEBHOOK_SECRET),
  };

  let books = { ok: false };
  try {
    const list = loadBooks();
    books = { ok: true, count: list.length };
  } catch (err) {
    books = { ok: false, error: String(err.message || err) };
  }

  let botInfo = { ok: false };
  try {
    if (!process.env.BOT_TOKEN) {
      throw new Error('BOT_TOKEN не задан на Vercel');
    }
    const bot = getBot();
    const me = await bot.telegram.getMe();
    botInfo = { ok: true, username: me.username, id: me.id };
  } catch (err) {
    botInfo = { ok: false, error: String(err.message || err) };
  }

  return {
    ok: env.BOT_TOKEN && books.ok && botInfo.ok,
    service: 'book-bot',
    env,
    books,
    bot: botInfo,
    hint: !env.GOOGLE_CREDENTIALS_JSON
      ? 'На Vercel добавьте GOOGLE_CREDENTIALS_JSON (весь JSON одной строкой). GOOGLE_CREDENTIALS_PATH на Vercel не работает.'
      : undefined,
  };
}

/** Обрабатывает webhook Telegram на Vercel. */
export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const health = await buildHealth();
      res.status(health.ok ? 200 : 500).json(health);
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err.message || err) });
    }
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const config = getBotConfig();
    if (config.webhookSecret) {
      const header = req.headers['x-telegram-bot-api-secret-token'];
      if (header !== config.webhookSecret) {
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
      }
    }

    const bot = getBot();
    const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    await bot.handleUpdate(update);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Webhook error:', err);
    // Telegram ждёт 200, иначе будет ретраить; ошибку пишем в лог Vercel
    res.status(200).json({ ok: false, error: String(err.message || err) });
  }
}
