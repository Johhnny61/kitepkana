/*
 * Карта файла:
 * - rememberPhone — сохранить телефон в сессии
 * - formatUserPrefix — префикс «Пользователь id | @nick | телефон»
 * - logUser — человекочитаемый лог действия в консоль
 * - logError — лог ошибки бота
 */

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
 * Пишет в консоль действие пользователя.
 * Пример: Пользователь 123 | @nick | +996... - запустил бота /start
 */
export function logUser(ctx, message) {
  console.log(`${formatUserPrefix(ctx)} - ${message}`);
}

/** Логирует ошибку бота с контекстом пользователя. */
export function logError(ctx, error, meta = {}) {
  const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  logUser(ctx, `ошибка: ${error?.message || error}${extra}`);
}
