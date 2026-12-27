ALTER TABLE public.admin_password_credentials ADD COLUMN recovery_hash text;
GRANT UPDATE ON public.admin_password_credentials TO service_role;