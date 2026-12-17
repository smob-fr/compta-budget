// Compta-Budget — classement des lignes d'un relevé et enregistrement de l'import
//
// Chaque ligne est : déjà importée (ignorée), associée à une opération existante
// (prévue, saisie à la main…), à vérifier (doute), nouvelle, ou antérieure au départ.
//
// Carte à débit différé : les achats de l'export CSV entrent en « prévu » à la date d'achat.
// Ils baissent le prévisionnel du mois de l'achat sans toucher au solde ni au rapprochement ;
// le relevé OFX suivant les retrouve (même montant, même date d'achat) et les pointe, à la
// date du débit. Ils restent affichés et comptés au jour de l'achat (jourDe, db.js).

import { listOperations, listRecurrences, insererOperations, majOperation, enregistrerImport,
  enregistrerRapprochement, soldeAu, ajouterRegle, libellesBanque, enAttente, dateEngagee, jourDe, RETENU } from "./db.js";
import { lireVirement, generique } from "./ofx.js";
import { trimestreDe } from "./urssaf.js";
import { genererPrevus, nomProche, montantProche, ressemblance } from "./recurrences.js";

const JOUR = 864e5;
const ecartJours = (a, b) => Math.round(Math.abs(new Date(a) - new Date(b)) / JOUR);
const decaler = (iso, n) => new Date(new Date(iso).getTime() + n * JOUR).toISOString().slice(0, 10);

/**
 * Date les lignes d'un export de carte du jour de l'achat (l'export donne la date de
 * comptabilisation). Un achat antérieur au départ du compte n'est pas dans le solde de départ
 * si son débit, au début du mois suivant, est postérieur : il compte alors dès le lendemain.
 */
export const daterAchats = (lignes, compte) => lignes.map((l) => {
  const achat = l.date_achat || l.date;
  const [a, m] = l.date.split("-").map(Number);
  const debit = new Date(Date.UTC(a, m, 5)).toISOString().slice(0, 10);
  return { ...l, carte: true, date: debit <= compte.date_depart ? achat : dateEngagee(achat, compte), date_achat: achat };
});

const DEBIT_CARTE = /(DEBIT|FACTURE|RELEVE|TOTAL).*\b(CARTES?|CB)\b|\b(CARTES?|CB)\b.*(DIFFERE|MENSUEL)/i;

/**
 * Débits de carte déjà importés en une seule ligne. Si la ligne vaut le total des plus anciens
 * achats du fichier, ils sont déjà comptés ; si elle y ressemble sans tomber juste, l'écran
 * d'import le signale (`aVerifier`).
 */
function debitsGlobaux(lignes, existants, connus, compte) {
  const inclus = new Set();
  let aVerifier = null;
  const restants = () => lignes.filter((l) => l.carte && l.date > compte.date_depart && !connus.has(l) && !inclus.has(l))
    .sort((a, b) => a.date_achat.localeCompare(b.date_achat));
  for (const o of existants.filter((x) => x.statut === "pointe" && x.cle_import && !x.date_achat && x.montant_cents < 0)) {
    const avant = restants().filter((l) => l.date_achat < o.date);
    const libelle = `${o.libelle} ${o.libelle_banque || ""}`;
    let total = 0;
    const n = avant.findIndex((l) => (total += l.montant_cents) === o.montant_cents) + 1;
    if (n > 1 || (n === 1 && DEBIT_CARTE.test(libelle))) avant.slice(0, n).forEach((l) => inclus.add(l));
    else if (avant.length && DEBIT_CARTE.test(libelle)) aVerifier = o;
  }
  return { inclus, aVerifier };
}

/** Opération déjà connue pour chaque achat de carte : même clé, sinon même montant et même date d'achat. */
function achatsConnus(lignes, existants) {
  const connus = new Map(), libres = existants.filter((o) => o.cle_import);
  const prendre = (l, test) => {
    const i = connus.has(l) ? -1 : libres.findIndex(test);
    if (i >= 0) connus.set(l, libres.splice(i, 1)[0]);
  };
  for (const l of lignes) if (l.carte) prendre(l, (o) => o.cle_import === l.cle_import);
  for (const l of lignes) if (l.carte) prendre(l, (o) => o.montant_cents === l.montant_cents && o.date_achat === l.date_achat);
  return connus;
}

/**
 * Opérations déjà importées d'un autre format (OFX ou CSV du même compte), dont la clé diffère :
 * même date et même montant, le libellé le plus proche d'abord. Une opération dont la clé est
 * dans ce fichier a déjà sa ligne, et n'en couvre pas une autre.
 */
function dejaImportees(lignes, existants) {
  const trouvees = new Map(), cles = new Set(existants.map((o) => o.cle_import)), duFichier = new Set(lignes.map((l) => l.cle_import));
  const libres = existants.filter((o) => o.cle_import && o.statut === "pointe" && !duFichier.has(o.cle_import));
  const paires = lignes.filter((l) => !l.carte && !cles.has(l.cle_import)).flatMap((l) => libres
    .filter((o) => o.date === l.date && o.montant_cents === l.montant_cents)
    .map((o) => ({ l, o, sim: ressemblance(o.libelle_banque, l.libelle_banque) }))).sort((a, b) => b.sim - a.sim);
  const prises = new Set();
  for (const { l, o } of paires) if (!trouvees.has(l) && !prises.has(o)) { trouvees.set(l, o); prises.add(o); }
  return trouvees;
}

/** Opération déjà importée sans le nom de l'autre partie, alors que ce fichier le donne : { o, libelle }. */
function nomRetrouve(l, o) {
  if (!o || o.virement_id || !lireVirement(l.libelle_banque)) return null;
  const brut = generique(o.libelle);
  return brut || !lireVirement(o.libelle_banque) ? { o, libelle: brut ? l.libelle : o.libelle } : null;
}

export async function classer(lignes, compte) {
  const debut = lignes.flatMap((l) => [l.date, l.date_achat || l.date]).sort()[0], fin = lignes.map((l) => l.date).sort().at(-1);
  if (fin) await genererPrevus([compte], fin.slice(0, 7)); // si le mois n'a pas encore été affiché
  const [existants, recs] = await Promise.all([
    listOperations(compte.id, decaler(debut, compte.debit_differe ? -75 : -45), decaler(fin, compte.debit_differe ? 75 : 45)),
    listRecurrences(compte.id),
  ]);
  const banque = await libellesBanque(recs.map((r) => r.id)); // libellé bancaire habituel de chaque récurrence
  const variables = new Set(recs.filter((r) => r.variable).map((r) => r.id));
  const cles = new Set(existants.map((o) => o.cle_import).filter(Boolean));
  const pris = new Set();
  const connus = achatsConnus(lignes, existants);
  const autreFormat = dejaImportees(lignes, existants);
  const { inclus, aVerifier } = debitsGlobaux(lignes, existants, connus, compte);

  const parCle = (l) => (l.carte ? null : nomRetrouve(l, existants.find((o) => o.cle_import === l.cle_import)));

  const rows = lignes.map((l) => {
    if (autreFormat.has(l)) return { l, kind: "dup", nommer: nomRetrouve(l, autreFormat.get(l)) };
    if (l.date <= compte.date_depart) {
      if (cles.has(l.cle_import)) return { l, kind: "dup", nommer: parCle(l) };
      // Pro : une recette du trimestre entamé avant le départ peut compléter la provision URSSAF
      const recette = compte.type === "pro" && l.montant_cents > 0 && !l.compteInterne && trimestreDe(l.date) === trimestreDe(compte.date_depart);
      const saisie = recette && existants.find((o) => !o.cle_import && !pris.has(o.id) && o.date <= compte.date_depart
        && o.montant_cents === l.montant_cents && ecartJours(o.date, l.date) <= 7);
      if (saisie) { pris.add(saisie.id); return { l, kind: "match", cand: { o: saisie } }; }
      return { l, kind: "avant", recette, prendre: false, libelle: l.libelle };
    }
    if (inclus.has(l)) return { l, kind: "dup" };
    const connu = connus.get(l);
    if (connu) {
      return { l, kind: "dup" };
    }
    if (cles.has(l.cle_import)) return { l, kind: "dup", nommer: parCle(l) };
    // Débit de la carte en une seule ligne : égal au total des plus anciens achats en attente
    if (!l.carte && !l.date_achat) {
      const attente = existants.filter((o) => enAttente(o) && !pris.has(o.id) && o.date <= l.date)
        .sort((a, b) => jourDe(a).localeCompare(jourDe(b)));
      let total = 0;
      const n = attente.findIndex((o) => (total += o.montant_cents) === l.montant_cents) + 1;
      if (n > 1) {
        const ops = attente.slice(0, n);
        ops.forEach((o) => pris.add(o.id));
        return { l, kind: "carte", ops };
      }
    }
    const cands = existants
      .filter((o) => (!o.cle_import || (!l.carte && enAttente(o) && o.date_achat === l.date_achat)) && o.mode !== RETENU && !pris.has(o.id) && Math.sign(o.montant_cents) === Math.sign(l.montant_cents))
      .map((o) => ({ o, sim: ressemblance(banque[o.recurrence_id], l.libelle_banque) }))
      .map(({ o, sim }) => ({
        o,
        sim,
        dd: ecartJours(jourDe(l), jourDe(o)),
        exact: o.montant_cents === l.montant_cents,
        achat: enAttente(o),
        nom: sim >= 0.6 || nomProche(o.libelle, `${l.libelle} ${l.memo}`),
      }));
    // Récurrent variable : ±20 % sur le montant, à condition que le libellé corresponde aussi
    const variable = (c) => c.o.statut === "prevu" && variables.has(c.o.recurrence_id) && montantProche(c.o.montant_cents, l.montant_cents);
    const bons = cands.filter((c) => (c.exact || (variable(c) && c.nom)) && c.dd <= 7)
      .sort((a, b) => (b.exact - a.exact) || (b.achat - a.achat) || (b.nom - a.nom) || (b.sim - a.sim) || (a.dd - b.dd));
    if (bons.length) {
      const [a, b] = bons;
      const jumelles = b && a.o.libelle === b.o.libelle && a.o.date === b.o.date && a.o.date_achat === b.o.date_achat;
      if (b && !jumelles && a.exact && b.exact && a.achat === b.achat && a.nom === b.nom && a.sim === b.sim && a.dd === b.dd) {
        return { l, kind: "doute", cands: [a, b], pourquoi: "Deux opérations possibles" };
      }
      pris.add(a.o.id);
      return { l, kind: "match", cand: a };
    }
    const loin = cands.filter((c) => c.exact && c.dd <= 45).sort((a, b) => a.dd - b.dd)[0];
    if (loin) return { l, kind: "doute", cands: [loin], pourquoi: `Même montant, ${loin.dd} jours d'écart` };
    const anonyme = cands.filter((c) => variable(c) && c.dd <= 7 && c.o.mode === l.mode && l.mode !== "CB").sort((a, b) => a.dd - b.dd)[0];
    if (anonyme) return { l, kind: "doute", cands: [anonyme], pourquoi: "Montant proche d'un récurrent variable" };
    return { l, kind: "new", libelle: l.libelle, categorie_id: l.categorie_id, pro: l.pro, regle: false };
  });
  return Object.assign(rows, { aVerifier });
}

/** Champs d'une opération à partir d'une ligne bancaire : pointée, ou prévue si elle vient de la carte. */
const champsBanque = (l) => ({
  statut: l.carte ? "prevu" : "pointe", montant_cents: l.montant_cents, date: l.date, date_achat: l.date_achat,
  libelle_banque: l.libelle_banque, cle_import: l.cle_import,
});

/**
 * Enregistre l'import : associe, crée les nouvelles opérations (et l'autre jambe des
 * virements internes, à pointer lors de l'import de l'autre compte), puis rapproche.
 */
export async function valider(rows, compte, releve, nomFichier) {
  const nouvelles = [];
  let n = 0;
  for (const r of rows) {
    if (r.nommer) {
      const { o, libelle } = r.nommer;
      await majOperation(o.id, { libelle: libelle.trim() || o.libelle, libelle_banque: r.l.libelle_banque, ...(o.mode === "Autre" ? { mode: "Virement" } : {}) });
      n++;
      continue;
    }
    if (r.kind === "carte") {
      for (const o of r.ops) await majOperation(o.id, { statut: "pointe", date: r.l.date });
      await majOperation(r.ops[0].id, { cle_import: r.l.cle_import }); // reconnaît la ligne si le relevé est réimporté
      n++;
      continue;
    }
    const choisi = r.kind === "match" ? r.cand : r.kind === "doute" && Number.isInteger(r.res) ? r.cands[r.res] : null;
    if (choisi) { await majOperation(choisi.o.id, champsBanque(r.l)); n++; continue; }
    const estNouvelle = r.kind === "new" || (r.kind === "avant" && r.prendre) || (r.kind === "doute" && r.res === "new");
    if (!estNouvelle) continue;
    const src = r.kind === "new" || r.kind === "avant" ? r : { libelle: r.l.libelle, categorie_id: r.l.categorie_id, pro: r.l.pro };
    const op = { compte_id: compte.id, libelle: src.libelle.trim() || r.l.libelle, mode: r.l.mode,
      categorie_id: src.categorie_id || null, pro: Boolean(src.pro), ...champsBanque(r.l) };
    if (r.l.compteInterne) {
      op.virement_id = crypto.randomUUID();
      nouvelles.push({
        compte_id: r.l.compteInterne.id, date: r.l.date, libelle: r.l.montant_cents < 0 ? `Virement ← ${compte.nom}` : `Virement → ${compte.nom}`,
        montant_cents: -r.l.montant_cents, mode: "Virement", categorie_id: op.categorie_id, statut: "passe", virement_id: op.virement_id, pro: false,
      });
    }
    nouvelles.push(op);
    if (r.kind === "new" && r.regle) {
      const motif = r.libelle.trim().split(/\s+/)[0].toUpperCase();
      if (motif.length >= 3 && r.categorie_id) await ajouterRegle(motif, r.categorie_id, r.pro).catch(() => {});
    }
    n++;
  }
  await insererOperations(nouvelles);
  await enregistrerImport({ compte_id: compte.id, fichier: nomFichier.replace(/\d{5,}/g, (n) => `•••${n.slice(-4)}`), date_debut: releve.debut, date_fin: releve.fin, nb_lignes: n });

  let rappro = null;
  if (releve.solde_cents != null && releve.soldeDate > compte.date_depart) {
    const outil = await soldeAu(compte, releve.soldeDate);
    rappro = { date: releve.soldeDate, outil, banque: releve.solde_cents, ecart: outil - releve.solde_cents };
    await enregistrerRapprochement({ compte_id: compte.id, date: rappro.date, solde_banque_cents: rappro.banque, ecart_cents: rappro.ecart });
  }
  return { n, rappro };
}

/** Opérations saisies mais pas encore vues par la banque, sur la période du relevé. */
export async function nonVues(compte, debut, date) {
  const ops = await listOperations(compte.id, debut > compte.date_depart ? debut : decaler(compte.date_depart, 1), date);
  return ops.filter((o) => !o.cle_import && o.statut !== "prevu");
}
