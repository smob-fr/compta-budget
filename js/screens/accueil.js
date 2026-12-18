// Accueil : solde prévisionnel de fin de mois et dépenses à venir, par compte

import { el, fmtCents, moisLabel, today, fmtDate, finDeMois, decalerMois, errMsg, toast } from "../util.js";
import { screen, btn, box, erreur, seuilSolde } from "../ui.js";
import { listComptes, soldes, recalerAchats, ecriture, ecritQuelquePart, opsPeriode, categoriesParId, dernierRapprochement, listRecurrences, TYPES } from "../db.js";
import { navigate } from "../router.js";
import { codeAttendu, deconnexion } from "../supa.js";
import { sauvegardeAFaire, derniereSauvegarde } from "../sauvegarde.js";
import { resumeRetenu } from "./mois.js";
import { genererPrevus } from "../recurrences.js";
import { etatUrssaf, previsionPro, resumeUrssaf, nomTrimestre, finTrimestre, limiteDeclaration } from "../urssaf.js";
import { parCategorie } from "../analyse.js";
import { perimetres, perimetreParDefaut, barresCategories } from "./analyse.js";

export async function accueilScreen() {
  let comptes;
  try {
    comptes = await listComptes();
  } catch (e) {
    return screen("Accueil", { children: [erreur("Impossible de charger les comptes : " + errMsg(e))] });
  }
  if (!comptes.length) {
    // Aucun compte visible : peut-être la base qui attend le code de double authentification
    let attendu = false;
    try { attendu = await codeAttendu(); } catch { attendu = true; }
    if (attendu) {
      return screen("Code de sécurité attendu", {
        children: [box([
          el("p", "Tes données sont protégées par la double authentification : saisis ton code pour les voir."),
          el("div.actions-bar", [btn("Saisir mon code", { onClick: () => location.reload() }), btn("Se déconnecter", { variant: "ghost", onClick: () => deconnexion() })]),
        ], "stack")],
      });
    }
    return screen("Bienvenue", {
      sub: "Commence par créer tes comptes avec leur solde de départ.",
      children: [box([
        el("p", "Pour chaque compte, il te faudra le solde affiché par la banque à une date donnée : c'est le point de départ de tous les calculs."),
        el("div.actions-bar", [btn("Créer mes comptes", { onClick: () => navigate("/demarrage") }), btn("Se déconnecter", { variant: "ghost", onClick: () => deconnexion() })]),
        el("p.note", "Tu as déjà des comptes ? Ils n'apparaissent pas : déconnecte-toi et reconnecte-toi, avec le code de sécurité si on te le demande."),
      ])],
    });
  }

  const jour = today();
  try { await recalerAchats(comptes); await genererPrevus(comptes, jour.slice(0, 7)); }
  catch (e) { toast("Récurrences non générées : " + errMsg(e)); }
  const aFaire = [];
  const ligneAFaire = (ico, titre, detail, aller) => el("button.row", { onclick: () => navigate(aller) }, [
    el("span.ico", ico), el("span.row__main", [el("b", titre), el("small", detail)]), el("span.go", "›")]);
  const variables = new Set((await listRecurrences(comptes.map((c) => c.id)).catch(() => [])).filter((r) => r.variable).map((r) => r.id));
  const panneaux = await Promise.all(comptes.map(async (c) => {
    const [s, rappro] = await Promise.all([soldes(c, jour), dernierRapprochement(c.id).catch(() => null)]);
    const t = TYPES[c.type];
    if (ecriture(c.id) && rappro?.ecart_cents) aFaire.push(ligneAFaire("⚖️", `Écart de ${fmtCents(Math.abs(rappro.ecart_cents))} avec la banque sur ${c.nom}`,
      `au dernier rapprochement, le ${fmtDate(rappro.date)} : une opération manque ou est en double`, `/mois?compte=${c.id}&m=${rappro.date.slice(0, 7)}`));
    const aConfirmer = s.ops.filter((o) => o.statut === "prevu" && variables.has(o.recurrence_id) && o.montant_cents && o.date <= jour);
    if (ecriture(c.id) && aConfirmer.length) aFaire.push(ligneAFaire("✏️", `${aConfirmer.length} montant${aConfirmer.length > 1 ? "s" : ""} variable${aConfirmer.length > 1 ? "s" : ""} à confirmer sur ${c.nom}`,
      aConfirmer.map((o) => `${o.libelle} ≈ ${fmtCents(-o.montant_cents)}`).join(" · "), `/mois?compte=${c.id}&f=venir`));
    const urs = c.type === "pro" ? await etatUrssaf(c, s.fin) : null;
    const pro = urs && previsionPro(s.prevision, urs);
    const seuil = seuilSolde(c, pro ? pro.apres : s.prevision);
    for (const q of urs?.trimestres || []) {
      if (ecriture(c.id) && !q.solde && q.reste && finTrimestre(q.t) < jour) aFaire.push(el("button.row", { onclick: () => navigate(`/urssaf?compte=${c.id}`) }, [
        el("span.ico", "🧾"),
        el("span.row__main", [el("b", `Prélèvement URSSAF ${nomTrimestre(q.t)} attendu`),
          el("small", `${q.prevus.length ? `prévu le ${fmtDate(q.prevus[0].date)}` : `déclaration avant le ${fmtDate(limiteDeclaration(q.t))}`} · ${fmtCents(q.reste)} mis de côté`)]),
        el("span.go", "›")]));
    }
    return el("div.acc", { style: `--c:${t.couleur}`, onclick: () => navigate(`/mois?compte=${c.id}`) }, [
      el("div.acc-name", [el("span", [el("span.dot"), c.nom, !ecriture(c.id) ? el("span.badge.badge--lecture", "Lecture seule") : null]), el("span.go", "›")]),
      el("div.hero.num", { class: seuil.cls }, fmtCents(pro ? pro.apres : s.prevision)),
      seuil.pastille,
      el("div.lbl", `Solde prévisionnel fin ${fmtDate(s.fin, { month: "long" })}${pro ? ", après URSSAF" : ""}`),
      pro ? el("div.split", [el("span.lbl", "Avant URSSAF"), el("b.num", fmtCents(pro.avant))]) : null,
      urs?.misDeCote ? el("div.split", [el("span.lbl", ["🧾 Mis de côté URSSAF", el("br"), resumeUrssaf(urs, jour)]), el("b.num", fmtCents(urs.misDeCote))]) : null,
      el("div.split", [el("span.lbl", `Dépenses à venir (${s.nbPrevus - (urs?.duMois.nb || 0)})`), el("b.num", fmtCents(s.aVenir - (urs?.duMois.total || 0)))]),
      !pro && s.passe + s.aVenir > 0 ? jauge(s.passe, s.aVenir) : null,
      s.carte ? el("div.split", [el("span.lbl", "💳 CB à débiter"), el("b.num", fmtCents(s.carte))]) : null,
      s.retenu.total ? el("div.split", [el("span.lbl", ["🔒 Retenu", el("br"), resumeRetenu(s.retenu)]), el("b.num", fmtCents(s.retenu.total))]) : null,
      el("div.foot", `Solde actuel ${fmtCents(s.actuel)} · départ ${fmtCents(c.solde_depart_cents)} le ${fmtDate(c.date_depart)}`),
    ]);
  }));

  if (ecritQuelquePart() && sauvegardeAFaire(jour)) aFaire.push(ligneAFaire("💾", "Faire une sauvegarde de tes données",
    derniereSauvegarde() ? `dernière le ${fmtDate(derniereSauvegarde())}` : "aucune sauvegarde sur cet appareil", "/parametres"));
  const ouPart = await ouPartLArgent(comptes, jour).catch(() => null);

  return screen(moisLabel(jour), {
    sub: `Situation au ${fmtDate(jour, { weekday: "long", day: "numeric", month: "long" })}`,
    actions: ecritQuelquePart() ? [btn("📥 Importer un relevé", { onClick: () => navigate("/import") })] : [],
    children: [
      el("div.accounts", panneaux),
      ouPart,
      aFaire.length ? [el("div.sechead", el("h2", "À faire")), el("div.list", aFaire)] : null,
    ],
  });
}

/** Jauge des dépenses du mois : déjà passé / à venir. */
function jauge(passe, aVenir) {
  const t = passe + aVenir;
  return el("div", { title: `Déjà passé ${fmtCents(passe)} · à venir ${fmtCents(aVenir)}` }, [
    el("div.meter", [passe ? el("span.done", { style: `flex:${passe / t}` }) : null, aVenir ? el("span.todo", { style: `flex:${aVenir / t}` }) : null]),
    el("div.legend", [el("span", [el("i.leg--cur"), `déjà passé ${fmtCents(passe)}`]), aVenir ? el("span", [el("i.leg--autres"), "à venir"]) : null]),
  ]);
}

/** Les 6 plus grosses catégories de dépenses du mois précédent ; un clic ouvre l'analyse. */
async function ouPartLArgent(comptes, jour) {
  const perim = perimetreParDefaut(perimetres(comptes));
  const m = decalerMois(jour.slice(0, 7), -1);
  const [ops, cats] = await Promise.all([opsPeriode(perim.comptes.map((c) => c.id), `${m}-01`, finDeMois(`${m}-01`)), categoriesParId()]);
  const res = parCategorie(ops, cats, m);
  if (!res.liste.length) return null;
  const ouvrir = (cat) => navigate(`/analyse?${new URLSearchParams({ p: perim.cle, m, ...(cat ? { cat } : {}) })}`);
  return box([
    el("div.sechead.sechead--box", [el("h2", `Où part l'argent en ${fmtDate(`${m}-01`, { month: "long" })}`), el("button.link", { onclick: () => ouvrir() }, "Analyse ›")]),
    barresCategories(res, { limite: 6, onChoisir: ouvrir }),
    el("p.note", `${perim.nom} : ${fmtCents(res.total)} de dépenses, hors épargne et virements entre tes comptes.`),
  ], "ou-part");
}
