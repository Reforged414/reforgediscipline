DROP POLICY IF EXISTS "Forums readable" ON public.forums;
REVOKE SELECT ON public.forums FROM anon, authenticated;
GRANT ALL ON public.forums TO service_role;

CREATE OR REPLACE FUNCTION public.community_get_forums()
RETURNS TABLE(id uuid, slug text, name text, description text, icon text, sort_order integer, post_count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT f.id, f.slug, f.name, f.description, f.icon, f.sort_order,
    (SELECT count(*) FROM public.posts p WHERE p.forum_id = f.id AND p.status = 'visible')
  FROM public.forums f
  WHERE (SELECT auth.uid()) IS NOT NULL
  ORDER BY f.sort_order
$function$;
REVOKE EXECUTE ON FUNCTION public.community_get_forums() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.community_get_forums() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.community_can_read_image(_path text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT (SELECT auth.uid()) IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.image_url = _path
      AND (p.status = 'visible' OR p.user_id = (SELECT auth.uid()))
  )
$function$;
REVOKE EXECUTE ON FUNCTION public.community_can_read_image(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.community_can_read_image(text) TO authenticated, service_role;

ALTER POLICY "Signed-in users read community images" ON storage.objects
TO authenticated
USING (
  bucket_id = 'community-images'
  AND (SELECT auth.uid()) IS NOT NULL
  AND public.community_can_read_image(name)
);
