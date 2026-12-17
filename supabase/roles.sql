-- Compta-Budget — droits par compte : « lecture » ou « ecriture »
--
-- Déjà appliqué sur la base en service (17/12/2026). À rejouer après schema.sql (et mfa.sql)
-- pour une nouvelle installation. Le script est rejouable.
--
-- Lecture : voir le compte et tout ce qui s'y rattache. Écriture : en plus, modifier.
-- Catégories, règles et taux URSSAF : lisibles par tous les connectés, modifiables par
-- quiconque peut écrire sur au moins un compte.
-- Les fonctions d'accès exigent aussi le code de double authentification quand l'utilisateur
-- l'a activé (prive.mfa_ok, créée avant ce script ; voir aussi mfa.sql).

create or replace function est_membre(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select prive.mfa_ok() and exists (select 1 from compte_membres where compte_id = c and user_id = auth.uid());
$$;

alter table compte_membres add column if not exists role text not null default 'ecriture'
  check (role in ('lecture', 'ecriture'));

create or replace function peut_ecrire(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select prive.mfa_ok() and exists (select 1 from compte_membres where compte_id = c and user_id = auth.uid() and role = 'ecriture');
$$;

create or replace function ecrit_quelque_part() returns boolean
language sql stable security definer set search_path = public as $$
  select prive.mfa_ok() and exists (select 1 from compte_membres where user_id = auth.uid() and role = 'ecriture');
$$;

create or replace function ajouter_membre(c uuid, email_membre text, role_membre text default 'ecriture') returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not peut_ecrire(c) then raise exception 'Accès refusé'; end if;
  if role_membre not in ('lecture', 'ecriture') then raise exception 'Rôle inconnu'; end if;
  select id into u from auth.users where lower(email) = lower(email_membre);
  if u is null then raise exception 'Aucun utilisateur avec cet e-mail'; end if;
  insert into compte_membres (compte_id, user_id, role) values (c, u, role_membre)
  on conflict (compte_id, user_id) do update set role = excluded.role;
end $$;

create or replace function changer_role_membre(c uuid, membre uuid, role_membre text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not peut_ecrire(c) then raise exception 'Accès refusé'; end if;
  if role_membre not in ('lecture', 'ecriture') then raise exception 'Rôle inconnu'; end if;
  if membre = auth.uid() then raise exception 'Tu ne peux pas changer ton propre rôle'; end if;
  update compte_membres set role = role_membre where compte_id = c and user_id = membre;
end $$;

create or replace function retirer_membre(c uuid, membre uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not peut_ecrire(c) then raise exception 'Accès refusé'; end if;
  if membre = auth.uid() then raise exception 'Tu ne peux pas te retirer toi-même'; end if;
  delete from compte_membres where compte_id = c and user_id = membre;
end $$;

drop function if exists membres_compte(uuid);
create function membres_compte(c uuid) returns table (user_id uuid, email text, role text)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role from compte_membres m join auth.users u on u.id = m.user_id
  where m.compte_id = c and est_membre(c);
$$;

revoke execute on function peut_ecrire(uuid), ecrit_quelque_part(), ajouter_membre(uuid, text, text),
  changer_role_membre(uuid, uuid, text), retirer_membre(uuid, uuid), membres_compte(uuid) from anon, public;
grant execute on function peut_ecrire(uuid), ecrit_quelque_part(), ajouter_membre(uuid, text, text),
  changer_role_membre(uuid, uuid, text), retirer_membre(uuid, uuid), membres_compte(uuid) to authenticated;

-- Tables d'un compte : lecture pour les membres, écriture pour les membres en « ecriture »
do $$
declare t text;
begin
  foreach t in array array['recurrences', 'operations', 'rapprochements', 'imports'] loop
    execute format('drop policy if exists %1$s_membres on %1$s', t);
    execute format('drop policy if exists %1$s_lire on %1$s', t);
    execute format('drop policy if exists %1$s_creer on %1$s', t);
    execute format('drop policy if exists %1$s_modifier on %1$s', t);
    execute format('drop policy if exists %1$s_supprimer on %1$s', t);
    execute format('create policy %1$s_lire on %1$s for select to authenticated using (est_membre(compte_id))', t);
    execute format('create policy %1$s_creer on %1$s for insert to authenticated with check (peut_ecrire(compte_id))', t);
    execute format('create policy %1$s_modifier on %1$s for update to authenticated using (peut_ecrire(compte_id)) with check (peut_ecrire(compte_id))', t);
    execute format('create policy %1$s_supprimer on %1$s for delete to authenticated using (peut_ecrire(compte_id))', t);
  end loop;
end $$;

drop policy if exists comptes_modifier on comptes;
create policy comptes_modifier on comptes for update to authenticated using (peut_ecrire(id)) with check (peut_ecrire(id));
drop policy if exists comptes_supprimer on comptes;
create policy comptes_supprimer on comptes for delete to authenticated using (peut_ecrire(id));

-- Tables communes
do $$
declare t text;
begin
  foreach t in array array['categories', 'regles', 'urssaf_taux'] loop
    execute format('drop policy if exists %1$s_connectes on %1$s', t);
    execute format('drop policy if exists %1$s_lire on %1$s', t);
    execute format('drop policy if exists %1$s_ecrire on %1$s', t);
    execute format('create policy %1$s_lire on %1$s for select to authenticated using (true)', t);
    execute format('create policy %1$s_ecrire on %1$s for all to authenticated using (ecrit_quelque_part()) with check (ecrit_quelque_part())', t);
  end loop;
end $$;
