# InfinitePay no Meu Patrimônio

## Estado inicial

O checkout fica desligado por padrão. Não há sandbox na API Checkout Integrado da InfinitePay: criar um link ativo permite que o cliente pague de verdade. A integração do aplicativo é avulsa; os planos mensais e anuais não renovam automaticamente.

## Configuração no ambiente do servidor Lovable

Cadastre os valores no ambiente/segredos do servidor, nunca em arquivos `VITE_*`, no navegador ou em mensagens:

- `INFINITEPAY_ENABLED=false` — manter assim até a revisão do fluxo.
- `INFINITEPAY_HANDLE=sua-infinite-tag` — use a InfiniteTag informada à equipe, sem `$`.
- `INFINITEPAY_API_KEY` — chave criada em Configurações do Checkout da conta InfinitePay. Trate como segredo; não a salve no Git.
- `PUBLIC_APP_URL=https://access-portal-connect.lovable.app` — origem HTTPS pública do app, sem query ou fragmento.

O servidor também precisa das configurações Supabase já usadas pelo projeto, incluindo `SUPABASE_SERVICE_ROLE_KEY`. A API Key deve pertencer à mesma conta da InfiniteTag e só é lida pelo servidor.

## Banco de dados

Antes de habilitar o checkout, aplique em ordem as migrações versionadas no repositório:

1. `drizzle/migrations/0013_infinitepay_paid_plan_activation.sql`
2. `drizzle/migrations/0014_infinitepay_auth_sync_marker.sql`

Elas criam os pedidos de pagamento e a função `confirm_infinitepay_payment`, acessível somente ao `service_role`. A função estende o prazo do mesmo plano quando houver uma assinatura ativa e é idempotente.

## Fluxo e segurança

- O usuário autenticado escolhe um plano ativo; preço, duração e nível vêm do catálogo do servidor, nunca do navegador.
- O servidor grava um pedido individual e cria um link com uso único e validade de 72 horas.
- O retorno do navegador não libera o plano. Tanto o retorno quanto o webhook consultam `payment_check` na InfinitePay, conferem o identificador do pedido e os valores, e só então chamam a função do banco.
- O webhook da InfinitePay não tem assinatura digital. Por isso, o endpoint público trata o payload apenas como referência e confirma tudo diretamente com a API da InfinitePay.
- A ativação atualiza a expiração da sessão Supabase do usuário. O nível 5 permanece a única forma de obter os recursos PJ.

## Habilitação

Após conferir as migrações, as URLs públicas e a conta InfinitePay, altere `INFINITEPAY_ENABLED` para `true`. Não faça um pagamento de teste antes dessa revisão: a InfinitePay não fornece sandbox para esse checkout e o mínimo real é R$ 1,00.

Referência: [Documentação oficial do Checkout Integrado InfinitePay](https://www.infinitepay.io/checkout-documentacao).
