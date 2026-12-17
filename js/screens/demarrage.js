// Premier lancement : création des trois comptes avec leur solde de départ

import { el, parseCents, today, errMsg, toast } from "../util.js";
import { screen, btn, box, field, input, checkbox, erreur } from "../ui.js";
import { saveCompte, TYPES } from "../db.js";
import { navigate } from "../router.js";
import { deconnexion } from "../supa.js";

export function demarrageScreen() {
  const comptes = [
    { type: "commun", nom: "Commun", banque: "SG", debit_differe: false, solde: "", date_depart: today() },
    { type: "perso", nom: "Perso", banque: "SG", debit_differe: true, solde: "", date_depart: today() },
    { type: "pro", nom: "Pro", banque: "SG Pro", debit_differe: false, solde: "", date_depart: today() },
  ];
  const msg = el("div");

  const blocs = comptes.map((c) => box([
    el("div.acc-name", { style: `--c:${TYPES[c.type].couleur}` }, [el("span", [el("span.dot"), TYPES[c.type].label])]),
    el("div.form-grid", [
      field("Nom", input(c.nom, (v) => (c.nom = v))),
      field("Banque", input(c.banque, (v) => (c.banque = v))),
      field("Solde banque (€)", input("", (v) => (c.solde = v), { inputmode: "decimal", placeholder: "ex. 1 079,77" }),
        "Le solde affiché par la banque, au soir de la date ci-contre."),
      field("Au", input(c.date_depart, (v) => (c.date_depart = v), { type: "date" })),
    ]),
    checkbox("Carte à débit différé", c.debit_differe, (v) => (c.debit_differe = v)),
  ], "stack"));

  const valider = btn("Créer les comptes", {
    onClick: async () => {
      msg.replaceChildren();
      for (const c of comptes) {
        c.solde_depart_cents = parseCents(c.solde || "0");
        if (c.solde_depart_cents == null) return msg.replaceChildren(erreur(`Solde illisible pour ${c.nom}.`));
        if (!c.nom.trim() || !c.date_depart) return msg.replaceChildren(erreur("Chaque compte a besoin d'un nom et d'une date."));
      }
      valider.disabled = true;
      try {
        for (const [i, c] of comptes.entries()) {
          await saveCompte({ nom: c.nom.trim(), type: c.type, banque: c.banque.trim(), debit_differe: c.debit_differe,
            solde_depart_cents: c.solde_depart_cents, date_depart: c.date_depart, ordre: i });
        }
        toast("Comptes créés");
        navigate("/accueil");
      } catch (e) {
        msg.replaceChildren(erreur(errMsg(e)));
        valider.disabled = false;
      }
    },
  });

  return screen("Créer mes comptes", {
    sub: "Tu pourras tout modifier ensuite dans Paramètres › Comptes.",
    children: [el("div.stack", blocs), msg, el("div.actions-bar", [valider, btn("Se déconnecter", { variant: "ghost", onClick: () => deconnexion() })])],
  });
}
