// Analyse : dépenses par catégorie, évolution sur 12 mois, marge de l'activité (compte Pro)

import { el, fmtCents, fmtDate, moisLabel, today, finDeMois, decalerMois, errMsg } from "../util.js";
import { screen, box, erreur } from "../ui.js";
import { listComptes, opsPeriode, opsPro, opsDeCategories, categoriesParId, TYPES } from "../db.js";
import { navigate, currentQuery } from "../router.js";
import { etatUrssaf, nomTrimestre, tauxAu, pct } from "../urssaf.js";
import { parCategorie, misDeCote, evolution, marge } from "../analyse.js";

const NB_MOIS = 12;
const nomMois = (m, opts = { month: "long" }) => fmtDate(`${m}-01`, opts);
const deMois = (m) => (/^[ao]/.test(nomMois(m)) ? "d'" : "de ") + nomMois(m);
const pourcent = (x) => `${Math.round(x * 100)} %`;
const euros = (c) => fmtCents(c).replace(/,00\s€$/, " €");

/** Périmètres proposés : Commun + Perso ensemble, puis chaque compte. */
export function perimetres(comptes) {
  const perso = comptes.filter((c) => c.type !== "pro");
  const liste = perso.length > 1 ? [{ cle: "cp", nom: perso.map((c) => c.nom).join(" + "), comptes: perso }] : [];
  return [...liste, ...comptes.map((c) => ({ cle: c.id, nom: c.nom, comptes: [c], couleur: TYPES[c.type]?.couleur }))];
}
/** Le périmètre du tableau de bord : tous les comptes hors Pro, sinon le premier compte. */
export const perimetreParDefaut = (p) => p.find((x) => x.cle === "cp") || p.find((x) => x.comptes[0].type !== "pro") || p[0];

/* ---------- Info-bulle au survol (souris) ; au toucher, le clic ouvre le détail ---------- */
let bulle;
function info(node, lignes) {
  const montrer = (e) => {
    if (!bulle) document.body.append((bulle = el("div.tip", { role: "tooltip" })));
    bulle.replaceChildren(...lignes.flatMap((l, i) => (i ? [el("br"), l] : [l])));
    bulle.classList.add("tip--on");
    const w = bulle.offsetWidth, h = bulle.offsetHeight;
    bulle.style.left = `${Math.max(8, Math.min(e.clientX + 14, innerWidth - w - 8))}px`;
    bulle.style.top = `${e.clientY + 16 + h > innerHeight ? e.clientY - h - 12 : e.clientY + 16}px`;
  };
  node.addEventListener("pointermove", (e) => e.pointerType === "mouse" && montrer(e));
  node.addEventListener("pointerleave", () => bulle?.classList.remove("tip--on"));
  return node;
}

/** Barres horizontales par catégorie, triées ; `choisie` met une catégorie en avant. */
export function barresCategories(res, { limite = 0, choisie = null, onChoisir }) {
  const liste = limite ? res.liste.slice(0, limite) : res.liste;
  const max = liste[0]?.net || 1;
  return el("div.hbars", liste.map((g) => info(el("button.hb", {
    type: "button", class: choisie ? (choisie === g.cat.id ? "sel" : "dim") : null,
    "aria-pressed": choisie ? String(choisie === g.cat.id) : null,
    onclick: () => onChoisir(g.cat.id),
  }, [
    el("span.hb__nom", `${g.cat.icone} ${g.cat.nom}`),
    el("span.hb__piste", el("span.hb__barre", { style: `width:${Math.max(1, (g.net / max) * 100)}%` })),
    el("span.hb__val.num", [euros(g.net), el("small", pourcent(g.part))]),
  ]), [
    el("b", `${g.cat.icone} ${g.cat.nom}`), `${fmtCents(g.net)} · ${pourcent(g.part)} des dépenses`,
    `${g.n} opération${g.n > 1 ? "s" : ""}${g.prevus > 0 ? `, dont ${fmtCents(g.prevus)} prévus` : ""}`,
    ...g.top.map(([l, v]) => `${l} : ${fmtCents(v)}`),
  ])));
}

export async function analyseScreen() {
  const q = currentQuery();
  const jour = today();
  const m = /^\d{4}-\d{2}$/.test(q.get("m") || "") ? q.get("m") : jour.slice(0, 7);
  let comptes, ops, cats;
  try { comptes = await listComptes(); } catch (e) { return screen("Analyse", { children: [erreur("Impossible de charger les comptes : " + errMsg(e))] }); }
  if (!comptes.length) return screen("Analyse", { children: [box(el("p", "Crée d'abord tes comptes pour analyser tes dépenses."))] });

  const perims = perimetres(comptes);
  const perim = perims.find((p) => p.cle === q.get("p")) || perimetreParDefaut(perims);
  const pro = perim.comptes.length === 1 && perim.comptes[0].type === "pro" ? perim.comptes[0] : null;
  const aller = (p) => navigate(`/analyse?${new URLSearchParams({ p: perim.cle, m, ...(q.get("cat") !== null ? { cat: q.get("cat") } : {}), ...p })}`);

  let blocMarge = null;
  try {
    [ops, cats] = await Promise.all([opsPeriode(perim.comptes.map((c) => c.id), `${decalerMois(m, 1 - NB_MOIS)}-01`, finDeMois(`${m}-01`)), categoriesParId()]);
    if (pro) blocMarge = await margeActivite(pro, +m.slice(0, 4), cats, jour);
  } catch (e) { return screen("Analyse", { children: [erreur("Impossible de charger les opérations : " + errMsg(e))] }); }

  const res = parCategorie(ops, cats, m);
  const cote = misDeCote(ops, cats, m);
  const demande = q.get("cat");
  const choisie = res.liste.find((g) => g.cat.id === demande) || (demande === null ? res.liste[0] : null) || null;
  const debutHisto = ops.reduce((min, o) => ((o.date_achat || o.date) < min ? o.date_achat || o.date : min), "9999");

  const outils = el("div.toolbar", [
    el("div.seg", perims.map((p) => el("button", { class: p.cle === perim.cle ? "on" : null, style: p.couleur ? `--c:${p.couleur}` : null, onclick: () => aller({ p: p.cle }) },
      [p.couleur ? el("span.dot") : null, p.nom]))),
    el("div.monthnav", [
      el("button", { title: "Mois précédent", onclick: () => aller({ m: decalerMois(m, -1) }) }, "‹"),
      el("b", moisLabel(`${m}-01`)),
      el("button", { title: "Mois suivant", onclick: () => aller({ m: decalerMois(m, 1) }) }, "›"),
    ]),
    m !== jour.slice(0, 7) ? el("button.link", { onclick: () => aller({ m: jour.slice(0, 7) }) }, "Ce mois-ci") : null,
  ]);

  const gros = res.liste[0];
  const chiffres = el("div.kpis", [
    box([el("div.lbl", "Dépenses du mois"), el("div.hero.num", fmtCents(res.total)),
      res.prevus ? el("div.foot", `dont ${fmtCents(res.prevus)} encore prévus`) : null], "kpi"),
    box([el("div.lbl", "Mis de côté"), el("div.hero.num", fmtCents(cote.total)),
      cote.total ? el("div.foot", [cote.epargne ? `épargne ${fmtCents(cote.epargne)}` : null, cote.epargne && cote.retenu ? " · " : null, cote.retenu ? `retenu ${fmtCents(cote.retenu)}` : null]) : null], "kpi"),
    box([el("div.lbl", "Plus gros poste"), el("div.hero.kpi__poste", gros ? `${gros.cat.icone} ${gros.cat.nom}` : "—"),
      gros ? el("div.foot", `${fmtCents(gros.net)} · ${pourcent(gros.part)} des dépenses`) : null], "kpi"),
  ]);

  const vide = !res.liste.length;
  const avantHisto = `${m}-31` < debutHisto;
  const barres = box([
    el("div.sechead.sechead--box", [el("h2", `Par catégorie · ${moisLabel(`${m}-01`)}`), vide ? null : el("span.lbl", "clic : détail et évolution")]),
    vide ? el("p.vide", avantHisto ? `Pas d'historique pour ${nomMois(m, { month: "long", year: "numeric" })} : les données commencent en ${nomMois(debutHisto.slice(0, 7), { month: "long", year: "numeric" })}.`
      : "Aucune dépense ce mois-ci sur ce périmètre.")
      : barresCategories(res, { choisie: choisie?.cat.id, onChoisir: (id) => aller({ cat: id === choisie?.cat.id ? "" : id }) }),
  ]);

  return screen("Analyse", {
    sub: pro ? "Marge de l'activité et dépenses du compte Pro" : "Dépenses nettes par catégorie, remboursements déduits",
    children: [
      outils,
      blocMarge,
      pro ? el("div.sechead", el("h2", "Dépenses du compte")) : null,
      chiffres,
      barres,
      choisie ? detailCategorie(choisie, ops, cats, m) : null,
      el("p.note", "Hors virements entre tes comptes, épargne, argent retenu, URSSAF et recettes. Une dépense par carte compte au mois de l'achat."
        + (res.prevus ? " Les dépenses prévues du mois (récurrents pas encore passés) sont incluses." : "")),
    ],
  });
}

/** Détail d'une catégorie : chiffres du mois, principaux libellés, colonnes sur 12 mois. */
function detailCategorie(g, ops, cats, m) {
  const { serie, moyenne } = evolution(ops, cats, g.cat.id, m, NB_MOIS);
  const max = Math.max(1, moyenne || 0, ...serie.map((x) => x.net || 0)) * 1.12;
  const haut = (v) => `${Math.max(0, (v / max) * 100)}%`;
  const colonnes = el("div.cols", [
    ...serie.map((x, i) => info(el("div.col", { class: [i === serie.length - 1 ? "cur" : null, x.net === null ? "col--vide" : null].filter(Boolean).join(" ") || null },
      x.net ? el("span", { style: `height:${haut(x.net)}` }) : null), [
      el("b", nomMois(x.mois, { month: "long", year: "numeric" })),
      x.net === null ? "pas encore d'historique" : fmtCents(x.net),
    ])),
    moyenne !== null && moyenne > 0 ? el("div.avg", { style: `bottom:${haut(moyenne)}` }, el("em", `moyenne ${euros(moyenne)}`)) : null,
  ]);
  const premier = serie.find((x) => x.net !== null);
  return box([
    el("div.sechead.sechead--box", [el("h2", `${g.cat.icone} ${g.cat.nom} · ${NB_MOIS} derniers mois`), el("b.num", fmtCents(g.net))]),
    el("p.detail__txt", `${g.n} opération${g.n > 1 ? "s" : ""} ${deMois(m)}, ${pourcent(g.part)} des dépenses du mois${g.prevus > 0 ? `, dont ${fmtCents(g.prevus)} prévus` : ""}.`),
    g.top.length ? el("div.detail__libs", g.top.map(([l, v]) => el("div.row2", [el("span", l), el("span.num", fmtCents(v))]))) : null,
    colonnes,
    el("div.colx", serie.map((x, i) => el("span", { class: i === serie.length - 1 ? "cur" : null }, nomMois(x.mois, { month: "short" }).replace(".", "")))),
    el("div.legend", [el("span", [el("i.leg--cur"), nomMois(m, { month: "long" })]), el("span", [el("i.leg--autres"), "mois précédents"]),
      moyenne > 0 ? el("span", [el("i.leg--moy"), "moyenne des mois précédents"]) : null]),
    premier && premier.mois !== serie[0].mois ? el("p.note", `Avant ${nomMois(premier.mois, { month: "long", year: "numeric" })}, pas d'historique dans l'appli : ces mois restent vides et sortent de la moyenne.`) : null,
    el("details.chiffres", [el("summary.lbl", "Voir les chiffres"), el("table.tab", [
      el("thead", el("tr", [el("th", "Mois"), el("th.num", "Montant net")])),
      el("tbody", serie.map((x) => el("tr", [el("td", nomMois(x.mois, { month: "long", year: "numeric" })), el("td.num", x.net === null ? "—" : fmtCents(x.net))]))),
    ])]),
  ], "detail");
}

/* ---------- Marge de l'activité (compte Pro) ---------- */

async function margeActivite(compte, annee, cats, jour) {
  const fraisBancaires = Object.values(cats).find((c) => c.nom === "Frais bancaires")?.id;
  const [u, pros, banque] = await Promise.all([
    etatUrssaf(compte, finDeMois(jour)), opsPro(`${annee}-01-01`, `${annee}-12-31`),
    fraisBancaires ? opsDeCategories(compte.id, [fraisBancaires]) : [],
  ]);
  const { lignes, total } = marge(annee, u.trimestres, [...pros, ...banque], cats, jour);
  if (!lignes.length) return null;
  const connues = lignes.filter((l) => !l.inconnu), inconnues = lignes.filter((l) => l.inconnu).map((l) => nomTrimestre(l.t));
  const incomplets = lignes.filter((l) => l.incomplet && !l.inconnu).map((l) => nomTrimestre(l.t));
  return el("div", [
    el("div.sechead", el("h2", `Marge de l'activité ${annee}`)),
    el("div.formula", [
      box([el("div.lbl", "CA encaissé"), el("div.hero.num", fmtCents(total.ca))]), el("span.sign", "−"),
      box([el("div.lbl", "URSSAF"), el("div.hero.num", fmtCents(total.urssaf))]), el("span.sign", "−"),
      box([el("div.lbl", "Frais pro"), el("div.hero.num", fmtCents(total.frais))]), el("span.sign", "="),
      box([el("div.lbl", "Marge nette"), el("div.hero.num", { class: total.net < 0 ? "neg" : null }, fmtCents(total.net))], "em"),
    ]),
    connues.length ? el("div.tab-wrap", el("table.tab", [
      el("thead", el("tr", [el("th", "Trimestre"), el("th.num", "CA encaissé"), el("th.num", "URSSAF"), el("th.num", "Frais pro"), el("th.num", "Marge nette")])),
      el("tbody", connues.map((l) => el("tr", [
        el("td", [nomTrimestre(l.t), !l.paye && l.ca ? el("small", "URSSAF provisionnée") : null]),
        el("td.num", fmtCents(l.ca)), el("td.num", fmtCents(l.urssaf)), el("td.num", fmtCents(l.frais)), el("td.num", el("b", fmtCents(l.net))),
      ]))),
    ])) : null,
    el("p.note", `URSSAF : le prélèvement payé pour le trimestre, sinon la provision (${pct(tauxAu(u.taux, jour))}) de ses encaissements. Frais pro : opérations étiquetées Pro sur tous tes comptes, et frais bancaires de ce compte.`
      + (inconnues.length ? ` ${inconnues.join(", ")} : avant le début des données de l'appli, hors calcul.` : "")
      + (incomplets.length ? ` ${incomplets.join(", ")} : des encaissements d'avant le départ du compte manquent, marge sous-estimée (voir l'onglet URSSAF).` : "")),
  ]);
}
