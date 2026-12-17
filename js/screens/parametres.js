// Paramètres

import { el, errMsg, fmtDate, toast } from "../util.js";
import { screen, btn, box, field, input, erreur } from "../ui.js";
import { navigate, render } from "../router.js";
import { deconnexion, session, facteurs, commencerTOTP, verifierCode, desactiverTOTP } from "../supa.js";
import { exporterJSON, exporterCSV, derniereSauvegarde } from "../sauvegarde.js";

/** Bouton qui affiche « … » pendant l'action et signale l'erreur éventuelle. */
function action(label, faire, variant = "primary") {
  const b = btn(label, { variant, onClick: async () => {
    b.disabled = true; b.textContent = "…";
    try { await faire(); } catch (e) { toast("Échec : " + errMsg(e)); }
    b.disabled = false; b.textContent = label;
  } });
  return b;
}

function blocSauvegarde() {
  const d = derniereSauvegarde();
  return box([
    el("h2", "Sauvegarde"),
    el("p.lbl", d ? `Dernière sauvegarde sur cet appareil : ${fmtDate(d)}.` : "Aucune sauvegarde faite sur cet appareil."),
    el("div.actions-bar", [
      action("Exporter toutes mes données", async () => { const n = await exporterJSON(); toast(`Sauvegarde téléchargée (${n} opérations)`); render(); }),
      action("Opérations pour Excel (CSV)", async () => { const n = await exporterCSV(); toast(`${n} opérations exportées`); }, "ghost"),
    ]),
    el("p.note", "Le fichier JSON contient tout (comptes, opérations, récurrences, catégories, règles, imports, taux URSSAF), en clair : range-le en lieu sûr. Une sauvegarde par mois suffit. Pas de restauration automatique pour l'instant : en cas de besoin, le fichier permet de tout recharger."),
  ], "stack");
}

async function blocSecurite() {
  let f;
  try { f = await facteurs(); } catch (e) { return box([el("h2", "Double authentification"), erreur(errMsg(e))], "stack"); }
  const contenu = el("div.stack");
  const titre = el("h2", "Double authentification");
  if (f.verifies.length) {
    contenu.append(titre, el("p", "✓ Activée : à chaque nouvelle connexion, l'appli demande le code de ton appli d'authentification."),
      el("div.actions-bar", action("Désactiver", async () => {
        if (!confirm("Désactiver la double authentification ? Le mot de passe seul suffira pour se connecter.")) return;
        for (const x of f.verifies) await desactiverTOTP(x.id);
        location.reload();
      }, "ghost")));
    return box(contenu, "stack");
  }
  const activer = action("Activer", async () => {
    const t = await commencerTOTP();
    const c = { code: "" }, msg = el("div");
    contenu.replaceChildren(titre,
      el("p", "1. Dans Google Authenticator, Microsoft Authenticator ou l'appli Mots de passe de l'iPhone, ajoute un compte en scannant ce QR code :"),
      el("img.qr", { src: t.qr, alt: "QR code à scanner" }),
      el("p.note", ["Pas de caméra ? Saisis cette clé : ", el("code", t.secret)]),
      el("p", "2. Saisis le code à 6 chiffres affiché par l'appli :"),
      field("Code", input("", (v) => (c.code = v), { inputmode: "numeric", autocomplete: "one-time-code", placeholder: "123 456" })),
      msg,
      el("div.actions-bar", action("Valider et activer", async () => {
        msg.replaceChildren();
        try { await verifierCode(t.id, c.code); } catch (e) { msg.replaceChildren(erreur("Code refusé : " + errMsg(e))); return; }
        toast("Double authentification activée");
        render();
      })));
  });
  contenu.append(titre, el("p", "Désactivée. Une fois activée, la connexion demande en plus un code à 6 chiffres donné par une appli sur ton téléphone : ton mot de passe seul ne suffit plus."),
    el("div.actions-bar", activer));
  return box(contenu, "stack");
}

export async function parametresScreen() {
  const s = await session();
  return screen("Paramètres", {
    children: el("div.stack", [
      el("div.list", [
        el("button.row", { onclick: () => navigate("/comptes") }, [el("span.row__main", [el("b", "Comptes"), el("small", "Soldes de départ, import, accès")]), el("span.go", "›")]),
        el("button.row", { onclick: () => navigate("/emetteurs") }, [el("span.row__main", [el("b", "Libellés des virements"), el("small", "Remplacer « Vir Recu 358… » par le nom de l'émetteur")]), el("span.go", "›")]),
        el("button.row", { onclick: () => navigate("/recurrences") }, [el("span.row__main", [el("b", "Récurrences"), el("small", "Loyer, abonnements, salaire : opérations prévues chaque mois")]), el("span.go", "›")]),
      ]),
      await blocSecurite(),
      blocSauvegarde(),
      box([
        el("div.row2", [el("span.lbl", "Connecté"), el("b", s?.user?.email || "")]),
        el("div.actions-bar", [btn("Changer le mot de passe", { variant: "ghost", onClick: () => navigate("/motdepasse") }), btn("Se déconnecter", { variant: "ghost", onClick: () => deconnexion() })]),
      ], "stack"),
      el("p.note", `Version ${window.COMPTA_BUILD}`),
    ]),
  });
}
