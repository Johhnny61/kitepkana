/*
 * Карта файла:
 * - deleteMessageSafe — безопасное удаление сообщения
 * - isBotCommand — проверка, что сообщение — команда (/start и т.п.)
 * - cleanupChat — удаляет последнее сообщение пользователя и бота
 * - trackBotMessage — сохраняет id сообщения бота в сессии
 * - replyClean — cleanup + reply
 * - replyWithPhotoClean — cleanup + replyWithPhoto
 */

/** Удаляет сообщение в текущем чате, игнорируя ошибки. */
async function deleteMessageSafe(ctx, messageId) {
  if (!messageId || !ctx.chat?.id) {
    return;
  }
  try {
    await ctx.telegram.deleteMessage(ctx.chat.id, messageId);
  } catch {
    // сообщение уже удалено или слишком старое
  }
}

/** Проверяет, что сообщение пользователя — команда бота (/start и т.п.). */
function isBotCommand(message) {
  const text = message?.text || '';
  return Boolean(message?.entities?.some((e) => e.type === 'bot_command')) ||
    /^\/\w+/.test(text);
}

/**
 * Удаляет последнее сообщение пользователя и предыдущее сообщение бота,
 * чтобы в чате не копился мусор. Команды (/start) не удаляем.
 */
export async function cleanupChat(ctx) {
  if (!ctx.session) {
    ctx.session = {};
  }

  if (ctx.message?.message_id && !isBotCommand(ctx.message)) {
    await deleteMessageSafe(ctx, ctx.message.message_id);
  }

  if (ctx.session.lastBotMessageId) {
    await deleteMessageSafe(ctx, ctx.session.lastBotMessageId);
    ctx.session.lastBotMessageId = undefined;
  } else if (ctx.callbackQuery?.message?.message_id) {
    await deleteMessageSafe(ctx, ctx.callbackQuery.message.message_id);
  }
}

/** Запоминает id последнего сообщения бота в сессии. */
export function trackBotMessage(ctx, message) {
  if (!ctx.session) {
    ctx.session = {};
  }
  ctx.session.lastBotMessageId = message?.message_id;
}

/** Удаляет старые сообщения и отправляет новый текстовый ответ бота. */
export async function replyClean(ctx, text, extra) {
  await cleanupChat(ctx);
  const message = await ctx.reply(text, extra);
  trackBotMessage(ctx, message);
  return message;
}

/** Удаляет старые сообщения и отправляет новое фото от бота. */
export async function replyWithPhotoClean(ctx, photo, extra) {
  await cleanupChat(ctx);
  const message = await ctx.replyWithPhoto(photo, extra);
  trackBotMessage(ctx, message);
  return message;
}
