import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const here = path.dirname(fileURLToPath(import.meta.url));
const html = await fs.readFile(path.join(here, '..', '..', 'index.html'), 'utf8');

function decodeHtml(value) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function slug(value) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120);
}

const products = [];
for (const [, card] of html.matchAll(/<article>([\s\S]*?)<\/article>/g)) {
  const rawName = card.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1]?.replace(/<[^>]+>/g, '').trim();
  const description = card.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1]?.replace(/<[^>]+>/g, '').trim();
  const image = card.match(/<img[^>]+src="([^"]+)"/)?.[1];
  if (!rawName || !image) continue;
  const name = decodeHtml(rawName);
  products.push({
    id: slug(name),
    name,
    description: decodeHtml(description || ''),
    image
  });
}
if (products.length === 0) throw new Error('No products found in index.html.');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  await pool.query('BEGIN');
  for (const product of products) {
    await pool.query(
      `INSERT INTO products (id, name, description, image_url)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, description = EXCLUDED.description,
         image_url = EXCLUDED.image_url, updated_at = NOW()`,
      [product.id, product.name, product.description, product.image]
    );
  }
  await pool.query('COMMIT');
  console.log(`Imported ${products.length} catalog products. Prices and stocks remain unset/zero until entered in admin.`);
} catch (error) {
  await pool.query('ROLLBACK');
  throw error;
} finally {
  await pool.end();
}
