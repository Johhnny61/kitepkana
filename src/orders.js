/*
 * Карта файла:
 * - initOrders — привязка конфига Google Sheets
 * - createOrderId — генерация id заказа
 * - saveOrder — сохранение заявки (Sheets pending + память)
 * - getOrder — получение заявки
 * - deleteOrder — удаление заявки
 */

import {
  savePendingOrder,
  getPendingOrder,
  deletePendingOrder,
} from './sheets.js';

/** Локальный кэш на время жизни инстанса (Vercel warm start). */
const memoryOrders = new Map();

/** Конфиг с доступом к Google Sheets (задаётся при старте бота). */
let ordersConfig = null;

/** Привязывает конфиг для хранения заявок в Google Sheets. */
export function initOrders(config) {
  ordersConfig = config;
}

/** Генерирует уникальный идентификатор заказа. */
export function createOrderId() {
  return `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Сохраняет данные заказа (память + лист pending для Vercel). */
export async function saveOrder(orderId, data) {
  memoryOrders.set(orderId, data);
  if (ordersConfig) {
    await savePendingOrder(ordersConfig, orderId, data);
  }
}

/** Возвращает заказ по идентификатору или null. */
export async function getOrder(orderId) {
  if (memoryOrders.has(orderId)) {
    return memoryOrders.get(orderId);
  }
  if (!ordersConfig) {
    return null;
  }
  const order = await getPendingOrder(ordersConfig, orderId);
  if (order) {
    memoryOrders.set(orderId, order);
  }
  return order;
}

/** Удаляет заказ из памяти и из pending. */
export async function deleteOrder(orderId) {
  memoryOrders.delete(orderId);
  if (ordersConfig) {
    await deletePendingOrder(ordersConfig, orderId);
  }
}
