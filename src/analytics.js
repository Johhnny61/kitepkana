/*
 * Карта файла:
 * - initAnalytics — привязка группы и ветки для логов
 * - rememberPhone — сохранить телефон в сессии
 * - formatUserPrefix — префикс «Пользователь id | @nick | телефон»
 * - logUser — лог в консоль + Telegram-ветку
 * - logError — лог ошибки бота
 */

/** Куда слать логи: группа и номер ветки форума. */
let logsConfig = null;

/** Привязывает ADMIN_GROUP_ID и ветку логов. */
export function initAnalytics(config) {
  logsConfig = {
    adminGroupId: config.adminGroupId,
    logsThreadId: config.logsThreadId || 19,
  };
}

/** Сохраняет телефон пользователя в сессии для последующих логов. */
export function rememberPhone(ctx, phone) {
  if (!phone) {
    return;
  }
  if (!ctx.session) {
    ctx.session = {};
  }
  const normalized = String(phone).startsWith('+') ? String(phone) : `+${phone}`;
  ctx.session.userPhone = normalized;
}

/** Собирает префикс: Пользователь ID | @nickname | +телефон */
function formatUserPrefix(ctx) {
  const from = ctx.from || ctx.callbackQuery?.from || {};
  const id = from.id ?? '?';
  const nick = from.username ? `@${from.username}` : '—';
  const phone =
    ctx.session?.userPhone ||
    (ctx.message?.contact?.phone_number
      ? (String(ctx.message.contact.phone_number).startsWith('+')
          ? ctx.message.contact.phone_number
          : `+${ctx.message.contact.phone_number}`)
      : '—');
  return `Пользователь ${id} | ${nick} | ${phone}`;
}

/**
 * Пишет действие пользователя в консоль и в Telegram-ветку логов.
 * Пример: Пользователь 123 | @nick | +996... - запустил бота /start
 */
export function logUser(ctx, message) {
  const text = `${formatUserPrefix(ctx)} - ${message}`;
  console.log(text);

  if (!logsConfig?.adminGroupId || !ctx?.telegram) {
    return;
  }

  const opts = logsConfig.logsThreadId
    ? { message_thread_id: logsConfig.logsThreadId }
    : {};

  ctx.telegram.sendMessage(logsConfig.adminGroupId, text, opts).catch((err) => {
    console.error('[LOG] telegram send failed:', err.message || err);
  });
}

/** Логирует ошибку бота с контекстом пользователя. */
export function logError(ctx, error, meta = {}) {
  const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  logUser(ctx, `ошибка: ${error?.message || error}${extra}`);
}
