import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import express from 'express';
import { afterEach, test } from 'node:test';
import { createAssistantHandler } from '../assistant.mjs';

const catalog = [
  { id: 'tecno-t528-new', name: 'Tecno T528 New', description: 'Écran 3.0", Type-C, 50 jours standby.', price_xof: null, stock: 0 },
  { id: 'ecouteurs-hepu', name: 'Écouteurs HEPU', description: 'Sans fil, Hi-Fi, OWS, modèle HP-1682.', price_xof: null, stock: 0 },
  { id: 'pro-6', name: 'Pro 6', description: 'Écouteurs sans fil, plusieurs couleurs, réduction de bruit.', price_xof: null, stock: 0 },
  { id: 'amaya-pd-35w', name: 'AMAYA PD 35W', description: 'Chargeur rapide + câble Type-C, 365 jours garantie.', price_xof: null, stock: 0 },
  { id: 'chargeur-samsung-adaptive', name: 'Chargeur Samsung Adaptive', description: 'Charge rapide + câble micro-USB / USB-C.', price_xof: null, stock: 0 }
];
const env = {
  AI_API_URL: 'https://provider.example/v1/chat/completions',
  AI_API_KEY: 'test-key-not-a-credential',
  AI_MODEL: 'test-model'
};
const openServers = new Set();

afterEach(async () => {
  await Promise.all([...openServers].map((server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
  openServers.clear();
});

async function createTestServer({ fetchImpl, settings = env, products = catalog } = {}) {
  const app = express();
  app.use(express.json());
  app.post('/api/assistant', createAssistantHandler({
    queryProducts: async () => products,
    fetchImpl,
    env: settings
  }));
  const server = app.listen(0);
  openServers.add(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}/api/assistant`;
}

const examples = [
  {
    question: 'Quel téléphone possède une bonne autonomie ?',
    productIds: ['tecno-t528-new'],
    answer: 'Tecno T528 New — Écran 3.0", Type-C, 50 jours standby. Prix non renseigné ; indisponible (stock nul).'
  },
  {
    question: 'Quels écouteurs Bluetooth proposez-vous ?',
    productIds: ['ecouteurs-hepu', 'pro-6'],
    answer: 'Écouteurs HEPU — Sans fil, Hi-Fi, OWS, modèle HP-1682. Prix non renseigné ; indisponible (stock nul). Pro 6 — Écouteurs sans fil, plusieurs couleurs, réduction de bruit. Prix non renseigné ; indisponible (stock nul).'
  },
  {
    question: 'Quel chargeur convient à mon téléphone ?',
    productIds: ['amaya-pd-35w'],
    answer: 'AMAYA PD 35W — Chargeur rapide + câble Type-C, 365 jours garantie. Prix non renseigné ; indisponible (stock nul). Pour confirmer la compatibilité, indiquez le modèle de votre téléphone à la boutique.'
  },
  {
    question: 'Quels sont vos prix ?',
    productIds: [],
    answer: 'Les prix ne sont pas encore renseignés dans le catalogue. Veuillez les confirmer auprès de la boutique.'
  }
];

test('les exemples du catalogue de test correspondent aux fiches du site', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const cards = [...html.matchAll(/<article>([\s\S]*?)<\/article>/g)]
    .map(([, card]) => card.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' '));

  for (const product of catalog) {
    assert.ok(
      cards.some((card) => card.includes(product.name) && card.includes(product.description)),
      `La fiche de ${product.name} doit exister dans index.html`
    );
  }
});

for (const { question, answer, productIds } of examples.slice(0, 3)) {
  test(`répond à la question catalogue sans ajouter de prix: ${question}`, async () => {
    let providerRequest;
    const url = await createTestServer({
      fetchImpl: async (target, options) => {
        assert.equal(target, env.AI_API_URL);
        assert.equal(options.headers.Authorization, `Bearer ${env.AI_API_KEY}`);
        providerRequest = JSON.parse(options.body);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ product_ids: productIds }) } }] });
      }
    });

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(payload, { answer });
    assert.equal(providerRequest.model, env.AI_MODEL);
    assert.equal(providerRequest.messages[1].content, question);
    assert.equal('response_format' in providerRequest, false);
    const grounding = providerRequest.messages[0].content;
    for (const product of catalog) assert.ok(grounding.includes(product.name));
    assert.match(grounding, /price_xof":null/);
    assert.match(grounding, /stock":0/);
    assert.match(grounding, /N’invente jamais d’identifiant/);
    assert.doesNotMatch(JSON.stringify(payload), /test-key-not-a-credential/);
  });
}

test('répond aux questions de prix depuis le catalogue sans appeler le fournisseur', async () => {
  const url = await createTestServer({
    settings: { ...env, AI_API_KEY: '' },
    fetchImpl: async () => assert.fail('Le fournisseur ne doit pas être appelé pour les prix.')
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[3].question })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: examples[3].answer });
});

test('ne donne que les prix renseignés dans le catalogue', async () => {
  const products = catalog.map((product) => product.id === 'amaya-pd-35w'
    ? { ...product, price_xof: 12500, stock: 4 }
    : product);
  const url = await createTestServer({
    products,
    fetchImpl: async () => assert.fail('Le fournisseur ne doit pas être appelé pour les prix.')
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[3].question })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: 'Prix renseignés : AMAYA PD 35W : 12 500 F CFA.' });
});

test('refuse une question vide ou trop longue sans contacter le fournisseur', async () => {
  let providerCalled = false;
  const url = await createTestServer({
    fetchImpl: async () => {
      providerCalled = true;
      return Response.json({});
    }
  });

  for (const question of ['', 'a'.repeat(1001)]) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'Question invalide.');
  }
  assert.equal(providerCalled, false);
});

test('renvoie une erreur explicite si le fournisseur IA est indisponible', async () => {
  const url = await createTestServer({
    fetchImpl: async () => { throw new Error('provider offline'); }
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[0].question })
  });

  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'Impossible de contacter le conseiller IA.' });
});

test('indique quand la configuration IA est incomplète', async () => {
  const url = await createTestServer({
    fetchImpl: async () => assert.fail('Le fournisseur ne doit pas être appelé.'),
    settings: { ...env, AI_API_KEY: '' }
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[0].question })
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Assistant IA non configuré.' });
});

test('rejette un identifiant produit inventé par le fournisseur', async () => {
  const url = await createTestServer({
    fetchImpl: async () => Response.json({
      choices: [{ message: { content: JSON.stringify({ product_ids: ['produit-inexistant'] }) } }]
    })
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[0].question })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: examples[0].answer });
});

test('récupère les noms de produits connus dans une réponse texte du modèle', async () => {
  const url = await createTestServer({
    fetchImpl: async () => Response.json({
      choices: [{ message: { content: 'Je recommande les Écouteurs HEPU et Pro 6.' } }]
    })
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[1].question })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: examples[1].answer });
});

test('récupère une sélection catalogue depuis du JSON Markdown', async () => {
  const url = await createTestServer({
    fetchImpl: async () => Response.json({
      choices: [{ message: { content: '```json\n{"product_ids":["tecno-t528-new"]}\n```' } }]
    })
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[0].question })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: examples[0].answer });
});

test('accepte le contenu texte transmis sous forme de blocs OpenAI compatibles', async () => {
  const url = await createTestServer({
    fetchImpl: async () => Response.json({
      choices: [{
        message: {
          content: [{ type: 'text', text: JSON.stringify({ product_ids: ['ecouteurs-hepu'] }) }]
        }
      }]
    })
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[1].question })
  });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.match(payload.answer, /Écouteurs HEPU/);
  assert.doesNotMatch(payload.answer, /Pro 6/);
});

test('utilise une recherche locale sûre quand la réponse IA ne contient aucun produit', async () => {
  const url = await createTestServer({
    fetchImpl: async () => Response.json({
      choices: [{ message: { content: 'Je ne peux pas fournir une réponse JSON.' } }]
    })
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Quelle écouteur Bluetooth proposez-vous ?' })
  });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.match(payload.answer, /Écouteurs HEPU/);
  assert.match(payload.answer, /Pro 6/);
  assert.doesNotMatch(payload.answer, /prix\s*:\s*\d/i);
});
