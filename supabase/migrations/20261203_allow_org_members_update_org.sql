-- Permitir que cualquier miembro autenticado de la organización pueda actualizar los datos de su establecimiento
DROP POLICY IF EXISTS "org_update_admin" ON public.organizations;
DROP POLICY IF EXISTS "org_update_members" ON public.organizations;

CREATE POLICY "org_update_members" ON public.organizations
  FOR UPDATE TO authenticated
  USING (id = public.get_current_user_org_id())
  WITH CHECK (id = public.get_current_user_org_id());

-- Asegurar rol admin para jose.cataldo@redq.cl
UPDATE public.profiles
SET role = 'admin'
WHERE email = 'jose.cataldo@redq.cl';
