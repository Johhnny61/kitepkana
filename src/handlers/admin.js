/*
 * Карта файла:
 * - buildUserLink — ссылка на аккаунт покупателя
 * - escapeMarkdownLinkText — экранирование текста ссылки в Markdown
 * - formatConfirmMessage — текст подтверждения с гиперссылкой на книгу
 * - formatOrderText — текст заявки для админ-группы
 * - buildAdminKeyboard — кнопки модерации
 * - registerAdminHandlers — кнопки Подтвердить / Отклонить
 */

import { Markup } from 'telegraf';
import { getOrder, deleteOrder } from '../orders.js';
import { appendOrderRow } from '../sheets.js';
import { logEvent, logCallback } from '../analytics.js';

/** Возвращает URL для кнопки «Написать пользователю». */
export function buildUserLink(user) {
  if (user?.username) {
    return `https://t.me/${user.username}`;
  }
  return `tg://user?id=${user.id}`;
}

/** Экранирует спецсимволы Telegram Markdown в тексте ссылки. */
function escapeMarkdownLinkText(text) {
  return String(text).replace(/([_*`\[])/g, '\\$1');
}

/** Собирает сообщение покупателю: название книги — markdown-гиперссылка. */
export function formatConfirmMessage(order) {
  const title = escapeMarkdownLinkText(order.bookTitle);
  const link = order.bookLink;
  if (link) {
    return `Ваша оплата за книгу «[${title}](${link})» подтверждена. Спасибо!`;
  }
  return `Ваша оплата за книгу «${order.bookTitle}» подтверждена. Спасибо!`;
}

/** Формирует текст заявки для модерации в группе. */
export function formatOrderText(order, statusLine = '') {
  const nick = order.username ? `@${order.username}` : '—';
  const base =
    `Новая оплата\n\n` +
    `Книга: ${order.bookTitle}\n` +
    `Сумма: ${order.amount} сом\n\n` +
    `ФИО: ${order.fullName}\n` +
    `Телефон: ${order.phone}\n` +
    `Почта: ${order.email}\n` +
    `Место работы: ${order.job}\n` +
    `Telegram ID: ${order.telegramId}\n` +
    `Nickname: ${nick}`;

  return statusLine ? `${base}\n\n${statusLine}` : base;
}

/** Собирает inline-кнопки модерации заказа. */
export function buildAdminKeyboard(orderId, user) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('Подтвердить', `adm:ok:${orderId}`),
      Markup.button.callback('Отклонить', `adm:no:${orderId}`),
    ],
    [Markup.button.url('Написать пользователю', buildUserLink(user))],
  ]);
}

/** Регистрирует обработчики подтверждения и отклонения оплаты. */
export function registerAdminHandlers(bot, config) {
  bot.action(/^adm:ok:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    const order = await getOrder(orderId);
    await ctx.answerCbQuery();

    logCallback(ctx, {
      action: 'admin_confirm',
      orderId,
      buyerTelegramId: order?.telegramId,
      bookTitle: order?.bookTitle,
    });

    if (!order) {
      logEvent(ctx, 'admin_confirm_not_found', { orderId });
      await ctx.reply('Заявка уже обработана или не найдена.');
      return;
    }

    try {
      await appendOrderRow(config, {
        fullName: order.fullName,
        phone: order.phone,
        email: order.email,
        job: order.job,
        telegramId: order.telegramId,
        nickname: order.username ? `@${order.username}` : '',
        amount: order.amount,
      });
    } catch (err) {
      console.error('Google Sheets error:', err);
      logEvent(ctx, 'admin_confirm_sheets_error', { orderId, error: String(err.message || err) });
      await ctx.reply('Ошибка записи в Google Sheets. Попробуйте ещё раз.');
      return;
    }

    logEvent(ctx, 'admin_confirmed', {
      orderId,
      buyerTelegramId: order.telegramId,
      bookTitle: order.bookTitle,
      amount: order.amount,
    });

    const paidText = formatOrderText(order, 'Оплачено');
    try {
      if (order.adminHasMedia) {
        await ctx.editMessageCaption(paidText, { reply_markup: { inline_keyboard: [] } });
      } else {
        await ctx.editMessageText(paidText, { reply_markup: { inline_keyboard: [] } });
      }
    } catch (err) {
      console.error('editMessage error:', err);
      await ctx.reply(paidText);
    }

    try {
      await ctx.telegram.sendMessage(order.telegramId, formatConfirmMessage(order), {
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      });
    } catch (err) {
      console.error('notify buyer error:', err);
    }

    await deleteOrder(orderId);
  });

  bot.action(/^adm:no:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    const order = await getOrder(orderId);
    await ctx.answerCbQuery();

    logCallback(ctx, {
      action: 'admin_reject',
      orderId,
      buyerTelegramId: order?.telegramId,
      bookTitle: order?.bookTitle,
    });

    if (!order) {
      logEvent(ctx, 'admin_reject_not_found', { orderId });
      await ctx.reply('Заявка уже обработана или не найдена.');
      return;
    }

    logEvent(ctx, 'admin_rejected', {
      orderId,
      buyerTelegramId: order.telegramId,
      bookTitle: order.bookTitle,
    });

    const rejectedText = formatOrderText(order, 'Отклонено');
    try {
      if (order.adminHasMedia) {
        await ctx.editMessageCaption(rejectedText, {
          reply_markup: { inline_keyboard: [] },
        });
      } else {
        await ctx.editMessageText(rejectedText, {
          reply_markup: { inline_keyboard: [] },
        });
      }
    } catch (err) {
      console.error('editMessage error:', err);
      await ctx.reply(rejectedText);
    }

    try {
      await ctx.telegram.sendMessage(
        order.telegramId,
        `Оплата за книгу «${order.bookTitle}» отклонена. Свяжитесь с поддержкой или отправьте корректный чек через /start.`,
      );
    } catch (err) {
      console.error('notify buyer error:', err);
    }

    await deleteOrder(orderId);
  });
}
