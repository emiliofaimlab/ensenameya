-- ============================================================================
-- L4 · Las academias «vitrina» del 15-sep sueltan a sus tutores
-- ============================================================================
-- `20260915180000` agrupó tutores INDEPENDIENTES en academias de escaparate
-- (`tutor_profiles.academy_id`), sin administrador, sin lista y con las
-- mentorías vendidas a nombre del tutor (`products.academy_id is null`).
--
-- El modelo de academias (L1–L4) le da otro significado a `academy_id`: «da
-- clases para la academia» → fuera del directorio `/tutores` (`tutors_public`,
-- `20261209190000`), sin «Mis pagos», sin crear mentorías propias (RA-03). Con
-- la vitrina dentro, sus tutores desaparecían del directorio aunque sus
-- mentorías siguieran en el catálogo. Decidido por Jose el 9-dic: se desligan.
--
-- Qué es una vitrina, sin nombres a mano (en prod no tienen por qué llamarse
-- igual que en dev): academia SIN administrador (`owner_id is null`), SIN nadie
-- en `academy_members` y SIN ninguna oferta propia (`products.academy_id`).
-- Una academia nueva dada de alta por A2 que aún espera administrador no tiene
-- tutores colgando de `tutor_profiles.academy_id` (entran por invitación), así
-- que el primer update no la toca aunque cumpla las tres condiciones.
--
-- Las vitrinas que quedan vacías pasan a `draft`: dejan de verse en
-- `/academias` (la RLS de academies solo enseña las activas) y se pueden
-- reactivar desde el admin. No se borra nada.
-- ============================================================================

update public.tutor_profiles tp
   set academy_id = null
 where tp.academy_id in (
   select a.id
     from public.academies a
    where a.owner_id is null
      and not exists (select 1 from public.academy_members m where m.academy_id = a.id)
      and not exists (select 1 from public.products p where p.academy_id = a.id)
 );

update public.academies a
   set status = 'draft'
 where a.status = 'active'
   and a.owner_id is null
   and not exists (select 1 from public.academy_members m where m.academy_id = a.id)
   and not exists (select 1 from public.products p where p.academy_id = a.id)
   and not exists (select 1 from public.tutor_profiles tp where tp.academy_id = a.id);
