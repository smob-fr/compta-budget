// Analyse des dépenses et marge de l'activité : calculs purs, sans accès à la base

import { jourDe, enAttente, RETENU } from "./db.js";
import { decalerMois } from "./util.js";
import { trimestreDe } from "./urssaf.js";

export const SANS_CATEGORIE = { id: "", nom: "Sans catégorie", icone: "❔" };
const categorie = (o, cats) => cats[o.categorie_id] || SANS_CATEGORIE;
const mois = (o) => jourDe(o).slice(0, 7);

/**
 * Une opération compte-t-elle dans les dépenses ? Exclus : virements internes, argent retenu,
 * catégories hors analyse (épargne, URSSAF, revenus…), prévus ignorés. Sans catégorie, seuls les
 * débits comptent : un crédit inconnu est plutôt une recette qu'un remboursement.
 */
export function estDepense(o, cats) {
  if (o.virement_id || o.mode === RETENU || !o.montant_cents) return false;
  const c = cats[o.categorie_id];
  return c ? !c.hors_analyse : o.montant_cents < 0;
}

/**
 * Dépenses nettes d'un mois par catégorie (remboursements déduits), de la plus grosse à la plus
 * petite : { total, prevus, liste: [{ cat, net, part, n, prevus, top: [[libellé, montant]] }] }.
 * Les catégories dont les remboursements dépassent les dépenses sont écartées.
 */
export function parCategorie(ops, cats, m) {
  const groupes = new Map();
  for (const o of ops) {
    if (mois(o) !== m || !estDepense(o, cats)) continue;
    const c = categorie(o, cats);
    const g = groupes.get(c.id) || groupes.set(c.id, { cat: c, net: 0, n: 0, prevus: 0, libelles: new Map() }).get(c.id);
    g.net -= o.montant_cents;
    g.n++;
    if (o.statut === "prevu" && !enAttente(o)) g.prevus -= o.montant_cents;
    const lib = o.libelle.trim();
    g.libelles.set(lib, (g.libelles.get(lib) || 0) - o.montant_cents);
  }
  const liste = [...groupes.values()].filter((g) => g.net > 0).sort((a, b) => b.net - a.net);
  const total = liste.reduce((s, g) => s + g.net, 0);
  return {
    total, prevus: liste.reduce((s, g) => s + Math.max(0, g.prevus), 0),
    liste: liste.map(({ libelles, ...g }) => ({
      ...g, part: g.net / total,
      top: [...libelles].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3),
    })),
  };
}

/** Argent mis de côté dans le mois : virements vers l'épargne et retenues, montants positifs. */
export function misDeCote(ops, cats, m) {
  let epargne = 0, retenu = 0;
  for (const o of ops) {
    if (mois(o) !== m || !o.montant_cents) continue;
    if (o.mode === RETENU) retenu -= o.montant_cents;
    else if (categorie(o, cats).nom === "Épargne") epargne -= o.montant_cents;
  }
  return { epargne, retenu, total: epargne + retenu };
}

/**
 * Dépenses nettes d'une catégorie sur les `n` mois qui finissent en `m` :
 * [{ mois, net }], net à null pour un mois antérieur au début de l'historique.
 * moyenne : celle des mois précédents qui ont un historique (null s'il n'y en a pas).
 */
export function evolution(ops, cats, catId, m, n = 12) {
  const debut = ops.reduce((min, o) => (mois(o) < min ? mois(o) : min), "9999-99");
  const nets = new Map();
  for (const o of ops) {
    if (categorie(o, cats).id !== catId || !estDepense(o, cats)) continue;
    nets.set(mois(o), (nets.get(mois(o)) || 0) - o.montant_cents);
  }
  const serie = Array.from({ length: n }, (_, i) => decalerMois(m, i - n + 1))
    .map((x) => ({ mois: x, net: x < debut ? null : nets.get(x) || 0 }));
  const avant = serie.slice(0, -1).filter((x) => x.net !== null);
  return { serie, moyenne: avant.length ? Math.round(avant.reduce((s, x) => s + x.net, 0) / avant.length) : null };
}

/**
 * Marge de l'activité d'une année, par trimestre : CA encaissé − URSSAF − frais pro = marge nette.
 * - trimestres : ceux de calculer() (urssaf.js) ; l'URSSAF d'un trimestre est le prélèvement payé,
 *   sinon la provision des encaissements passés ;
 * - frais : opérations étiquetées Pro (tous comptes) et frais bancaires du compte Pro, sans doublon.
 * Les prévus ne comptent pas, sauf les achats de carte déjà engagés. Un trimestre d'avant le départ
 * du compte, sans encaissement connu, est marqué inconnu et sort du total.
 */
export function marge(annee, trimestres, frais, cats, jour) {
  const reels = (o) => o.statut !== "prevu" || enAttente(o);
  const fraisUtiles = [...new Map(frais.map((o) => [o.id, o])).values()].filter((o) => reels(o) && estDepense(o, cats));
  const lignes = [0, 1, 2, 3].map((i) => annee * 4 + i).filter((t) => t <= trimestreDe(jour)).map((t) => {
    const q = trimestres.find((x) => x.t === t);
    const enc = (q?.encaissements || []).filter((e) => reels(e.o));
    const ca = enc.reduce((s, e) => s + e.o.montant_cents, 0);
    const urssaf = q?.solde ? q.paye : enc.reduce((s, e) => s + e.montant, 0);
    const f = fraisUtiles.filter((o) => trimestreDe(jourDe(o)) === t).reduce((s, o) => s - o.montant_cents, 0);
    const inconnu = Boolean(q?.avant) || (!q && !f);
    return { t, ca, urssaf, paye: Boolean(q?.solde), frais: f, net: ca - urssaf - f, inconnu, incomplet: Boolean(q?.manquants?.length) };
  });
  const connues = lignes.filter((l) => !l.inconnu);
  const somme = (k) => connues.reduce((s, l) => s + l[k], 0);
  return { lignes, total: { ca: somme("ca"), urssaf: somme("urssaf"), frais: somme("frais"), net: somme("net") } };
}
