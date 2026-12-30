/**
 * Cloud Functions — Méridien Collecte
 *
 * IMPORTANT (lire avant de déployer) :
 * - Ces fonctions touchent à l'argent et à l'accès aux données des clients.
 *   Elles sont écrites selon le schéma standard des API Orange Money WebPay
 *   et MTN MoMo Collections (flux OAuth2 client-credentials + callback de
 *   confirmation), mais n'ont PAS été testées contre un vrai bac à sable
 *   (sandbox) de ces opérateurs — je n'ai pas d'accès à des identifiants
 *   réels. Avant d'activer MOBILE_MONEY_MODE = "api" côté client, teste
 *   d'abord ces fonctions en sandbox avec l'aide de ton contact Orange/MTN.
 * - Tant que ce n'est pas fait, l'app fonctionne en mode "manuel" :
 *   le client indique qu'il a payé, le gérant confirme à l'œil dans l'app
 *   après avoir vu l'argent arriver sur son propre compte mobile money.
 *   C'est moins élégant mais 100% fiable dès aujourd'hui.
 *
 * Configuration des identifiants (jamais dans le code, toujours via) :
 *   firebase functions:config:set orange.client_id="..." orange.client_secret="..." orange.merchant_key="..."
 *   firebase functions:config:set momo.subscription_key="..." momo.api_user="..." momo.api_key="..."
 */

const functions = require('firebase-functions');
const admin = require('firebase-admin');
const axios = require('axios');

admin.initializeApp();
const db = admin.database();

/* ======================================================================
   1) VÉRIFICATION DU CODE FOYER (connexion client)
   ====================================================================== */
exports.verifierCodeFoyer = functions.https.onCall(async (data, context) => {
  const { code, uid } = data;
  if (!code || !uid) {
    throw new functions.https.HttpsError('invalid-argument', 'Code et uid requis.');
  }

  const snap = await db.ref('foyers').orderByChild('codeAcces').equalTo(code).once('value');
  if (!snap.exists()) {
    throw new functions.https.HttpsError('not-found', 'Code foyer invalide.');
  }

  let foyerId = null, foyerData = null;
  snap.forEach(child => { foyerId = child.key; foyerData = child.val(); });

  // Enregistre le lien uid -> foyerId pour que les règles de sécurité
  // Firebase (voir firebase-rules.json) limitent cet utilisateur anonyme
  // à son propre foyer uniquement.
  await db.ref('clientAccess/' + uid).set(foyerId);

  return { foyerId, nomFoyer: foyerData.nom };
});

/* ======================================================================
   2) INITIATION D'UN PAIEMENT MOBILE MONEY (mode "api")
   ====================================================================== */
exports.initierPaiementMobileMoney = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Connexion requise.');
  }
  const { foyerId, montant, operateur, numero } = data;
  if (!foyerId || !montant || !operateur || !numero) {
    throw new functions.https.HttpsError('invalid-argument', 'Paramètres manquants.');
  }

  // Vérifie que ce uid a bien le droit d'agir pour ce foyer
  const accessSnap = await db.ref('clientAccess/' + context.auth.uid).once('value');
  if (accessSnap.val() !== foyerId) {
    throw new functions.https.HttpsError('permission-denied', 'Ce compte n\'est pas lié à ce foyer.');
  }

  const foyerSnap = await db.ref('foyers/' + foyerId).once('value');
  const foyer = foyerSnap.val() || {};

  const reference = 'MC-' + Date.now();
  const paiementRef = db.ref('paiements').push();
  await paiementRef.set({
    foyerId, nomFoyer: foyer.nom || '', montant, operateur, numero,
    reference, statut: 'en_attente', ts: Date.now()
  });

  try {
    if (operateur === 'orange_money') {
      await initierOrangeMoney({ montant, numero, reference });
    } else if (operateur === 'mtn_momo') {
      await initierMTNMoMo({ montant, numero, reference });
    } else {
      throw new Error('Opérateur non supporté');
    }
  } catch (e) {
    await paiementRef.update({ statut: 'rejete', erreur: String(e.message || e) });
    throw new functions.https.HttpsError('internal', 'Échec de l\'initiation du paiement: ' + e.message);
  }

  return { reference, paiementId: paiementRef.key };
});

/**
 * Schéma Orange Money WebPay (OAuth2 client_credentials puis appel API paiement).
 * À adapter précisément une fois la documentation technique confirmée
 * par ton contact Orange Developer Center (le détail exact des endpoints
 * n'a pas pu être vérifié depuis ce poste).
 */
async function initierOrangeMoney({ montant, numero, reference }) {
  const cfg = functions.config().orange || {};
  if (!cfg.client_id || !cfg.client_secret) {
    throw new Error('Identifiants Orange Money non configurés (functions:config:set orange....)');
  }
  const tokenRes = await axios.post('https://api.orange.com/oauth/v3/token',
    'grant_type=client_credentials',
    { headers: {
        'Authorization': 'Basic ' + Buffer.from(cfg.client_id + ':' + cfg.client_secret).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
    }}
  );
  const accessToken = tokenRes.data.access_token;

  await axios.post('https://api.orange.com/orange-money-webpay/dev/v1/webpayment',
    {
      merchant_key: cfg.merchant_key,
      currency: 'GNF',
      order_id: reference,
      amount: montant,
      return_url: 'https://meridien-collecte.app/paiement-retour',
      cancel_url: 'https://meridien-collecte.app/paiement-annule',
      notif_url: 'https://REMPLACE_MOI.cloudfunctions.net/webhookOrangeMoney',
      lang: 'fr',
      reference
    },
    { headers: { 'Authorization': 'Bearer ' + accessToken, 'Content-Type': 'application/json' } }
  );
}

/**
 * Schéma MTN MoMo Collections API (Request to Pay).
 * Même avertissement que ci-dessus : structure standard, non testée.
 */
async function initierMTNMoMo({ montant, numero, reference }) {
  const cfg = functions.config().momo || {};
  if (!cfg.subscription_key || !cfg.api_user || !cfg.api_key) {
    throw new Error('Identifiants MTN MoMo non configurés (functions:config:set momo....)');
  }
  const tokenRes = await axios.post(
    'https://sandbox.momodeveloper.mtn.com/collection/token/',
    {},
    { headers: {
        'Authorization': 'Basic ' + Buffer.from(cfg.api_user + ':' + cfg.api_key).toString('base64'),
        'Ocp-Apim-Subscription-Key': cfg.subscription_key
    }}
  );
  const accessToken = tokenRes.data.access_token;

  await axios.post(
    'https://sandbox.momodeveloper.mtn.com/collection/v1_0/requesttopay',
    {
      amount: String(montant),
      currency: 'GNF',
      externalId: reference,
      payer: { partyIdType: 'MSISDN', partyId: numero },
      payerMessage: 'Abonnement pré-collecte Méridien',
      payeeNote: reference
    },
    { headers: {
        'Authorization': 'Bearer ' + accessToken,
        'X-Reference-Id': reference,
        'X-Target-Environment': 'sandbox',
        'Ocp-Apim-Subscription-Key': cfg.subscription_key,
        'Content-Type': 'application/json'
    }}
  );
}

/* ======================================================================
   3) WEBHOOKS DE CONFIRMATION (appelés par Orange/MTN, pas par l'app)
   ====================================================================== */
exports.webhookOrangeMoney = functions.https.onRequest(async (req, res) => {
  // TODO sécurité : vérifier la signature/l'origine de la requête selon
  // la documentation Orange avant de faire confiance à ce payload.
  const { order_id, status } = req.body || {};
  await confirmerPaiementParReference(order_id, status === 'SUCCESS' ? 'confirme' : 'rejete');
  res.status(200).send('OK');
});

exports.webhookMTNMoMo = functions.https.onRequest(async (req, res) => {
  // TODO sécurité : idem, vérifier l'origine/la signature MTN.
  const { externalId, status } = req.body || {};
  await confirmerPaiementParReference(externalId, status === 'SUCCESSFUL' ? 'confirme' : 'rejete');
  res.status(200).send('OK');
});

async function confirmerPaiementParReference(reference, statut) {
  if (!reference) return;
  const snap = await db.ref('paiements').orderByChild('reference').equalTo(reference).once('value');
  const updates = {};
  snap.forEach(child => { updates[child.key + '/statut'] = statut; updates[child.key + '/confirmeLe'] = Date.now(); });
  if (Object.keys(updates).length) {
    await db.ref('paiements').update(updates);
    // Si confirmé, réactive l'abonnement du foyer concerné
    if (statut === 'confirme') {
      let foyerId = null;
      snap.forEach(child => { foyerId = child.val().foyerId; });
      if (foyerId) await db.ref('foyers/' + foyerId).update({ statutAbonnement: 'actif' });
    }
  }
}
