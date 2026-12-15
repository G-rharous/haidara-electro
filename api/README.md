# Aidara électro API

The storefront is hosted on GitHub Pages; this API is a separate Node.js service for Render with a managed PostgreSQL database.

## Local setup

1. Create a PostgreSQL database and set `DATABASE_URL`.
2. Set `FRONTEND_ORIGIN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and a random `SESSION_SECRET` of at least 32 bytes.
3. From this directory, run `npm install`, `npm run db:setup`, `npm run catalog:import`, then `npm start`.
4. Set the `api-base-url` meta tag in `../index.html` to `http://localhost:3000/api` while testing locally.
5. Open `/api/health` to verify the API and database connection.

`catalog:import` reads the existing product cards from `index.html`. It preserves prices and stock on re-import; new products start with no price and zero stock. Enter the real prices and stock in the admin panel before accepting online orders.

## Render deployment

Create a PostgreSQL database and a Node web service from this repository. Set the service root directory to `api`, build command to `npm ci`, and start command to `npm start`. Add the environment variables from `.env.example` in the Render dashboard; do not commit secrets. Set `FRONTEND_ORIGIN` to the exact deployed storefront origin. After deployment, run `npm run db:setup` and `npm run catalog:import` in the service shell, then set the API URL in the `api-base-url` meta tag in `index.html` to `https://<your-service>.onrender.com/api`.

The admin account is configured through `ADMIN_EMAIL` and `ADMIN_PASSWORD`; use a unique, long password and rotate it in Render if it is exposed. `SESSION_SECRET` must be a separately generated random value of at least 32 bytes.

## Current integration status

- Catalog, inventory, customer reviews, order creation, admin summaries, product price/stock editing, order status updates, promotions, and an AI proxy are implemented.
- Pickup orders are accepted only when prices are set and stock is available. The API calculates totals and reserves inventory transactionally; cancelling an order restores stock.
- Online checkout currently accepts pickup-and-pay-at-store orders only. No online payment provider is configured.
- The AI adviser requires an OpenAI-compatible endpoint, API key, and model in server environment variables. The key stays on the server.
- Promotion notifications currently use browser notifications while the storefront is open; delivery when the site is closed requires a push service and VAPID configuration.

## API routes

Public: `GET /api/health`, `GET /api/products`, `GET /api/products/:id/reviews`, `POST /api/products/:id/reviews`, `GET /api/promotions`, `POST /api/orders`, `POST /api/assistant`.

Admin: `POST /api/admin/session`, `GET /api/admin/summary`, `GET /api/admin/products`, `PATCH /api/admin/products/:id`, `GET /api/admin/orders`, `PATCH /api/admin/orders/:id`, `POST /api/admin/promotions`. Admin routes require a bearer session returned by the session endpoint.
