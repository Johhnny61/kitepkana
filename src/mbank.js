/*
 * Карта файла:
 * - crc16Ccitt — CRC-16/CCITT-FALSE для EMV QR
 * - buildAmountField — TLV-поле 54 с суммой в тыйнах
 * - buildMbankUrl — ссылка Mbank с нужной суммой
 */

const MBANK_PREFIX =
  '00020101021132500012c2c.mbank.kg0102021012996555874306120211130211520499995303417';
const MBANK_BASE_URL = 'https://app.mbank.kg/qr/#';

/** Считает CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) для EMV QR payload. */
function crc16Ccitt(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toLowerCase().padStart(4, '0');
}

/** Собирает TLV-поле 54: сумма в тыйнах (сом * 100) без точки. */
function buildAmountField(priceSom) {
  const tyiyn = Math.round(Number(priceSom) * 100);
  if (!Number.isFinite(tyiyn) || tyiyn <= 0) {
    throw new Error('Некорректная сумма для Mbank QR');
  }
  const value = String(tyiyn);
  const length = String(value.length).padStart(2, '0');
  return `54${length}${value}`;
}

/** Собирает полный URL оплаты Mbank для заданной цены в сомах. */
export function buildMbankUrl(priceSom) {
  const amountField = buildAmountField(priceSom);
  const payloadWithoutCrc = `${MBANK_PREFIX}${amountField}6304`;
  const crc = crc16Ccitt(payloadWithoutCrc);
  return `${MBANK_BASE_URL}${payloadWithoutCrc}${crc}`;
}
