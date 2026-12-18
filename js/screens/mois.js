// Vue du mois : solde prévisionnel, dépenses à venir, opérations groupées par jour

import { el, fmtCents, fmtDate, moisLabel, today, finDeMois, decalerMois, errMsg, toast } from "../util.js";
import { btn, erreur, seuilSolde } from "../ui.js";
import { listComptes, listParJour, saisieMain, jourDe, report, chiffresMois, soldeAu, retenues, solderRetenue, categoriesParId, enAttente, carteEnAttente, recalerAchats, ecriture, TYPES, RETENU } from "../db.js";
import { navigate, currentQuery, render } from "../router.js";
import { ouvrirSaisie } from "../saisie.js";
import { genererPrevus } from "../recurrences.js";
import { etatUrssaf, previsionPro, resumeUrssaf, partUrssaf, pct } from "../urssaf.js";
import { emetteur, recette, generique } from "../ofx.js";

const FILTRES = [["tout", "Tout"], ["venir", "À venir"], ["courantes", "Courantes"], ["recurrents", "Récurrents"], ["retenus", "Retenus"], ["saisies", "Saisies à la main"]];
const STATUT = { prevu: ["p-prevu", "Prévu"], passe: ["p-passe", "Passé"], pointe: ["p-pointe", "Pointé ✓"] };

/** « Vélo 60 € · Vacances 120 € » */
export const resumeRetenu = (r) => r.postes.map((p) => `${p.libelle} ${fmtCents(p.total)}`).join(" · ");

export async function moisScreen() {
  const q = currentQuery();
  let comptes;
  try { comptes = await listComptes(); }
  catch (e) { return el("div", erreur("Impossible de charger les comptes : " + errMsg(e))); }
  if (!comptes.length) { navigate("/accueil"); return el("div"); }

  const compte = comptes.find((c) => c.id === q.get("compte")) || comptes[0];
  const mois = /^\d{4}-\d{2}$/.test(q.get("m") || "") ? q.get("m") : today().slice(0, 7);
  const filtre = FILTRES.some(([k]) => k === q.get("f")) ? q.get("f") : "tout";
  const aller = (p) => {
    const s = new URLSearchParams({ compte: compte.id, m: mois, f: filtre, ...p });
    navigate(`/mois?${s}`);
  };

  const debut = `${mois}-01`, fin = finDeMois(debut);
  try { await recalerAchats(comptes); await genererPrevus([compte], mois); }
  catch (e) { toast("Récurrences non générées : " + errMsg(e)); }
  const [ops, rep, cats, actuel, retenu, carte, urs] = await Promise.all([listParJour(compte.id, debut, fin), report(compte, debut),
    categoriesParId(), soldeAu(compte, today()), retenues(compte, fin), carteEnAttente(compte, fin),
    compte.type === "pro" ? etatUrssaf(compte, fin) : null]);
  const ch = chiffresMois(compte, ops, rep);
  const moisCourant = mois === today().slice(0, 7);
  const modifiable = ecriture(compte.id);
  const t = TYPES[compte.type];

  /* --- En-tête : comptes, mois, import --- */
  const toolbar = el("div.toolbar", [
    el("div.seg", comptes.map((c) => el("button", {
      class: c.id === compte.id ? "on" : null, style: `--c:${TYPES[c.type].couleur}`, onclick: () => aller({ compte: c.id }),
    }, [el("span.dot"), c.nom]))),
    el("div.monthnav", [
      el("button", { title: "Mois précédent", onclick: () => aller({ m: decalerMois(mois, -1) }) }, "‹"),
      el("b", moisLabel(debut)),
      el("button", { title: "Mois suivant", onclick: () => aller({ m: decalerMois(mois, 1) }) }, "›"),
    ]),
    !moisCourant ? el("button.link", { onclick: () => aller({ m: today().slice(0, 7) }) }, "Aujourd'hui") : null,
    ...(modifiable ? [
      el("button.link", { style: "margin-left:auto", onclick: () => navigate(`/recurrences?compte=${compte.id}`) }, "↻ Récurrences"),
      el("span", btn("📥 Importer", { onClick: () => navigate(`/import?compte=${compte.id}`) }))]
      : [el("span.badge.badge--lecture", { style: "margin-left:auto" }, "Lecture seule")]),
  ]);

  /* --- Argent retenu : total cumulé, détail par libellé au clic --- */
  const detailRetenu = el("div.retenu", { hidden: true }, [
    ...retenu.postes.map((p) => el("div.retenu__l", [
      el("span.op__t", p.libelle), el("b.num", fmtCents(p.total)),
      modifiable ? el("button.link", { title: "Supprimer ces retenues : l'argent redevient disponible", onclick: () => solder(p) }, "Solder") : null,
    ])),
    el("span.lbl", `Cumulé jusqu'au ${fmtDate(fin)}, déjà déduit du solde prévisionnel.`),
  ]);
  async function solder(p) {
    if (!confirm(`Solder « ${p.libelle} » : supprimer ses retenues jusqu'au ${fmtDate(fin)} (${fmtCents(p.total)}) ?`)) return;
    try { await solderRetenue(p); toast(`« ${p.libelle} » soldé`); render(); }
    catch (e) { toast("Erreur : " + errMsg(e)); }
  }
  const tuileRetenu = retenu.total ? el("button.second.tuile", {
    type: "button", title: resumeRetenu(retenu), onclick: () => { detailRetenu.hidden = !detailRetenu.hidden; },
  }, [el("div.lbl", "🔒 Retenu ▾"), el("div.hero.num", fmtCents(retenu.total))]) : null;

  /* --- Résumé : seulement l'essentiel --- */
  const libFin = `Solde prévisionnel fin ${fmtDate(fin, { month: "long" })}`;
  const pro = urs && previsionPro(ch.prevision, urs);
  const seuil = seuilSolde(compte, pro ? pro.apres : ch.prevision);
  const resume = el("div.summary", { style: `--c:${t.couleur}` }, [
    el("div", [el("div.lbl", pro ? `${libFin}, après URSSAF` : libFin),
      el("div.hero.num", { class: seuil.cls }, fmtCents(pro ? pro.apres : ch.prevision)), seuil.pastille]),
    pro ? el("div.second", [el("div.lbl", "Avant URSSAF"), el("div.hero.num", fmtCents(pro.avant))]) : null,
    urs?.provisionMois ? el("div.second", [el("div.lbl", "🧾 Provision URSSAF du mois"), el("div.hero.num", fmtCents(urs.provisionMois))]) : null,
    el("div.second", [el("div.lbl", `Dépenses à venir (${ch.nbPrevus - (urs?.duMois.nb || 0)})`), el("div.hero.num", fmtCents(ch.aVenir - (urs?.duMois.total || 0)))]),
    carte ? el("div.second", { title: "Achats par carte jusqu'à la fin du mois, pas encore débités, déjà déduits du prévisionnel" },
      [el("div.lbl", "💳 CB à débiter"), el("div.hero.num", fmtCents(carte))]) : null,
    tuileRetenu,
    detailRetenu,
    el("div.meta", [
      el("span", `Report ${fmtCents(ch.report)}`),
      moisCourant ? el("span", `Solde actuel ${fmtCents(actuel)}`) : null,
      fin <= compte.date_depart ? el("span", `Mois antérieur au départ du compte (${fmtDate(compte.date_depart)})`) : null,
      urs ? el("button.link.meta__l", { onclick: () => navigate(`/urssaf?compte=${compte.id}`) }, `🧾 ${fmtCents(urs.misDeCote)} mis de côté pour l'URSSAF${urs.misDeCote ? ` (${resumeUrssaf(urs, today())})` : ""} ›`) : null,
    ]),
  ]);

  /* --- Liste groupée par jour, du plus récent au plus ancien --- */
  const garde = {
    tout: () => true,
    venir: (o) => o.statut === "prevu" && o.mode !== RETENU,
    courantes: (o) => !o.recurrence_id,
    recurrents: (o) => Boolean(o.recurrence_id),
    retenus: (o) => o.mode === RETENU,
    saisies: saisieMain,
  }[filtre];
  const visibles = ops.filter(garde).reverse();
  const totalSaisies = filtre === "saisies" && visibles.length ? el("div.banner.banner--saisie", [
    `${visibles.length} ligne${visibles.length > 1 ? "s" : ""} saisie${visibles.length > 1 ? "s" : ""} à la main, pas confirmée${visibles.length > 1 ? "s" : ""} par la banque : `,
    el("b.num", fmtCents(visibles.reduce((s, o) => s + o.montant_cents, 0))),
    el("span.lbl", " · à retirer si le relevé ne les rapproche pas."),
  ]) : null;
  const parJour = new Map();
  for (const o of visibles) (parJour.get(jourDe(o)) || parJour.set(jourDe(o), []).get(jourDe(o))).push(o);

  const recharger = () => render();
  const debite = (o) => (o.statut === "pointe" && o.date_achat && o.date_achat !== o.date
    ? ` (débité le ${fmtDate(o.date, { day: "2-digit", month: "2-digit" })})` : "");
  const ligne = (o) => {
    const c = cats[o.categorie_id], v = generique(o.libelle) ? recette(o) : null, de = v ? null : emetteur(o);
    const part = urs && o.categorie_id && o.categorie_id === urs.client ? partUrssaf(o, urs.taux) : null;
    const [cls, lib] = o.mode === RETENU && o.statut === "prevu" ? ["p-int", "🔒 Retenu"]
      : enAttente(o) ? ["p-passe", "💳 À débiter"] : STATUT[o.statut];
    const main = saisieMain(o);
    return el("button.op", { class: [o.statut === "prevu" ? "op--prevu" : "", main ? "op--saisie" : ""].join(" ").trim() || null, onclick: () => ouvrirSaisie({ op: o, onSaved: recharger }) }, [
      el("span.ico", c?.icone || (o.virement_id ? "🔁" : "•")),
      el("span.op__l", [
        el("span.op__t", v ? v.nom : o.libelle),
        v?.motif ? el("span.op__meta", `Motif : ${v.motif}`) : null,
        el("span.op__meta", [
          `${c?.nom || "Sans catégorie"} · ${o.mode}${debite(o)}`,
          el("span.pill", { class: cls }, lib),
          main ? el("span.pill.p-saisie", { title: "Saisie à la main, pas encore confirmée par un relevé de la banque" }, "✍ saisie") : null,
          o.recurrence_id ? el("span", { title: "Récurrent" }, "↻") : null,
          o.pro ? el("span.pill.p-pro", "Pro") : null,
          o.virement_id ? el("span.pill.p-int", "↔ interne") : null,
          o.note ? el("span", { title: o.note }, "📝") : null,
        ]),
        de ? el("span.op__meta", `Émetteur : ${de}`) : null,
        part ? el("span.op__meta.q__ko", `🧾 URSSAF ${pct(part.taux)} : ${fmtCents(part.montant)} mis de côté`) : null,
      ]),
      el("span.amt", { class: o.montant_cents > 0 ? "pos" : null }, (o.montant_cents > 0 ? "+" : "") + fmtCents(o.montant_cents)),
    ]);
  };

  const jours = [...parJour.entries()].map(([d, liste]) => [
    el("div.day", [
      el("span", fmtDate(d, { weekday: "long", day: "numeric", month: "long" })),
      el("span.num", fmtCents(liste.reduce((s, o) => s + o.montant_cents, 0))),
    ]),
    el("div.list", liste.map(ligne)),
  ]);

  const vide = el("div.box.vide", [
    el("p", ops.length ? "Aucune opération pour ce filtre." : "Aucune opération ce mois-ci."),
    !ops.length && modifiable ? btn("+ Ajouter une opération", { onClick: () => ouvrirSaisie({ compteId: compte.id, onSaved: recharger }) }) : null,
  ]);

  return el("div.screen", [
    toolbar,
    resume,
    el("div.chips", FILTRES.map(([k, l]) => el("button.chip", { class: filtre === k ? "on" : null, onclick: () => aller({ f: k }) }, l))),
    totalSaisies,
    jours.length ? jours : vide,
  ]);
}
