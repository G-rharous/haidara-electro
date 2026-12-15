function normalizeText(value) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function findProductIds(content, products) {
  const text = content.trim().replace(/^```(?:json)?\s*|\s*```$/giu, '').trim();
  const json = text.match(/\{[\s\S]*\}/u)?.[0];
  if (json) {
    try {
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed.product_ids)) {
        return parsed.product_ids
          .filter((id) => typeof id === 'string' && products.some((product) => product.id === id))
          .slice(0, 3);
      }
    } catch {
      // Some free models wrap otherwise useful product names in malformed JSON.
    }
  }

  const normalized = normalizeText(text);
  const mentioned = products
    .filter((product) => normalized.includes(normalizeText(product.name)) ||
      normalized.includes(normalizeText(product.id)))
    .slice(0, 3)
    .map((product) => product.id);
  return mentioned.length ? mentioned : null;
}

function findProductsFromQuestion(question, products) {
  const normalized = normalizeText(question);
  let candidates = products;
  const isAudioQuestion = /\b(ecouteur|earbud|earpod|casque|headset)\b/u.test(normalized);
  if (isAudioQuestion) {
    candidates = products.filter((product) =>
      /ecouteur|earpod|casque|headset/u.test(normalizeText(`${product.name} ${product.description}`))
    );
  } else if (/\b(chargeur|charger|adaptateur)\b/u.test(normalized)) {
    candidates = products.filter((product) =>
      /\b(chargeur|charger|adaptateur|gan)\b/u.test(normalizeText(`${product.name} ${product.description}`))
    );
  } else if (/\b(telephone|phone|mobile)\b/u.test(normalized)) {
    candidates = products.filter((product) =>
      /\b(tecno|itel|telephone|phone|mobile)\b/u.test(normalizeText(`${product.name} ${product.description}`))
    );
  }

  const questionTerms = new Set(normalized.split(/\s+/u).filter((term) => term.length > 2));
  const synonyms = {
    autonomie: ['batterie', 'standby', 'jours', 'mah', 'autonomes'],
    bluetooth: ['sans', 'fil', 'wireless'],
    ecouteur: ['ecouteurs', 'sans', 'fil'],
    telephone: ['tecno', 'itel', 'phone', 'mobile']
  };
  for (const term of questionTerms) {
    for (const synonym of synonyms[term] || []) questionTerms.add(synonym);
  }
  return candidates
    .map((product) => ({
      product,
      score: normalizeText(`${product.name} ${product.description}`).split(/\s+/u)
        .filter((term) => questionTerms.has(term)).length
    }))
    .filter(({ score }) => score > 0 || isAudioQuestion)
    .sort((left, right) => right.score - left.score || left.product.name.localeCompare(right.product.name, 'fr'))
    .slice(0, 3)
    .map(({ product }) => product.id);
}

export function createAssistantHandler({ queryProducts, fetchImpl = fetch, env = process.env }) {
  return async (req, res) => {
    const question = req.body?.question;
    if (typeof question !== 'string' || question.trim().length === 0 || question.trim().length > 1000) {
      return res.status(400).json({ error: 'Question invalide.' });
    }

    try {
      const products = await queryProducts();
      if (/\b(prix|tarif|combien|co[uû]te)\b/iu.test(question)) {
        const pricedProducts = products.filter((product) => Number.isSafeInteger(product.price_xof));
        if (pricedProducts.length === 0) {
          return res.json({ answer: 'Les prix ne sont pas encore renseignés dans le catalogue. Veuillez les confirmer auprès de la boutique.' });
        }
        return res.json({
          answer: `Prix renseignés : ${pricedProducts.map((product) =>
            `${product.name} : ${product.price_xof.toLocaleString('fr-FR')} F CFA`
          ).join(' ; ')}.`
        });
      }

      if (!env.AI_API_URL || !env.AI_API_KEY || !env.AI_MODEL) {
        return res.status(503).json({ error: 'Assistant IA non configuré.' });
      }

      const response = await fetchImpl(env.AI_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.AI_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: env.AI_MODEL,
          messages: [
            {
              role: 'system',
              content: `Tu es le conseiller d’Aidara électro à Gourma-Rharous, Mali. À partir de la question et du catalogue, sélectionne au maximum trois identifiants de produits qui répondent réellement à la demande. Réponds uniquement par un objet JSON de la forme {"product_ids":["identifiant"]}; n’ajoute aucun autre champ ni texte. N’invente jamais d’identifiant; utilise uniquement les valeurs id présentes ci-dessous. Si aucun produit ne correspond, renvoie {"product_ids":[]}. Le serveur construira la réponse à partir des données réelles. Catalogue : ${JSON.stringify(products)}`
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
      const rawContent = payload.choices?.[0]?.message?.content;
      const content = typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((part) => typeof part?.text === 'string' ? part.text : '').join('\n')
          : '';
      const parsedIds = content.trim() ? findProductIds(content, products) : null;
      const productIds = parsedIds?.length ? parsedIds : findProductsFromQuestion(question, products);
      const selectedProducts = [...new Set(productIds)]
        .map((id) => products.find((product) => product.id === id));
      if (selectedProducts.length === 0) {
        return res.json({ answer: 'Je n’ai pas trouvé de produit correspondant dans le catalogue. Contactez la boutique pour un conseil.' });
      }
      const productDetails = selectedProducts.map((product) => {
        const price = Number.isSafeInteger(product.price_xof)
          ? `Prix : ${product.price_xof.toLocaleString('fr-FR')} F CFA`
          : 'Prix non renseigné';
        const stock = product.stock > 0 ? `${product.stock} en stock` : 'indisponible (stock nul)';
        return `${product.name} — ${product.description} ${price} ; ${stock}.`;
      });
      const compatibilityNote = /\b(convient|compatible|compatibilité)\b/iu.test(question)
        ? ' Pour confirmer la compatibilité, indiquez le modèle de votre téléphone à la boutique.'
        : '';
      return res.json({ answer: `${productDetails.join(' ')}${compatibilityNote}` });
    } catch (error) {
      console.error('AI request failed:', error);
      return res.status(502).json({ error: 'Impossible de contacter le conseiller IA.' });
    }
  };
}
