/*
 * Карта файла:
 * - loadGoogleCredentials — credentials из JSON-env или файла
 * - getSheetsClient — клиент Google Sheets API
 * - ensureSheet — создание листа, если его нет
 * - appendOrderRow — запись оплаченного заказа (со столбца B)
 * - savePendingOrder — сохранить заявку на лист pending
 * - getPendingOrder — прочитать заявку по id
 * - deletePendingOrder — удалить заявку из pending
 */

import fs from 'fs';
import { google } from 'googleapis';

const PENDING_SHEET = 'pending';
const EVENTS_SHEET = 'events';

/** Загружает credentials service account из env JSON или файла. */
export function loadGoogleCredentials({ googleCredentialsJson, googleCredentialsPath }) {
  if (googleCredentialsJson) {
    return JSON.parse(googleCredentialsJson);
  }
  if (!googleCredentialsPath) {
    throw new Error('Не заданы GOOGLE_CREDENTIALS_JSON или GOOGLE_CREDENTIALS_PATH');
  }
  const raw = fs.readFileSync(googleCredentialsPath, 'utf8');
  return JSON.parse(raw);
}

/** Создаёт авторизованный клиент Google Sheets. */
export async function getSheetsClient(config) {
  const credentials = loadGoogleCredentials(config);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const authClient = await auth.getClient();
  return google.sheets({ version: 'v4', auth: authClient });
}

/** Создаёт лист с указанным именем, если его ещё нет. */
async function ensureSheet(sheets, spreadsheetId, title) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const exists = (meta.data.sheets || []).some((s) => s.properties?.title === title);
  if (exists) {
    return;
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title } } }],
    },
  });
}

/**
 * Добавляет строку оплаченного заказа.
 * Порядок со столбца B: ФИО, телефон, почта, работа, Telegram ID, Nickname, сумма.
 */
export async function appendOrderRow(config, order) {
  const sheets = await getSheetsClient(config);
  const {
    fullName,
    phone,
    email,
    job,
    telegramId,
    nickname,
    amount,
  } = order;

  await sheets.spreadsheets.values.append({
    spreadsheetId: config.googleSheetId,
    range: 'A:H',
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: {
      values: [
        ['', fullName, phone, email, job, String(telegramId), nickname || '', amount],
      ],
    },
  });
}

/**
 * Записывает событие аналитики на лист events.
 * Колонки: время, Telegram ID, username, имя, action, детали (JSON).
 */
export async function appendEventRow(config, entry) {
  const sheets = await getSheetsClient(config);
  await ensureSheet(sheets, config.googleSheetId, EVENTS_SHEET);

  const { ts, telegramId, username, firstName, lastName, action, ...rest } = entry;
  const details = JSON.stringify(rest);

  await sheets.spreadsheets.values.append({
    spreadsheetId: config.googleSheetId,
    range: `${EVENTS_SHEET}!A:F`,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: {
      values: [[
        ts,
        telegramId ?? '',
        username || '',
        [firstName, lastName].filter(Boolean).join(' '),
        action,
        details,
      ]],
    },
  });
}

/** Сохраняет заявку на лист pending (для serverless / Vercel). */
export async function savePendingOrder(config, orderId, data) {
  const sheets = await getSheetsClient(config);
  await ensureSheet(sheets, config.googleSheetId, PENDING_SHEET);
  await sheets.spreadsheets.values.append({
    spreadsheetId: config.googleSheetId,
    range: `${PENDING_SHEET}!A:B`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: {
      values: [[orderId, JSON.stringify(data)]],
    },
  });
}

/** Возвращает заявку из pending по orderId или null. */
export async function getPendingOrder(config, orderId) {
  const sheets = await getSheetsClient(config);
  await ensureSheet(sheets, config.googleSheetId, PENDING_SHEET);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: config.googleSheetId,
    range: `${PENDING_SHEET}!A:B`,
  });
  const rows = res.data.values || [];
  for (const row of rows) {
    if (row[0] === orderId && row[1]) {
      try {
        return JSON.parse(row[1]);
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Удаляет заявку из pending по orderId. */
export async function deletePendingOrder(config, orderId) {
  const sheets = await getSheetsClient(config);
  await ensureSheet(sheets, config.googleSheetId, PENDING_SHEET);

  const meta = await sheets.spreadsheets.get({
    spreadsheetId: config.googleSheetId,
  });
  const sheet = (meta.data.sheets || []).find((s) => s.properties?.title === PENDING_SHEET);
  if (!sheet) {
    return;
  }
  const sheetId = sheet.properties.sheetId;

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: config.googleSheetId,
    range: `${PENDING_SHEET}!A:B`,
  });
  const rows = res.data.values || [];
  const rowIndex = rows.findIndex((row) => row[0] === orderId);
  if (rowIndex === -1) {
    return;
  }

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
}
