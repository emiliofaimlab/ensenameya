-- ============================================================================
-- El tutor ve el nombre del alumno de una clase ASIGNADA aún sin pagar
--
-- `tutor_students` (versión viva: 20261017190000) solo da la identidad del
-- alumno con una reserva viva, y `pending_payment` no lo es: en el carrito es
-- una retención de minutos, no una relación. Pero la clase que asigna la
-- academia (RA-24/25, `bookings.mandatory`) nace `pending_payment` cuando es de
-- pago y NO caduca (`expire_stale_bookings` la salta): el tutor la tiene en su
-- agenda con día y hora, y la veía «con Alumno».
--
-- Se añade ese caso y solo ese: un `pending_payment` normal sigue anónimo.
-- Misma firma → `create or replace` es seguro (regla 12) y conserva los grants;
-- se reponen igual por si acaso.
-- ============================================================================

create or replace function public.tutor_students(p_student_id uuid default null)
returns table (
  student_id  uuid,
  full_name   text,
  avatar_path text,
  timezone    text
)
language sql
stable
security definer
set search_path = ''
as $$
  -- Sirve a las dos pantallas: sin argumento devuelve TODOS los alumnos del
  -- tutor (el listado resuelve los nombres de una vez, no uno por reserva) y
  -- con argumento, uno solo (la ficha de N-14). El filtro de relación es el
  -- mismo en ambos casos: pasarle un uuid cualquiera no salta el `exists`.
  select p.id, p.full_name, p.avatar_path, p.timezone
    from public.profiles p
   where (p_student_id is null or p.id = p_student_id)
     and exists (
       select 1
         from public.bookings b
        where b.tutor_id   = (select auth.uid())
          and b.student_id = p.id
          and (
            b.status in ('pending_acceptance', 'confirmed', 'in_progress', 'completed')
            or b.completed_at is not null   -- reembolsada DESPUÉS de darse
            -- RA-24/25 · la clase que asignó la academia, aún sin pagar: no
            -- caduca y ya está en la agenda del tutor con día y hora.
            or (b.status = 'pending_payment' and b.mandatory)
            -- P48 · el cupo de una grupal que se llegó a cobrar, aunque luego
            -- se diera de baja: el tutor ya lo vio en la lista de inscritos.
            or (b.pricing_model = 'group'
                and exists (
                  select 1 from public.payments py
                   where py.booking_id = b.id
                     and py.status in ('paid', 'partially_refunded', 'refunded')
                ))
          )
     );
$$;
comment on function public.tutor_students(uuid) is
  'N-13/N-14: identidad mínima del alumno (nombre, foto, zona horaria) para el tutor que comparte con él una reserva viva, una clase asignada por la academia aún sin pagar (RA-24/25, mandatory + pending_payment), o (P48) un cupo grupal que se llegó a cobrar aunque luego se diera de baja. SECURITY DEFINER con columnas explícitas porque `profiles` es own-only y su grant de select es de tabla entera.';

revoke execute on function public.tutor_students(uuid) from public;
revoke execute on function public.tutor_students(uuid) from anon;
grant  execute on function public.tutor_students(uuid) to authenticated;
