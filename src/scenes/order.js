/*
 * order.js
 *
 * Оформление заказа:
 * 1. Проверка выбранной книги
 * 2. ФИО
 * 3. Gmail
 * 4. Телефон через Telegram Contact
 * 5. Место работы и должность
 * 6. Генерация ELQR QR-кода
 * 7. Приём чека и отправка заявки администраторам
 */

import { Scenes, Markup } from 'telegraf';

import { getBookByIndex, loadBooks } from '../books.js';
import { buildMbankUrl } from '../mbank.js';

import {
  generateQrPngBuffer,
  generateElqrPayload,
} from '../qr.js';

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
        /*
         * ВАЖНО:
         * QR должен содержать ELQR payload,
         * а не ссылку Mbank.
         */

        const baseElqr = process.env.BASE_ELQR?.trim();

        if (!baseElqr) {
          throw new Error(
            'Переменная окружения BASE_ELQR не задана или пуста',
          );
        }

        /*
         * Формируем ELQR payload с суммой заказа.
         *
         * generateElqrPayload:
         * 1. Берёт исходный ELQR.
         * 2. Подставляет сумму.
         * 3. Пересчитывает контрольную сумму CRC.
         */

        const payload = generateElqrPayload(
          baseElqr,
          amount,
        );

        if (!payload || typeof payload !== 'string') {
          throw new Error(
            'Не удалось сформировать ELQR payload',
          );
        }

        /*
         * Генерируем QR непосредственно из ELQR payload.
         */

        const qrBuffer = await generateQrPngBuffer(payload);

        if (!qrBuffer || !Buffer.isBuffer(qrBuffer)) {
          throw new Error(
            'Генератор QR вернул пустой или некорректный Buffer',
          );
        }

        /*
         * Mbank URL используется отдельно,
         * только для кнопки открытия приложения.
         */

        const mbankUrl = buildMbankUrl(amount);

        if (!mbankUrl) {
          throw new Error(
            'Не удалось сформировать ссылку Mbank',
          );
        }

        const caption =
          `Оплатите ${amount} сом по QR-коду.\n\n` +
          'После оплаты обязательно отправьте чек в этот чат (фото или PDF).';

        await replyWithPhotoClean(
          ctx,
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
        );

        logUser(
          ctx,
          `получил ELQR QR на оплату: ${book.title} (${amount} сом)`,
        );

        return ctx.wizard.next();

      } catch (error) {
        console.error(
          'Ошибка генерации или отправки ELQR QR:',
          error,
        );

        logUser(
          ctx,
          `ошибка QR: ${getErrorMessage(error)}`,
        );

        await replyClean(
          ctx,
          'Не удалось сформировать или отправить QR-код.\n\n' +
            'Проверьте настройки оплаты или попробуйте ещё раз немного позже.',
        );

        // Остаёмся на этом шаге, чтобы пользователь мог повторить ввод.
        return;
      }
    },


    /* ---------------------------------------------------------------------- */
    /* ШАГ 5. ПРИЁМ ЧЕКА И ОТПРАВКА ЗАЯВКИ                                  */
    /* ---------------------------------------------------------------------- */

    async (ctx) => {
      const state = ctx.wizard.state;

      /*
       * Защита от параллельной обработки нескольких сообщений.
       */

      if (state.receiptProcessing) {
        return;
      }

      /*
       * Проверяем формат чека.
       * Если заказ уже создан, разрешаем повторить сохранение
       * без повторной отправки чека.
       */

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
        /*
         * Создаём данные заказа только при первой попытке.
         */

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

        /*
         * Очищаем чат только перед первой отправкой.
         */

        if (!state.adminNotified && !state.chatCleaned) {
          try {
            await cleanupChat(ctx);
            state.chatCleaned = true;

          } catch (cleanupError) {
            console.error(
              'Ошибка очистки чата:',
              cleanupError,
            );

            // Ошибка очистки не блокирует оформление заказа.
          }
        }

        /*
         * Отправляем заявку администраторам.
         */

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

        /*
         * Сохраняем заказ.
         */

        await saveOrder(
          order.orderId,
          order,
        );

        logUser(
          ctx,
          `заказ сохранён: ${order.orderId}`,
        );

        /*
         * Сообщаем пользователю об успешном завершении.
         */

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

        /*
         * Не сбрасываем pendingOrder и pendingReceipt.
         * Они нужны для безопасного повторения операции.
         */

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


  /*
   * /start обрабатывается глобально в bot.js.
   * Там необходимо корректно завершать текущую сцену перед каталогом.
   */

  return orderScene;
}