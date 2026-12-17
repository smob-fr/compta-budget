// Compta-Budget — provision URSSAF du compte Pro
//
// Tout est calculé à la volée, rien n'est enregistré. Chaque « Encaissement client » (pointé,
// passé ou prévu) crée une provision = montant × taux en vigueur à sa date, rattachée à son
// trimestre civil. Une opération de catégorie « URSSAF » paie le trimestre qui précède le
// sien ; pour en désigner un autre, il suffit d'écrire « T3 2026 » dans sa note.
//
// Un encaissement daté d'avant le départ du compte (saisi à la main) ne change aucun solde,
// mais complète la provision de son trimestre : son argent est déjà dans le solde de départ.

import { listCategories, opsDeCategories, listTaux, jourDe } from "./db.js";
import { finDeMois } from "./util.js";

/* ---------- Trimestres : un numéro qui se suit (année × 4 + 0 à 3) ---------- */

export const trimestreDe = (iso) => +iso.slice(0, 4) * 4 + Math.floor((+iso.slice(5, 7) - 1) / 3);
export const nomTrimestre = (t) => `T${(t % 4) + 1} ${Math.floor(t / 4)}`;
/** Les trois mois « AAAA-MM » d'un trimestre. */
export const moisDuTrimestre = (t) => [1, 2, 3].map((i) => `${Math.floor(t / 4)}-${String((t % 4) * 3 + i).padStart(2, "0")}`);
export const finTrimestre = (t) => finDeMois(`${moisDuTrimestre(t)[2]}-01`);
/** Fin du mois qui suit le trimestre : date limite de déclaration. */
export const limiteDeclaration = (t) => finDeMois(`${moisDuTrimestre(t + 1)[0]}-01`);

/** Trimestre payé par un prélèvement : celui écrit dans la note, sinon le précédent. */
export function trimestrePaye(o) {
  const m = (o.note || "").match(/\bT\s?([1-4])\s*[-/ ]?\s*(20\d\d)\b/i);
  return m ? +m[2] * 4 + +m[1] - 1 : trimestreDe(o.date) - 1;
}

/** Taux en vigueur à une date (`taux` trié par date d'effet). */
export function tauxAu(taux, date) {
  const t = taux.filter((x) => x.date_effet <= date).at(-1) || taux[0];
  return t ? Number(t.taux) : 0;
}

/** Part URSSAF d'un encaissement : { taux, montant }. */
export function partUrssaf(o, taux) {
  const t = tauxAu(taux, jourDe(o));
  return { taux: t, montant: Math.round(o.montant_cents * t) };
}

export const pct = (t) => `${(Number(t) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;

/* ---------- Calcul ---------- */

/**
 * État des provisions au soir de `fin` :
 * - trimestres : du plus récent au plus ancien, { t, provision, parMois, ca, paiements, prevus,
 *   paye, solde, avant, avantDepart, manquants, encaissements, reste } ; `reste` est l'argent à garder de côté ;
 * - misDeCote : total des restes ; provisionMois : provision née des encaissements du mois de `fin` ;
 * - prevus : prélèvements URSSAF prévus déjà déduits du prévisionnel (négatif) ;
 * - duMois : ceux du mois de `fin`, { total, nb }, couverts par les provisions et donc à
 *   retirer des dépenses à venir.
 */
export function calculer(compte, { encaissements, prelevements, taux }, fin) {
  const map = new Map();
  const trim = (t) => map.get(t) || map.set(t, { t, parMois: [0, 0, 0], ca: 0, nb: 0, encaissements: [], connus: new Set(), paiements: [], prevus: [] }).get(t);
  trim(trimestreDe(fin));
  let provisionMois = 0;

  for (const o of encaissements) {
    const jour = jourDe(o);
    if (jour > fin || !o.montant_cents) continue;
    const q = trim(trimestreDe(jour));
    const part = partUrssaf(o, taux);
    q.parMois[(+jour.slice(5, 7) - 1) % 3] += part.montant;
    q.encaissements.push({ o, ...part });
    if (jour.slice(0, 7) === fin.slice(0, 7)) provisionMois += part.montant;
    q.ca += o.montant_cents;
    q.nb++;
    if (jour <= compte.date_depart) q.connus.add(jour.slice(0, 7));
  }
  let prevus = 0;
  const duMois = { total: 0, nb: 0 }; // prélèvements prévus du mois de `fin`, à ôter des dépenses à venir
  for (const o of prelevements) {
    if (jourDe(o) > fin || !o.montant_cents) continue;
    const q = trim(trimestrePaye(o));
    if (o.statut !== "prevu") { q.paiements.push(o); continue; }
    q.prevus.push(o);
    if (o.date <= compte.date_depart) continue;
    prevus += o.montant_cents;
    if (o.montant_cents < 0 && jourDe(o).slice(0, 7) === fin.slice(0, 7)) { duMois.total -= o.montant_cents; duMois.nb++; }
  }

  const trimestres = [...map.values()].sort((a, b) => b.t - a.t).map(({ connus, nb, ...q }) => {
    const provision = q.parMois.reduce((s, x) => s + x, 0);
    const paye = -q.paiements.reduce((s, o) => s + o.montant_cents, 0);
    const prevu = -q.prevus.reduce((s, o) => s + o.montant_cents, 0);
    const solde = q.paiements.length > 0;
    const avant = !nb && finTrimestre(q.t) <= compte.date_depart; // provision inconnue
    // Trimestre entamé avant le départ : mois dont les encaissements ne sont pas dans l'appli
    const avantDepart = avant ? [] : moisDuTrimestre(q.t).filter((m) => `${m}-01` <= compte.date_depart);
    const manquants = avantDepart.filter((m) => !connus.has(m));
    q.encaissements.sort((a, b) => jourDe(b.o).localeCompare(jourDe(a.o)));
    // Un prélèvement prévu plus élevé que la provision (montant déclaré) l'emporte
    const reste = solde || avant ? prevu : Math.max(provision, prevu, 0);
    return { ...q, provision, paye, prevu, solde, avant, avantDepart, manquants, reste };
  });
  return { trimestres, misDeCote: trimestres.reduce((s, q) => s + q.reste, 0), prevus, duMois, provisionMois };
}

/** Prévisionnels d'un compte Pro à partir du prévisionnel brut de fin de mois. */
export const previsionPro = (prevision, u) => {
  const avant = prevision - u.prevus;
  return { avant, apres: avant - u.misDeCote };
};

/** « T4 en cours + T3 à prélever » */
export const resumeUrssaf = (u, jour) => u.trimestres.filter((q) => q.reste)
  .map((q) => `${nomTrimestre(q.t)} ${finTrimestre(q.t) >= jour ? "en cours" : "à prélever"}`).join(" + ");

/** Charge et calcule l'état des provisions d'un compte Pro au soir de `fin`. */
export async function etatUrssaf(compte, fin) {
  const cats = await listCategories();
  const id = (nom) => cats.find((c) => c.nom === nom)?.id;
  const client = id("Encaissement client"), urssaf = id("URSSAF");
  const [ops, taux] = await Promise.all([opsDeCategories(compte.id, [client, urssaf].filter(Boolean)), listTaux()]);
  return {
    ...calculer(compte, {
      encaissements: ops.filter((o) => o.categorie_id === client),
      prelevements: ops.filter((o) => o.categorie_id === urssaf), taux,
    }, fin),
    taux, client,
  };
}
