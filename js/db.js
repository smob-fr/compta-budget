// Compta-Budget — accès aux données (Supabase)

import { supa, ok, session } from "./supa.js";
import { today, finDeMois } from "./util.js";

export const TYPES = {
  commun: { label: "Commun", couleur: "var(--acc-commun)" },
  perso: { label: "Perso", couleur: "var(--acc-perso)" },
  pro: { label: "Pro", couleur: "var(--acc-pro)" },
};

/**
 * Mode « Retenu » : argent mis de côté pour une dépense à venir. Toujours une dépense
 * prévue : elle baisse le prévisionnel, pas le solde actuel. Les retenues se cumulent d'un
 * mois à l'autre (par le report) jusqu'à ce qu'on les supprime ou les solde.
 */
export const RETENU = "Retenu";

const PAGE = 1000;

/**
 * Toutes les lignes d'une requête : Supabase en renvoie au plus 1 000 par appel, on lit donc
 * par pages. `requete` refait la requête à chaque page ; `cle` la départage pour un ordre stable.
 */
export async function tous(requete, cle = "id") {
  const lignes = [];
  for (let i = 0; ; i += PAGE) {
    const page = ok(await requete().order(cle).range(i, i + PAGE - 1));
    lignes.push(...page);
    if (page.length < PAGE) return lignes;
  }
}

/* ---------- Droits : « lecture » ou « ecriture » par compte ----------
   La base les fait respecter ; l'appli s'en sert pour masquer ce qu'on ne peut pas faire et
   pour ne rien écrire automatiquement (prévus, recalage) sur un compte en lecture seule. */

let droits = null; // Map compte_id → rôle ; null tant que non chargé (tout est alors permis)

export async function chargerDroits() {
  const s = await session();
  const lignes = ok(await supa.from("compte_membres").select("compte_id, role").eq("user_id", s?.user?.id));
  droits = new Map(lignes.map((l) => [l.compte_id, l.role || "ecriture"]));
  return droits;
}

/** Vrai si l'utilisateur peut modifier ce compte. */
export const ecriture = (compteId) => !droits || droits.get(compteId) === "ecriture";

/** Vrai si l'utilisateur peut modifier au moins un compte (catégories, règles, taux). */
export const ecritQuelquePart = () => !droits || [...droits.values()].includes("ecriture");

/* ---------- Comptes ---------- */

export async function listComptes() {
  return ok(await supa.from("comptes").select("*").order("ordre").order("created_at"));
}

/** Comptes que l'utilisateur peut modifier. */
export async function listComptesModifiables() {
  return (await listComptes()).filter((c) => ecriture(c.id));
}

export async function getCompte(id) {
  return ok(await supa.from("comptes").select("*").eq("id", id).single());
}

const CHAMPS_COMPTE = ["nom", "type", "banque", "numero_fin", "debit_differe", "solde_depart_cents", "date_depart", "motifs_virement", "ordre", "seuil_rouge_cents", "seuil_vert_cents"];

export async function saveCompte(c) {
  const row = Object.fromEntries(CHAMPS_COMPTE.filter((k) => k in c).map((k) => [k, c[k]]));
  if (c.id) return ok(await supa.from("comptes").update(row).eq("id", c.id).select().single());
  return ok(await supa.from("comptes").insert(row).select().single());
}

/** Nombre d'opérations d'un compte (sans les lire). */
export async function nbOperations(compteId) {
  const { count, error } = await supa.from("operations").select("id", { count: "exact", head: true }).eq("compte_id", compteId);
  if (error) throw error;
  return count || 0;
}

export async function deleteCompte(id) {
  ok(await supa.from("comptes").delete().eq("id", id));
}

export async function membresCompte(id) {
  return ok(await supa.rpc("membres_compte", { c: id }));
}

export async function ajouterMembre(id, email, role = "ecriture") {
  ok(await supa.rpc("ajouter_membre", { c: id, email_membre: email, role_membre: role }));
}

export async function changerRoleMembre(id, membre, role) {
  ok(await supa.rpc("changer_role_membre", { c: id, membre, role_membre: role }));
}

export async function retirerMembre(id, membre) {
  ok(await supa.rpc("retirer_membre", { c: id, membre }));
}

/* ---------- Catégories ---------- */

let categoriesCache = null;

export async function listCategories() {
  if (!categoriesCache) {
    categoriesCache = ok(await supa.from("categories").select("*").eq("archivee", false).order("ordre"));
  }
  return categoriesCache;
}

export async function categoriesParId() {
  return Object.fromEntries((await listCategories()).map((c) => [c.id, c]));
}

/* ---------- Opérations ---------- */

const CHAMPS_OP = ["compte_id", "date", "date_achat", "libelle", "montant_cents", "mode", "categorie_id", "statut", "pro", "note", "virement_id"];

/**
 * Deux dates par opération : `date` est celle de la banque (solde actuel, rapprochement,
 * anti-doublon) ; le jour de gestion est celui de l'achat pour une carte, débitée plus tard.
 * Le jour de gestion sert à l'affichage, aux totaux du mois et au report.
 */
export const jourDe = (o) => o.date_achat || o.date;

/** Opérations dont le jour de gestion est dans la période, dans l'ordre. */
export async function listParJour(compteId, debut, fin) {
  const q = (k) => supa.from("operations").select("*").eq("compte_id", compteId).gte(k, debut).lte(k, fin);
  const [a, b] = await Promise.all([tous(() => q("date")), tous(() => q("date_achat"))]);
  const ops = [...new Map([...a, ...b].map((o) => [o.id, o])).values()];
  return ops.filter((o) => !estIgnoree(o) && jourDe(o) >= debut && jourDe(o) <= fin)
    .sort((x, y) => jourDe(x).localeCompare(jourDe(y)) || String(x.created_at).localeCompare(String(y.created_at)));
}

/** Opérations de plusieurs comptes dont le jour de gestion est dans la période. */
export async function opsPeriode(compteIds, debut, fin) {
  return (await Promise.all(compteIds.map((id) => listParJour(id, debut, fin)))).flat();
}

/** Opérations étiquetées Pro, tous comptes visibles, dont le jour de gestion est dans la période. */
export async function opsPro(debut, fin) {
  const q = (k) => supa.from("operations").select("*").eq("pro", true).gte(k, debut).lte(k, fin);
  const [a, b] = await Promise.all([tous(() => q("date")), tous(() => q("date_achat"))]);
  return [...new Map([...a, ...b].map((o) => [o.id, o])).values()].filter((o) => !estIgnoree(o) && jourDe(o) >= debut && jourDe(o) <= fin);
}

/** Opérations par date bancaire. */
export async function listOperations(compteId, debut, fin) {
  return (await tous(() => supa.from("operations").select("*")
    .eq("compte_id", compteId).gte("date", debut).lte("date", fin)
    .order("date").order("created_at"))).filter((o) => !estIgnoree(o));
}

export async function saveOperation(o) {
  const row = Object.fromEntries(CHAMPS_OP.filter((k) => k in o).map((k) => [k, o[k]]));
  if (o.id) return ok(await supa.from("operations").update(row).eq("id", o.id).select().single());
  return ok(await supa.from("operations").insert(row).select().single());
}

/**
 * Occurrence de récurrence supprimée par l'utilisateur : la ligne reste en base comme prévu
 * à 0 € (impossible à saisir à la main) pour ne pas être générée à nouveau.
 */
export const estIgnoree = (o) => Boolean(o.recurrence_id) && o.statut === "prevu" && o.montant_cents === 0;

/**
 * Supprime une opération (et l'autre jambe s'il s'agit d'un virement interne). Une occurrence
 * de récurrence qui pourrait être générée à nouveau (mois en cours ou à venir, ou retenue de
 * n'importe quel mois) est marquée ignorée : elle ne reviendra pas.
 */
export async function deleteOperation(o) {
  if (o.recurrence_id && !o.virement_id && (o.mode === RETENU || o.date >= today().slice(0, 8) + "01")) {
    return majOperation(o.id, { statut: "prevu", montant_cents: 0, cle_import: null, libelle_banque: null, date_achat: null });
  }
  if (o.virement_id) ok(await supa.from("operations").delete().eq("virement_id", o.virement_id));
  else ok(await supa.from("operations").delete().eq("id", o.id));
}

/**
 * Virement interne : une sortie sur le compte source, une entrée sur le compte cible,
 * liées par le même virement_id. Chaque jambe garde son propre statut (chaque banque
 * la pointe de son côté).
 */
export async function saveVirement({ source, cible, montant_cents, date, statut, note, categorie_id }) {
  const virement_id = crypto.randomUUID();
  const [cs, cc] = await Promise.all([getCompte(source), getCompte(cible)]);
  const base = { date, statut, note, categorie_id, mode: "Virement", virement_id };
  ok(await supa.from("operations").insert([
    { ...base, compte_id: source, montant_cents: -Math.abs(montant_cents), libelle: `Virement → ${cc.nom}` },
    { ...base, compte_id: cible, montant_cents: Math.abs(montant_cents), libelle: `Virement ← ${cs.nom}` },
  ]));
}

/** Modifier une jambe de virement : la date et le montant suivent sur l'autre jambe. */
export async function majVirement(o) {
  await saveOperation(o);
  ok(await supa.from("operations")
    .update({ date: o.date, montant_cents: -o.montant_cents })
    .eq("virement_id", o.virement_id).neq("id", o.id));
}

/* ---------- Import et rapprochement ---------- */

export async function listRegles() {
  return ok(await supa.from("regles").select("*"));
}

export async function ajouterRegle(motif, categorie_id, pro) {
  ok(await supa.from("regles").insert({ motif, categorie_id, pro, priorite: 10 }));
}

export async function insererOperations(rows) {
  // defaultToNull: false : une colonne absente d'une ligne du lot prend sa valeur par défaut, pas null.
  if (rows.length) ok(await supa.from("operations").insert(rows, { defaultToNull: false }));
}

export async function majOperation(id, champs) {
  ok(await supa.from("operations").update(champs).eq("id", id));
}

export async function enregistrerImport(row) {
  ok(await supa.from("imports").insert(row));
}

export async function enregistrerRapprochement(row) {
  ok(await supa.from("rapprochements").insert(row));
}

export async function dernierRapprochement(compteId) {
  const r = ok(await supa.from("rapprochements").select("*").eq("compte_id", compteId)
    .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(1));
  return r[0] || null;
}

/* Carte à débit différé : un achat importé du CSV est un « prévu » avec une clé d'import, daté
   du jour de l'achat. Il est engagé (déduit du prévisionnel) mais pas encore sorti du compte. */

/**
 * Couleur du solde prévisionnel selon les seuils du compte : « rouge » sous le seuil rouge,
 * « vert » à partir du seuil vert, « orange » entre les deux ; null si aucun seuil ne s'applique.
 */
export function niveauSeuil(compte, cents) {
  const r = compte?.seuil_rouge_cents, v = compte?.seuil_vert_cents;
  const aR = r != null, aV = v != null;
  if (!aR && !aV) return null;
  if (aR && cents < r) return "rouge";
  if (aV && cents >= v) return "vert";
  return aR && aV ? "orange" : null;
}

/**
 * Ligne saisie à la main et jamais confirmée par la banque : sans clé d'import, pas pointée,
 * hors « Retenu » et hors prévus générés par une récurrence. À retirer si le relevé ne la rapproche pas.
 */
export const saisieMain = (o) => !o.cle_import && o.statut !== "pointe" && o.mode !== RETENU
  && !(o.recurrence_id && o.statut === "prevu");

/** Achat de carte importé du CSV, pas encore vu sur le relevé du compte. */
export const enAttente = (o) => Boolean(o.cle_import) && o.statut === "prevu";

/** Total des achats de carte pas encore débités, jusqu'à une date (montant positif). */
export async function carteEnAttente(compte, fin) {
  if (!compte.debit_differe) return 0;
  const ops = await tous(() => supa.from("operations").select("montant_cents, cle_import, date, date_achat").eq("compte_id", compte.id)
    .eq("statut", "prevu").gt("date", compte.date_depart));
  return ops.filter((o) => o.cle_import && jourDe(o) <= fin).reduce((s, o) => s - o.montant_cents, 0);
}

/** Champ `date` d'un achat en attente : celle de l'achat, ou le lendemain du départ du compte s'il est antérieur. */
export function dateEngagee(achat, compte) {
  if (achat > compte.date_depart) return achat;
  const d = new Date(compte.date_depart);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

let achatsRecales = false;

/** La v0.5.0 datait ces achats du débit estimé : les remet au jour de l'achat (une fois par chargement). */
export async function recalerAchats(comptes) {
  const differes = new Map(comptes.filter((c) => c.debit_differe && ecriture(c.id)).map((c) => [c.id, c]));
  const ids = [...differes.keys()];
  if (achatsRecales || !ids.length) return;
  const ops = await tous(() => supa.from("operations").select("id, compte_id, date, date_achat, cle_import, statut").in("compte_id", ids).eq("statut", "prevu"));
  for (const o of ops) {
    if (!enAttente(o) || !o.date_achat) continue;
    const date = dateEngagee(o.date_achat, differes.get(o.compte_id));
    if (o.date !== date) await majOperation(o.id, { date });
  }
  achatsRecales = true;
}

/** Solde de l'outil au soir d'une date (opérations prévues exclues). */
export async function soldeAu(compte, date) {
  if (date <= compte.date_depart) return compte.solde_depart_cents;
  const ops = await tous(() => supa.from("operations").select("montant_cents")
    .eq("compte_id", compte.id).neq("statut", "prevu").gt("date", compte.date_depart).lte("date", date));
  return compte.solde_depart_cents + ops.reduce((s, o) => s + o.montant_cents, 0);
}

/** Virements dont le libellé commence par « Vir », comme sur le relevé. */
export async function virementsBruts(compteIds) {
  return (await tous(() => supa.from("operations").select("*").in("compte_id", compteIds).ilike("libelle", "vir %")
    .order("date", { ascending: false }))).filter((o) => !o.virement_id);
}

/* ---------- URSSAF (calcul dans urssaf.js) ---------- */

export async function opsDeCategories(compteId, catIds) {
  if (!catIds.length) return [];
  return await tous(() => supa.from("operations").select("*").eq("compte_id", compteId).in("categorie_id", catIds).order("date"));
}

export async function listTaux() {
  return ok(await supa.from("urssaf_taux").select("*").order("date_effet"));
}

export async function enregistrerTaux(date_effet, taux) {
  ok(await supa.from("urssaf_taux").upsert({ date_effet, taux }, { onConflict: "date_effet" }));
}

export async function supprimerTaux(date_effet) {
  ok(await supa.from("urssaf_taux").delete().eq("date_effet", date_effet));
}

/* ---------- Récurrences ---------- */

/** Récurrences d'un compte, ou de plusieurs (tableau d'identifiants). */
export async function listRecurrences(compteIds) {
  return ok(await supa.from("recurrences").select("*").in("compte_id", [compteIds].flat()).order("jour").order("libelle"));
}

export async function getRecurrence(id) {
  return ok(await supa.from("recurrences").select("*").eq("id", id).single());
}

const CHAMPS_REC = ["compte_id", "libelle", "montant_cents", "variable", "jour", "frequence", "mois_debut", "mois_fin", "categorie_id", "mode", "pro", "actif"];

export async function saveRecurrence(r) {
  const row = Object.fromEntries(CHAMPS_REC.filter((k) => k in r).map((k) => [k, r[k]]));
  if (r.id) return ok(await supa.from("recurrences").update(row).eq("id", r.id).select().single());
  return ok(await supa.from("recurrences").insert(row).select().single());
}

export async function creerRecurrences(rows) {
  if (rows.length) ok(await supa.from("recurrences").insert(rows, { defaultToNull: false }));
}

/** Opérations issues de ces récurrences, occurrences ignorées comprises. */
export async function opsDeRecurrences(recIds, debut, fin) {
  return await tous(() => supa.from("operations").select("id, recurrence_id, date, date_achat")
    .in("recurrence_id", recIds).gte("date", debut).lte("date", fin));
}

/** Opérations (hors virements internes) qui ne viennent d'aucune récurrence. */
export async function opsSansRecurrence(compteIds, debut, fin) {
  return await tous(() => supa.from("operations").select("*").in("compte_id", compteIds)
    .is("recurrence_id", null).is("virement_id", null).gte("date", debut).lte("date", fin).order("date"));
}

export async function opsPointees(compteId, debut) {
  return await tous(() => supa.from("operations").select("*").eq("compte_id", compteId).eq("statut", "pointe")
    .is("recurrence_id", null).is("virement_id", null).gte("date", debut).order("date", { ascending: false }));
}

/** Crée des prévus ; une occurrence déjà présente (même identifiant) est laissée telle quelle. */
export async function creerPrevus(rows) {
  if (rows.length) ok(await supa.from("operations").upsert(rows, { onConflict: "id", ignoreDuplicates: true, defaultToNull: false }));
}

export async function prevusAVenir(recId, jour) {
  return await tous(() => supa.from("operations").select("*").eq("recurrence_id", recId).eq("statut", "prevu").gte("date", jour));
}

/** Rattache des opérations à une récurrence, avec d'autres champs éventuels (ex. libelle). */
export async function lierOperations(ids, recurrence_id, champs = {}) {
  if (ids.length) ok(await supa.from("operations").update({ ...champs, recurrence_id }).in("id", ids));
}

/** Libellé bancaire de la dernière opération pointée de chaque récurrence : { id: texte }. */
export async function libellesBanque(recIds) {
  if (!recIds.length) return {};
  const ops = await tous(() => supa.from("operations").select("recurrence_id, libelle_banque").in("recurrence_id", recIds)
    .eq("statut", "pointe").order("date"));
  return Object.fromEntries(ops.filter((o) => o.libelle_banque).map((o) => [o.recurrence_id, o.libelle_banque]));
}

/** Donne un libellé aux opérations passées ou pointées d'une récurrence. */
export async function renommerPassees(recId, libelle) {
  ok(await supa.from("operations").update({ libelle }).eq("recurrence_id", recId).neq("statut", "prevu"));
}

export async function supprimerOperations(ids) {
  if (ids.length) ok(await supa.from("operations").delete().in("id", ids));
}

/**
 * Argent retenu jusqu'à une date, mois précédents compris, regroupé par libellé :
 * { total, postes: [{ libelle, total, ops }] }, montants positifs.
 */
export async function retenues(compte, fin) {
  const ops = await tous(() => supa.from("operations").select("id, libelle, montant_cents, recurrence_id").eq("compte_id", compte.id)
    .eq("mode", RETENU).eq("statut", "prevu").neq("montant_cents", 0).gt("date", compte.date_depart).lte("date", fin).order("date"));
  const postes = new Map();
  for (const o of ops) {
    const k = o.libelle.trim().toLowerCase();
    const p = postes.get(k) || postes.set(k, { libelle: o.libelle.trim(), total: 0, ops: [] }).get(k);
    p.total -= o.montant_cents;
    p.ops.push(o);
  }
  const liste = [...postes.values()].sort((a, b) => b.total - a.total);
  return { total: liste.reduce((s, p) => s + p.total, 0), postes: liste };
}

/** Libère l'argent retenu d'un poste. Les mois suivants d'une retenue récurrente continuent. */
export async function solderRetenue(poste) {
  const rec = poste.ops.filter((o) => o.recurrence_id).map((o) => o.id);
  if (rec.length) ok(await supa.from("operations").update({ montant_cents: 0 }).in("id", rec)); // ignorées, voir estIgnoree
  await supprimerOperations(poste.ops.filter((o) => !o.recurrence_id).map((o) => o.id));
}

/* ---------- Sauvegarde ---------- */

const TABLES = { categories: "id", regles: "id", recurrences: "id", operations: "id", imports: "id", rapprochements: "id", urssaf_taux: "date_effet" };

/** Toutes les données visibles par l'utilisateur connecté, pour la sauvegarde. */
export async function toutesLesDonnees() {
  const comptes = await tous(() => supa.from("comptes").select("*"));
  const donnees = { comptes, membres: {} };
  for (const [t, cle] of Object.entries(TABLES)) donnees[t] = await tous(() => supa.from(t).select("*"), cle);
  for (const c of comptes) donnees.membres[c.id] = await membresCompte(c.id);
  return donnees;
}

/* ---------- Soldes ----------
   Seules les opérations postérieures à la date de départ comptent : le solde de
   départ est celui affiché par la banque au soir de cette date. */

/**
 * Solde à l'ouverture d'un mois (report du mois précédent), achats de carte faits avant ce
 * mois compris, même débités après. Un achat antérieur au départ mais débité ensuite compte
 * aussi : le solde de départ ne l'inclut pas.
 */
export async function report(compte, debutMois) {
  const q = () => supa.from("operations").select("montant_cents, date, date_achat").eq("compte_id", compte.id).gt("date", compte.date_depart);
  const [avant, debitesApres] = await Promise.all([
    tous(() => q().lt("date", debutMois)), tous(() => q().gte("date", debutMois).lt("date_achat", debutMois))]);
  return [...avant, ...debitesApres].filter((o) => jourDe(o) < debutMois)
    .reduce((s, o) => s + o.montant_cents, compte.solde_depart_cents);
}

/**
 * Chiffres d'un mois à partir de ses opérations et du report. Le report compte aussi les prévus
 * restants et les retenues des mois précédents ; les dépenses à venir, elles, excluent les
 * retenues et les achats de carte en attente de débit, affichés à part.
 */
export function chiffresMois(compte, ops, reportCents) {
  let prevision = reportCents, aVenir = 0, nbPrevus = 0, passe = 0;
  for (const o of ops) {
    if (o.date <= compte.date_depart) continue;
    prevision += o.montant_cents;
    if (o.mode === RETENU || o.montant_cents >= 0) continue;
    if (o.statut === "prevu" && !enAttente(o)) { aVenir -= o.montant_cents; nbPrevus++; }
    else passe -= o.montant_cents; // déjà sorti du compte, ou achat de carte engagé
  }
  return { report: reportCents, prevision, aVenir, nbPrevus, passe };
}

/** Solde actuel et prévisionnel de fin du mois en cours. */
export async function soldes(compte, jour = today()) {
  const debut = jour.slice(0, 8) + "01", fin = finDeMois(jour);
  const [r, ops, actuel, retenu, carte] = await Promise.all([report(compte, debut), listParJour(compte.id, debut, fin),
    soldeAu(compte, jour), retenues(compte, fin), carteEnAttente(compte, fin)]);
  return { ...chiffresMois(compte, ops, r), actuel, retenu, carte, fin, ops };
}
