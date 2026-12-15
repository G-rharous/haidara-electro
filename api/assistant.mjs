export function createAssistantHandler({ queryProducts, fetchImpl = fetch, env = process.env }) {
  return async (req, res) => {
    if (!env.AI_API_URL || !env.AI_API_KEY || !env.AI_MODEL) {
      return res.status(503).json({ error: 'Assistant IA non configuré.' });
    }
    const question = req.body?.question;
    if (typeof question !== 'string' || question.trim().length === 0 || question.trim().length > 1000) {
      return res.status(400).json({ error: 'Question invalide.' });
    }

    try {
      const products = await queryProducts();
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
              content: `Tu es le conseiller d’Aidara électro à Gourma-Rharous, Mali. Réponds uniquement en français, clairement et brièvement. Ne recommande que les produits de ce catalogue et ne prétends jamais qu’un produit, un prix ou un stock existe si le catalogue ne le confirme pas. Un prix null signifie que le prix n’est pas renseigné; un stock à 0 signifie que le produit est indisponible. Pour les questions de prix, donne uniquement les prix non nuls du catalogue et précise quand aucun prix n’est renseigné. Pour toute caractéristique ou compatibilité absente du catalogue, indique qu’elle est à confirmer auprès de la boutique. Catalogue actuel : ${JSON.stringify(products)}`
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
      return res.json({ answer: answer.trim() });
    } catch (error) {
      console.error('AI request failed:', error);
      return res.status(502).json({ error: 'Impossible de contacter le conseiller IA.' });
    }
  };
}
