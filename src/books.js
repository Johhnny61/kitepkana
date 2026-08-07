/*
 * Карта файла:
 * - resolveBooksPath — поиск book_list.txt (локально и на Vercel)
 * - loadBooks — чтение и парсинг book_list.txt
 * - getBooksPage — срез книг для страницы каталога
 * - getTotalPages — число страниц каталога
 * - getBookByIndex — книга по индексу
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGE_SIZE = 5;

/** Ищет путь к book_list.txt в типичных местах деплоя. */
function resolveBooksPath() {
  const candidates = [
    path.join(__dirname, '..', 'book_list.txt'),
    path.join(process.cwd(), 'book_list.txt'),
    path.join(process.cwd(), 'src', '..', 'book_list.txt'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

/** Читает book_list.txt: Название-Описание-Цена-Ссылка. */
export function loadBooks() {
  const booksPath = resolveBooksPath();
  const raw = fs.readFileSync(booksPath, 'utf8');
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const linkMatch = line.match(/-(https?:\/\/\S+)\s*$/);
      if (!linkMatch) {
        throw new Error(
          `В строке ${index + 1} нет ссылки. Формат: Название-Описание-Цена-https://...`,
        );
      }
      const link = linkMatch[1];
      const withoutLink = line.slice(0, -linkMatch[0].length);
      const parts = withoutLink.split('-');
      if (parts.length < 3) {
        throw new Error(`Неверный формат строки ${index + 1} в book_list.txt`);
      }
      const price = Number(parts[parts.length - 1].trim());
      const description = parts[parts.length - 2].trim();
      const title = parts.slice(0, parts.length - 2).join('-').trim();
      if (!title || !description || !Number.isFinite(price) || price <= 0 || !link) {
        throw new Error(`Неверные данные книги в строке ${index + 1}`);
      }
      return { title, description, price, link };
    });
}

/** Возвращает книги для указанной страницы (0-based). */
export function getBooksPage(books, page) {
  const start = page * PAGE_SIZE;
  return books.slice(start, start + PAGE_SIZE).map((book, i) => ({
    ...book,
    index: start + i,
  }));
}

/** Возвращает общее число страниц каталога. */
export function getTotalPages(books) {
  return Math.max(1, Math.ceil(books.length / PAGE_SIZE));
}

/** Возвращает книгу по глобальному индексу или null. */
export function getBookByIndex(books, index) {
  return books[index] ?? null;
}

export { PAGE_SIZE };
