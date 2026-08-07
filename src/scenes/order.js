/*
 * Карта файла:
 * - isGmail — проверка gmail-адреса
 * - isAllowedReceipt — проверка типа чека (фото/PDF)
 * - createOrderScene — WizardScene анкеты и приёма чека
 */

import { Scenes, Markup } from 'telegraf';
import { getBookByIndex, loadBooks } from '../books.js';
import { buildMbankUrl } from '../mbank.js';
import { generateQrPngBuffer } from '../qr.js';
import { createOrderId, saveOrder } from '../orders.js';
import { buildAdminKeyboard, formatOrderText } from '../handlers/admin.js';
import { replyClean, replyWithPhotoClean, cleanupChat, trackBotMessage } from '../chat.js';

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
        await replyClean(ctx, 'Сначала выберите книгу в каталоге: /start');
        return ctx.scene.leave();
      }
      ctx.wizard.state.bookIndex = ctx.scene.state.bookIndex;
      await replyClean(ctx, 'Введите ваше ФИО:');
      return ctx.wizard.next();
    },

    // Шаг 1: ФИО → запрос почты
    async (ctx) => {
      const text = ctx.message?.text?.trim();
      if (!text) {
        await replyClean(ctx, 'Пожалуйста, отправьте ФИО текстом.');
        return;
      }
      ctx.wizard.state.fullName = text;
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
        await replyClean(
          ctx,
          'Нужна корректная почта @gmail.com. Иначе вы не получите доступ к книге. Попробуйте ещё раз:',
        );
        return;
      }
      ctx.wizard.state.email = email;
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
        await replyClean(
          ctx,
          'Пожалуйста, поделитесь своим номером, а не чужим контактом.',
        );
        return;
      }
      ctx.wizard.state.phone = contact.phone_number;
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
        await replyClean(ctx, 'Опишите место работы и должность текстом.');
        return;
      }
      ctx.wizard.state.job = job;

      const book = getBookByIndex(loadBooks(), ctx.wizard.state.bookIndex);
      if (!book) {
        await replyClean(ctx, 'Книга не найдена. Начните снова: /start');
        return ctx.scene.leave();
      }

      ctx.wizard.state.bookTitle = book.title;
      ctx.wizard.state.bookLink = book.link;
      ctx.wizard.state.amount = book.price;
      ctx.wizard.state.waitingReceipt = true;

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

      return ctx.wizard.next();
    },

    // Шаг 5: приём чека и отправка в админ-группу
    async (ctx) => {
      if (!isAllowedReceipt(ctx)) {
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


      const adminText = formatOrderText(order);
      const keyboard = buildAdminKeyboard(orderId, ctx.from);
      const threadOpts = config.adminThreadId
        ? { message_thread_id: config.adminThreadId }
        : {};

      // Сохраняем file_id до cleanup (cleanup удалит сообщение пользователя)
      const photoFileId = ctx.message.photo?.length
        ? ctx.message.photo[ctx.message.photo.length - 1].file_id
        : null;
      const documentFileId = ctx.message.document?.file_id ?? null;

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
        console.error('admin group send error:', err);
        const fail = await ctx.reply(
          'Не удалось отправить заявку администраторам. Попробуйте позже или напишите в поддержку.',
        );
        trackBotMessage(ctx, fail);
        return ctx.scene.leave();
      }

      const done = await ctx.reply(
        'Чек получен! Мы проверим оплату и сообщим о результате.',
        Markup.removeKeyboard(),
      );
      trackBotMessage(ctx, done);
      return ctx.scene.leave();
    },
  );

  orderScene.command('cancel', async (ctx) => {
    await replyClean(ctx, 'Оформление отменено.', Markup.removeKeyboard());
    return ctx.scene.leave();
  });

  // /start обрабатывается глобально в bot.js (leave + каталог)

  return orderScene;
}
