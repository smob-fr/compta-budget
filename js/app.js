// Compta-Budget — point d'entrée

import { el } from "./util.js";
import { initRouter, route, setNotFound, render, navigate, currentQuery } from "./router.js";
import { supa, configure, session, codeAttendu, recuperation, erreurLien } from "./supa.js";

import { configurationScreen } from "./screens/configuration.js";
import { connexionScreen } from "./screens/connexion.js";
import { codeScreen } from "./screens/code.js";
import { nouveauMotDePasseScreen, motDePasseScreen } from "./screens/motdepasse.js";
import { accueilScreen } from "./screens/accueil.js";
import { demarrageScreen } from "./screens/demarrage.js";
import { comptesScreen, compteFormScreen } from "./screens/comptes.js";
import { parametresScreen } from "./screens/parametres.js";
import { moisScreen } from "./screens/mois.js";
import { importScreen } from "./screens/import.js";
import { recurrencesScreen, recurrenceFormScreen, propositionsScreen } from "./screens/recurrences.js";
import { urssafScreen } from "./screens/urssaf.js";
import { emetteursScreen } from "./screens/emetteurs.js";
import { ouvrirSaisie } from "./saisie.js";
import { chargerDroits, ecritQuelquePart } from "./db.js";
import { placeholderScreen } from "./screens/placeholder.js";

window.COMPTA_BUILD = "v0.8.0 · 2026-12-17";

const app = document.getElementById("app");

const NAV = [
  ["/accueil", "Accueil"],
  ["/mois", "Mois"],
  ["/import", "Import"],
  ["/analyse", "Analyse"],
  ["/urssaf", "URSSAF"],
  ["/parametres", "Paramètres"],
];

function coquille() {
  const nav = el("nav.app-nav", NAV.map(([path, label]) =>
    el("button", { dataset: { path }, onclick: () => navigate(path) }, label)));
  const header = el("header.app-header", el("div.bar", [
    el("div.brand", [el("span.logo", "€"), "Compta-Budget"]),
    nav,
  ]));
  const main = el("main.app-main#view");
  // Saisie rapide, accessible partout (pré-remplie avec le compte affiché dans la vue du mois)
  const fab = el("button.btn.btn--primary.fab", {
    title: "Nouvelle opération",
    onclick: () => ouvrirSaisie({ compteId: currentQuery().get("compte"), onSaved: render }),
  }, "+");
  app.replaceChildren(header, main, ecritQuelquePart() ? fab : null);

  route("/", () => { navigate("/accueil"); return el("div"); });
  route("/accueil", accueilScreen);
  route("/demarrage", demarrageScreen);
  route("/comptes", comptesScreen);
  route("/comptes/:id", compteFormScreen);
  route("/parametres", parametresScreen);
  route("/recurrences", recurrencesScreen);
  route("/recurrences/proposer", propositionsScreen);
  route("/recurrences/:id", recurrenceFormScreen);
  route("/mois", moisScreen);
  route("/import", importScreen);
  route("/urssaf", urssafScreen);
  route("/emetteurs", emetteursScreen);
  route("/motdepasse", motDePasseScreen);
  route("/analyse", () => placeholderScreen("Analyse", "Les graphiques par catégorie arrivent à l'étape 8."));
  setNotFound(() => placeholderScreen("Page introuvable", "Cette page n'existe pas."));

  initRouter(main, {
    onNavigate: (path) => {
      const root = "/" + (path.split("/")[1] || "accueil");
      const actif = { "/comptes": "/parametres", "/recurrences": "/parametres", "/emetteurs": "/parametres", "/motdepasse": "/parametres", "/demarrage": "/accueil" }[root] || root;
      [...nav.children].forEach((b) => b.classList.toggle("on", b.dataset.path === actif));
    },
  });
  if (!location.hash) navigate("/accueil");
  else render();
}

async function demarrer() {
  if (!configure) return app.replaceChildren(el("main.app-main", configurationScreen()));
  // Lien de l'e-mail « mot de passe oublié » : on s'en souvient jusqu'au nouveau mot de passe
  // (le code de double authentification peut être demandé avant, et recharge la page).
  const NOUVEAU = "compta-budget:nouveau-mot-de-passe";
  if (recuperation) sessionStorage.setItem(NOUVEAU, "1");
  if (recuperation || erreurLien) history.replaceState(null, "", location.pathname);
  const s = await session();
  if (!s) {
    sessionStorage.removeItem(NOUVEAU);
    return app.replaceChildren(connexionScreen(erreurLien ? "Ce lien n'est plus valable (expiré ou déjà utilisé) : redemande un e-mail avec « Mot de passe oublié ? »." : null));
  }
  if (await codeAttendu()) return app.replaceChildren(codeScreen());
  if (sessionStorage.getItem(NOUVEAU)) {
    return app.replaceChildren(nouveauMotDePasseScreen(() => { sessionStorage.removeItem(NOUVEAU); location.replace(location.pathname + "#/accueil"); location.reload(); }));
  }
  try { await chargerDroits(); } catch { /* droits inconnus : la base décidera */ }
  coquille();
}

// Connexion / déconnexion : on reconstruit l'appli
let connecte = null;
supa?.auth.onAuthStateChange((_evt, s) => {
  const etat = Boolean(s);
  if (connecte !== null && etat !== connecte) location.reload();
  connecte = etat;
});

demarrer();

/* ---------- Service worker ---------- */
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  let recharge = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (recharge) return;
    recharge = true;
    location.reload();
  });
}
