/*
 * Карта файла:
 * - main — регистрирует Telegram webhook на URL Vercel
 */

import 'dotenv/config';

/** Устанавливает webhook Telegram на WEBHOOK_URL. */
async function main() {
  const token = process.env.BOT_TOKEN;
  const webhookUrl = process.env.WEBHOOK_URL;
  const secret = process.env.WEBHOOK_SECRET || '';

  if (!token || !webhookUrl) {
    throw new Error('Нужны BOT_TOKEN и WEBHOOK_URL (например https://your-app.vercel.app/api/webhook)');
  }

  const body = {
    url: webhookUrl,
    allowed_updates: [
      'message',
      'callback_query',
      'edited_message',
    ],
    drop_pending_updates: true,
  };

  if (secret) {
    body.secret_token = secret;
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  console.log(data);

  if (!data.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
