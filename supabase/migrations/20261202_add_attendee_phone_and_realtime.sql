-- ============================================================================
-- PactaCloud v2.0.0: Contacto WhatsApp (phone) y Realtime Multi-Tenant
-- ============================================================================

-- 1. Agregar columna phone a public.attendees de forma idempotente
ALTER TABLE public.attendees
  ADD COLUMN IF NOT EXISTS phone TEXT;

-- 2. Habilitar REPLICA IDENTITY FULL para soportar filtros por organization_id en eventos DELETE
ALTER TABLE public.minutes REPLICA IDENTITY FULL;
ALTER TABLE public.action_items REPLICA IDENTITY FULL;

-- 3. Registrar minutes y action_items en la publicación supabase_realtime de forma idempotente
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'minutes'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.minutes;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'action_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.action_items;
    END IF;
  END IF;
END
$$;
