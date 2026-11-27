/*
 * Карта файла:
 * - Оформление заказа
 * - Проверка данных пользователя
 * - Генерация QR-кода Mbank
 * - Приём чека
 * - Отправка заявки администраторам
 */

import { Scenes, Markup } from 'telegraf';

import { getBookByIndex, loadBooks } from '../books.js';
import { buildMbankUrl } from '../mbank.js';

import { generateQrPngBuffer } from '../qr.js';

import { createOrderId, saveOrder } from '../orders.js';

import {
  buildAdminKeyboard,
  formatOrderText,
} from '../handlers/admin.js';

import {
  replyClean,
  replyWithPhotoClean,
  cleanupChat,
  trackBotMessage,
} from '../chat.js';

import { logUser, rememberPhone } from '../analytics.js';


/* -------------------------------------------------------------------------- */
/*                                ВАЛИДАЦИЯ                                   */
/* -------------------------------------------------------------------------- */

function isGmail(email) {
  const value = String(email ?? '').trim();

  if (!value || value.length > 254) {
    return false;
  }

  const [localPart, domain, ...extra] = value.split('@');

  if (
    extra.length > 0 ||
    !localPart ||
    domain?.toLowerCase() !== 'gmail.com'
  ) {
    return false;
  }

  if (localPart.length > 64) {
    return false;
  }

  if (
    !/^[a-zA-Z0-9._%+-]+$/.test(localPart) ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..')
  ) {
    return false;
  }

  return true;
}


function isAllowedReceipt(ctx) {
  if (ctx.message?.photo?.length) {
    return true;
  }

  const document = ctx.message?.document;

  if (!document) {
    return false;
  }

  const mimeType = document.mime_type || '';

  return (
    mimeType === 'application/pdf' ||
    mimeType.startsWith('image/')
  );
}


function getErrorMessage(error) {
  return (
    error?.response?.description ||
    error?.description ||
    error?.message ||
    String(error)
  );
}


/* -------------------------------------------------------------------------- */
/*                         ОТПРАВКА ЗАЯВКИ АДМИНАМ                            */
/* -------------------------------------------------------------------------- */

async function sendOrderToAdmins(ctx, config, order, receipt) {
  if (!config?.adminGroupId) {
    throw new Error('Не указан config.adminGroupId');
  }

  const adminText = formatOrderText(order);
  const keyboard = buildAdminKeyboard(order.orderId, ctx.from);

  const threadOptions = config.adminThreadId
    ? { message_thread_id: config.adminThreadId }
    : {};

  const send = async (withKeyboard = true) => {
    const options = {
      caption: adminText,
      ...threadOptions,
      ...(withKeyboard ? keyboard : {}),
    };

    if (receipt.photoFileId) {
      return ctx.telegram.sendPhoto(
        config.adminGroupId,
        receipt.photoFileId,
        options,
      );
    }

    if (receipt.documentFileId) {
      return ctx.telegram.sendDocument(
        config.adminGroupId,
        receipt.documentFileId,
        options,
      );
    }

    throw new Error('Не найден file_id чека');
  };

  try {
    await send(true);
  } catch (error) {
    const errorMessage = getErrorMessage(error);

    if (!errorMessage.includes('BUTTON_USER_PRIVACY_RESTRICTED')) {
      throw error;
    }

    console.warn(
      'Telegram ограничил отправку кнопок. Повторяем отправку без клавиатуры.',
    );

    await send(false);
  }
}


/* -------------------------------------------------------------------------- */
/*                         ОЖИДАНИЕ С ТАЙМАУТОМ                               */
/* -------------------------------------------------------------------------- */

function withTimeout(promise, milliseconds, errorMessage) {
  let timer;

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(errorMessage));
    }, milliseconds);
  });

  return Promise.race([
    promise,
    timeoutPromise,
  ]).finally(() => {
    clearTimeout(timer);
  });
}


/* -------------------------------------------------------------------------- */
/*                              СОЗДАНИЕ СЦЕНЫ                               */
/* -------------------------------------------------------------------------- */

export function createOrderScene(config) {
  const orderScene = new Scenes.WizardScene(
    'order',

    /* ---------------------------------------------------------------------- */
    /* ШАГ 0. ПРОВЕРКА КНИГИ И ЗАПРОС ФИО                                    */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const bookIndex = ctx.scene.state?.bookIndex;

      if (bookIndex === undefined || bookIndex === null) {
        logUser(ctx, 'ошибка заказа: не выбрана книга');

        await replyClean(
          ctx,
          'Сначала выберите книгу в каталоге: /start',
        );

        return ctx.scene.leave();
      }

      ctx.wizard.state.bookIndex = bookIndex;

      const book = getBookByIndex(
        loadBooks(),
        ctx.wizard.state.bookIndex,
      );

      if (!book) {
        logUser(ctx, 'ошибка заказа: книга не найдена');

        await replyClean(
          ctx,
          'Выбранная книга не найдена. Начните снова: /start',
        );

        return ctx.scene.leave();
      }

      logUser(ctx, `начал оформление: ${book.title}`);

      await replyClean(ctx, 'Введите ваше ФИО:');

      return ctx.wizard.next();
    },


    /* ---------------------------------------------------------------------- */
    /* ШАГ 1. ФИО                                                            */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const fullName = ctx.message?.text?.trim();

      if (!fullName) {
        logUser(ctx, 'ввел пустое ФИО');

        await replyClean(
          ctx,
          'Пожалуйста, отправьте ФИО текстовым сообщением.',
        );

        return;
      }

      if (fullName.length < 3 || fullName.length > 150) {
        await replyClean(
          ctx,
          'Пожалуйста, укажите корректное ФИО (от 3 до 150 символов).',
        );

        return;
      }

      ctx.wizard.state.fullName = fullName;

      logUser(ctx, `ввел ФИО: ${fullName}`);

      await replyClean(
        ctx,
        'Введите вашу почту Gmail.\n\n' +
          'Важно: укажите правильный Gmail — иначе вы не получите доступ к книге.',
      );

      return ctx.wizard.next();
    },


    /* ---------------------------------------------------------------------- */
    /* ШАГ 2. GMAIL                                                          */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const email = ctx.message?.text?.trim();

      if (!email || !isGmail(email)) {
        logUser(
          ctx,
          `ввел неверную почту: ${email || '(пусто)'}`,
        );

        await replyClean(
          ctx,
          'Нужна корректная почта @gmail.com.\n\n' +
            'Иначе вы не получите доступ к книге. Попробуйте ещё раз:',
        );

        return;
      }

      ctx.wizard.state.email = email;

      logUser(ctx, `ввел почту: ${email}`);

      await replyClean(
        ctx,
        'Поделитесь номером телефона через Telegram (кнопка ниже):',
        Markup.keyboard([
          Markup.button.contactRequest('📱 Поделиться номером'),
        ])
          .oneTime()
          .resize(),
      );

      return ctx.wizard.next();
    },


    /* ---------------------------------------------------------------------- */
    /* ШАГ 3. ТЕЛЕФОН                                                        */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const contact = ctx.message?.contact;

      if (!contact?.phone_number) {
        logUser(ctx, 'не поделился номером через кнопку');

        await replyClean(
          ctx,
          'Нужно поделиться номером через кнопку Telegram. ' +
            'Ручной ввод номера не принимается.',
          Markup.keyboard([
            Markup.button.contactRequest('📱 Поделиться номером'),
          ])
            .oneTime()
            .resize(),
        );

        return;
      }

      // Не разрешаем отправлять контакт другого пользователя.
      if (
        contact.user_id &&
        contact.user_id !== ctx.from.id
      ) {
        logUser(ctx, 'попытался отправить чужой контакт');

        await replyClean(
          ctx,
          'Пожалуйста, поделитесь своим номером, а не чужим контактом.',
        );

        return;
      }

      ctx.wizard.state.phone = contact.phone_number;

      rememberPhone(ctx, contact.phone_number);

      logUser(
        ctx,
        `поделился номером: ${contact.phone_number}`,
      );

      await replyClean(
        ctx,
        'Чем вы занимаетесь?\n\n' +
          'Укажите место работы и должность.',
        Markup.removeKeyboard(),
      );

      return ctx.wizard.next();
    },


    /* ---------------------------------------------------------------------- */
    /* ШАГ 4. МЕСТО РАБОТЫ И ГЕНЕРАЦИЯ QR                                    */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const job = ctx.message?.text?.trim();

      if (!job) {
        logUser(ctx, 'ввел пустое место работы');

        await replyClean(
          ctx,
          'Опишите место работы и должность текстовым сообщением.',
        );

        return;
      }

      if (job.length > 500) {
        await replyClean(
          ctx,
          'Слишком длинный текст. Пожалуйста, сократите описание до 500 символов.',
        );

        return;
      }

      ctx.wizard.state.job = job;

      const book = getBookByIndex(
        loadBooks(),
        ctx.wizard.state.bookIndex,
      );

      if (!book) {
        logUser(ctx, 'ошибка заказа: книга не найдена');

        await replyClean(
          ctx,
          'Книга не найдена. Начните оформление заново: /start',
        );

        return ctx.scene.leave();
      }

      const amount = Number(book.price);

      if (!Number.isFinite(amount) || amount <= 0) {
        logUser(ctx, 'ошибка заказа: некорректная цена книги');

        await replyClean(
          ctx,
          'Не удалось определить стоимость книги. Обратитесь в поддержку.',
        );

        return ctx.scene.leave();
      }

      ctx.wizard.state.bookTitle = book.title;
      ctx.wizard.state.bookLink = book.link;
      ctx.wizard.state.amount = amount;

      logUser(ctx, `указал место работы: ${job}`);

      try {
        console.log('[QR 1] Начинаем формирование оплаты');

        // Формируем ссылку Mbank.
        const mbankUrl = buildMbankUrl(amount);

        if (!mbankUrl) {
          throw new Error(
            'Не удалось сформировать ссылку Mbank',
          );
        }

        console.log('[QR 2] Ссылка Mbank сформирована');

        // Генерируем QR непосредственно из ссылки Mbank.
        console.time('[QR] generateQrPngBuffer');

        const qrBuffer = await withTimeout(
          generateQrPngBuffer(mbankUrl),
          10000,
          'Таймаут генерации PNG — 10 секунд',
        );

        console.timeEnd('[QR] generateQrPngBuffer');

        if (
          !Buffer.isBuffer(qrBuffer) ||
          qrBuffer.length === 0
        ) {
          throw new Error(
            'QR PNG не создан или пустой',
          );
        }

        console.log(
          '[QR 3] PNG готов, размер:',
          qrBuffer.length,
          'байт',
        );

        const caption =
          `Оплатите ${amount} сом по QR-коду.\n\n` +
          'После оплаты обязательно отправьте чек в этот чат (фото или PDF).';

        console.log('[QR 4] Отправляем QR в Telegram');

        const sentMessage = await withTimeout(
          ctx.replyWithPhoto(
            {
              source: qrBuffer,
              filename: 'payment-qr.png',
            },
            {
              caption,
              ...Markup.inlineKeyboard([
                Markup.button.url(
                  'Открыть Mbank',
                  mbankUrl,
                ),
              ]),
            },
          ),
          15000,
          'Таймаут отправки фотографии в Telegram — 15 секунд',
        );

        trackBotMessage(ctx, sentMessage);

        console.log('[QR 5] QR успешно отправлен');

        logUser(
          ctx,
          `получил QR на оплату: ${book.title} (${amount} сом)`,
        );

        return ctx.wizard.next();

      } catch (error) {
        console.error('[QR ERROR]', error);

        logUser(
          ctx,
          `ошибка QR: ${getErrorMessage(error)}`,
        );

        await replyClean(
          ctx,
          'Не удалось сформировать или отправить QR-код.\n\n' +
            'Попробуйте ещё раз немного позже.',
        );

        // Остаёмся на этом шаге.
        return;
      }
    },


    /* ---------------------------------------------------------------------- */
    /* ШАГ 5. ПРИЁМ ЧЕКА И ОТПРАВКА ЗАЯВКИ                                  */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const state = ctx.wizard.state;

      // Защита от параллельной обработки нескольких сообщений.
      if (state.receiptProcessing) {
        return;
      }

      if (!state.pendingOrder && !isAllowedReceipt(ctx)) {
        logUser(ctx, 'отправил неверный формат чека');

        await replyClean(
          ctx,
          'Принимаются только фотографии или PDF-файлы чека.\n\n' +
            'Пожалуйста, отправьте чек ещё раз.',
        );

        return;
      }

      state.receiptProcessing = true;

      try {
        // Создаём данные заказа только при первой попытке.
        if (!state.pendingOrder) {
          const photoFileId = ctx.message.photo?.length
            ? ctx.message.photo[
                ctx.message.photo.length - 1
              ].file_id
            : null;

          const documentFileId =
            ctx.message.document?.file_id ?? null;

          const orderId = createOrderId();

          const order = {
            orderId,

            fullName: state.fullName,
            email: state.email,
            phone: state.phone,
            job: state.job,

            bookTitle: state.bookTitle,
            bookLink: state.bookLink,
            amount: state.amount,

            telegramId: ctx.from.id,
            username: ctx.from.username || '',

            adminHasMedia: true,
          };

          state.pendingOrder = order;

          state.pendingReceipt = {
            photoFileId,
            documentFileId,
          };

          state.adminNotified = false;

          logUser(
            ctx,
            `получил чек (${photoFileId ? 'фото' : 'документ'}) по заказу ${orderId}`,
          );
        }

        const order = state.pendingOrder;
        const receipt = state.pendingReceipt;

        if (!order || !receipt) {
          throw new Error(
            'Не удалось восстановить данные заказа',
          );
        }

        // Очищаем чат только перед первой отправкой.
        if (!state.adminNotified && !state.chatCleaned) {
          try {
            await cleanupChat(ctx);
            state.chatCleaned = true;

          } catch (cleanupError) {
            console.error(
              'Ошибка очистки чата:',
              cleanupError,
            );
          }
        }

        // Отправляем заявку администраторам.
        if (!state.adminNotified) {
          await sendOrderToAdmins(
            ctx,
            config,
            order,
            receipt,
          );

          state.adminNotified = true;

          logUser(
            ctx,
            `заявка отправлена администраторам: ${order.orderId}`,
          );
        }

        // Сохраняем заказ.
        await saveOrder(
          order.orderId,
          order,
        );

        logUser(
          ctx,
          `заказ сохранён: ${order.orderId}`,
        );

        // Уведомляем пользователя.
        const done = await ctx.reply(
          'Чек получен! Мы проверим оплату и сообщим о результате.',
          Markup.removeKeyboard(),
        );

        trackBotMessage(ctx, done);

        logUser(
          ctx,
          `завершил оформление заказа ${order.orderId}: ${order.bookTitle}`,
        );

        return ctx.scene.leave();

      } catch (error) {
        const errorMessage = getErrorMessage(error);

        console.error(
          'Ошибка обработки чека:',
          error,
        );

        logUser(
          ctx,
          `ошибка обработки заказа: ${errorMessage}`,
        );

        // Не сбрасываем pendingOrder и pendingReceipt.
        try {
          const fail = await ctx.reply(
            state.adminNotified
              ? 'Чек уже отправлен администраторам, но произошла ошибка сохранения заказа.\n\n' +
                'Пожалуйста, отправьте любое сообщение, чтобы повторить сохранение.'
              : 'Не удалось отправить чек администраторам.\n\n' +
                'Пожалуйста, попробуйте отправить чек ещё раз.',
          );

          trackBotMessage(ctx, fail);

        } catch (replyError) {
          console.error(
            'Не удалось отправить сообщение об ошибке пользователю:',
            replyError,
          );
        }

        return;

      } finally {
        state.receiptProcessing = false;
      }
    },
  );


  /* ------------------------------------------------------------------------ */
  /*                              ОТМЕНА ЗАКАЗА                               */
  /* ------------------------------------------------------------------------ */

  orderScene.command('cancel', async (ctx) => {
    logUser(ctx, 'отменил оформление (/cancel)');

    await replyClean(
      ctx,
      'Оформление отменено.',
      Markup.removeKeyboard(),
    );

    return ctx.scene.leave();
  });


  return orderScene;
}