# Haidara-Electro

Site vitrine de Haidara-Electro, boutique de téléphones et accessoires à
Gourma-Rharous. Le site statique est publié avec GitHub Pages et les commandes
peuvent être envoyées sur WhatsApp.

## Publication du site

Le workflow `.github/workflows/pages.yml` déploie automatiquement le contenu
du dépôt sur GitHub Pages à chaque mise à jour de `main`. L’adresse du site est
`https://g-rharous.github.io/haidara-electro/`.

## API facultative

Le catalogue dynamique, les avis, les commandes, l’administration et le conseiller
IA nécessitent l’API Node.js du dossier `api/`, une base PostgreSQL et un
hébergement séparé (par exemple Render). Le fichier [`render.yaml`](render.yaml)
prépare un service gratuit. Suivez [`api/README.md`](api/README.md) pour les
variables secrètes et la configuration. L’URL de l’API se définit dans la balise
`api-base-url` de `index.html`. Ne publiez jamais de fichier `.env` ou de
secrets.
