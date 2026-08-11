/*
 * Карта файла:
 * - buildCatalogKeyboard — inline-клавиатура каталога с пагинацией
 * - sendCatalog — отправка приветствия и каталога
 * - registerCatalogHandlers — регистрация /start и callback каталога
 */

import { Markup } from 'telegraf';
import {
  loadBooks,
  getBooksPage,
  getTotalPages,
  getBookByIndex,
} from '../books.js';
import { cleanupChat, replyClean, trackBotMessage } from '../chat.js';
import { logEvent, logCallback } from '../analytics.js';

const WELCOME_TEXT =
  'Добро пожаловать в магазин книг!\nВыберите книгу из каталога:';

/** Собирает inline-клавиатуру страницы каталога. */
export function buildCatalogKeyboard(page = 0) {
  const books = loadBooks();
  const totalPages = getTotalPages(books);
  const safePage = Math.min(Math.max(page, 0), totalPages - 1);
  const pageBooks = getBooksPage(books, safePage);

  const rows = pageBooks.map((book) => [
    Markup.button.callback(book.title, `book:${book.index}`),
  ]);

  if (books.length > 5) {
    const nav = [];
    if (safePage > 0) {
      nav.push(Markup.button.callback('⬅️', `page:${safePage - 1}`));
    }
    if (safePage < totalPages - 1) {
      nav.push(Markup.button.callback('➡️', `page:${safePage + 1}`));
    }
    if (nav.length) {
      rows.push(nav);
    }
  }

  return Markup.inlineKeyboard(rows);
}

/** Отправляет приветствие и каталог книг (с очисткой чата). */
export async function sendCatalog(ctx, page = 0) {
  logEvent(ctx, 'catalog_show', { page });
  await replyClean(ctx, WELCOME_TEXT, buildCatalogKeyboard(page));
}

/** Регистрирует обработчики пагинации и карточки книги. */
export function registerCatalogHandlers(bot) {
  bot.action(/^page:(\d+)$/, async (ctx) => {
    const page = Number(ctx.match[1]);
    logCallback(ctx, { action: 'catalog_page', page });
    await ctx.answerCbQuery();
    try {
      await ctx.editMessageReplyMarkup(buildCatalogKeyboard(page).reply_markup);
      if (ctx.callbackQuery?.message?.message_id && ctx.session) {
        ctx.session.lastBotMessageId = ctx.callbackQuery.message.message_id;
      }
    } catch {
      await sendCatalog(ctx, page);
    }
  });

  bot.action(/^book:(\d+)$/, async (ctx) => {
    const index = Number(ctx.match[1]);
    const book = getBookByIndex(loadBooks(), index);
    await ctx.answerCbQuery();

    if (!book) {
      logEvent(ctx, 'book_not_found', { bookIndex: index });
      await replyClean(ctx, 'Книга не найдена. Откройте каталог заново: /start');
      return;
    }

    logCallback(ctx, {
      action: 'book_view',
      bookIndex: index,
      bookTitle: book.title,
      price: book.price,
    });

    await cleanupChat(ctx);

    const text =
      `📚 ${book.title}\n\n` +
      `${book.description}\n\n` +
      `Цена: ${book.price} сом`;

    const message = await ctx.reply(
      text,
      Markup.inlineKeyboard([
        [Markup.button.callback('Купить', `buy:${index}`)],
        [Markup.button.callback('Назад', 'catalog:back')],
      ]),
    );
    trackBotMessage(ctx, message);
  });

  bot.action('catalog:back', async (ctx) => {
    logCallback(ctx, { action: 'catalog_back' });
    await ctx.answerCbQuery();
    await sendCatalog(ctx, 0);
  });
}
