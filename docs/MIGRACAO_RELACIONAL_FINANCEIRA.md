# Migração relacional dos dados financeiros

## Estado desta etapa

A migração `0021_financial_relational_projection.sql` cria projeções relacionais para lançamentos e pagamentos e as mantém na mesma transação em que `app_state` ou `business_workspace_state` é salvo. O JSON permanece como fonte oficial durante a transição. As tabelas de projeção não têm acesso para `anon` ou `authenticated`; apenas rotas de servidor com `service_role` podem consultá-las.

O escopo PF usa o identificador da linha de `app_state` e o perfil `PF`. O escopo PJ usa o UUID do espaço empresarial e o perfil `PJ`; a projeção lê somente `financeProfiles.PJ`. Assim, a etapa não mistura dados pessoais do titular com dados da empresa.

## Sequência de rollout

1. **Aplicar a migração em ambiente de teste.** As migrações pendentes devem ser aplicadas em ordem numérica: `0019`, `0020`, `0021` e `0022`. A `0021` instala gatilhos e uma função de backfill em lotes, mas não altera o formato usado pelo aplicativo para ler ou salvar dados.
2. **Backfill em lotes.** A função limita cada chamada a 200 contas/espaços e retorna o cursor para retomar o processamento. Exemplo no SQL Editor, repetindo a chamada com o valor de `next_cursor` até `has_more` ser `false`:

   ```sql
   select * from public.backfill_financial_projection('personal', '', 100);
   select * from public.backfill_financial_projection('business', '', 100);
   ```

   O valor de `next_cursor` precisa ser usado como segundo argumento nas chamadas seguintes. Não executar milhares de registros em uma única transação.
3. **Reconciliação.** Comparar, por escopo, contagens e somas de lançamentos e pagamentos entre JSON e projeção; investigar diferenças antes de avançar. Como ponto de partida, conferir a projeção por espaço:

   ```sql
   select scope_type, scope_id, profile, count(*) as entries,
          coalesce(sum(amount), 0) as amount_total,
          coalesce(sum(paid_amount), 0) as paid_total
   from public.financial_entries
   group by scope_type, scope_id, profile
   order by scope_type, scope_id;
   ```
4. **Leitura paralela.** Consultas de relatórios passam a comparar resultados do JSON e das tabelas relacionais, sem exibir ainda a projeção ao usuário.
5. **Corte gradual de leitura.** Habilitar relatórios relacionais por escopo, com retorno imediato ao JSON se houver discrepância.
6. **API por item.** Depois que a leitura estiver estável, criar operações transacionais por lançamento e pagamento, com controle de versão por registro. Só então reduzir o uso do endpoint que substitui o JSON inteiro e rever o limite atual de tamanho do estado.
7. **Manter recuperação.** Preservar backups JSON e o caminho de restauração até a validação completa e o período de observação definido.

## Limites conhecidos

- A projeção mantém lançamentos atuais (`items`) e os registros legados de renda/compra como registros de origem. A expansão histórica de cada parcela legada em ocorrências mensais deve ser feita no backfill, usando as regras já existentes no conversor do aplicativo.
- Esta etapa não substitui o JSON na interface, não reduz ainda o limite do payload e não resolve conflito de edições simultâneas por item. Ela estabelece a base de leitura e deixa gravações antigas compatíveis.
- O backfill e a reconciliação precisam ser executados e conferidos antes de qualquer relatório migrar para as tabelas novas.
