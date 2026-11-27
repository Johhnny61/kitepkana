import QRCode from 'qrcode';

/**
 * Извлекает исходный ELQR payload из ссылки или строки.
 */
function extractRawPayload(baseLinkOrPayload) {
  let raw = String(baseLinkOrPayload ?? '').trim()
    .replace(/^["']|["']$/g, '');

  if (!raw) {
    throw new Error('BASE_ELQR не задан');
  }

  if (raw.includes('qr=')) {
    try {
      const url = new URL(raw);
      const qr = url.searchParams.get('qr');

      if (qr) {
        raw = qr;
      }
    } catch {
      const match = raw.match(/[?&]qr=([^&]+)/);

      if (match) {
        raw = decodeURIComponent(match[1]);
      }
    }
  }

  if (raw.includes('#')) {
    raw = raw.split('#', 2)[1];
  }

  return decodeURIComponent(raw).trim();
}

/**
 * Разбирает TLV-структуру ELQR.
 */
function parseTlvBlock(value) {
  const tags = {};
  let index = 0;

  while (index < value.length) {
    const tag = value.slice(index, index + 2);
    const lengthText = value.slice(index + 2, index + 4);

    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lengthText)) {
      throw new Error(`Некорректная TLV-структура на позиции ${index}`);
    }

    const length = Number(lengthText);
    const start = index + 4;
    const end = start + length;

    if (end > value.length) {
      throw new Error(`Некорректная длина TLV-тега ${tag}`);
    }

    tags[tag] = value.slice(start, end);
    index = end;
  }

  return tags;
}

/**
 * Формирует TLV-структуру.
 */
function buildTlvBlock(tags, keysOrder = Object.keys(tags)) {
  return keysOrder
    .filter((tag) => tags[tag] !== undefined)
    .map((tag) => {
      const value = String(tags[tag]);
      const length = Buffer.byteLength(value, 'utf8');

      if (length > 99) {
        throw new Error(`Значение TLV-тега ${tag} слишком длинное`);
      }

      return `${tag}${String(length).padStart(2, '0')}${value}`;
    })
    .join('');
}

/**
 * CRC16-CCITT-FALSE.
 */
function crc16CcittFalse(data) {
  let crc = 0xffff;

  for (const byte of Buffer.from(data, 'utf8')) {
    crc ^= byte << 8;

    for (let i = 0; i < 8; i++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }

  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Создаёт платёжный ELQR payload с заданной суммой.
 *
 * amountSom — сумма в сомах.
 */
export function generateElqrPayload(
  baseElqr,
  amountSom,
  phoneOverride = null,
  forceNoAmount = false,
) {
  const raw = extractRawPayload(baseElqr);

  const cleanPayload = raw.replace(/6304[0-9a-fA-F]{4}$/, '');

  const tags = parseTlvBlock(cleanPayload);

  // При необходимости меняем номер получателя.
  if (phoneOverride && tags['32']) {
    const subTags = parseTlvBlock(tags['32']);

    if (subTags['10'] && subTags['10'].length === 12) {
      subTags['10'] = phoneOverride;
      tags['32'] = buildTlvBlock(subTags);
    }
  }

  if (Number(amountSom) > 0 && !forceNoAmount) {
    // Сумма указывается в тыйынах.
    tags['54'] = String(Math.round(Number(amountSom) * 100));
  } else {
    delete tags['54'];
    tags['01'] = '11';
  }

  const orderedKeys = Object.keys(tags);

  if (tags['54'] && tags['53']) {
    orderedKeys.splice(orderedKeys.indexOf('54'), 1);

    const index53 = orderedKeys.indexOf('53');
    orderedKeys.splice(index53 + 1, 0, '54');
  }

  const body = buildTlvBlock(tags, orderedKeys);
  const bodyWithCrc = `${body}6304`;

  return bodyWithCrc + crc16CcittFalse(bodyWithCrc);
}

/**
 * Генерирует PNG QR-код.
 *
 * По параметрам соответствует базовой конфигурации
 * Python-генератора:
 * - error correction H;
 * - box_size 16;
 * - border 3.
 *
 * Возвращает Buffer.
 */
export async function generateQrPngBuffer(data) {
  if (!data || typeof data !== 'string') {
    throw new Error('Для генерации QR передана пустая строка');
  }

  const buffer = await QRCode.toBuffer(data, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 3,
    scale: 16,
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Не удалось сформировать PNG QR-кода');
  }

  return buffer;
}
