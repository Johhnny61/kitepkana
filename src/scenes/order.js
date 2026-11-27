/*
- Карта файла:
- - isGmail — проверка gmail-адреса
- - isAllowedReceipt — проверка типа чека (фото/PDF)
- - createOrderScene — WizardScene анкеты и приёма чека
 */

import { Scenes, Markup } from 'telegraf';
import { getBookByIndex, loadBooks } from '../books.js';
import { buildMbankUrl } from '../mbank.js';
import { generateQrPngBuffer } from '../qr.js';
import { createOrderId, saveOrder } from '../orders.js';
import { buildAdminKeyboard, formatOrderText } from '../handlers/admin.js';
import { replyClean, replyWithPhotoClean, cleanupChat, trackBotMessage } from '../chat.js';
import { logUser, rememberPhone } from '../analytics.js';

/** Проверяет, что почта — корректный Gmail. */
function isGmail(email) {
  return /^[a-zA-Z0-9._%+-]+@gmail\.com$/i.test(String(email).trim());
}

/** Проверяет, что вложение — фото или PDF/изображение-документ. */
function isAllowedReceipt(ctx) {
  if (ctx.message?.photo?.length) {
    return true;
  }
  const doc = ctx.message?.document;
  if (!doc) {
    return false;
  }
  const mime = doc.mime_type || '';
  return mime === 'application/pdf' || mime.startsWith('image/');
}

/** Создаёт сцену оформления заказа: анкета → QR → чек → админ-группа. */
export function createOrderScene(config) {
  const orderScene = new Scenes.WizardScene(
    'order',

    // Шаг 0: запрос ФИО
    async (ctx) => {
      if (ctx.scene.state?.bookIndex === undefined) {
        logUser(ctx, 'ошибка заказа: не выбрана книга');
        await replyClean(ctx, 'Сначала выберите книгу в каталоге: /start');
        return ctx.scene.leave();
      }
      ctx.wizard.state.bookIndex = ctx.scene.state.bookIndex;
      const book = getBookByIndex(loadBooks(), ctx.wizard.state.bookIndex);
      logUser(ctx, `начал оформление: ${book?.title || '?'}`);
      await replyClean(ctx, 'Введите ваше ФИО:');
      return ctx.wizard.next();
    },

    // Шаг 1: ФИО → запрос почты
    async (ctx) => {
      const text = ctx.message?.text?.trim();
      if (!text) {
        logUser(ctx, 'ввел пустое ФИО');
        await replyClean(ctx, 'Пожалуйста, отправьте ФИО текстом.');
        return;
      }
      ctx.wizard.state.fullName = text;
      logUser(ctx, `ввел фио: ${text}`);
      await replyClean(
        ctx,
        'Введите вашу почту Gmail.\nВажно: укажите правильный Gmail — иначе вы не получите доступ к книге.',
      );
      return ctx.wizard.next();
    },

    // Шаг 2: почта → запрос телефона
    async (ctx) => {
      const email = ctx.message?.text?.trim();
      if (!email || !isGmail(email)) {
        logUser(ctx, `ввел неверную почту: ${email || '(пусто)'}`);
        await replyClean(
          ctx,
          'Нужна корректная почта @gmail.com. Иначе вы не получите доступ к книге. Попробуйте ещё раз:',
        );
        return;
      }
      ctx.wizard.state.email = email;
      logUser(ctx, `ввел почту: ${email}`);
      await replyClean(
        ctx,
        'Поделитесь номером телефона через Telegram (кнопка ниже):',
        Markup.keyboard([Markup.button.contactRequest('📱 Поделиться номером')])
          .oneTime()
          .resize(),
      );
      return ctx.wizard.next();
    },

    // Шаг 3: телефон → запрос места работы
    async (ctx) => {
      const contact = ctx.message?.contact;
      if (!contact?.phone_number) {
        logUser(ctx, 'не поделился номером через кнопку');
        await replyClean(
          ctx,
          'Нужно поделиться номером через кнопку Telegram, ручной ввод не принимается.',
          Markup.keyboard([Markup.button.contactRequest('📱 Поделиться номером')])
            .oneTime()
            .resize(),
        );
        return;
      }
      if (contact.user_id && contact.user_id !== ctx.from.id) {
        logUser(ctx, 'попытался отправить чужой контакт');
        await replyClean(
          ctx,
          'Пожалуйста, поделитесь своим номером, а не чужим контактом.',
        );
        return;
      }
      ctx.wizard.state.phone = contact.phone_number;
      rememberPhone(ctx, contact.phone_number);
      logUser(ctx, `поделился номером: ${ctx.session.userPhone}`);
      await replyClean(
        ctx,
        'Чем вы занимаетесь? (место работы, должность)',
        Markup.removeKeyboard(),
      );
      return ctx.wizard.next();
    },

    // Шаг 4: работа → QR и ожидание чека
    async (ctx) => {
      const job = ctx.message?.text?.trim();
      if (!job) {
        logUser(ctx, 'ввел пустое место работы');
        await replyClean(ctx, 'Опишите место работы и должность текстом.');
        return;
      }
      ctx.wizard.state.job = job;

      const book = getBookByIndex(loadBooks(), ctx.wizard.state.bookIndex);
      if (!book) {
        logUser(ctx, 'ошибка заказа: книга не найдена');
        await replyClean(ctx, 'Книга не найдена. Начните снова: /start');
        return ctx.scene.leave();
      }

      ctx.wizard.state.bookTitle = book.title;
      ctx.wizard.state.bookLink = book.link;
      ctx.wizard.state.amount = book.price;
      ctx.wizard.state.waitingReceipt = true;

      logUser(ctx, `указал работу: ${job}`);

      const mbankUrl = buildMbankUrl(book.price);
      const caption =
        `Оплатите ${book.price} сом по QR-коду.\n\n` +
        `После оплаты обязательно отправьте чек в этот чат (фото или PDF).`;

      const qrBuffer = await generateQrPngBuffer(mbankUrl);
      await replyWithPhotoClean(
        ctx,
        { source: qrBuffer },
        {
          caption,
          ...Markup.inlineKeyboard([Markup.button.url('Mbank', mbankUrl)]),
        },
      );

      logUser(ctx, `получил QR на оплату: ${book.title} (${book.price} сом)`);

      return ctx.wizard.next();
    },

    // Шаг 5: приём чека и отправка в админ-группу
    async (ctx) => {
      if (!isAllowedReceipt(ctx)) {
        logUser(ctx, 'отправил неверный формат чека');
        await replyClean(
          ctx,
          'Принимаются только фото или PDF чека. Пожалуйста, отправьте чек ещё раз.',
        );
        return;
      }

      const orderId = createOrderId();
      const order = {
        orderId,
        fullName: ctx.wizard.state.fullName,
        email: ctx.wizard.state.email,
        phone: ctx.wizard.state.phone,
        job: ctx.wizard.state.job,
        bookTitle: ctx.wizard.state.bookTitle,
        bookLink: ctx.wizard.state.bookLink,
        amount: ctx.wizard.state.amount,
        telegramId: ctx.from.id,
        username: ctx.from.username || '',
        adminHasMedia: true,
      };
      await saveOrder(orderId, order);

      const photoFileId = ctx.message.photo?.length
        ? ctx.message.photo[ctx.message.photo.length - 1].file_id
        : null;
      const documentFileId = ctx.message.document?.file_id ?? null;

      logUser(
        ctx,
        `отправил чек (${photoFileId ? 'фото' : 'документ'}) по заказу ${orderId}`,
      );

      const adminText = formatOrderText(order);
      const keyboard = buildAdminKeyboard(orderId, ctx.from);
      const threadOpts = config.adminThreadId
        ? { message_thread_id: config.adminThreadId }
        : {};

      await cleanupChat(ctx);

      try {
        if (photoFileId) {
          await ctx.telegram.sendPhoto(config.adminGroupId, photoFileId, {
            caption: adminText,
            ...threadOpts,
            ...keyboard,
          });
        } else {
          await ctx.telegram.sendDocument(config.adminGroupId, documentFileId, {
            caption: adminText,
            ...threadOpts,
            ...keyboard,
          });
        }
      } catch (err) {
        const errMsg = err.description || err.message || String(err);

        if (errMsg.includes('BUTTON_USER_PRIVACY_RESTRICTED')) {
          const fallbackKeyboard = buildAdminKeyboard(orderId, null);
          try {
            if (photoFileId) {
              await ctx.telegram.sendPhoto(config.adminGroupId, photoFileId, {
                caption: adminText,
                ...threadOpts,
                ...fallbackKeyboard,
              });
            } else {
              await ctx.telegram.sendDocument(config.adminGroupId, documentFileId, {
                caption: adminText,
                ...threadOpts,
                ...fallbackKeyboard,
              });
            }
          } catch (retryErr) {
            console.error('admin group retry error:', retryErr);
            logUser(ctx, `не удалось отправить заявку админам (${orderId}): ${retryErr.message || retryErr}`);
            const fail = await ctx.reply(
              'Не удалось отправить заявку администраторам. Попробуйте позже или напишите в поддержку.',
            );
            trackBotMessage(ctx, fail);
            return ctx.scene.leave();
          }
        } else {
          console.error('admin group send error:', err);
          logUser(ctx, `не удалось отправить заявку админам (${orderId}): ${errMsg}`);
          const fail = await ctx.reply(
            'Не удалось отправить заявку администраторам. Попробуйте позже или напишите в поддержку.',
          );
          trackBotMessage(ctx, fail);
          return ctx.scene.leave();
        }
      }

      const done = await ctx.reply(
        'Чек получен! Мы проверим оплату и сообщим о результате.',
        Markup.removeKeyboard(),
      );
      trackBotMessage(ctx, done);
      logUser(ctx, `завершил оформление заказа ${orderId}: ${order.bookTitle}`);
      return ctx.scene.leave();
    },
  );

  orderScene.command('cancel', async (ctx) => {
    logUser(ctx, 'отменил оформление (/cancel)');
    await replyClean(ctx, 'Оформление отменено.', Markup.removeKeyboard());
    return ctx.scene.leave();
  });

  // /start обрабатывается глобально в bot.js (leave + каталог)

  return orderScene;
}