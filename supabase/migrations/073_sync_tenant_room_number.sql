-- 073 — Keep tenants.room_number honest (fixes the "mess" across the app).
--
-- Rume, 2026-12-10: "whenever it's the room numbers, it's not dynamic in
-- terms of being updated across different properties, different landlords,
-- different. Sometimes tenant 1 might be struggling to do something again
-- with tenant 2. Just messy up and down like that."
--
-- Diagnosis: tenants.room_number is a free-text column from the pre-
-- properties/units world (migration 001). The structured world — tenancies
-- (status='active') → units(reference) → properties(name) — landed in 033
-- and is the real source of truth: unique indexes in 033/051 guarantee at
-- most one active tenancy per unit AND per tenant. But ~15 read sites
-- across the app still display tenants.room_number (financials, rent
-- summary, landlord activity feed, diary, contractor jobs, tenant portal,
-- maintenance, the tenant list) because it's cheaper than a JOIN. When
-- staff place a tenant in a room via the property page but tenants.
-- room_number was last set by a prior intake, the cache LIES for every
-- one of those surfaces.
--
-- Fix: a trigger on tenancies keeps the cache in sync with the active
-- tenancy, applied in both directions (insert/update/delete). After this
-- migration, every surface that reads tenants.room_number tells the same
-- story the structured model does. The column stays — dropping it is a
-- bigger surgery across 15 call sites that we defer to a later commit;
-- this trigger makes it trustworthy TODAY.

-- Backfill: existing rows' room_number should match their active tenancy.
UPDATE public.tenants t
   SET room_number = u.reference
  FROM public.tenancies ty
  JOIN public.units u ON u.id = ty.unit_id
 WHERE ty.tenant_id = t.id
   AND ty.status = 'active'
   AND (t.room_number IS DISTINCT FROM u.reference);

-- Any tenant with NO active tenancy loses the stale room_number.
UPDATE public.tenants t
   SET room_number = NULL
 WHERE t.room_number IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.tenancies ty
      WHERE ty.tenant_id = t.id AND ty.status = 'active'
   );

CREATE OR REPLACE FUNCTION public.sync_tenant_room_number()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  _unit_ref TEXT;
BEGIN
  -- Pick the operation's effective tenant_id + status for the branch.
  -- On DELETE there's no NEW, so we handle both.
  IF TG_OP = 'DELETE' THEN
    -- If the deleted tenancy was active, the tenant now has no active room.
    IF OLD.status = 'active' THEN
      UPDATE public.tenants
         SET room_number = (
           SELECT u.reference FROM public.tenancies ty
             JOIN public.units u ON u.id = ty.unit_id
            WHERE ty.tenant_id = OLD.tenant_id AND ty.status = 'active'
            LIMIT 1
         )
       WHERE id = OLD.tenant_id;
    END IF;
    RETURN OLD;
  END IF;

  -- INSERT or UPDATE: when the row ends up active, write its unit's reference.
  IF NEW.status = 'active' THEN
    SELECT u.reference INTO _unit_ref
      FROM public.units u
     WHERE u.id = NEW.unit_id;
    UPDATE public.tenants
       SET room_number = _unit_ref
     WHERE id = NEW.tenant_id
       AND (room_number IS DISTINCT FROM _unit_ref);
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status <> 'active' THEN
    -- The tenancy just ended. If no OTHER active tenancy exists, clear the cache.
    UPDATE public.tenants t
       SET room_number = (
         SELECT u.reference FROM public.tenancies ty
           JOIN public.units u ON u.id = ty.unit_id
          WHERE ty.tenant_id = NEW.tenant_id AND ty.status = 'active'
          LIMIT 1
       )
     WHERE t.id = NEW.tenant_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_tenant_room_number ON public.tenancies;
CREATE TRIGGER trigger_sync_tenant_room_number
  AFTER INSERT OR UPDATE OR DELETE ON public.tenancies
  FOR EACH ROW EXECUTE FUNCTION public.sync_tenant_room_number();
