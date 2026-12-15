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
          response_format: { type: 'json_object' },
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
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        return res.status(502).json({ error: 'Le service de conseil a renvoyé une réponse invalide.' });
      }
      let selection;
      try {
        selection = JSON.parse(content);
      } catch {
        return res.status(502).json({ error: 'Le service de conseil a renvoyé une réponse invalide.' });
      }
      if (!selection || typeof selection !== 'object' || Array.isArray(selection) ||
          Object.keys(selection).length !== 1 || !Array.isArray(selection.product_ids) || selection.product_ids.length > 3 ||
          selection.product_ids.some((id) => typeof id !== 'string' || !products.some((product) => product.id === id))) {
        return res.status(502).json({ error: 'Le service de conseil a renvoyé une réponse invalide.' });
      }

      const selectedProducts = [...new Set(selection.product_ids)]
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
