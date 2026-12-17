// Accueil : solde prévisionnel de fin de mois et dépenses à venir, par compte

import { el, fmtCents, moisLabel, today, fmtDate, errMsg, toast } from "../util.js";
import { screen, btn, box, erreur } from "../ui.js";
import { listComptes, soldes, recalerAchats, ecriture, ecritQuelquePart, TYPES } from "../db.js";
import { navigate } from "../router.js";
import { codeAttendu, deconnexion } from "../supa.js";
import { sauvegardeAFaire, derniereSauvegarde } from "../sauvegarde.js";
import { resumeRetenu } from "./mois.js";
import { genererPrevus } from "../recurrences.js";
import { etatUrssaf, previsionPro, resumeUrssaf, nomTrimestre, finTrimestre, limiteDeclaration } from "../urssaf.js";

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
  const panneaux = await Promise.all(comptes.map(async (c) => {
    const s = await soldes(c, jour);
    const t = TYPES[c.type];
    const urs = c.type === "pro" ? await etatUrssaf(c, s.fin) : null;
    const pro = urs && previsionPro(s.prevision, urs);
    for (const q of urs?.trimestres || []) {
      if (ecriture(c.id) && !q.solde && q.reste && finTrimestre(q.t) < jour) aFaire.push(el("button.row", { onclick: () => navigate(`/urssaf?compte=${c.id}`) }, [
        el("span.ico", "🧾"),
        el("span.row__main", [el("b", `Prélèvement URSSAF ${nomTrimestre(q.t)} attendu`),
          el("small", `${q.prevus.length ? `prévu le ${fmtDate(q.prevus[0].date)}` : `déclaration avant le ${fmtDate(limiteDeclaration(q.t))}`} · ${fmtCents(q.reste)} mis de côté`)]),
        el("span.go", "›")]));
    }
    return el("div.acc", { style: `--c:${t.couleur}`, onclick: () => navigate(`/mois?compte=${c.id}`) }, [
      el("div.acc-name", [el("span", [el("span.dot"), c.nom, !ecriture(c.id) ? el("span.badge.badge--lecture", "Lecture seule") : null]), el("span.go", "›")]),
      el("div.hero.num", { class: (pro ? pro.apres : s.prevision) < 0 ? "neg" : null }, fmtCents(pro ? pro.apres : s.prevision)),
      el("div.lbl", `Solde prévisionnel fin ${fmtDate(s.fin, { month: "long" })}${pro ? ", après URSSAF" : ""}`),
      pro ? el("div.split", [el("span.lbl", "Avant URSSAF"), el("b.num", fmtCents(pro.avant))]) : null,
      urs?.misDeCote ? el("div.split", [el("span.lbl", ["🧾 Mis de côté URSSAF", el("br"), resumeUrssaf(urs, jour)]), el("b.num", fmtCents(urs.misDeCote))]) : null,
      el("div.split", [el("span.lbl", `Dépenses à venir (${s.nbPrevus - (urs?.duMois.nb || 0)})`), el("b.num", fmtCents(s.aVenir - (urs?.duMois.total || 0)))]),
      s.carte ? el("div.split", [el("span.lbl", "💳 CB à débiter"), el("b.num", fmtCents(s.carte))]) : null,
      s.retenu.total ? el("div.split", [el("span.lbl", ["🔒 Retenu", el("br"), resumeRetenu(s.retenu)]), el("b.num", fmtCents(s.retenu.total))]) : null,
      el("div.foot", `Solde actuel ${fmtCents(s.actuel)} · départ ${fmtCents(c.solde_depart_cents)} le ${fmtDate(c.date_depart)}`),
    ]);
  }));

  if (ecritQuelquePart() && sauvegardeAFaire(jour)) aFaire.push(el("button.row", { onclick: () => navigate("/parametres") }, [
    el("span.ico", "💾"),
    el("span.row__main", [el("b", "Faire une sauvegarde de tes données"),
      el("small", derniereSauvegarde() ? `dernière le ${fmtDate(derniereSauvegarde())}` : "aucune sauvegarde sur cet appareil")]),
    el("span.go", "›")]));

  return screen(moisLabel(jour), {
    sub: `Situation au ${fmtDate(jour, { weekday: "long", day: "numeric", month: "long" })}`,
    actions: ecritQuelquePart() ? [btn("📥 Importer un relevé", { onClick: () => navigate("/import") })] : [],
    children: [
      el("div.accounts", panneaux),
      aFaire.length ? [el("div.sechead", el("h2", "À faire")), el("div.list", aFaire)] : null,
    ],
  });
}
