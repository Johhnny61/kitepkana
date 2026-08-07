/*
 * Карта файла:
 * - getBot — singleton Telegraf-бота для serverless (Vercel)
 */

import { createBot, loadConfig } from './bot.js';

let botInstance = null;
let botConfig = null;

/** Возвращает (и при необходимости создаёт) один экземпляр бота. */
export function getBot() {
  if (!botInstance) {
    botConfig = loadConfig();
    botInstance = createBot(botConfig);
  }
  return botInstance;
}

/** Возвращает загруженный конфиг бота. */
export function getBotConfig() {
  if (!botConfig) {
    getBot();
  }
  return botConfig;
}
