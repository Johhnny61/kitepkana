/*
 * Карта файла:
 * - loadConfig — чтение переменных окружения
 * - createBot — сборка Telegraf-бота со сценами и хендлерами
 */

import { Telegraf, Scenes, session } from 'telegraf';
import { registerCatalogHandlers, sendCatalog } from './handlers/catalog.js';
import { registerAdminHandlers } from './handlers/admin.js';
import { createOrderScene } from './scenes/order.js';
import { getBookByIndex, loadBooks } from './books.js';
import { cleanupChat, replyClean } from './chat.js';
import { initOrders } from './orders.js';
import { initAnalytics, logEvent, logCallback, logError } from './analytics.js';

/** Читает и проверяет обязательные переменные окружения. */
export function loadConfig(env = process.env) {
  const required = ['BOT_TOKEN', 'ADMIN_GROUP_ID', 'GOOGLE_SHEET_ID'];
  for (const key of required) {
    if (!env[key]) {
      throw new Error(`Не задана переменная окружения ${key}`);
    }
  }

  const hasJson = Boolean(env.GOOGLE_CREDENTIALS_JSON);
  const hasPath = Boolean(env.GOOGLE_CREDENTIALS_PATH);
  if (!hasJson && !hasPath) {
    console.warn(
      'GOOGLE_CREDENTIALS_JSON не задан: каталог будет работать, запись в Sheets — нет',
    );
  }

  return {
    botToken: env.BOT_TOKEN,
    adminGroupId: env.ADMIN_GROUP_ID,
    adminThreadId: Number(env.ADMIN_THREAD_ID || 2),
    googleSheetId: env.GOOGLE_SHEET_ID,
    googleCredentialsPath: env.GOOGLE_CREDENTIALS_PATH || '',
    googleCredentialsJson: env.GOOGLE_CREDENTIALS_JSON || '',
    webhookSecret: env.WEBHOOK_SECRET || '',
  };
}

/** Создаёт и настраивает экземпляр Telegram-бота. */
export function createBot(config) {
  initOrders(config);
  initAnalytics(config);

  const bot = new Telegraf(config.botToken);
  const orderScene = createOrderScene(config);
  const stage = new Scenes.Stage([orderScene]);

  // Лог всех входящих апдейтов (кнопки, команды, текст)
  bot.use(async (ctx, next) => {
    if (ctx.callbackQuery?.data) {
      logCallback(ctx);
    } else if (ctx.message?.text?.startsWith('/')) {
      logEvent(ctx, 'command', { text: ctx.message.text });
    } else if (ctx.message?.contact) {
      logEvent(ctx, 'message_contact');
    } else if (ctx.message?.photo) {
      logEvent(ctx, 'message_photo');
    } else if (ctx.message?.document) {
      logEvent(ctx, 'message_document', { mime: ctx.message.document.mime_type });
    } else if (ctx.message?.text) {
      logEvent(ctx, 'message_text');
    }
    return next();
  });

  stage.start(async (ctx) => {
    logEvent(ctx, 'start');
    if (ctx.scene?.current) {
      try {
        await ctx.scene.leave();
      } catch {
        // ignore
      }
    }
    await sendCatalog(ctx, 0);
  });

  bot.use(session());
  bot.use(stage.middleware());

  registerCatalogHandlers(bot);
  registerAdminHandlers(bot, config);

  bot.action(/^buy:(\d+)$/, async (ctx) => {
    const index = Number(ctx.match[1]);
    const book = getBookByIndex(loadBooks(), index);
    await ctx.answerCbQuery();

    if (!book) {
      logEvent(ctx, 'buy_not_found', { bookIndex: index });
      await replyClean(ctx, 'Книга не найдена. Откройте каталог: /start');
      return;
    }

    logCallback(ctx, {
      action: 'buy_click',
      bookIndex: index,
      bookTitle: book.title,
      price: book.price,
    });

    await cleanupChat(ctx);
    await ctx.scene.enter('order', { bookIndex: index });
  });

  bot.catch((err, ctx) => {
    console.error('Bot error for', ctx.updateType, err);
    logError(ctx, err, { updateType: ctx.updateType });
  });

  return bot;
}
