/*
 * Карта файла:
 * - generateQrPngBuffer — PNG-буфер QR-кода по строке (ссылке Mbank)
 */

import QRCode from 'qrcode';

/** Генерирует PNG-буфер QR-кода для переданной ссылки оплаты. */
export async function generateQrPngBuffer(data) {
  return QRCode.toBuffer(String(data), {
    type: 'png',
    width: 512,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}
