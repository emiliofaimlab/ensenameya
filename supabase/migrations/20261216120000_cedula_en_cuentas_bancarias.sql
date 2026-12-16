-- ============================================================================
-- Reunión 16-dic · «cédula» en el formulario bancario.
--
-- Los 47 países que solo ofrecían TAX/PASS (todos de Wise por iban/aba/swift…)
-- pasan a ofrecer también CI (cédula de identidad). Emilio: «si estás en una
-- cuenta de Panamá y eres panameño, te va a pedir es tu cédula».
--
-- En estos países el documento NO viaja a ningún proveedor (comentario de
-- `20260910150000`: TAX y PASS existen porque `document_patterns` no puede
-- estar vacío; `wise-mapeo.ts` solo lo traduce en CO, UY y CR, y
-- `stripe-payout-mapeo.ts` no lo usa). Por eso CI lleva el MISMO patrón que TAX.
--
-- Solo filas con exactamente {PASS, TAX}: los países con tipos propios (CO, PE,
-- UY, CR, EC, PY, BR, AR, MX, CL) no se tocan.
-- ============================================================================

update public.payout_country_rules
   set document_patterns = document_patterns || jsonb_build_object('CI', document_patterns -> 'TAX')
 where document_patterns ? 'TAX'
   and document_patterns ? 'PASS'
   and (select count(*) from jsonb_object_keys(document_patterns)) = 2;
