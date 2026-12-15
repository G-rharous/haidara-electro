import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';

const { Pool } = pg;
const app = express();
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
if (!process.env.SESSION_SECRET || Buffer.byteLength(process.env.SESSION_SECRET) < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 bytes.');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const port = Number(process.env.PORT || 3000);
const sessionDurationSeconds = 8 * 60 * 60;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  const allowedOrigin = process.env.FRONTEND_ORIGIN;
  const origin = req.get('origin');
  if (origin && allowedOrigin && origin === allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '32kb' }));

const requestCounts = new Map();
setInterval(() => requestCounts.clear(), 60_000).unref();
function rateLimit(limit, windowLabel) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const current = requestCounts.get(key) || 0;
    if (current >= limit) return res.status(429).json({ error: `Trop de tentatives. Réessayez dans ${windowLabel}.` });
    requestCounts.set(key, current + 1);
    next();
  };
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function createSession(email) {
  const payload = Buffer.from(JSON.stringify({
    email,
    exp: Math.floor(Date.now() / 1000) + sessionDurationSeconds
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function requireAdmin(req, res, next) {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token || !process.env.SESSION_SECRET) {
    return res.status(401).json({ error: 'Authentification administrateur requise.' });
  }
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return res.status(401).json({ error: 'Session invalide.' });
  const expected = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('base64url');
  if (!safeEqual(signature, expected)) return res.status(401).json({ error: 'Session invalide.' });
  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return res.status(401).json({ error: 'Session invalide.' });
  }
  if (!claims.email || claims.exp <= Math.floor(Date.now() / 1000)) {
    return res.status(401).json({ error: 'Session expirée.' });
  }
  if (!process.env.ADMIN_EMAIL || !safeEqual(claims.email, process.env.ADMIN_EMAIL)) {
    return res.status(401).json({ error: 'Session invalide.' });
  }
  req.adminEmail = claims.email;
  next();
}

function validText(value, maxLength) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength;
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (error) {
    console.error('Health check failed:', error);
    res.status(503).json({ status: 'unavailable' });
  }
});

app.get('/api/products', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, name, description, image_url, price_xof, stock FROM products WHERE active = TRUE ORDER BY name'
    );
    res.json(rows);
  } catch (error) {
    console.error('Unable to load products:', error);
    res.status(500).json({ error: 'Impossible de charger les produits.' });
  }
});

app.get('/api/products/:id/reviews', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, customer_name, rating, body, created_at FROM reviews WHERE product_id = $1 ORDER BY created_at DESC LIMIT 50',
      [req.params.id]
    );
    res.json(rows);
  } catch (error) {
    console.error('Unable to load reviews:', error);
    res.status(500).json({ error: 'Impossible de charger les avis.' });
  }
});

app.post('/api/products/:id/reviews', rateLimit(5, 'une minute'), async (req, res) => {
  const { customerName, rating, body } = req.body ?? {};
  if (!validText(customerName, 80) || !Number.isInteger(rating) || rating < 1 || rating > 5 || !validText(body, 1000)) {
    return res.status(400).json({ error: 'Nom, note (1 à 5) et commentaire valides requis.' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO reviews (product_id, customer_name, rating, body)
       SELECT id, $2, $3, $4 FROM products WHERE id = $1 AND active = TRUE
       RETURNING id, customer_name, rating, body, created_at`,
      [req.params.id, customerName.trim(), rating, body.trim()]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Produit introuvable.' });
    res.status(201).json(rows[0]);
  } catch (error) {
    console.error('Unable to create review:', error);
    res.status(500).json({ error: 'Impossible d’enregistrer cet avis.' });
  }
});

app.get('/api/promotions', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, title, body, created_at FROM promotions WHERE active = TRUE ORDER BY created_at DESC'
    );
    res.json(rows);
  } catch (error) {
    console.error('Unable to load promotions:', error);
    res.status(500).json({ error: 'Impossible de charger les promotions.' });
  }
});

app.post('/api/orders', rateLimit(12, 'une minute'), async (req, res) => {
  const { customerName, customerPhone, paymentMethod, items } = req.body ?? {};
  if (!validText(customerName, 80) || !validText(customerPhone, 30) ||
      paymentMethod !== 'pickup' || !Array.isArray(items) ||
      items.length < 1 || items.length > 30) {
    return res.status(400).json({ error: 'Informations de commande invalides.' });
  }
  const quantities = new Map();
  for (const item of items) {
    if (!validText(item?.productId, 120) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      return res.status(400).json({ error: 'Un article de la commande est invalide.' });
    }
    item.productId = item.productId.trim();
    quantities.set(item.productId, (quantities.get(item.productId) || 0) + item.quantity);
    if (quantities.get(item.productId) > 20) {
      return res.status(400).json({ error: 'La quantité maximale par produit est de 20.' });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const normalizedItems = [];
    let total = 0;
    for (const [productId, quantity] of quantities) {
      const { rows } = await client.query(
        'SELECT id, name, price_xof, stock FROM products WHERE id = $1 AND active = TRUE FOR UPDATE',
        [productId]
      );
      const product = rows[0];
      if (!product || product.price_xof === null) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Un produit n’a pas encore de prix valide.' });
      }
      if (product.stock < quantity) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: `Stock insuffisant pour ${product.name}.` });
      }
      total += product.price_xof * quantity;
      normalizedItems.push({ productId, name: product.name, quantity, unitPriceXof: product.price_xof });
    }
    if (!Number.isSafeInteger(total)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Montant de commande invalide.' });
    }
    for (const item of normalizedItems) {
      await client.query('UPDATE products SET stock = stock - $2, updated_at = NOW() WHERE id = $1', [
        item.productId,
        item.quantity
      ]);
    }
    const { rows } = await client.query(
      `INSERT INTO orders (customer_name, customer_phone, items, total_xof, payment_method)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, total_xof, payment_status, order_status, created_at`,
      [customerName.trim(), customerPhone.trim(), JSON.stringify(normalizedItems), total, paymentMethod]
    );
    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Unable to create order:', error);
    res.status(500).json({ error: 'Impossible de créer la commande.' });
  } finally {
    client.release();
  }
});

app.post('/api/assistant', rateLimit(10, 'une minute'), async (req, res) => {
  if (!process.env.AI_API_URL || !process.env.AI_API_KEY || !process.env.AI_MODEL) {
    return res.status(503).json({ error: 'Assistant IA non configuré.' });
  }
  const question = req.body?.question;
  if (!validText(question, 1000)) return res.status(400).json({ error: 'Question invalide.' });
  try {
    const { rows } = await pool.query(
      'SELECT name, description, price_xof, stock FROM products WHERE active = TRUE ORDER BY name LIMIT 100'
    );
    const response = await fetch(process.env.AI_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL,
        messages: [
          {
            role: 'system',
            content: `Tu es le conseiller d’Aidara électro à Gourma-Rharous, Mali. Réponds uniquement en français, clairement et brièvement. Ne propose que les produits du catalogue ci-dessous. Ne jamais inventer de prix, de stock ou de caractéristique absente du catalogue. Pour une compatibilité ou une livraison incertaine, conseille de confirmer avec la boutique. Les commandes se retirent ou se paient à la boutique. Catalogue actuel : ${JSON.stringify(rows)}`
          },
          { role: 'user', content: question.trim() }
        ],
        max_tokens: 300
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      console.error('AI provider returned status:', response.status);
      return res.status(502).json({ error: 'Le service de conseil est momentanément indisponible.' });
    }
    const payload = await response.json();
    const answer = payload.choices?.[0]?.message?.content;
    if (typeof answer !== 'string' || !answer.trim()) {
      return res.status(502).json({ error: 'Le service de conseil a renvoyé une réponse invalide.' });
    }
    res.json({ answer: answer.trim() });
  } catch (error) {
    console.error('AI request failed:', error);
    res.status(502).json({ error: 'Impossible de contacter le conseiller IA.' });
  }
});

app.post('/api/admin/session', rateLimit(5, 'une minute'), (req, res) => {
  const email = req.body?.email;
  const password = req.body?.password;
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) {
    return res.status(503).json({ error: 'Authentification administrateur non configurée.' });
  }
  if (!safeEqual(email, process.env.ADMIN_EMAIL) || !safeEqual(password, process.env.ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Identifiants incorrects.' });
  }
  res.json({ token: createSession(email), expiresIn: sessionDurationSeconds });
});

app.get('/api/admin/summary', requireAdmin, async (_req, res) => {
  try {
    const [products, orders, reviews, promotions] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count, COALESCE(SUM(stock), 0)::int AS units, COUNT(*) FILTER (WHERE stock <= 3)::int AS low_stock FROM products WHERE active = TRUE'),
      pool.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(total_xof) FILTER (WHERE payment_status = 'paid'), 0)::bigint AS revenue_xof FROM orders`),
      pool.query('SELECT COUNT(*)::int AS count FROM reviews'),
      pool.query('SELECT COUNT(*)::int AS count FROM promotions WHERE active = TRUE')
    ]);
    res.json({
      products: products.rows[0],
      orders: orders.rows[0],
      reviews: reviews.rows[0],
      promotions: promotions.rows[0]
    });
  } catch (error) {
    console.error('Unable to load admin summary:', error);
    res.status(500).json({ error: 'Impossible de charger le tableau de bord.' });
  }
});

app.get('/api/admin/products', requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, name, description, image_url, price_xof, stock, active FROM products ORDER BY name'
    );
    res.json(rows);
  } catch (error) {
    console.error('Unable to load all products:', error);
    res.status(500).json({ error: 'Impossible de charger le catalogue administrateur.' });
  }
});

app.patch('/api/admin/products/:id', requireAdmin, async (req, res) => {
  const { priceXof, stock, active } = req.body ?? {};
  if ((priceXof !== undefined && (!Number.isSafeInteger(priceXof) || priceXof < 0)) ||
      (stock !== undefined && (!Number.isInteger(stock) || stock < 0)) ||
      (active !== undefined && typeof active !== 'boolean') ||
      (priceXof === undefined && stock === undefined && active === undefined)) {
    return res.status(400).json({ error: 'Prix, stock ou statut invalide.' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE products SET
        price_xof = COALESCE($2, price_xof),
        stock = COALESCE($3, stock),
        active = COALESCE($4, active),
        updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, description, image_url, price_xof, stock, active`,
      [req.params.id, priceXof ?? null, stock ?? null, active ?? null]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Produit introuvable.' });
    res.json(rows[0]);
  } catch (error) {
    console.error('Unable to update product:', error);
    res.status(500).json({ error: 'Impossible de modifier le produit.' });
  }
});

app.post('/api/admin/promotions', requireAdmin, async (req, res) => {
  const { title, body } = req.body ?? {};
  if (!validText(title, 120) || !validText(body, 1000)) {
    return res.status(400).json({ error: 'Titre et contenu de promotion valides requis.' });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO promotions (title, body) VALUES ($1, $2) RETURNING id, title, body, created_at',
      [title.trim(), body.trim()]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    console.error('Unable to create promotion:', error);
    res.status(500).json({ error: 'Impossible de publier la promotion.' });
  }
});

app.get('/api/admin/orders', requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, customer_name, customer_phone, items, total_xof, payment_method, payment_status, order_status, created_at FROM orders ORDER BY created_at DESC LIMIT 100'
    );
    res.json(rows);
  } catch (error) {
    console.error('Unable to load orders:', error);
    res.status(500).json({ error: 'Impossible de charger les commandes.' });
  }
});

app.patch('/api/admin/orders/:id', requireAdmin, async (req, res) => {
  const { orderStatus, paymentStatus } = req.body ?? {};
  const validOrderStatuses = ['pending', 'confirmed', 'ready', 'completed', 'cancelled'];
  const validPaymentStatuses = ['pending', 'paid', 'failed', 'refunded'];
  if ((orderStatus !== undefined && !validOrderStatuses.includes(orderStatus)) ||
      (paymentStatus !== undefined && !validPaymentStatuses.includes(paymentStatus)) ||
      (orderStatus === undefined && paymentStatus === undefined)) {
    return res.status(400).json({ error: 'Statut de commande ou de paiement invalide.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: currentRows } = await client.query(
      'SELECT id, items, order_status, payment_status FROM orders WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    const current = currentRows[0];
    if (!current) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Commande introuvable.' });
    }
    if (current.order_status === 'cancelled' && orderStatus && orderStatus !== 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Une commande annulée ne peut pas être réactivée.' });
    }
    if (current.order_status === 'cancelled' && paymentStatus === 'paid') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Une commande annulée ne peut pas être marquée comme payée.' });
    }
    if (orderStatus === 'cancelled' && current.order_status !== 'cancelled') {
      for (const item of current.items) {
        await client.query('UPDATE products SET stock = stock + $2, updated_at = NOW() WHERE id = $1', [
          item.productId,
          item.quantity
        ]);
      }
    }
    const { rows } = await client.query(
      `UPDATE orders SET order_status = COALESCE($2, order_status),
        payment_status = COALESCE($3, payment_status)
       WHERE id = $1
       RETURNING id, order_status, payment_status`,
      [req.params.id, orderStatus ?? null, paymentStatus ?? null]
    );
    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Unable to update order:', error);
    res.status(500).json({ error: 'Impossible de modifier la commande.' });
  } finally {
    client.release();
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Corps JSON invalide.' });
  }
  console.error('Unhandled API error:', error);
  res.status(500).json({ error: 'Erreur interne du serveur.' });
});

app.listen(port, () => {
  console.log(`Aidara électro API listening on port ${port}`);
});
