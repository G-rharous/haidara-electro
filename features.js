(() => {
  'use strict';

  const apiBase = (document.querySelector('meta[name="api-base-url"]')?.content || '').replace(/\/+$/, '');
  const phone = '22391231029';
  const keys = {
    cart: 'haidara-cart',
    favorites: 'haidara-favorites',
    compare: 'haidara-compare',
    promoSeen: 'haidara-promo-seen',
    promoBaseline: 'haidara-promo-baseline',
    adminToken: 'haidara-admin-session'
  };
  const products = new Map();
  const savedCart = readStore(keys.cart, {});
  const cart = savedCart && typeof savedCart === 'object' && !Array.isArray(savedCart) ? savedCart : {};
  const savedFavorites = readStore(keys.favorites, []);
  const favorites = new Set(Array.isArray(savedFavorites) ? savedFavorites.filter((id) => typeof id === 'string') : []);
  const savedComparison = readStore(keys.compare, []);
  const comparison = new Set(Array.isArray(savedComparison) ? savedComparison.filter((id) => typeof id === 'string') : []);
  let notificationsEnabled = 'Notification' in window && Notification.permission === 'granted';
  let initialized = false;

  function readStore(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || 'null');
      return value ?? fallback;
    } catch (error) {
      console.error(`Unable to read ${key}:`, error);
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.error(`Unable to save ${key}:`, error);
      showMessage('Impossible d’enregistrer vos préférences sur cet appareil.', true);
    }
  }

  async function request(path, options = {}) {
    if (!apiBase) throw new Error('Le backend n’est pas encore configuré. Ajoutez son URL dans index.html.');
    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...options.headers
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Erreur serveur (${response.status}).`);
    return payload;
  }

  function showMessage(message, isError = false) {
    let node = document.querySelector('#feature-live-message');
    if (!node) {
      node = document.createElement('div');
      node.id = 'feature-live-message';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      Object.assign(node.style, {
        position: 'fixed', zIndex: '100', left: '50%', bottom: '24px', transform: 'translateX(-50%)',
        maxWidth: 'min(92vw, 560px)', padding: '12px 16px', borderRadius: '12px',
        background: '#101a2b', color: '#fff', boxShadow: '0 8px 28px rgba(0,0,0,.2)'
      });
      document.body.append(node);
    }
    node.textContent = message;
    node.style.background = isError ? '#b42318' : '#101a2b';
    node.hidden = false;
    clearTimeout(showMessage.timer);
    showMessage.timer = setTimeout(() => { node.hidden = true; }, 4500);
  }

  function makeButton(text, handler, className = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (className) button.className = className;
    button.addEventListener('click', handler);
    return button;
  }

  function addProductControls() {
    if (initialized) return;
    const section = document.querySelector('#produits');
    const intro = section?.querySelector(':scope > p');
    const cards = [...document.querySelectorAll('.cards article')];
    if (!section || !intro || !cards.length) return;
    initialized = true;

    const toolbar = document.createElement('div');
    toolbar.className = 'feature-toolbar';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Rechercher un produit…';
    search.setAttribute('aria-label', 'Rechercher un produit');
    search.addEventListener('input', () => {
      const query = search.value.trim().toLocaleLowerCase('fr');
      cards.forEach((card) => {
        card.hidden = !card.textContent.toLocaleLowerCase('fr').includes(query);
      });
    });
    toolbar.append(search);
    toolbar.append(
      makeButton('Panier (0)', openCart, 'feature-button'),
      makeButton('Favoris (0)', () => openProductList('Favoris', [...favorites]), 'feature-button'),
      makeButton('Comparer (0)', () => openProductList('Comparateur', [...comparison]), 'feature-button'),
      makeButton('Promotions', openPromotions, 'feature-button'),
      makeButton('Admin', openAdmin, 'feature-button'),
      makeButton('Conseiller IA', openAssistant, 'feature-button')
    );
    intro.after(toolbar);

    cards.forEach((card) => {
      const anchor = card.querySelector('a');
      const title = card.querySelector('h3')?.textContent?.trim();
      const image = card.querySelector('img')?.getAttribute('src') || '';
      const description = card.querySelector('p')?.textContent?.trim() || '';
      if (!anchor || !title) return;
      const id = slug(title);
      card.dataset.productId = id;
      products.set(id, { id, name: title, image, description });
      const actions = document.createElement('div');
      actions.className = 'product-actions';
      actions.append(
        makeButton('Ajouter au panier', () => addToCart(id)),
        makeButton(favorites.has(id) ? '♥ Favori' : '♡ Favori', () => toggleFavorite(id)),
        makeButton(comparison.has(id) ? 'Retirer comparaison' : 'Comparer', () => toggleComparison(id)),
        makeButton('Avis', () => openReviews(id))
      );
      anchor.after(actions);
      const meta = document.createElement('p');
      meta.className = 'product-meta product-meta--unavailable';
      meta.dataset.productMeta = id;
      meta.textContent = 'Prix et stock à confirmer en boutique';
      actions.after(meta);
    });
    updateToolbarCounts();
    loadCatalog();
    checkPromotions();
    window.setInterval(checkPromotions, 10 * 60 * 1000);
  }

  function slug(text) {
    return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120);
  }

  async function loadCatalog() {
    if (!apiBase) return;
    try {
      const catalog = await request('/products');
      catalog.forEach((product) => {
        products.set(product.id, { ...products.get(product.id), ...product });
        const meta = document.querySelector(`[data-product-meta="${CSS.escape(product.id)}"]`);
        if (meta) {
          meta.textContent = product.price_xof === null
            ? 'Prix à définir — contactez la boutique'
            : `${Number(product.price_xof).toLocaleString('fr-FR')} F CFA · ${product.stock} en stock`;
          meta.classList.toggle('product-meta--unavailable', product.price_xof === null || product.stock < 1);
        }
      });
    } catch (error) {
      console.error('Catalog API unavailable:', error);
      showMessage(error.message, true);
    }
  }

  function updateToolbarCounts() {
    const count = Object.values(cart).reduce((total, quantity) => total + quantity, 0);
    const buttons = document.querySelectorAll('.feature-toolbar .feature-button');
    if (buttons[0]) buttons[0].textContent = `Panier (${count})`;
    if (buttons[1]) buttons[1].textContent = `Favoris (${favorites.size})`;
    if (buttons[2]) buttons[2].textContent = `Comparer (${comparison.size})`;
  }

  function toggleFavorite(id) {
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    writeStore(keys.favorites, [...favorites]);
    updateToolbarCounts();
    const button = document.querySelector(`[data-product-id="${CSS.escape(id)}"] .product-actions button:nth-child(2)`);
    if (button) button.textContent = favorites.has(id) ? '♥ Favori' : '♡ Favori';
  }

  function toggleComparison(id) {
    if (comparison.has(id)) comparison.delete(id);
    else if (comparison.size >= 4) return showMessage('Comparez au maximum quatre produits.', true);
    else comparison.add(id);
    writeStore(keys.compare, [...comparison]);
    updateToolbarCounts();
    const button = document.querySelector(`[data-product-id="${CSS.escape(id)}"] .product-actions button:nth-child(3)`);
    if (button) button.textContent = comparison.has(id) ? 'Retirer comparaison' : 'Comparer';
    openProductList('Comparateur', [...comparison]);
  }

  function addToCart(id) {
    const product = products.get(id);
    if (!product) return;
    if (product.price_xof !== undefined && product.price_xof !== null && product.stock < (cart[id] || 0) + 1) {
      return showMessage('Stock insuffisant pour ce produit.', true);
    }
    cart[id] = (cart[id] || 0) + 1;
    writeStore(keys.cart, cart);
    updateToolbarCounts();
    showMessage(`${product.name} ajouté au panier.`);
  }

  function openPanel(title) {
    document.querySelectorAll('.feature-overlay').forEach((existing) => existing.remove());
    const overlay = document.createElement('div');
    overlay.className = 'feature-overlay';
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.remove();
    });
    const panel = document.createElement('section');
    panel.className = 'feature-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', title);
    const top = document.createElement('div');
    top.className = 'feature-panel__top';
    const heading = document.createElement('h2');
    heading.textContent = title;
    const close = makeButton('×', () => overlay.remove(), 'feature-panel__close');
    close.setAttribute('aria-label', 'Fermer');
    top.append(heading, close);
    panel.append(top);
    overlay.append(panel);
    document.body.append(overlay);
    close.focus();
    return { overlay, panel };
  }

  function openProductList(title, ids) {
    const { panel } = openPanel(title);
    if (!ids.length) {
      const empty = document.createElement('p');
      empty.className = 'feature-muted';
      empty.textContent = 'Aucun produit pour le moment.';
      panel.append(empty);
      return;
    }
    if (title === 'Comparateur') {
      const selected = ids.map((id) => products.get(id)).filter(Boolean);
      const table = document.createElement('table');
      table.style.width = '100%';
      table.style.borderCollapse = 'collapse';
      const header = document.createElement('tr');
      const blank = document.createElement('th');
      blank.textContent = 'Détail';
      header.append(blank);
      selected.forEach((product) => {
        const cell = document.createElement('th');
        cell.textContent = product.name;
        header.append(cell);
      });
      table.append(header);
      [
        ['Description', (product) => product.description || '—'],
        ['Prix', (product) => product.price_xof == null ? 'À confirmer' : `${Number(product.price_xof).toLocaleString('fr-FR')} F CFA`],
        ['Stock', (product) => product.stock === undefined ? 'À confirmer' : String(product.stock)]
      ].forEach(([label, valueFor]) => {
        const row = document.createElement('tr');
        const rowHeading = document.createElement('th');
        rowHeading.textContent = label;
        row.append(rowHeading);
        selected.forEach((product) => {
          const cell = document.createElement('td');
          cell.textContent = valueFor(product);
          cell.style.padding = '10px';
          cell.style.borderTop = '1px solid #eaecf0';
          row.append(cell);
        });
        table.append(row);
      });
      panel.append(table);
      return;
    }
    const list = document.createElement('div');
    list.className = 'feature-list';
    ids.forEach((id) => {
      const product = products.get(id);
      if (!product) return;
      const row = document.createElement('div');
      row.className = 'feature-row';
      const name = document.createElement('span');
      name.className = 'feature-row__name';
      name.textContent = product.name;
      const detail = document.createElement('span');
      detail.textContent = product.price_xof == null ? 'Prix à confirmer' : `${Number(product.price_xof).toLocaleString('fr-FR')} F CFA`;
      row.append(name, detail);
      list.append(row);
    });
    panel.append(list);
  }

  function openCart() {
    const { panel } = openPanel('Votre panier');
    const ids = Object.keys(cart);
    if (!ids.length) {
      const empty = document.createElement('p');
      empty.className = 'feature-muted';
      empty.textContent = 'Votre panier est vide.';
      panel.append(empty);
      return;
    }
    const list = document.createElement('div');
    list.className = 'feature-list';
    let total = 0;
    ids.forEach((id) => {
      const product = products.get(id);
      if (!product) return;
      const row = document.createElement('div');
      row.className = 'feature-row';
      const name = document.createElement('span');
      name.className = 'feature-row__name';
      name.textContent = `${product.name} × ${cart[id]}`;
      const unit = Number(product.price_xof);
      if (Number.isSafeInteger(unit)) total += unit * cart[id];
      const minus = makeButton('−', () => {
        cart[id] = Math.max(1, cart[id] - 1);
        writeStore(keys.cart, cart);
        updateToolbarCounts();
        openCart();
      });
      const plus = makeButton('+', () => {
        if (Number.isSafeInteger(product.stock) && cart[id] >= product.stock) {
          return showMessage('Stock insuffisant pour ce produit.', true);
        }
        cart[id] = (cart[id] || 0) + 1;
        writeStore(keys.cart, cart);
        updateToolbarCounts();
        openCart();
      });
      const remove = makeButton('Retirer', () => {
        delete cart[id];
        writeStore(keys.cart, cart);
        updateToolbarCounts();
        openCart();
      });
      row.append(name, minus, document.createTextNode(String(cart[id])), plus, remove);
      list.append(row);
    });
    panel.append(list);
    const sum = document.createElement('p');
    sum.className = 'feature-row__name';
    sum.textContent = total ? `Total estimé : ${total.toLocaleString('fr-FR')} F CFA` : 'Prix confirmés à la boutique.';
    panel.append(sum);

    const form = document.createElement('form');
    form.className = 'feature-form';
    form.innerHTML = '<label>Votre nom<input name="name" required maxlength="80"></label><label>Téléphone<input name="phone" required maxlength="30" autocomplete="tel"></label><p class="feature-muted">Règlement à la boutique.</p><button class="feature-primary">Commander</button>';
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = new FormData(form);
      if (!apiBase) {
        const orderLines = ids.map((id) => `${products.get(id)?.name || id} × ${cart[id]}`).join('\n');
        const message = [
          'Bonjour, je souhaite commander :',
          orderLines,
          `Nom : ${values.get('name')}`,
          `Téléphone : ${values.get('phone')}`,
          'Merci de confirmer le prix et la disponibilité.'
        ].join('\n');
        const link = document.createElement('a');
        link.href = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.click();
        showMessage('Votre commande est préparée sur WhatsApp; la boutique doit confirmer le prix et la disponibilité.');
        return;
      }
      try {
        const order = await request('/orders', {
          method: 'POST',
          body: JSON.stringify({
            customerName: values.get('name'),
            customerPhone: values.get('phone'),
            paymentMethod: 'pickup',
            items: ids.map((productId) => ({ productId, quantity: cart[productId] }))
          })
        });
        Object.keys(cart).forEach((id) => delete cart[id]);
        writeStore(keys.cart, cart);
        updateToolbarCounts();
        panel.replaceChildren();
        const success = document.createElement('p');
        success.textContent = `Commande #${order.id} enregistrée. La boutique vous contactera pour confirmer.`;
        panel.append(success, makeButton('Fermer', () => document.querySelector('.feature-overlay')?.remove(), 'feature-primary'));
        loadCatalog();
      } catch (error) {
        showMessage(error.message, true);
      }
    });
    panel.append(form);
  }

  async function openReviews(id) {
    const product = products.get(id);
    const { panel } = openPanel(`Avis — ${product?.name || 'Produit'}`);
    const list = document.createElement('div');
    list.className = 'feature-list';
    panel.append(list);
    try {
      const reviews = await request(`/products/${encodeURIComponent(id)}/reviews`);
      if (!reviews.length) list.textContent = 'Aucun avis pour le moment.';
      reviews.forEach((review) => {
        const row = document.createElement('div');
        row.className = 'feature-row';
        const content = document.createElement('span');
        content.textContent = `${'★'.repeat(review.rating)} ${review.customer_name} — ${review.body}`;
        row.append(content);
        list.append(row);
      });
    } catch (error) {
      list.textContent = error.message;
      list.classList.add('feature-error');
    }
    const form = document.createElement('form');
    form.className = 'feature-form';
    form.innerHTML = '<label>Votre nom<input name="name" required maxlength="80"></label><label>Note<select name="rating"><option value="5">5 étoiles</option><option value="4">4 étoiles</option><option value="3">3 étoiles</option><option value="2">2 étoiles</option><option value="1">1 étoile</option></select></label><label>Votre avis<textarea name="body" required maxlength="1000"></textarea></label><button class="feature-primary">Publier mon avis</button>';
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = new FormData(form);
      try {
        await request(`/products/${encodeURIComponent(id)}/reviews`, {
          method: 'POST',
          body: JSON.stringify({
            customerName: values.get('name'),
            rating: Number(values.get('rating')),
            body: values.get('body')
          })
        });
        openReviews(id);
      } catch (error) {
        showMessage(error.message, true);
      }
    });
    panel.append(form);
  }

  async function openPromotions() {
    const { panel } = openPanel('Promotions');
    const list = document.createElement('div');
    list.className = 'feature-list';
    panel.append(list);
    try {
      const promotions = await request('/promotions');
      if (!promotions.length) list.textContent = 'Aucune promotion publiée pour le moment.';
      promotions.forEach((promotion) => {
        const item = document.createElement('div');
        item.className = 'feature-row';
        const text = document.createElement('span');
        text.textContent = `${promotion.title} — ${promotion.body}`;
        item.append(text);
        list.append(item);
      });
    } catch (error) {
      list.textContent = error.message;
      list.classList.add('feature-error');
    }
    const form = document.createElement('form');
    form.className = 'feature-form';
    form.innerHTML = '<p>Recevez les promotions dans ce navigateur (notification si autorisée).</p><button class="feature-primary">Activer les notifications</button>';
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!('Notification' in window)) return showMessage('Les notifications ne sont pas prises en charge sur cet appareil.', true);
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return showMessage('Autorisation de notification refusée.', true);
      notificationsEnabled = true;
      showMessage('Notifications de promotions activées sur cet appareil.');
      checkPromotions();
    });
    panel.append(form);
  }

  async function checkPromotions() {
    if (!apiBase) return;
    try {
      const promotions = await request('/promotions');
      const seen = new Set(readStore(keys.promoSeen, []));
      const firstCheck = readStore(keys.promoBaseline, false) !== true;
      for (const promotion of promotions) {
        if (seen.has(promotion.id)) continue;
        if (!firstCheck && notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
          if ('serviceWorker' in navigator) {
            const registration = await navigator.serviceWorker.ready;
            await registration.showNotification(promotion.title, {
              body: promotion.body,
              icon: './icons/icon-192.png'
            });
          } else {
            new Notification(promotion.title, { body: promotion.body, icon: './icons/icon-192.png' });
          }
        }
        seen.add(promotion.id);
      }
      writeStore(keys.promoSeen, [...seen]);
      if (firstCheck) writeStore(keys.promoBaseline, true);
    } catch (error) {
      console.error('Unable to check promotions:', error);
    }
  }

  async function openAssistant() {
    const { panel } = openPanel('Conseiller Aidara');
    const answer = document.createElement('p');
    answer.className = 'feature-muted';
    answer.textContent = 'Posez une question sur les produits; les réponses dépendent de la configuration du service IA.';
    panel.append(answer);
    const form = document.createElement('form');
    form.className = 'feature-form';
    form.innerHTML = '<label>Votre question<textarea name="question" required maxlength="1000"></textarea></label><button class="feature-primary">Demander un conseil</button>';
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        const result = await request('/assistant', {
          method: 'POST',
          body: JSON.stringify({ question: new FormData(form).get('question') })
        });
        answer.textContent = result.answer;
        answer.className = '';
      } catch (error) {
        answer.textContent = error.message;
        answer.className = 'feature-error';
      } finally {
        button.disabled = false;
      }
    });
    panel.append(form);
  }

  async function openAdmin() {
    const { panel } = openPanel('Tableau de bord administrateur');
    const content = document.createElement('div');
    panel.append(content);
    let token = sessionStorage.getItem(keys.adminToken);
    if (!token) {
      const form = document.createElement('form');
      form.className = 'feature-form';
      form.innerHTML = '<label>E-mail administrateur<input name="email" type="email" required autocomplete="username"></label><label>Mot de passe<input name="password" type="password" required autocomplete="current-password"></label><button class="feature-primary">Connexion</button>';
      content.append(form);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const values = new FormData(form);
        try {
          const result = await request('/admin/session', {
            method: 'POST',
            body: JSON.stringify({ email: values.get('email'), password: values.get('password') })
          });
          token = result.token;
          sessionStorage.setItem(keys.adminToken, token);
          renderAdmin(content, token);
        } catch (error) {
          showMessage(error.message, true);
        }
      });
      return;
    }
    renderAdmin(content, token);
  }

  async function renderAdmin(content, token) {
    content.replaceChildren();
    const status = document.createElement('p');
    status.textContent = 'Chargement du tableau de bord…';
    content.append(status);
    try {
      const [summary, catalog, orders] = await Promise.all([
        request('/admin/summary', { token }),
        request('/admin/products', { token }),
        request('/admin/orders', { token })
      ]);
      status.textContent = `Produits : ${summary.products.count} · unités en stock : ${summary.products.units} · stocks bas : ${summary.products.low_stock} · commandes : ${summary.orders.count} · chiffre encaissé : ${Number(summary.orders.revenue_xof).toLocaleString('fr-FR')} F CFA · avis : ${summary.reviews.count}`;
      const list = document.createElement('div');
      list.className = 'feature-list';
      catalog.forEach((product) => {
        const form = document.createElement('form');
        form.className = 'admin-product';
        const image = document.createElement('img');
        image.className = 'feature-product-image';
        image.src = product.image_url;
        image.alt = '';
        const name = document.createElement('span');
        name.className = 'feature-row__name';
        name.textContent = product.name;
        const price = document.createElement('input');
        price.type = 'number';
        price.min = '0';
        price.step = '1';
        price.required = true;
        price.placeholder = 'Prix CFA';
        price.value = product.price_xof ?? '';
        price.setAttribute('aria-label', `Prix de ${product.name}`);
        const stock = document.createElement('input');
        stock.type = 'number';
        stock.min = '0';
        stock.step = '1';
        stock.value = product.stock;
        stock.setAttribute('aria-label', `Stock de ${product.name}`);
        const active = document.createElement('label');
        active.textContent = 'Visible';
        const activeInput = document.createElement('input');
        activeInput.type = 'checkbox';
        activeInput.checked = product.active;
        active.append(activeInput);
        const save = makeButton('Enregistrer', async (event) => {
          event.preventDefault();
          try {
            await request(`/admin/products/${encodeURIComponent(product.id)}`, {
              method: 'PATCH',
              token,
              body: JSON.stringify({
                priceXof: Number(price.value),
                stock: Number(stock.value),
                active: activeInput.checked
              })
            });
            showMessage(`${product.name} mis à jour.`);
            loadCatalog();
          } catch (error) {
            showMessage(error.message, true);
          }
        });
        form.append(image, name, price, stock, active, save);
        list.append(form);
      });
      content.append(list);
      const offerForm = document.createElement('form');
      offerForm.className = 'feature-form';
      offerForm.innerHTML = '<h3>Publier une promotion</h3><label>Titre<input name="title" required maxlength="120"></label><label>Message<textarea name="body" required maxlength="1000"></textarea></label><button class="feature-primary">Publier</button>';
      offerForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const values = new FormData(offerForm);
        try {
          await request('/admin/promotions', {
            method: 'POST',
            token,
            body: JSON.stringify({ title: values.get('title'), body: values.get('body') })
          });
          offerForm.reset();
          showMessage('Promotion publiée.');
        } catch (error) {
          showMessage(error.message, true);
        }
      });
      content.append(offerForm);
      const orderTitle = document.createElement('h3');
      orderTitle.textContent = 'Commandes récentes';
      content.append(orderTitle);
      orders.forEach((order) => {
        const row = document.createElement('div');
        row.className = 'feature-row';
        const info = document.createElement('span');
        const itemSummary = Array.isArray(order.items)
          ? order.items.map((item) => `${item.name || item.productId} × ${item.quantity}`).join(', ')
          : '';
        info.textContent = `#${order.id} · ${order.customer_name} · ${order.customer_phone} · ${itemSummary} · ${Number(order.total_xof).toLocaleString('fr-FR')} F CFA · ${order.order_status}/${order.payment_status}`;
        const status = document.createElement('select');
        status.setAttribute('aria-label', `Statut de la commande ${order.id}`);
        [
          ['pending', 'En attente'],
          ['confirmed', 'Confirmée'],
          ['ready', 'Prête'],
          ['completed', 'Terminée'],
          ['cancelled', 'Annulée']
        ].forEach(([value, label]) => {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = label;
          option.selected = value === order.order_status;
          status.append(option);
        });
        const payment = document.createElement('select');
        payment.setAttribute('aria-label', `Paiement de la commande ${order.id}`);
        [
          ['pending', 'Paiement en attente'],
          ['paid', 'Payé'],
          ['failed', 'Échec'],
          ['refunded', 'Remboursé']
        ].forEach(([value, label]) => {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = label;
          option.selected = value === order.payment_status;
          payment.append(option);
        });
        const updateStatus = makeButton('Mettre à jour', async () => {
          try {
            await request(`/admin/orders/${order.id}`, {
              method: 'PATCH',
              token,
              body: JSON.stringify({ orderStatus: status.value, paymentStatus: payment.value })
            });
            info.textContent = `#${order.id} · ${order.customer_name} · ${order.customer_phone} · ${itemSummary} · ${Number(order.total_xof).toLocaleString('fr-FR')} F CFA · ${status.value}/${payment.value}`;
            showMessage(`Commande #${order.id} mise à jour.`);
          } catch (error) {
            showMessage(error.message, true);
          }
        });
        row.append(info, status, payment, updateStatus);
        content.append(row);
      });
      const logout = makeButton('Déconnexion', () => {
        sessionStorage.removeItem(keys.adminToken);
        content.textContent = 'Session fermée.';
      });
      content.append(logout);
    } catch (error) {
      status.textContent = error.message;
      status.className = 'feature-error';
      if (error.message.includes('Session')) sessionStorage.removeItem(keys.adminToken);
    }
  }

  function initialize() {
    addProductControls();
    if (initialized) return;
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.cards article')) return;
      observer.disconnect();
      addProductControls();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
