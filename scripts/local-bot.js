/*
 * Карта файла:
 * - main — локальный запуск бота через long polling
 */

import 'dotenv/config';
import { createBot, loadConfig } from '../src/bot.js';

/** Точка входа для локальной разработки (polling). */
async function main() {
  const config = loadConfig();
  const bot = createBot(config);

  // Убираем webhook, если бот был на Vercel — иначе polling не получит апдейты
  await bot.telegram.deleteWebhook({ drop_pending_updates: true });
  await bot.launch({ dropPendingUpdates: true });
  console.log('Book bot started (local polling)');

  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start bot:', err);
  process.exit(1);
});
