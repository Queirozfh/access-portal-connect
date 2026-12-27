export async function securityHash(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function recordSecurityEvent(request: Request, event: string, userId: string | null = null) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { error } = await supabaseAdmin.from('security_access_events').insert({
    user_id: userId, event: event.slice(0, 80), request_path: new URL(request.url).pathname.slice(0, 160),
    ip_hash: await securityHash(request.headers.get('cf-connecting-ip') || 'unknown'),
  });
  if (error) throw new Error('Não foi possível registrar a verificação de segurança.');
}
