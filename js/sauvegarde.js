// Compta-Budget — sauvegarde : export complet (JSON) et opérations pour Excel (CSV)
//
// Les fichiers sont fabriqués sur l'appareil à partir des données lues avec la session de
// l'utilisateur, puis téléchargés. Il n'y a pas de restauration automatique : le JSON garde
// tout, table par table, pour pouvoir tout recharger dans Supabase si besoin.

import { toutesLesDonnees } from "./db.js";
import { today } from "./util.js";

const CLE = "compta-budget:derniere-sauvegarde";

/** Date (AAAA-MM-JJ) de la dernière sauvegarde faite sur cet appareil, ou null. */
export const derniereSauvegarde = () => localStorage.getItem(CLE);

/** Vrai si la dernière sauvegarde date de plus d'un mois (ou n'a jamais été faite ici). */
export function sauvegardeAFaire(jour = today()) {
  const d = derniereSauvegarde();
  if (!d) return true;
  const limite = new Date(jour);
  limite.setMonth(limite.getMonth() - 1);
  return d < limite.toISOString().slice(0, 10);
}

function telecharger(nom, contenu, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: nom });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Toutes les données dans un fichier JSON daté. Renvoie le nombre d'opérations. */
export async function exporterJSON() {
  const donnees = await toutesLesDonnees();
  const jour = today();
  const fichier = { application: "Compta-Budget", version: window.COMPTA_BUILD, exporte_le: new Date().toISOString(), ...donnees };
  telecharger(`compta-budget-sauvegarde-${jour}.json`, JSON.stringify(fichier, null, 2), "application/json");
  localStorage.setItem(CLE, jour);
  return donnees.operations.length;
}

const champ = (v) => {
  const t = v == null ? "" : String(v);
  return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const euros = (c) => (c / 100).toFixed(2).replace(".", ",");

/** Lignes CSV (séparateur « ; », montants en euros avec virgule) de toutes les opérations. */
export function operationsCSV({ comptes, categories, operations }) {
  const nomCompte = Object.fromEntries(comptes.map((c) => [c.id, c.nom]));
  const nomCat = Object.fromEntries(categories.map((c) => [c.id, c.nom]));
  const entete = ["Compte", "Date", "Date d'achat", "Libellé", "Montant", "Mode", "Catégorie", "Statut", "Pro", "Note", "Libellé banque"];
  const lignes = [...operations]
    .filter((o) => !(o.recurrence_id && o.statut === "prevu" && o.montant_cents === 0))
    .sort((a, b) => String(nomCompte[a.compte_id]).localeCompare(String(nomCompte[b.compte_id])) || a.date.localeCompare(b.date))
    .map((o) => [nomCompte[o.compte_id], o.date, o.date_achat, o.libelle, euros(o.montant_cents), o.mode, nomCat[o.categorie_id],
      { prevu: "Prévu", passe: "Passé", pointe: "Pointé" }[o.statut] || o.statut, o.pro ? "oui" : "", o.note, o.libelle_banque]);
  return [entete, ...lignes].map((l) => l.map(champ).join(";")).join("\r\n");
}

/** Opérations dans un CSV lisible par Excel (UTF-8 avec BOM). Renvoie le nombre de lignes. */
export async function exporterCSV() {
  const donnees = await toutesLesDonnees();
  const csv = operationsCSV(donnees);
  telecharger(`compta-budget-operations-${today()}.csv`, "\ufeff" + csv + "\r\n", "text/csv;charset=utf-8");
  return csv.split("\r\n").length - 1;
}
