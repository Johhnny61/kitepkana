/*
 * Карта файла:
 * - initAnalytics — привязка конфига
 * - buildUserInfo — данные пользователя из ctx
 * - logEvent — лог действия (консоль + Google Sheets)
 */

import { appendEventRow } from './sheets.js';

/** Конфиг Google Sheets для записи событий. */
let analyticsConfig = null;

/** Привязывает конфиг для записи событий в Google Sheets. */
export function initAnalytics(config) {
  analyticsConfig = config;
}

/** Извлекает Telegram ID, username и имя из контекста. */
export function buildUserInfo(ctx) {
  const from = ctx.from || ctx.callbackQuery?.from || {};
  return {
    telegramId: from.id ?? null,
    username: from.username ? `@${from.username}` : '',
    firstName: from.first_name || '',
    lastName: from.last_name || '',
  };
}

/**
 * Логирует действие пользователя.
 * @param {object} ctx — контекст Telegraf
 * @param {string} action — код события (start, book_view, order_fio, …)
 * @param {object} meta — доп. данные (книга, шаг, ошибка)
 */
export function logEvent(ctx, action, meta = {}) {
  const user = buildUserInfo(ctx);
  const entry = {
    ts: new Date().toISOString(),
    action,
    ...user,
    scene: ctx.scene?.current?.id || ctx.scene?.session?.current || '',
    wizardStep: ctx.wizard?.cursor ?? null,
    ...meta,
  };

  console.log('[EVENT]', JSON.stringify(entry));

  if (!analyticsConfig?.googleSheetId) {
    return;
  }
  if (!analyticsConfig.googleCredentialsJson && !analyticsConfig.googleCredentialsPath) {
    return;
  }

  appendEventRow(analyticsConfig, entry).catch((err) => {
    console.error('[EVENT] sheet write failed:', err.message || err);
  });
}

/** Логирует нажатие inline-кнопки по callback_data. */
export function logCallback(ctx, meta = {}) {
  const data = ctx.callbackQuery?.data || '';
  logEvent(ctx, 'callback', { callbackData: data, ...meta });
}

/** Логирует ошибку бота с контекстом пользователя. */
export function logError(ctx, error, meta = {}) {
  logEvent(ctx, 'error', {
    error: String(error?.message || error),
    ...meta,
  });
}
