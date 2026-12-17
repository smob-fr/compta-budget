// Compta-Budget — popin de saisie / modification d'une opération

import { el, parseCents, centsToInput, today, errMsg, toast } from "./util.js";
import { btn, field, input, select, checkbox, erreur } from "./ui.js";
import { listComptesModifiables as listComptes, ecriture, listCategories, saveOperation, deleteOperation, saveVirement, majVirement, jourDe, enAttente, dateEngagee, RETENU } from "./db.js";

export const MODES = ["CB", "Virement", "Prélèvement", "Versement", "Chèque", "Retrait", RETENU, "Autre"];
const STATUTS = [["prevu", "Prévu"], ["passe", "Passé"], ["pointe", "Pointé"]];

/**
 * Ouvre la popin.
 * @param {{ op?: object, compteId?: string, valeurs?: object, onSaved?: Function }} opts
 *   valeurs : champs préremplis d'une nouvelle opération (sens, date, mode, categorie_id, pro).
 *   op : opération existante à modifier ; sinon nouvelle opération sur compteId.
 */
export async function ouvrirSaisie({ op = null, compteId = null, valeurs = {}, onSaved = () => {} } = {}) {
  if (op && !ecriture(op.compte_id)) return toast("Compte en lecture seule : tu ne peux pas modifier ses opérations");
  const [comptes, categories] = await Promise.all([listComptes(), listCategories()]);
  if (!comptes.length) return toast("Aucun compte que tu peux modifier");
  const interne = categories.find((c) => c.nom === "Mouvement interne");

  const edition = Boolean(op);
  const estVirement = Boolean(op?.virement_id);
  const f = {
    sens: estVirement ? "interne" : op ? (op.montant_cents < 0 ? "debit" : "credit") : "debit",
    montant: op ? centsToInput(Math.abs(op.montant_cents)) : "",
    compte_id: op?.compte_id || compteId || comptes[0].id,
    cible: null,
    mode: op?.mode || "CB",
    libelle: op?.libelle || "",
    categorie_id: op?.categorie_id || "",
    date: op ? jourDe(op) : today(),
    statut: op?.statut || "passe",
    pro: op?.pro || false,
    note: op?.note || "",
    ...(op ? {} : valeurs),
  };
  // Une date future signifie en général une opération prévue
  const statutAuto = !edition;

  const dlg = el("dialog.dlg");
  const corps = el("form.dlg__form", { novalidate: true });
  const msg = el("div");

  const fermer = () => { dlg.close(); dlg.remove(); };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); fermer(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) fermer(); });

  const optionsCategories = () => {
    const sel = el("select.input", { onchange: (e) => {
      f.categorie_id = e.target.value;
      const c = categories.find((x) => x.id === f.categorie_id);
      if (c) { f.pro = c.pro_defaut; dessiner(); }
    } }, [el("option", { value: "" }, "— Sans catégorie —")]);
    const groupes = {};
    for (const c of categories) {
      if (c.nom === "Mouvement interne") continue;
      (groupes[c.groupe] ||= el("optgroup", { label: c.groupe })).append(
        el("option", { value: c.id, selected: c.id === f.categorie_id }, `${c.icone} ${c.nom}`));
    }
    sel.append(...Object.values(groupes));
    return sel;
  };

  function dessiner() {
    const sensSeg = el("div.seg", [["debit", "Dépense"], ["credit", "Recette"], ["interne", "Virement interne"]]
      .filter(([k]) => !edition || (k === "interne") === estVirement)
      .map(([k, l]) => el("button", { type: "button", class: f.sens === k ? "on" : null, onclick: () => {
        f.sens = k;
        if (k !== "debit" && f.mode === RETENU) f.mode = "Virement";
        dessiner();
      } }, l)));
    const retenu = f.sens === "debit" && f.mode === RETENU;
    const statutSeg = el("div.seg", STATUTS.map(([k, l]) =>
      el("button", { type: "button", dataset: { k }, class: f.statut === k ? "on" : null, onclick: () => { f.statut = k; majStatut(); } }, l)));
    // Mise à jour sur place (sans redessiner) pour ne pas perdre la saisie en cours
    const majStatut = () => statutSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === f.statut));
    const optsComptes = comptes.map((c) => [c.id, c.nom]);
    if (f.sens === "interne" && !f.cible) f.cible = comptes.find((c) => c.id !== f.compte_id)?.id || null;

    const montant = input(f.montant, (v) => (f.montant = v), { inputmode: "decimal", placeholder: "0,00 €" });
    montant.classList.add("input--big");

    corps.replaceChildren(...[
      el("h2", edition ? "Modifier l'opération" : "Nouvelle opération"),
      el("div.dlg__center", sensSeg),
      montant,
      el("div.form-grid", [
        field(f.sens === "interne" ? "Depuis" : "Compte",
          edition && estVirement ? el("div.input.input--ro", comptes.find((c) => c.id === f.compte_id)?.nom)
            : select(f.compte_id, optsComptes, (v) => { f.compte_id = v; if (f.cible === v) f.cible = null; dessiner(); })),
        f.sens === "interne" && !edition
          ? field("Vers", select(f.cible, optsComptes.filter(([id]) => id !== f.compte_id), (v) => (f.cible = v)))
          : f.sens !== "interne" ? field("Mode", select(f.mode, MODES.filter((m) => m !== RETENU || f.sens === "debit").map((m) => [m, m]), (v) => {
            const change = (v === RETENU) !== (f.mode === RETENU);
            f.mode = v;
            if (change) { if (v === RETENU) f.statut = "prevu"; dessiner(); }
          })) : null,
        field(op?.date_achat ? "Date d'achat" : "Date", input(f.date, (v) => {
          f.date = v;
          if (statutAuto) { f.statut = v > today() ? "prevu" : "passe"; majStatut(); }
        }, { type: "date" }), op?.date_achat && op.statut === "pointe" ? `Débité le ${op.date.split("-").reverse().join("/")}` : null),
      ]),
      f.sens !== "interne" ? field("Libellé", input(f.libelle, (v) => (f.libelle = v), { placeholder: "ex. Auchan" }),
        op?.libelle_banque ? `Sur le relevé : ${op.libelle_banque}` : null) : null,
      f.sens !== "interne" ? field("Catégorie", optionsCategories()) : null,
      el("div.dlg__row", [
        retenu
          ? el("p.note", "Argent mis de côté : déduit du solde prévisionnel, et cumulé de mois en mois sous le même libellé, jusqu'à ce que tu le soldes.")
          : el("div.field", [el("span.field__label", "Statut"), statutSeg]),
        f.sens !== "interne" ? checkbox("Étiquette Pro", f.pro, (v) => (f.pro = v)) : null,
      ]),
      field("Note", input(f.note, (v) => (f.note = v), { placeholder: "facultatif" })),
      msg,
      el("div.dlg__actions", [
        edition ? btn("Supprimer", { variant: "danger", onClick: supprimer }) : null,
        btn("Annuler", { variant: "ghost", onClick: fermer }),
        btn("Enregistrer", { type: "submit" }),
      ]),
    ].filter(Boolean));
  }

  async function supprimer() {
    const quoi = estVirement ? "ce virement (sur les deux comptes)" : `« ${op.libelle} »`;
    const suite = op.recurrence_id ? "\nLa récurrence continue les autres mois." : "";
    if (!confirm(`Supprimer ${quoi} ?${suite}`)) return;
    try { await deleteOperation(op); toast("Opération supprimée"); fermer(); onSaved(); }
    catch (e) { msg.replaceChildren(erreur(errMsg(e))); }
  }

  corps.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.replaceChildren();
    const cents = parseCents(f.montant);
    if (!cents) return msg.replaceChildren(erreur("Indique un montant."));
    if (!f.date) return msg.replaceChildren(erreur("Indique une date."));
    const signe = f.sens === "debit" ? -1 : 1;
    try {
      if (f.sens === "interne" && !edition) {
        if (!f.cible) return msg.replaceChildren(erreur("Choisis le compte de destination."));
        await saveVirement({ source: f.compte_id, cible: f.cible, montant_cents: Math.abs(cents), date: f.date,
          statut: f.statut, note: f.note || null, categorie_id: interne?.id || null });
      } else {
        const o = {
          id: op?.id, compte_id: f.compte_id, date: f.date, statut: f.statut, note: f.note || null,
          montant_cents: estVirement ? Math.sign(op.montant_cents) * Math.abs(cents) : signe * Math.abs(cents),
        };
        if (op?.date_achat) { // achat par carte : la date saisie est celle de l'achat, celle de la banque ne bouge pas
          o.date_achat = f.date;
          o.date = enAttente(op) ? dateEngagee(f.date, comptes.find((c) => c.id === f.compte_id)) : op.date;
        }
        if (estVirement) { o.virement_id = op.virement_id; await majVirement(o); }
        else {
          if (!f.libelle.trim()) return msg.replaceChildren(erreur("Indique un libellé."));
          if (f.mode === RETENU) o.statut = "prevu";
          Object.assign(o, { libelle: f.libelle.trim(), mode: f.mode, categorie_id: f.categorie_id || null, pro: f.pro });
          await saveOperation(o);
        }
      }
      toast(edition ? "Opération modifiée" : "Opération enregistrée");
      fermer();
      onSaved();
    } catch (err) {
      msg.replaceChildren(erreur(errMsg(err)));
    }
  });

  dessiner();
  dlg.append(corps);
  document.body.append(dlg);
  dlg.showModal();
  if (!edition) corps.querySelector(".input--big")?.focus();
}
