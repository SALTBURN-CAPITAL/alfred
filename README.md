# ALFRED — web app

Web app personnelle de saisie et de consultation : Alfred (assistant : discussion, notes et rappels), notes (Mémoire), tâches, projets, agenda (calendrier de l'iPhone, en lecture), météo, marchés, crypto, actualités et réglages du widget Scriptable.

- Application autonome : `index.html`, `app.js`, `config.js`
- Installation sur l'écran d'accueil et cache hors ligne : `manifest.webmanifest`, `sw.js`
- Bibliothèque Supabase épinglée : `vendor/supabase-2.120.1.js`

## Sécurité

- Les données sont stockées dans Supabase et protégées par la connexion (email et mot de passe) et par des règles d'accès par utilisateur (RLS).
- `config.js` contient uniquement l'adresse du projet et sa clé publique (« publishable »), faite pour être visible côté navigateur. Aucune clé secrète n'est dans ce dépôt.
- Les inscriptions sont fermées côté Supabase.
- Alfred passe par la fonction serveur `briefing` (route `/chat`) : la clé Gemini reste sur le serveur, jamais dans la web app. Tout ce qu'Alfred crée (notes, rappels) reste dans ALFRED.
