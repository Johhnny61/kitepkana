/*
 * Карта файла:
 * - buildUserLink — ссылка на аккаунт покупателя
 * - formatConfirmMessage — текст подтверждения оплаты
 * - formatOrderText — текст заявки для админ-группы
 * - buildAdminKeyboard — кнопки модерации
 * - registerAdminHandlers — кнопки Подтвердить / Отклонить
 */

import { Markup } from 'telegraf';
import { getOrder, deleteOrder } from '../orders.js';
import { appendOrderRow } from '../sheets.js';
import { logUser } from '../analytics.js';

/** Возвращает URL для кнопки «Написать пользователю». */
export function buildUserLink(user) {
  if (user?.username) {
    return `https://t.me/${user.username}`;
  }
  return `tg://user?id=${user.id}`;
}

/** Собирает сообщение покупателю о подтверждении оплаты. */
export function formatConfirmMessage(order) {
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
export function buildAdminKeyboard(orderId, user, includeContactButton = true) {
  const rows = [
    [
      Markup.button.callback('Подтвердить', `adm:ok:${orderId}`),
      Markup.button.callback('Отклонить', `adm:no:${orderId}`),
    ],
  ];
  if (includeContactButton) {
    rows.push([Markup.button.url('Написать пользователю', buildUserLink(user))]);
  }
  return Markup.inlineKeyboard(rows);
}

/** Регистрирует обработчики подтверждения и отклонения оплаты. */
export function registerAdminHandlers(bot, config) {
  bot.action(/^adm:ok:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    const order = await getOrder(orderId);
    await ctx.answerCbQuery();

    if (!order) {
      logUser(ctx, `подтвердил оплату, но заявка не найдена: ${orderId}`);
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
        bookTitle: order.bookTitle,
        amount: order.amount,
      });
    } catch (err) {
      console.error('Google Sheets error:', err);
      logUser(ctx, `ошибка записи в Sheets при подтверждении ${orderId}: ${err.message || err}`);
      await ctx.reply('Ошибка записи в Google Sheets. Попробуйте ещё раз.');
      return;
    }

    logUser(
      ctx,
      `подтвердил оплату ${orderId}: ${order.bookTitle} (${order.amount} сом), покупатель ${order.telegramId}`,
    );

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
      const extra = order.bookLink
        ? Markup.inlineKeyboard([
            [Markup.button.url(order.bookTitle, order.bookLink)],
          ])
        : {};
      await ctx.telegram.sendMessage(
        order.telegramId,
        formatConfirmMessage(order),
        extra,
      );
    } catch (err) {
      console.error('notify buyer error:', err);
    }

    await deleteOrder(orderId);
  });

  bot.action(/^adm:no:(.+)$/, async (ctx) => {
    const orderId = ctx.match[1];
    const order = await getOrder(orderId);
    await ctx.answerCbQuery();

    if (!order) {
      logUser(ctx, `отклонил оплату, но заявка не найдена: ${orderId}`);
      await ctx.reply('Заявка уже обработана или не найдена.');
      return;
    }

    logUser(
      ctx,
      `отклонил оплату ${orderId}: ${order.bookTitle}, покупатель ${order.telegramId}`,
    );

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
        `Оплата за книгу «${order.bookTitle}» отклонена. Свяжитесь с поддержкой или попробуйте ещё раз. Для этого отправьте команду /start.`,
      );
    } catch (err) {
      console.error('notify buyer error:', err);
    }

    await deleteOrder(orderId);
  });
}
