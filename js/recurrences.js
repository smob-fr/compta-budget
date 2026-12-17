// Compta-Budget — récurrences : occurrences d'un mois, génération des « prévus »,
// report d'une modification sur les mois à venir, propositions depuis l'historique
//
// Génération : seulement du mois en cours jusqu'au mois affiché (12 mois d'avance au plus),
// jamais pour un mois passé ni avant la date de départ du compte. Exception : une retenue se
// cumule, donc ses mois passés manquants (12 au plus) sont rattrapés depuis son début. Chaque occurrence a un
// identifiant calculé à partir de la récurrence et du mois : deux appareils qui génèrent en
// même temps ne peuvent pas créer de doublon.
//
// Un prévu supprimé ne doit pas revenir : deleteOperation() (db.js) le garde comme
// « occurrence ignorée » (prévu à 0 €, masqué partout) au lieu d'effacer la ligne.

import { today, finDeMois, decalerMois } from "./util.js";
import { listRecurrences, opsDeRecurrences, opsSansRecurrence, opsPointees, majOperation, lierOperations,
  creerPrevus, prevusAVenir, supprimerOperations, saveRecurrence, creerRecurrences, estIgnoree, enAttente, jourDe, ecriture, RETENU } from "./db.js";

export const FREQUENCES = { mensuelle: "Mensuelle", trimestrielle: "Trimestrielle", annuelle: "Annuelle" };
export const PAS = { mensuelle: 1, trimestrielle: 3, annuelle: 12 }; // en mois
const AVANCE_MAX = 12; // mois générés au-delà du mois en cours
const RATTRAPAGE_MAX = 12; // mois passés rattrapés pour une retenue
const TOLERANCE_JOURS = 7;
const TOLERANCE_VARIABLE = 0.2;

/* ---------- Dates ---------- */

const jours = (a, b) => Math.round(Math.abs(new Date(a) - new Date(b)) / 864e5);
const decalerJours = (iso, n) => new Date(new Date(iso).getTime() + n * 864e5).toISOString().slice(0, 10);
const indexMois = (iso) => +iso.slice(0, 4) * 12 + +iso.slice(5, 7);

/** Date prévue d'une récurrence dans un mois « AAAA-MM » (jour borné à la fin du mois). */
export function dateOccurrence(r, mois) {
  const fin = finDeMois(`${mois}-01`);
  return `${mois}-${String(Math.min(r.jour, +fin.slice(8))).padStart(2, "0")}`;
}

export function applicable(r, mois) {
  const n = indexMois(mois) - indexMois(r.mois_debut);
  return r.actif && n >= 0 && n % PAS[r.frequence] === 0 && (!r.mois_fin || mois <= r.mois_fin.slice(0, 7));
}

/**
 * Mois de l'occurrence à laquelle correspond une opération. C'est le mois de sa date, sauf
 * en bord de mois : un loyer du 1er débité le 31 reste celui du mois suivant.
 */
export function moisOccurrence(r, date) {
  const mois = date.slice(0, 7);
  if (jours(date, dateOccurrence(r, mois)) <= 20) return mois;
  return [decalerMois(mois, -1), decalerMois(mois, 1)]
    .find((m) => jours(date, dateOccurrence(r, m)) <= TOLERANCE_JOURS) || mois;
}

/* ---------- Ressemblance des libellés et des montants ---------- */

const MOTS_VIDES = new Set(["virement", "prelevement", "transfert", "remboursement", "retrait", "paiement",
  "carte", "sepa", "permanent", "pour", "par", "les", "des", "mme", "sarl", "sas"]);
const normaliser = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Mots significatifs d'un libellé, sans accents ni termes bancaires. */
export const motsCles = (s) => (normaliser(s).match(/[a-z0-9]{3,}/g) || []).filter((m) => !MOTS_VIDES.has(m));

/** Vrai si un mot significatif du libellé se retrouve dans le texte. */
export function nomProche(libelle, texte) {
  const t = normaliser(texte);
  return motsCles(libelle).some((m) => t.includes(m));
}

/**
 * Ressemblance de deux libellés bancaires, de 0 à 1 (part des mots communs). Distingue des
 * virements au même intitulé par leur bénéficiaire (nom, fin d'IBAN ou de compte), même si
 * l'utilisateur a personnalisé le libellé de la récurrence. Les autres nombres (dates,
 * références) changent chaque mois : ils sont ignorés. À égalité, c'est la date qui tranche.
 */
export function ressemblance(a, b) {
  const mots = (s) => new Set(normaliser(s).match(/•+\d+|[a-z]+/g) || []);
  const x = mots(a), y = mots(b), communs = [...x].filter((m) => y.has(m)).length;
  return communs ? communs / (x.size + y.size - communs) : 0;
}

/** Même sens et montants à ±20 % (tolérance d'un récurrent variable). */
export const montantProche = (a, b, tol = TOLERANCE_VARIABLE) =>
  Math.sign(a) === Math.sign(b) && Math.abs(a - b) <= Math.abs(a) * tol;

/** Écart en jours entre une opération (jour de l'achat pour une carte) et une date prévue. */
const ecartDate = (o, date) => jours(jourDe(o), date);

/** Écart entre deux jours du mois (le 30 et le 2 sont proches). */
const ecartJour = (a, b) => Math.min(Math.abs(a - b), 30 - Math.abs(a - b));

/** Opération déjà saisie ou importée qui tient lieu d'occurrence (récurrence créée après coup). */
function tientLieu(r, o, date) {
  if (o.compte_id !== r.compte_id || (o.mode === RETENU) !== (r.mode === RETENU)) return false;
  const dd = ecartDate(o, date);
  if (dd > TOLERANCE_JOURS) return false;
  const nom = nomProche(r.libelle, `${o.libelle} ${o.libelle_banque || ""}`);
  if (o.montant_cents === r.montant_cents) return nom || (o.mode === r.mode && r.mode !== "CB");
  return r.variable && nom && montantProche(r.montant_cents, o.montant_cents);
}

/* ---------- Génération ---------- */

/** Identifiant stable (UUID) de l'occurrence d'une récurrence pour un mois. */
async function idOccurrence(r, mois) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${r.id}|${mois}`))).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x80;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

let file = Promise.resolve();

/**
 * Crée les prévus manquants des comptes donnés, du mois en cours jusqu'à `mois` inclus
 * (les mois intermédiaires comptent dans le report). Sans effet pour un mois passé.
 * Les appels passent l'un après l'autre.
 */
export function genererPrevus(comptes, mois) {
  comptes = comptes.filter((c) => ecriture(c.id)); // lecture seule : rien à écrire
  const p = file.then(() => generer(comptes, mois));
  file = p.catch(() => {});
  return p;
}

async function generer(comptes, mois) {
  const courant = today().slice(0, 7), max = decalerMois(courant, AVANCE_MAX);
  const dernier = mois > max ? max : mois;
  if (dernier < courant || !comptes.length) return;
  const recs = (await listRecurrences(comptes.map((c) => c.id))).filter((r) => r.actif);
  if (!recs.length) return;

  const periode = [];
  const premier = recs.some((r) => r.mode === RETENU) ? decalerMois(courant, -RATTRAPAGE_MAX) : courant;
  for (let m = premier; m <= dernier; m = decalerMois(m, 1)) periode.push(m);
  const depart = Object.fromEntries(comptes.map((c) => [c.id, c.date_depart]));
  const attendues = [];
  for (const r of recs) {
    for (const m of periode) {
      if (m < courant && r.mode !== RETENU) continue;
      const date = dateOccurrence(r, m);
      if (applicable(r, m) && date > depart[r.compte_id]) attendues.push({ r, mois: m, date, id: await idOccurrence(r, m) });
    }
  }
  if (!attendues.length) return;

  const debut = decalerJours(`${premier}-01`, -TOLERANCE_JOURS), fin = decalerJours(finDeMois(`${dernier}-01`), 45); // un achat de carte peut être débité le mois suivant
  const existantes = await opsDeRecurrences(recs.map((r) => r.id), debut, fin);
  const ids = new Set(existantes.map((o) => o.id));
  const idsAttendus = new Set(attendues.map((a) => a.id));
  const parId = Object.fromEntries(recs.map((r) => [r.id, r]));
  const couvertes = new Set(existantes.filter((o) => !idsAttendus.has(o.id))
    .map((o) => `${o.recurrence_id}|${moisOccurrence(parId[o.recurrence_id], jourDe(o))}`));
  const manquantes = attendues.filter((a) => !ids.has(a.id) && !couvertes.has(`${a.r.id}|${a.mois}`));
  if (!manquantes.length) return;

  // Récurrence créée après coup : on relie l'opération déjà présente plutôt que de la doubler.
  const libres = await opsSansRecurrence(comptes.map((c) => c.id), debut, fin);
  const aCreer = [];
  for (const a of manquantes) {
    const o = libres.filter((x) => tientLieu(a.r, x, a.date)).sort((x, y) => ecartDate(x, a.date) - ecartDate(y, a.date))[0];
    if (o) {
      libres.splice(libres.indexOf(o), 1);
      await majOperation(o.id, { recurrence_id: a.r.id });
    }
    else aCreer.push({
      id: a.id, compte_id: a.r.compte_id, recurrence_id: a.r.id, date: a.date, libelle: a.r.libelle,
      montant_cents: a.r.montant_cents, mode: a.r.mode, categorie_id: a.r.categorie_id, pro: a.r.pro, statut: "prevu",
    });
  }
  await creerPrevus(aCreer);
}

/* ---------- Modification ---------- */

const CHAMPS_REPORTES = ["compte_id", "libelle", "montant_cents", "mode", "categorie_id", "pro"];

/**
 * Enregistre une récurrence. Pour une modification, seuls les prévus à partir
 * d'aujourd'hui suivent, et seulement sur les champs réellement changés (un montant
 * ajusté à la main sur un mois n'est pas écrasé par un changement de libellé).
 * Les prévus qui n'ont plus lieu d'être (désactivation, fin, fréquence) sont retirés.
 */
export async function enregistrerRecurrence(r, avant = null) {
  const apres = await saveRecurrence(r);
  if (!avant) return apres;
  const champs = Object.fromEntries(CHAMPS_REPORTES.filter((k) => apres[k] !== avant[k]).map((k) => [k, apres[k]]));
  const aRetirer = [];
  for (const o of (await prevusAVenir(apres.id, today())).filter((x) => !estIgnoree(x) && !enAttente(x))) {
    const mois = moisOccurrence(avant, o.date);
    if (!applicable(apres, mois)) { aRetirer.push(o.id); continue; }
    const maj = { ...champs };
    if (apres.jour !== avant.jour) maj.date = dateOccurrence(apres, mois);
    if (Object.keys(maj).length) await majOperation(o.id, maj);
  }
  await supprimerOperations(aRetirer);
  return apres;
}

/* ---------- Propositions depuis l'historique ---------- */

const mediane = (t) => [...t].sort((a, b) => a - b)[Math.floor((t.length - 1) / 2)];

/**
 * Repère les opérations pointées qui reviennent d'un mois sur l'autre : même premier mot
 * significatif, même sens, même mode, date à ±7 jours et montant proche (±20 %, ou ±2 %
 * pour la carte, sinon les courses passeraient pour un abonnement).
 */
export function reperer(ops, recurrences = []) {
  const groupes = new Map();
  for (const o of ops) {
    const mot = motsCles(o.libelle)[0];
    if (!mot || o.mode === "Retrait") continue;
    const k = `${Math.sign(o.montant_cents)}|${o.mode}|${mot}`;
    (groupes.get(k) || groupes.set(k, []).get(k)).push(o);
  }
  const derniereDate = ops.map((o) => o.date).sort().at(-1);
  const propositions = [];

  for (const groupe of groupes.values()) {
    const libres = groupe.sort((a, b) => jourDe(b).localeCompare(jourDe(a)));
    const tol = libres[0].mode === "CB" ? 0.02 : TOLERANCE_VARIABLE;
    while (libres.length) {
      const serie = [libres.shift()];
      if (jours(serie[0].date, derniereDate) > 45) break; // ne revient plus
      for (;;) {
        const o = serie.at(-1), d = jourDe(o);
        const attendu = dateOccurrence({ jour: +d.slice(8) }, decalerMois(d.slice(0, 7), -1));
        const ecart = (x) => Math.abs(x.montant_cents - o.montant_cents);
        const suivant = libres
          .filter((x) => jours(jourDe(x), attendu) <= TOLERANCE_JOURS && montantProche(o.montant_cents, x.montant_cents, tol))
          .sort((a, b) => ecart(a) - ecart(b) || ressemblance(b.libelle_banque, o.libelle_banque) - ressemblance(a.libelle_banque, o.libelle_banque)
            || jours(jourDe(a), attendu) - jours(jourDe(b), attendu))[0];
        if (!suivant) break;
        libres.splice(libres.indexOf(suivant), 1);
        serie.push(suivant);
      }
      if (serie.length < 2) continue;

      const o = serie[0], montants = serie.map((x) => x.montant_cents);
      const variable = montants.some((m) => m !== montants[0]);
      const montant_cents = variable ? Math.round(montants.reduce((s, m) => s + m, 0) / montants.length) : montants[0];
      const texte = `${o.libelle} ${o.libelle_banque || ""}`;
      const js = serie.map((x) => +jourDe(x).slice(8));
      const jour = Math.max(...js) - Math.min(...js) > 15 ? js[0] : mediane(js);
      // Déjà une récurrence semblable ; un autre jour du mois en fait une différente
      if (recurrences.some((r) => nomProche(r.libelle, texte) && montantProche(r.montant_cents, montant_cents) && ecartJour(r.jour, jour) <= 3)) continue;
      propositions.push({
        ops: serie,
        rec: {
          compte_id: o.compte_id, libelle: o.libelle, montant_cents, variable,
          jour,
          frequence: "mensuelle", mois_debut: `${jourDe(o).slice(0, 7)}-01`, mois_fin: null,
          categorie_id: o.categorie_id, mode: o.mode, pro: o.pro, actif: true,
        },
      });
    }
  }
  return propositions.sort((a, b) => a.rec.jour - b.rec.jour);
}

export async function proposer(compteId, interneId) {
  const [ops, recs] = await Promise.all([
    opsPointees(compteId, `${decalerMois(today().slice(0, 7), -12)}-01`), listRecurrences(compteId)]);
  return reperer(ops.filter((o) => !interneId || o.categorie_id !== interneId), recs);
}

/**
 * Crée les récurrences retenues et leur rattache les opérations d'où elles viennent. Un
 * libellé personnalisé est aussi donné à ces opérations.
 */
export async function creerPropositions(props) {
  const avecId = props.map((p) => ({ ops: p.ops, rec: { ...p.rec, id: crypto.randomUUID() } }));
  await creerRecurrences(avecId.map((p) => p.rec));
  for (const p of avecId) {
    await lierOperations(p.ops.map((o) => o.id), p.rec.id, p.rec.libelle !== p.ops[0].libelle ? { libelle: p.rec.libelle } : {});
  }
}
