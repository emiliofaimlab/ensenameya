-- ============================================================================
-- Enséñame Ya — `academia_tutor()`: la ficha editable de un tutor de la academia
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- La ficha `/academia/tutores/[id]` (PLAN-CIERRE-ACADEMIAS, L1) leía
-- `tutor_profiles` y `tutor_categories` con el cliente del usuario, y la RLS de
-- las dos solo enseña tutores APROBADOS. Un tutor recién invitado —justo el que
-- la academia quiere preparar antes de que EY apruebe su identidad— salía con
-- el formulario vacío. `service_role` no es salida: no tiene grant sobre
-- `tutor_profiles` (regla de oro 9).
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · Pasa por `academia_puerta` como todas las `academia_*`, y solo devuelve un
--   tutor cuyo `tutor_profiles.academy_id` es esta academia: un id de otra
--   academia devuelve cero filas, no un error (la pantalla lo pinta como 404).
-- · Solo las columnas de la ficha pública que edita `academia_editar_tutor`
--   (20261209160100). Nada de documentos ni de datos de cobro.
-- ============================================================================

create or replace function public.academia_tutor(p_academy uuid, p_tutor uuid)
returns table (
  display_name text,
  headline text,
  bio text,
  avatar_path text,
  categorias uuid[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);

  return query
  select tp.display_name,
         tp.headline,
         tp.bio,
         tp.avatar_path,
         coalesce(
           (select array_agg(tc.category_id order by tc.category_id)
              from public.tutor_categories tc
             where tc.tutor_id = tp.profile_id),
           '{}'::uuid[])
    from public.tutor_profiles tp
   where tp.profile_id = p_tutor
     and tp.academy_id = p_academy;
end;
$$;

comment on function public.academia_tutor(uuid, uuid) is
  'A3 · §5 Tutores · ficha pública editable (display_name, headline, bio, avatar_path, categorías) de un tutor de ESTA academia, aprobado o no. Pasa por academia_puerta.';

revoke execute on function public.academia_tutor(uuid, uuid) from public, anon;
grant  execute on function public.academia_tutor(uuid, uuid) to authenticated;
