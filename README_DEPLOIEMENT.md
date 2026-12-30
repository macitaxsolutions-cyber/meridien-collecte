# Méridien Collecte — Guide de déploiement

Cette appli passe de la démo (données en mémoire, perdues au rechargement) à une vraie application connectée à Firebase, avec génération/scan de QR code par foyer, suivi GPS des tournées, et un module de paiement mobile money.

## 1. Pourquoi ce n'est plus un artifact Claude

Un artifact publié par Claude ne peut pas charger de script depuis un site externe (Firebase, les librairies QR) — tout doit être écrit dans le fichier lui-même. Une vraie app connectée à une base de données a besoin de charger le SDK Firebase depuis gstatic.com, donc ce format ne convient plus. La solution la plus simple, et celle qui marche déjà pour Maci Pressing, est d'héberger `index.html` sur **GitHub Pages** (gratuit, fiable, même workflow que tu connais déjà). Les fichiers ci-joints sont prêts pour ça.

## 2. Créer le projet Firebase (à faire toi-même, ~10 minutes)

1. Va sur https://console.firebase.google.com avec le **même compte Google que pour Maci Pressing**.
2. "Ajouter un projet" → nomme-le par exemple `meridien-collecte`.
3. Dans le projet : **Build > Realtime Database** → "Créer une base de données" → région la plus proche → commence en mode "verrouillé" (on importera les vraies règles à l'étape 5).
4. **Build > Authentication** → onglet "Sign-in method" → active **Email/Password** ET **Anonyme** (l'anonyme sert uniquement aux comptes clients/foyers, limités par les règles de sécurité).
5. **Build > Functions** → active (nécessite de passer au plan Blaze, pay-as-you-go — gratuit jusqu'à un certain volume, largement suffisant pour un pilote).
6. Icône ⚙️ > "Paramètres du projet" > en bas, section "Vos applications" > icône Web `</>` > donne un nom (ex: "Méridien Collecte Web") → copie l'objet `firebaseConfig` affiché.
7. Colle cet objet dans `index.html`, à l'endroit marqué `const firebaseConfig = { ... }` (remplace tous les `"REMPLACE_MOI"`).

## 3. Créer les comptes employés (sécurité — même leçon que Maci Pressing)

Dans Firebase Console > Authentication > Users > "Add user", crée exactement ces 4 comptes (adresses techniques, pas de vraies boîtes mail) :

| Email | Rôle |
|---|---|
| gerant@meridien-collecte.app | Gérant |
| tricycle1@meridien-collecte.app | Chauffeur Tricycle 1 |
| tricycle2@meridien-collecte.app | Chauffeur Tricycle 2 |
| camion@meridien-collecte.app | Chauffeur Camion |

Choisis un mot de passe fort et différent pour chacun, et transmets-les directement aux employés (jamais par écrit dans le code — c'est exactement l'incident de sécurité réglé sur Maci Pressing en novembre).

## 4. Importer les règles de sécurité

Realtime Database > onglet "Règles" > colle le contenu de `firebase-rules.json` > Publier.

Limite assumée pour l'instant : les règles autorisent tout utilisateur connecté (y compris un client anonyme) à lire la liste complète des foyers, pas seulement le sien — correct pour un pilote à 1-2 quartiers où ce n'est pas sensible, mais à durcir avant de passer à 400 foyers si la confidentialité des données devient un enjeu. Dis-le-moi si tu veux que je resserre ça maintenant plutôt que plus tard.

## 5. Déployer les Cloud Functions

Sur ton ordinateur (ou dans un terminal où tu peux installer Node.js) :

```bash
npm install -g firebase-tools
firebase login
cd meridien_collecte
firebase init functions    # choisis le projet meridien-collecte, réutilise le dossier functions/ existant
firebase deploy --only functions
```

Tant que tu n'as pas de vrais identifiants Orange Money / MTN MoMo, ne configure rien de plus : le mode `"manuel"` dans `index.html` (`MOBILE_MONEY_MODE`) fait tourner l'app sans les Cloud Functions de paiement. Le client indique qu'il a payé, le gérant confirme manuellement après avoir vérifié la réception sur son propre compte mobile money.

Quand tu auras un compte marchand actif :

```bash
firebase functions:config:set orange.client_id="..." orange.client_secret="..." orange.merchant_key="..."
firebase functions:config:set momo.subscription_key="..." momo.api_user="..." momo.api_key="..."
firebase deploy --only functions
```

Puis change `MOBILE_MONEY_MODE = "api"` dans `index.html` — **mais teste d'abord en sandbox** avant de l'activer en production. Je n'ai pas pu vérifier le détail exact des endpoints Orange Money/MTN MoMo contre une vraie documentation technique (seule une FAQ générale a été accessible) — attends-toi à devoir ajuster `functions/index.js` avec l'aide de la documentation réelle fournie au moment de l'ouverture de ton compte marchand.

## 6. Héberger sur GitHub Pages (identique à Maci Pressing)

1. Crée un nouveau dépôt GitHub (ex: `macitaxsolutions-cyber/meridien-collecte`).
2. Pousse tous les fichiers de ce dossier (`index.html`, `manifest.json`, `sw.js`) à la racine.
3. Dans les paramètres du dépôt > Pages > active GitHub Pages sur la branche principale.
4. L'app sera accessible à une adresse du type `https://macitaxsolutions-cyber.github.io/meridien-collecte/`.
5. Pour chaque future modification, même workflow que Maci Pressing : vscode.dev, Ctrl+S, Commit, Sync Changes — et penser à changer `APP_VERSION_ACTUELLE` dans `index.html` à chaque déploiement.

## 7. Imprimer les premiers QR codes

Une fois l'app en ligne et un premier foyer créé (onglet Abonnés > "+ Nouveau foyer abonné"), le bouton "Voir QR" ouvre un QR imprimable. Colle-le sur le portail/la poubelle du foyer concerné.

## Limites honnêtes à ce stade

- **Paiement mobile money** : structure correcte mais non testée contre un vrai sandbox Orange/MTN — prévoir une phase de test avant mise en production.
- **Sécurité des données clients** : règles de base fonctionnelles pour un pilote restreint, à durcir avant 400 foyers.
- **Mode hors-ligne** : le service worker ne fait que mettre en cache les fichiers de l'app, pas les données — contrairement à Maci Pressing, pas de vrai mode hors-ligne avec synchronisation différée pour l'instant. Si le réseau est instable à Hamdallaye, c'est la prochaine chose à construire.
- **GPS en zone dense** : la position peut dériver de 10-20 mètres dans les ruelles étroites — le rapprochement foyer/scan reste surtout basé sur le QR, le GPS n'est qu'une preuve complémentaire.
