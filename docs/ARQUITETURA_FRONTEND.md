# Organização gradual do frontend

O aplicativo mantém scripts clássicos para preservar a interface existente e o fluxo do Lovable. A divisão por arquivos é incremental: módulos de domínio expõem as funções de tela no escopo global e compartilham o estado carregado pelo `bridge.js`. A ordem dos scripts em `public/meu-patrimonio/index.html` é parte do contrato.

## Módulos atuais

- `bridge.js`: sessão, persistência, chamadas ao servidor e compartilhamento do estado.
- `app.js`: inicialização, navegação, ações comuns e coordenação das telas.
- `financial-entries.js`: despesas, orçamento, lançamentos de entrada/saída e tabela de itens.
- `financial-installments.js`: compras parceladas, recorrências, previsão e linha do tempo.
- `financial-assets.js`: tela de patrimônio, tabela de ativos e histórico de saldos.
- `financial-reports.js`: relatórios pessoais e gráficos de distribuição.
- `financial-collections.js`: faturas, reembolsos, rateios e resumo por pessoa.
- `business-profile.js`, `business-reports.js` e `business-workspaces.js`: perfil e operações PJ.
- `admin-access-search.js`: filtros e paginação do painel de acessos.

Os módulos de página dependem de funções comuns como `db`, `selected`, `money`, `esc`, `save` e `render`, carregadas pelo bridge ou por `app.js`. Novas telas não devem copiar essas regras. A próxima etapa é extrair ações e regras financeiras para serviços de domínio sem mudar a fonte de dados durante a migração relacional.

O service worker precisa incluir qualquer novo arquivo referenciado pelo HTML em `APP_FILES` e receber uma nova versão de cache; do contrário, instalações PWA podem servir a página sem carregar um dos módulos.
