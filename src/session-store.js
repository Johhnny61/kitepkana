/*
 * Карта файла:
 * - SessionStore — хранилище Telegraf-сессий через Google Sheets
 * - createSheetsSessionStore — фабрика адаптера для bot.use(session(...))
 *
 * Используется на Vercel, где память между запросами не гарантирована.
 * Сессии хранятся на листе «sessions» в формате:
 *   A = chatId (ключ), B = JSON сессии
 */

import { getSheetsClient } from './sheets.js';

const SESSIONS_SHEET = 'sessions';

/** Гарантирует существование листа sessions. */
async function ensureSessionsSheet(sheets, spreadsheetId) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const exists = (meta.data.sheets || []).some(
    (s) => s.properties?.title === SESSIONS_SHEET,
  );
  if (!exists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: SESSIONS_SHEET } } }],
      },
    });
  }
}

/** Читает все строки листа sessions → Map<chatId, sessionData>. */
async function readAllSessions(sheets, spreadsheetId) {
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${SESSIONS_SHEET}!A:B`,
    });
    const rows = res.data.values || [];
    const map = new Map();
    for (const row of rows) {
      if (row[0] && row[1]) {
        try {
          map.set(row[0], JSON.parse(row[1]));
        } catch {
          // пропустить повреждённую строку
        }
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

/** Находит номер строки по ключу (1-based). Возвращает -1 если не найдено. */
async function findRowIndex(sheets, spreadsheetId, key) {
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${SESSIONS_SHEET}!A:A`,
    });
    const rows = res.data.values || [];
    const idx = rows.findIndex((r) => r[0] === key);
    return idx; // 0-based index в массиве, строка в Sheets = idx + 1
  } catch {
    return -1;
  }
}

/**
 * Создаёт адаптер хранения сессий в Google Sheets для Telegraf.
 *
 * Пример использования:
 *   const store = createSheetsSessionStore(config);
 *   bot.use(session({ store }));
 */
export function createSheetsSessionStore(config) {
  // Локальный in-memory кэш — ускоряет warm-старты на Vercel
  const cache = new Map();

  return {
    async get(key) {
      if (cache.has(key)) {
        return cache.get(key);
      }
      try {
        const sheets = await getSheetsClient(config);
        await ensureSessionsSheet(sheets, config.googleSheetId);
        const all = await readAllSessions(sheets, config.googleSheetId);
        // Прогреваем кэш
        for (const [k, v] of all) {
          cache.set(k, v);
        }
        return cache.get(key) ?? undefined;
      } catch (err) {
        console.error('[session-store] get error:', err?.message || err);
        return undefined;
      }
    },

    async set(key, value) {
      cache.set(key, value);
      try {
        const sheets = await getSheetsClient(config);
        await ensureSessionsSheet(sheets, config.googleSheetId);
        const rowIndex = await findRowIndex(sheets, config.googleSheetId, key);
        const serialized = JSON.stringify(value);

        if (rowIndex === -1) {
          // Добавляем новую строку
          await sheets.spreadsheets.values.append({
            spreadsheetId: config.googleSheetId,
            range: `${SESSIONS_SHEET}!A:B`,
            valueInputOption: 'RAW',
            insertDataOption: 'INSERT_ROWS',
            requestBody: { values: [[key, serialized]] },
          });
        } else {
          // Обновляем существующую строку (rowIndex + 1 — номер строки в Sheets)
          await sheets.spreadsheets.values.update({
            spreadsheetId: config.googleSheetId,
            range: `${SESSIONS_SHEET}!A${rowIndex + 1}:B${rowIndex + 1}`,
            valueInputOption: 'RAW',
            requestBody: { values: [[key, serialized]] },
          });
        }
      } catch (err) {
        console.error('[session-store] set error:', err?.message || err);
      }
    },

    async delete(key) {
      cache.delete(key);
      try {
        const sheets = await getSheetsClient(config);
        const meta = await sheets.spreadsheets.get({
          spreadsheetId: config.googleSheetId,
        });
        const sheet = (meta.data.sheets || []).find(
          (s) => s.properties?.title === SESSIONS_SHEET,
        );
        if (!sheet) return;
        const sheetId = sheet.properties.sheetId;

        const rowIndex = await findRowIndex(sheets, config.googleSheetId, key);
        if (rowIndex === -1) return;

        await sheets.spreadsheets.batchUpdate({
          spreadsheetId: config.googleSheetId,
          requestBody: {
            requests: [
              {
                deleteDimension: {
                  range: {
                    sheetId,
                    dimension: 'ROWS',
                    startIndex: rowIndex,
                    endIndex: rowIndex + 1,
                  },
                },
              },
            ],
          },
        });
      } catch (err) {
        console.error('[session-store] delete error:', err?.message || err);
      }
    },
  };
}
