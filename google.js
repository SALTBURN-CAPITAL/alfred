// ALFRED — page de retour après l'écran de consentement Google.
// Le serveur indique le résultat dans le fragment (#ok, #refus…) : jamais d'adresse email ni de jeton.
"use strict";

(() => {
  const RESULTS = {
    ok: [true, "Compte Google relié", "Gmail et Google Tasks apparaîtront dans ALFRED d'ici une minute, en lecture seule."],
    "ok-gmail": [true, "Compte relié pour Gmail", "Google Tasks n'a pas été autorisé : seuls les emails seront lus. Pour ajouter les tâches, reliez à nouveau ce compte en cochant Google Tasks."],
    "ok-tasks": [true, "Compte relié pour Google Tasks", "Gmail n'a pas été autorisé : seules les tâches seront lues. Pour ajouter les emails, reliez à nouveau ce compte en cochant Gmail."],
    refus: [false, "Connexion annulée", "Aucun accès n'a été donné à ALFRED."],
    "aucun-acces": [false, "Aucun accès accordé", "Ni Gmail ni Google Tasks n'ont été cochés sur l'écran de Google. Rien n'a été enregistré."],
    expire: [false, "Demande expirée", "La demande de connexion dure 10 minutes. Recommencez depuis les Réglages d'ALFRED."],
    "erreur-demande": [false, "Demande inconnue", "Cette demande a déjà servi ou n'existe pas. Recommencez depuis les Réglages d'ALFRED."],
    "trop-de-comptes": [false, "Limite atteinte", "ALFRED accepte 10 comptes Google au plus. Retirez-en un dans les Réglages."],
    "erreur-google": [false, "Connexion non aboutie", "Google n'a pas confirmé la connexion. Réessayez dans quelques minutes."],
    "erreur-serveur": [false, "Connexion non aboutie", "Le serveur ALFRED n'a pas pu enregistrer le compte. Réessayez dans quelques minutes."],
    erreur: [false, "Connexion non aboutie", "Réessayez dans quelques minutes depuis les Réglages d'ALFRED."],
  };
  const key = decodeURIComponent(location.hash.replace(/^#/, ""));
  const [ok, title, text] = RESULTS[key] || RESULTS.erreur;
  const heading = document.getElementById("title");
  heading.textContent = title;
  heading.className = ok ? "ok" : "ko";
  document.getElementById("text").textContent = text;
  document.title = `ALFRED · ${title}`;
})();
