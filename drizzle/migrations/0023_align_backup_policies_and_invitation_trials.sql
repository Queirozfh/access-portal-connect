ALTER POLICY "own active history" ON public.app_state_history TO authenticated USING (((account_id=(select auth.uid())::text) OR (account_id='main' AND (select auth.uid())='ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid)) AND (select public.can_export_financial_state((select auth.uid()))));
DO $migration$
DECLARE policy_row record; definition text; updated_definition text;
BEGIN
 FOR policy_row IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='app_state_daily_backup' AND cmd='SELECT' LOOP
  EXECUTE format('ALTER POLICY %I ON public.app_state_daily_backup TO authenticated USING (((account_id=(select auth.uid())::text) OR (account_id=''main'' AND (select auth.uid())=''ad46a5e7-af23-4cff-b190-ea6b6140013d''::uuid)) AND (select public.can_export_financial_state((select auth.uid()))))',policy_row.policyname);
 END LOOP;
 SELECT pg_get_functiondef('public.accept_business_workspace_invitation(uuid,uuid,text)'::regprocedure) INTO definition;
 updated_definition:=replace(definition, 'public.financial_access_context(v_workspace.owner_user_id)->>''status''<>''active''', 'public.financial_access_context(v_workspace.owner_user_id)->>''status'' NOT IN (''active'',''trialing'')');
 IF updated_definition=definition THEN RAISE EXCEPTION 'Expected invitation status check not found'; END IF;
 EXECUTE updated_definition;
END; $migration$;