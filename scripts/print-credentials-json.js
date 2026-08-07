/*
 * Карта файла:
 * - main — печатает credentials одной строкой для Vercel env
 */

import fs from 'fs';
import path from 'path';

/** Печатает JSON service account одной строкой. */
function main() {
  const file = process.argv[2] || './kitepkana_credentials.json';
  const abs = path.resolve(file);
  const raw = fs.readFileSync(abs, 'utf8');
  const parsed = JSON.parse(raw);
  process.stdout.write(JSON.stringify(parsed));
  process.stderr.write(
    `\n\nСкопируйте строку выше в Vercel → Environment Variable → GOOGLE_CREDENTIALS_JSON\n`,
  );
}

main();
