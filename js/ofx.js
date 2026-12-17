// Compta-Budget — lecture des relevés OFX de la Société Générale
//
// Tout se passe sur l'appareil : le fichier n'est jamais envoyé. Seules les opérations
// retenues partent vers la base, avec un libellé bancaire masqué (numéros de compte,
// IBAN, références) et une empreinte SHA-256 en guise de clé anti-doublon.
// Format constaté : OFX 1.02 (SGML), Windows-1252, balises feuilles non fermées ;
// le FITID SG change d'un export à l'autre et n'est donc pas utilisé.

const titre = (s) => s.toLowerCase().replace(/(^|[\s\-'(])\S/g, (c) => c.toUpperCase()).replace(/\s+/g, " ").trim();
const isoDate = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

/** Lit le texte d'un fichier OFX. Le numéro de compte reste local (reconnaissance du compte). */
export function parseOFX(txt) {
  const tag = (blk, t) => ((blk.match(new RegExp("<" + t + ">([^<\\r\\n]*)")) || [])[1] || "").trim();
  const lignes = [...txt.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/g)].map(([, b]) => ({
    date: isoDate(tag(b, "DTPOSTED")),
    montant_cents: Math.round(parseFloat(tag(b, "TRNAMT").replace(",", ".")) * 100),
    memo: tag(b, "MEMO") || tag(b, "NAME"),
    name: tag(b, "NAME"),
  })).filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.date) && Number.isFinite(l.montant_cents));
  const bal = txt.match(/<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]+)[\s\S]*?<DTASOF>(\d{8})/);
  const debut = tag(txt, "DTSTART"), fin = tag(txt, "DTEND");
  return {
    numeroCompte: tag(txt, "ACCTID").replace(/\D/g, ""),
    lignes,
    solde_cents: bal ? Math.round(parseFloat(bal[1].replace(",", ".")) * 100) : null,
    soldeDate: bal ? isoDate(bal[2]) : null,
    debut: debut ? isoDate(debut) : lignes.map((l) => l.date).sort()[0],
    fin: fin ? isoDate(fin) : lignes.map((l) => l.date).sort().at(-1),
  };
}

/** Retire du MEMO tout ce qui identifie un compte ; garde les 4 derniers chiffres. */
export function masquer(memo) {
  return memo
    .replace(/IBAN:?\s*([A-Z0-9X]{10,34})/gi, (_, n) => `IBAN •••${n.slice(-4)}`)
    .replace(/\bCPT\s*(\d{5,})/g, (_, n) => `CPT •••${n.slice(-4)}`)
    .replace(/\bSG \d{5}\b/g, "SG")                               // code guichet
    .replace(/\b(?=(?:[A-Z]*\d){5})[A-Z0-9]{6,}\b/gi, "")         // références, n° de transaction
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Empreinte anti-doublon : date + montant + MEMO complet (+ rang des doublons exacts). */
export async function empreinte(l, rang) {
  const data = new TextEncoder().encode(`${l.date}|${l.montant_cents}|${l.memo}#${rang}`);
  const h = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const FIN = "(?= (?:DATE|MOTIF|REF|ID|LIB) ?:| IBAN| CPT |$)";
const EMIS = new RegExp(`(?:^| )POUR ?: ?(.+?)(?: \\d\\d \\d\\d |${FIN})`, "i");
const RECU = new RegExp(`(?:^| )DE ?: ?(.+?)${FIN}`, "i");

/**
 * Virement lu dans un libellé bancaire, d'origine ou masqué : { emis, nom, motif }, ou null.
 * `nom` est le bénéficiaire d'un virement émis, l'émetteur d'un virement reçu. Le type
 * (« VIR RECU ») peut manquer : certains relevés le mettent dans NAME et pas dans MEMO.
 */
export function lireVirement(memo) {
  const m = (memo || "").replace(/\s+/g, " ").trim().replace(/^\d+ (?=VIR\b)/, "");
  const recu = /^VIR\b.*?\bEMIS\b/i.test(m) ? null : m.match(RECU);
  const emis = recu ? null : m.match(EMIS), r = recu || emis;
  if (!r || !r[1].trim()) return null;
  const motif = masquer((m.match(/(?:^| )MOTIF ?: ?(.+?)(?= (?:REF|DATE|ID|LIB) ?:|$)/i) || [])[1] || "");
  return { emis: Boolean(emis), nom: titre(r[1]), motif: /^VIR/i.test(motif) || !/[a-z]{2}/i.test(motif) ? "" : motif.slice(0, 30).trim() };
}

/** « Virement à X » ou « Émetteur — motif », ou null si le relevé ne le dit pas. */
export function libelleVirement(memo) {
  const v = lireVirement(memo);
  if (!v) return null;
  return v.emis ? `Virement à ${v.nom}` : v.nom + (v.motif ? ` — ${v.motif}` : "");
}

/** Libellé brut de la banque, sans nom (« Vir Recu 3580… », « Vir Inst Re 681… »). */
export const generique = (libelle) => /^(vir\s+(re[cç]u|inst|europeen|sepa|\w+\s+emis)\b|\d+\w?$)/i.test(libelle || "");

/** Émetteur et motif d'une recette, ou null si le relevé ne les donne pas. */
export function recette(o) {
  const v = o.montant_cents > 0 ? lireVirement(o.libelle_banque) : null;
  return v && !v.emis ? v : null;
}

/** Émetteur à rappeler sous une recette dont le libellé ne le nomme pas, ou null. */
export function emetteur(o) {
  const v = recette(o);
  return v && !o.libelle.toLowerCase().includes(v.nom.toLowerCase()) ? v.nom : null;
}

/** Libellé lisible, mode de paiement et date d'achat (carte à débit différé). */
export function decrire(l) {
  const m = l.memo.replace(/\s+/g, " ").trim().replace(/^\d+ (?=VIR\b)/, ""); // numéro d'ordre d'un virement émis
  let libelle = titre(l.name || m), mode = "Autre", date_achat = null, r;
  if ((r = m.match(/^CARTE X\d{4} (REMBT |TRANSF |RETRAIT DAB )?(\d\d)\/(\d\d) (.*)$/))) {
    const genre = (r[1] || "").trim();
    let y = +l.date.slice(0, 4);
    if (+r[3] > +l.date.slice(5, 7)) y--;
    date_achat = `${y}-${r[3]}-${r[2]}`;
    const reste = titre(r[4].replace(/ COMMERCE ELECTRONIQUE.*/, "").replace(/ \d+,\d\d (EUR|USD).*/, "")
      .replace(/\s\S*\d{8,}\S*.*$/, "").replace(/\*+\w*\*?/g, " "));
    mode = "CB";
    if (genre === "RETRAIT DAB") { libelle = "Retrait DAB"; mode = "Retrait"; }
    else if (genre === "REMBT") libelle = "Remboursement " + reste;
    else if (genre === "TRANSF") { libelle = "Transfert " + reste; mode = "Virement"; }
    else libelle = reste;
  } else if ((r = m.match(/PRELEVEMENT EUROPEEN \S+ (?:POUR CPTE )?DE: ?(.+?) ID:/))) {
    libelle = titre(r[1]); mode = "Prélèvement";
  } else if (/^VIR\b/.test(m) || /^(\d+ )?VIR\b/.test(l.name || "")) {
    libelle = libelleVirement(m) || libelle; mode = "Virement";
  } else if (/^(COTIS )?JAZZ/.test(m)) { libelle = "Jazz Pro"; mode = "Prélèvement"; }
  else if (/^(COTIS )?OPTION TRANQUILLITE/.test(m)) { libelle = "Option Tranquillité (Jazz Pro)"; mode = "Prélèvement"; }
  else if (/^FRAIS PAIEMENT HORS ZONE/.test(m)) { libelle = "Frais paiement hors zone euro"; mode = "Prélèvement"; }
  return { libelle, mode, date_achat };
}

/**
 * Prépare les lignes d'un relevé : libellé, catégorie suggérée, virement interne,
 * libellé masqué et empreinte. `autresComptes` sert à reconnaître les virements internes
 * (motifs saisis sur la fiche du compte, ou fin du numéro de compte dans le libellé).
 */
export async function preparer(releve, { regles, autresComptes, interneId }) {
  const vus = {};
  const reglesTriees = [...regles].sort((a, b) => (b.priorite - a.priorite) || (b.motif.length - a.motif.length));
  return Promise.all(releve.lignes.map(async (l) => {
    const k = `${l.date}|${l.montant_cents}|${l.memo}`;
    vus[k] = (vus[k] || 0) + 1;
    const d = decrire(l);
    const memoMaj = l.memo.toUpperCase();
    const vers = autresComptes.find((c) =>
      (c.motifs_virement || []).some((mo) => mo && memoMaj.includes(mo.toUpperCase())) ||
      (c.numero_fin && new RegExp(`(CPT|IBAN:?)\\s*[\\dX]*${c.numero_fin}\\b`).test(memoMaj)));
    const regle = reglesTriees.find((r) => memoMaj.includes(r.motif.toUpperCase()));
    return {
      ...l, ...d,
      libelle_banque: masquer(l.memo),
      // Préfixe propre à la carte : la même ligne viendra ensuite de l'OFX et devra être associée
      cle_import: await empreinte(l, (releve.carte ? "carte" : "") + vus[k]),
      compteInterne: releve.carte ? null : vers || null,
      categorie_id: vers ? interneId : regle?.categorie_id || null,
      pro: vers ? false : Boolean(regle?.pro),
      suggeree: Boolean(vers || regle),
    };
  }));
}
