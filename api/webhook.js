/*
 * Карта файла:
 * - handler — Vercel serverless webhook для Telegram updates
 */

import { getBot, getBotConfig } from '../src/instance.js';

/** Обрабатывает webhook Telegram на Vercel. */
export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.status(200).json({ ok: true, service: 'book-bot' });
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
    res.status(200).json({ ok: true });
  }
}
