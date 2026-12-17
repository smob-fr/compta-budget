// Renommer d'un coup les virements restés au libellé brut de la banque (« Vir Recu 3580… »)

import { el, fmtCents, fmtDate, errMsg, toast } from "../util.js";
import { screen, btn, box, erreur } from "../ui.js";
import { listComptesModifiables as listComptes, virementsBruts, majOperation, jourDe } from "../db.js";
import { navigate } from "../router.js";
import { generique, libelleVirement } from "../ofx.js";

/** Virements à renommer : { o, libelle proposé }. */
export async function aRenommer(compteIds) {
  return (await virementsBruts(compteIds)).filter((o) => generique(o.libelle))
    .map((o) => ({ o, libelle: libelleVirement(o.libelle_banque) })).filter((r) => r.libelle);
}

export async function emetteursScreen() {
  const titre = "Libellés des virements";
  let comptes, lignes;
  try {
    comptes = await listComptes();
    lignes = (await aRenommer(comptes.map((c) => c.id))).map((r) => ({ ...r, oui: true }));
  } catch (e) { return screen(titre, { back: true, children: [erreur("Chargement impossible : " + errMsg(e))] }); }
  if (!lignes.length) return screen(titre, { back: true, children: [box(el("p", "Aucun virement à renommer : soit ils portent déjà un nom, soit le relevé n'indique pas l'émetteur."))] });

  const nom = Object.fromEntries(comptes.map((c) => [c.id, c.nom]));
  const msg = el("div");
  const valider = btn("", { onClick: async () => {
    const choix = lignes.filter((r) => r.oui && r.libelle.trim());
    valider.disabled = true;
    try {
      for (const { o, libelle } of choix) await majOperation(o.id, { libelle: libelle.trim(), ...(o.mode === "Autre" ? { mode: "Virement" } : {}) });
      toast(`${choix.length} virement(s) renommé(s)`);
      navigate("/accueil");
    } catch (e) { msg.replaceChildren(erreur(errMsg(e))); valider.disabled = false; }
  } });
  const compter = () => {
    const n = lignes.filter((r) => r.oui).length;
    valider.textContent = `Renommer ${n} virement(s)`;
    valider.disabled = !n;
  };
  compter();

  return screen(titre, {
    back: true, sub: "Le nom vient du relevé de la banque. Corrige-le si besoin, ou décoche la ligne pour ne pas y toucher.",
    children: [
      el("div.list", lignes.map((r) => el("div.imp", [
        el("div.imp__d", [fmtDate(jourDe(r.o), { day: "2-digit", month: "2-digit" }), el("small", nom[r.o.compte_id])]),
        el("div.imp__c", [
          el("input.input.input--sm.imp__lib", { value: r.libelle, oninput: (e) => (r.libelle = e.target.value) }),
          el("label.check.lbl", [el("input", { type: "checkbox", checked: true, onchange: (e) => { r.oui = e.target.checked; compter(); } }), `remplace « ${r.o.libelle} »`]),
        ]),
        el("div.amt", { class: r.o.montant_cents > 0 ? "pos" : null }, fmtCents(r.o.montant_cents)),
      ]))),
      msg,
      el("div.valbar", [el("span.lbl", "Seuls les libellés changent, pas les montants."), valider]),
    ],
  });
}
