# Valor por hora médica

Em **Financeiro → Valores de plantões**, cadastre a remuneração de uma hora. A regra pode valer para qualquer duração ou para uma duração específica. A interface aceita até 24 horas, com horas e minutos adicionais. O cálculo aparece na ficha da alocação assim que médico, horários e critérios estão definidos. A seção **Dados financeiros** mostra o valor final mesmo recolhida para perfis com acesso financeiro.

A regra segue a prioridade existente por posto, unidade, especialidade, turno, duração e modalidade assistencial. Uma regra detalhada vence a referência do posto quando os critérios empatam. A restrição de unicidade impede cadastrar concorrentes com o mesmo recorte. O sistema exibe **Valor padrão não configurado** quando não encontra uma regra e pode registrar a alocação PJ com valor em aberto. Um valor diferenciado depende de justificativa e representa o total fixo do segmento. Para registrar zero, a pessoa precisa confirmar e justificar.

## Acordos, baixas e relatórios

O acordo de cada alocação guarda a regra e seu recorte, o valor por hora, a duração considerada, o valor padrão, o diferenciado, o total, a origem, o responsável, a data e a justificativa aplicável. O histórico registra o acordo anterior e o novo. A mudança de regra afeta novas alocações. A alteração de duração de um acordo horário editável usa a tarifa registrada. Uma divergência em relação à duração específica ativa uma indicação de revisão. A troca explícita pela regra vigente exige uma alocação futura editável, confirmação e justificativa.

A duração usa a data operacional, os limites do próprio segmento e o fuso registrado na unidade ou no posto. Uma cobertura de 24 horas usa um período planejado que termina no dia seguinte. Um horário igual sem essa configuração é inválido. Uma vaga descoberta entre segmentos fica fora dos compromissos financeiros. O horário contínuo atribuído ao médico conta integralmente. O esquema atual carece de cadastro de pausas remuneradas ou não remuneradas dentro de uma alocação contínua. Check-in e check-out mantêm o fluxo de presença existente.

As regras de repasse continuam restritas a PJ. Contas a pagar, baixas, pagamentos parciais, exportações e relatórios usam os valores gravados nos plantões. A alteração de regra ou o redimensionamento comum preservam os valores consolidados. A correção administrativa existente continua auditada e conserva os valores efetivamente pagos. Contratos e repasses da OSS seguem o cálculo empresarial existente. A Escala Master consulta preços vigentes para novas ocorrências e mantém os totais fixos configurados. Ocorrências já geradas usam os próprios acordos.

## Migração e revisão administrativa

A migration `62_hourly_shift_pricing.sql` adiciona `hourly_cents` e mantém o valor total anterior em `amount_cents`. A conversão usa a duração registrada e só preenche a tarifa quando o resultado cabe exatamente em centavos e está no intervalo permitido. Regras sem duração, valores inconsistentes e divisões inexatas aparecem como **Revisão necessária**, com o total legado disponível para conferência. A revisão exige informar a tarifa aprovada. Referências antigas do posto são revisadas na configuração financeira do setor. Nenhuma linha de alocação, aprovação ou pagamento é escrita na aplicação da migration.

O [inventário de leitura](../supabase/hourly-shift-pricing.preflight.sql) identifica as regras conversíveis, as pendências e conflitos exatos de prioridade. O laboratório executa o inventário com dados sintéticos. Os números reais de conversão e pendências dependem da execução autorizada no ambiente de destino.

## Permissões e desempenho

As consultas usam a RPC financeira da empresa e a projeção autorizada da ficha. A aplicação calcula a prévia com as regras já carregadas, inclusive durante a troca de horário. A consulta de vencimento existente aguarda a pausa na digitação. O banco aplica a regra e arredonda o total uma vez, usando aritmética numérica. A revisão de tarifas grava uma linha de auditoria por mudança e a migration faz uma atualização restrita às regras conversíveis. O custo adicional por alocação é uma resolução de regra quando há novo acordo, além da consulta do intervalo. A geração da Master faz a resolução por nova ocorrência. O tamanho e a latência desse caminho no Supabase de produção dependem da validação após o inventário. [Funções no Supabase](https://supabase.com/docs/guides/database/functions) · [RLS no Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)

## Ativação e rollback

1. Confirme que o ambiente chegou à migration 61. Registre o commit e a versão publicados e execute o inventário de leitura. Confirme um backup restaurável do PostgreSQL, com cobertura dos acordos, baixas, catálogo e trilhas de auditoria.
2. Homologue o mesmo inventário e a migration em uma cópia descartável. Compare contagens e conteúdo financeiro antes e depois. Em produção, coordene a aplicação da migration e a publicação do build correspondente em uma janela controlada. Valide a raiz, a página de valores, a ficha e as permissões antes de reabrir as gravações.
3. Em incidente, suspenda gravações de regras, alocações, geração da Master e baixas no ambiente afetado. Preserve o estado pós-migration e o backup anterior. Antes de novas escritas, restaure as definições anteriores no laboratório a partir do commit-base e valide a compatibilidade com o build anterior. Após novas escritas, priorize uma correção incremental com a coluna e os snapshots preservados. Para restaurar o estado anterior, reconcilie novas alocações, baixas e outros lançamentos por identificador em uma cópia da restauração antes da troca de ambiente.

Para preparar a reversão, guarde as definições de `nv_save_shift_rate`, `nv_save_sector_with_finance`, `nv_resolve_shift_rate`, `nv_apply_shift_agreement`, `nv_prepare_shift_employment`, `nv_master_save_rule`, `nv_master_private.coverage_edit_agreement` e `nv_master_private.generate_rule` do banco anterior. As colunas adicionais da projeção `nv_staff_shifts` são opcionais para o build antigo. Remover a migration do histórico ou publicar somente o build anterior deixaria as regras por hora em um estado incompatível com a lógica de preço total.

## Verificação

- `npm test`, `npm run lint`, `npx --no-install tsc --noEmit` e `npm run build:local`.
- `scripts/test-database.ps1` instala o esquema em loopback. O cenário horário semeia regras legadas antes da migration e confirma conversão, auditoria, cobertura, repasse, Escala Master e permissões em dados sintéticos.
- `NVMED_HOURLY_PRICING_BROWSER=1` executa o cenário de navegador em `scripts/interactive-coverage.browser.mjs`, com Auth e RPCs de teste em loopback. As capturas comprovam apresentação e interação. A persistência e as políticas são verificadas no teste PostgreSQL.

## Arquivos alterados

| Área | Arquivos |
| --- | --- |
| Interface | [Valores de plantões](../src/app/(dashboard)/configuracoes/valores-plantoes/page.tsx), [Escala](../src/app/(dashboard)/escala/page.tsx), [Financeiro](../src/app/(dashboard)/financeiro/page.tsx), [Dados financeiros](../src/components/schedule/ShiftFinancialDetails.tsx), [Setor](../src/components/schedule/SectorEditorDialog.tsx), [Escala Master](../src/components/schedule/MasterRuleEditor.tsx), [Candidaturas](../src/components/schedule/ShiftSelectionPanel.tsx) |
| Cálculo e dados | [Prévia e seleção](../src/lib/shiftPricing.ts), [Tipos](../src/types/index.ts), [Serviço Supabase](../src/services/supabaseService.ts), [Migration 62](../supabase/62_hourly_shift_pricing.sql), [Inventário](../supabase/hourly-shift-pricing.preflight.sql) |
| Verificação | [Testes unitários](../scripts/shiftPricing.test.mjs), [Suíte de navegador](../scripts/interactive-coverage.browser.mjs), [Laboratório SQL](../scripts/test-database.ps1), [Cenários financeiros SQL](../supabase/hourly-shift-pricing.verify.sql) |
| Documentação | [Financeiro empresarial](atualizacao-plantoes-financeiro.md), [Banco de dados](../supabase/README.md) e este guia |
