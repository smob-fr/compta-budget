// URSSAF : une carte par trimestre, prévisionnel avant / après, taux de provision

import { el, fmtCents, fmtDate, today, finDeMois, errMsg, toast } from "../util.js";
import { screen, btn, box, erreur, field, input } from "../ui.js";
import { listComptes, soldes, enregistrerTaux, supprimerTaux, jourDe, listCategories, ecriture, ecritQuelquePart } from "../db.js";
import { navigate, currentQuery, render } from "../router.js";
import { ouvrirSaisie } from "../saisie.js";
import { genererPrevus } from "../recurrences.js";
import { etatUrssaf, previsionPro, nomTrimestre, moisDuTrimestre, finTrimestre, limiteDeclaration, tauxAu, pct } from "../urssaf.js";
import { recette, generique } from "../ofx.js";
import { aRenommer } from "./emetteurs.js";

const RECENTS = 6; // trimestres payés affichés
const ligne = (lib, val, cls = null) => el("div.row2.q__l", [el("span.lbl", lib), el("b.num", { class: cls }, val)]);

export async function urssafScreen() {
  const jour = today(), fin = finDeMois(jour);
  let pros, compte, u, s, bruts, client;
  try {
    pros = (await listComptes()).filter((c) => c.type === "pro");
    if (!pros.length) return screen("URSSAF", { children: [box(el("p", "La provision URSSAF se calcule sur un compte de type Pro, et tu n'en as pas encore."))] });
    compte = pros.find((c) => c.id === currentQuery().get("compte")) || pros[0];
    await genererPrevus([compte], jour.slice(0, 7)).catch((e) => toast("Récurrences non générées : " + errMsg(e)));
    [u, s, bruts] = await Promise.all([etatUrssaf(compte, fin), soldes(compte, jour), aRenommer([compte.id])]);
    client = (await listCategories()).find((c) => c.id === u.client);
  } catch (e) { return screen("URSSAF", { children: [erreur("Impossible de charger les provisions : " + errMsg(e))] }); }

  const p = previsionPro(s.prevision, u);
  const affiches = u.trimestres.filter((q, i) => !q.solde || i < RECENTS);
  const max = Math.max(1, ...affiches.flatMap((q) => q.parMois));
  const ouvrir = (op) => ouvrirSaisie({ op, onSaved: render });

  // Encaissements du trimestre : qui a payé, combien, combien de côté
  const listeEnc = (q) => q.encaissements.map(({ o, montant, de = recette(o) }) => el("button.q__enc", { title: "Ouvrir pour vérifier ou changer la catégorie", onclick: () => ouvrir(o) }, [
    el("span.lbl.num", fmtDate(jourDe(o), { day: "2-digit", month: "2-digit" })),
    el("span.q__nom", [
      el("b", de ? `De : ${de.nom}` : o.libelle),
      de?.motif ? el("small", `Motif : ${de.motif}`) : null,
      !de && generique(o.libelle) ? el("small.q__ko", "Émetteur inconnu : importe le CSV du compte pour le retrouver") : null,
      o.statut === "prevu" ? el("small", "prévu") : null,
    ]),
    el("span.q__mt", [el("b.num", fmtCents(o.montant_cents)), el("small.num", `URSSAF ${fmtCents(montant)}`)]),
  ]));
  const saisirAvant = (m) => {
    const fm = finDeMois(`${m}-01`);
    ouvrirSaisie({ compteId: compte.id, onSaved: render, valeurs: { sens: "credit", mode: "Virement", categorie_id: u.client, pro: Boolean(client?.pro_defaut),
      date: fm < compte.date_depart ? fm : compte.date_depart } });
  };

  const carte = (q) => {
    const enCours = finTrimestre(q.t) >= jour;
    const [cls, lib] = q.solde ? ["p-pointe", "Payé ✓"] : enCours ? ["p-passe", "En cours"] : ["p-int", "À prélever"];
    const ecart = q.provision - q.paye;
    const nomsManquants = q.manquants.map((m) => fmtDate(`${m}-01`, { month: "long" })).join(" et ");
    return el("div.box.q", [
      el("div.row2", [el("h2", nomTrimestre(q.t)), el("span.pill", { class: cls }, lib)]),
      q.avant ? el("p.note", "Trimestre d'avant le départ du compte : provision inconnue, donc pas d'écart calculé.") : [
        el("div.qbars", moisDuTrimestre(q.t).map((m, i) => {
          const nom = fmtDate(`${m}-01`, { month: "long" }), vide = !q.parMois[i];
          return el("div.qbar", { class: vide ? "qbar--vide" : null }, [nom, el("b.num", vide ? "—" : fmtCents(q.parMois[i])),
            vide ? null : el("div.qbar__f", { style: `width:${Math.max(4, Math.round(q.parMois[i] / max * 100))}%` })]);
        })),
        ligne("Encaissé", fmtCents(q.ca)),
        ligne(enCours ? `Provisionné à fin ${fmtDate(fin, { month: "long" })}` : "Provisionné", fmtCents(q.provision)),
      ],
      q.encaissements.length ? el("details.q__liste", { open: !q.solde }, [el("summary.lbl", `${q.encaissements.length} encaissement(s), par émetteur`), ...listeEnc(q)]) : null,
      q.paiements.map((o) => el("div.row2.q__l", [
        el("button.link", { title: "Ouvrir l'opération", onclick: () => ouvrir(o) }, `Prélevé le ${fmtDate(o.date)}`), el("b.num", fmtCents(-o.montant_cents))])),
      q.prevus.map((o) => el("div.row2.q__l", [
        el("button.link", { title: "Ouvrir l'opération", onclick: () => ouvrir(o) }, `Prélèvement prévu le ${fmtDate(o.date)}`), el("b.num", fmtCents(-o.montant_cents))])),
      q.solde && !q.avant ? ligne(ecart >= 0 ? "Excédent rendu au disponible" : "Provision insuffisante de", fmtCents(Math.abs(ecart)), ecart >= 0 ? "q__ok" : "q__ko") : null,
      !q.solde && !q.avant ? el("p.note", `Déclaration avant le ${fmtDate(limiteDeclaration(q.t))}, prélèvement dans la foulée. Il soldera la provision.`) : null,
      nomsManquants ? el("div.banner.banner--warn.q__warn", [
        `Encaissements ${/^[ao]/.test(nomsManquants) ? "d'" : "de "}${nomsManquants} d'avant le départ du compte (${fmtDate(compte.date_depart)}) absents : provision sous-estimée. `,
        "Importe un relevé OFX ou CSV qui couvre cette période et coche-les, ou saisis-les ci-dessous : le solde ne changera pas. Rien encaissé ? Ignore ce message.",
      ]) : null,
      q.solde ? null : el("div.chips.q__plus", q.avantDepart.map((m) =>
        !ecriture(compte.id) ? null : el("button.chip", { onclick: () => saisirAvant(m) }, `+ Encaissement ${/^[ao]/.test(fmtDate(`${m}-01`, { month: "long" })) ? "d'" : "de "}${fmtDate(`${m}-01`, { month: "long" })}`))),
    ].flat());
  };

  /* --- Taux --- */
  const f = { date: "", taux: "" };
  const msg = el("div");
  const agir = async (fn, ok) => {
    try { await fn(); toast(ok); render(); } catch (e) { msg.replaceChildren(erreur(errMsg(e))); }
  };
  const ajouter = () => {
    const t = Number(f.taux.replace("%", "").replace(",", ".").trim());
    if (!f.date) return msg.replaceChildren(erreur("Indique la date d'effet."));
    if (!f.taux.trim() || !(t > 0 && t < 100)) return msg.replaceChildren(erreur("Indique un taux entre 0 et 100 %."));
    return agir(() => enregistrerTaux(f.date, Math.round(t * 100) / 10000), "Taux enregistré");
  };
  const taux = box([
    el("div", u.taux.map((t) => el("div.row2.q__l", [
      el("span", [el("b", pct(t.taux)), ` à partir du ${fmtDate(t.date_effet)}`]),
      u.taux.length > 1 && ecritQuelquePart() ? el("button.link", { onclick: () => {
        if (confirm(`Supprimer le taux de ${pct(t.taux)} du ${fmtDate(t.date_effet)} ? Les provisions seront recalculées.`)) agir(() => supprimerTaux(t.date_effet), "Taux supprimé");
      } }, "Supprimer") : null,
    ]))),
    ...(!ecritQuelquePart() ? [] : [el("div.form-grid", [
      field("Nouveau taux (%)", input("", (v) => (f.taux = v), { inputmode: "decimal", placeholder: "25" })),
      field("À partir du", input("", (v) => (f.date = v), { type: "date" })),
    ]),
    msg,
    el("div.actions-bar", btn("Ajouter ce taux", { variant: "ghost", onClick: ajouter }))]),
    el("p.note", "Chaque encaissement garde le taux en vigueur à sa date. Une même date remplace le taux existant."),
  ], "stack");

  return screen("URSSAF", {
    sub: `Provision de ${pct(tauxAu(u.taux, jour))} sur chaque encaissement client, cumulée par trimestre`,
    children: [
      pros.length > 1 ? el("div.seg", pros.map((c) => el("button", { class: c.id === compte.id ? "on" : null, onclick: () => navigate(`/urssaf?compte=${c.id}`) }, c.nom))) : null,
      el("div.sechead", el("h2", `Prévisionnel fin ${fmtDate(fin, { month: "long" })}`)),
      el("div.formula", [
        box([el("div.lbl", "Avant URSSAF"), el("div.hero.num", fmtCents(p.avant))]), el("span.sign", "−"),
        box([el("div.lbl", "Provisions non payées"), el("div.hero.num", fmtCents(u.misDeCote))]), el("span.sign", "="),
        box([el("div.lbl", "Après URSSAF"), el("div.hero.num", { class: p.apres < 0 ? "neg" : null }, fmtCents(p.apres))], "em"),
      ]),
      bruts.length && ecriture(compte.id) ? el("div.banner.banner--warn", [`${bruts.length} virement(s) sans nom dans leur libellé. `,
        el("button.link", { onclick: () => navigate("/emetteurs") }, "Renommer avec l'émetteur ›")]) : null,
      el("div.sechead", el("h2", "Trimestres")),
      el("div.qgrid", affiches.map(carte)),
      el("p.note", "Un encaissement qui ne vient pas d'un client ? Clique dessus et change sa catégorie : il sort du calcul. Un prélèvement de catégorie « URSSAF » paie le trimestre précédent. Pour en désigner un autre, ouvre l'opération et écris par exemple « T3 2026 » dans sa note."),
      el("div.sechead", el("h2", "Taux de provision")),
      taux,
    ],
  });
}
