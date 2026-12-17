// Compta-Budget — lecture des exports CSV de la SG : carte à débit différé, ou compte
//
// Comme pour l'OFX, le fichier est lu sur l'appareil et n'est jamais envoyé. Séparateur « ; ».
//
// Carte : première ligne ="Carte nnnn" (4 derniers chiffres), puis
// date_comptabilisation ; libellé_complet_operation ; montant_operation ; devise.
// Les libellés sont ceux du MEMO de l'OFX (« CARTE Xnnnn jj/mm MARCHAND … »).
// La date du fichier est celle de la comptabilisation ; la date d'achat est dans le libellé.
//
// Compte : quelques lignes d'en-tête (IBAN, « Solde au » et « Solde »), puis
// Date ; Nature de l'opération ; Débit ; Crédit ; Devise ; Date de valeur ; Libellé interbancaire.
// Les lignes sans date prolongent le libellé de l'opération précédente (DE:, MOTIF:, REF:).

const isoDate = (s) => (s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) || []).slice(1).reverse().join("-");

function montantCents(s) {
  const n = s.replace(/[\s ]/g, "").replace(",", ".");
  return /^[-+]?\d+(\.\d+)?$/.test(n) ? Math.round(parseFloat(n) * 100) : NaN;
}

const lireRangs = (txt) => txt.replace(/^\ufeff/, "").split(/\r?\n/)
  .map((l) => l.split(";").map((c) => c.trim().replace(/^"(.*)"$/, "$1").trim()));

/** Lit un export CSV, au même format de sortie que parseOFX(). Le type est reconnu aux en-têtes. */
export function parseCSV(txt) {
  const estCompte = lireRangs(txt).some((r) => /^date$/i.test(r[0]) && r.some((c) => /^d.{1,2}bit$/i.test(c)) && r.some((c) => /^cr.{1,2}dit$/i.test(c)));
  return estCompte ? parseCompteCSV(txt) : parseCarteCSV(txt);
}

/** Export CSV d'un compte. Le numéro de compte, tiré de l'IBAN, reste local. */
export function parseCompteCSV(txt) {
  const rangs = lireRangs(txt);
  const iEntete = rangs.findIndex((r) => /^date$/i.test(r[0]) && r.length > 3);
  const col = (rx) => rangs[iEntete].findIndex((c) => rx.test(c));
  const [cNature, cDebit, cCredit] = [/^(nature|libell)/i, /^d.{1,2}bit$/i, /^cr.{1,2}dit$/i].map(col);
  const lignes = [];
  let op = null;
  for (const r of rangs.slice(iEntete + 1)) {
    const texte = r[cNature] || "";
    if (!r[0]) { if (op && texte) op.memo += ` ${texte}`; continue; }
    const debit = montantCents(r[cDebit] || "0"), credit = montantCents(r[cCredit] || "0");
    const date = isoDate(r[0]), montant_cents = debit ? -Math.abs(debit) : credit;
    op = date && Number.isFinite(debit) && montant_cents ? { date, montant_cents, memo: texte, name: texte } : null;
    if (op) lignes.push(op);
  }
  const entete = rangs.slice(0, iEntete);
  const valeur = (rx) => entete.find((r) => rx.test(r[0]))?.[1] || "";
  const iban = (entete.flat().find((c) => /^FR\d\d(\s?[A-Z0-9]){23}$/i.test(c)) || "").replace(/\s/g, "");
  const solde = montantCents(valeur(/^solde$/i)), soldeDate = isoDate(valeur(/^(solde au|date)$/i));
  const dates = lignes.map((l) => l.date).sort();
  return {
    compteCSV: true, numeroCompte: iban.slice(14, 25).replace(/\D/g, ""), lignes,
    solde_cents: Number.isFinite(solde) && soldeDate ? solde : null, soldeDate: soldeDate || null, debut: dates[0], fin: dates.at(-1),
  };
}

/** Export CSV d'une carte à débit différé. */
export function parseCarteCSV(txt) {
  const rangs = lireRangs(txt);
  const iEntete = rangs.findIndex((r) => r.some((c) => /^date/i.test(c)) && r.some((c) => /^montant/i.test(c)));
  if (iEntete < 0) throw new Error("ce CSV n'est ni l'export d'une carte, ni celui d'un compte de la SG.");
  const colonne = (rx) => rangs[iEntete].findIndex((c) => rx.test(c));
  const [cDate, cLibelle, cMontant] = [/^date/i, /^libell/i, /^montant/i].map(colonne);
  const lignes = rangs.slice(iEntete + 1).map((r) => ({
    date: isoDate(r[cDate] || ""), montant_cents: montantCents(r[cMontant] || ""), memo: r[cLibelle] || "", name: "",
  })).filter((l) => l.date && Number.isFinite(l.montant_cents) && l.memo);
  if (lignes.some((l) => !/^CARTE X\d{4} /.test(l.memo))) {
    throw new Error("ce CSV n'est pas l'export d'une carte.");
  }
  const dates = lignes.map((l) => l.date).sort();
  return { carte: true, numeroCompte: "", lignes, solde_cents: null, soldeDate: null, debut: dates[0], fin: dates.at(-1) };
}
