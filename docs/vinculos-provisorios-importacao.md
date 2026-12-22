# Vínculos provisórios das escalas importadas

A migration 35 permite registrar, mediante autorização explícita da administração,
o médico identificado na escala original mesmo quando seu cadastro ou
credenciamento está pendente. O profissional permanece pendente e o plantão fica
aguardando confirmação.

As exceções ficam em `import_assignment_authorizations`, sem acesso por `anon`,
`authenticated` ou `service_role`. Somente a execução privilegiada da importação
pode provisioná-las. A tabela tem RLS habilitada e não altera as políticas das
tabelas existentes.

Cada autorização vincula exatamente um posto existente a um médico e conserva
empresa, unidade, setor, especialidade, data, início, fim e contratação da fonte.
Também registra o hash do PDF, a base de identificação, a justificativa e a
possibilidade de revogação. Alterar esses campos não transfere a exceção para
outro posto ou profissional.

As validações preservam isolamento entre empresas, unidade e setor ativos,
especialidade, ausência de sobreposição e bloqueio documental configurado.
A exceção permite vínculo pendente e cancelamento. Confirmação e conclusão exigem
credenciamento regular. Nenhum cadastro é ativado, dado obrigatório é preenchido,
documento é aprovado, usuário Auth é criado ou pagamento é gerado pela exceção.

A tela de escalas consulta os médicos da empresa para apresentar o responsável
registrado, inclusive pendente. A seleção de novos responsáveis continua usando
o RPC de elegibilidade existente; o médico já registrado é preservado ao abrir
sua ficha.

Validação: `provisional-import-assignments.verify.sql`, incluída na suíte SQL até
a migration 35, testa escopo, revogação, acesso negado à tabela, cadastro
inalterado, plantão avulso, conflito de horário, tentativa de confirmação,
alteração de contratação, cancelamento e liberação do vínculo. Os dados de teste
são sintéticos e a transação é revertida.

As fontes, prévias, backups e o rollback dos vínculos reais ficam na área local
privada da execução, excluída do Git e da publicação da Vercel.

## Cobertura CLT e Prefeitura a partir da migration 71

A autorização de importação continua limitada aos dados da fonte. A escala
avalia separadamente cada trecho CLT ou Prefeitura (`concursado`). Um usuário
com permissão para criar ou editar escalas pode indicar um profissional com
referência em `doctors` da própria empresa, cadastro pendente ou ativo, unidade
vinculada e especialidade compatível. Continuam valendo o escopo da unidade e
do setor, a revogação da autorização provisória, os bloqueios documentais
configurados, os afastamentos e os conflitos de horário.

Essa cobertura não concede acesso ao portal, não ativa o cadastro e não
substitui o credenciamento para aprovação. Um plantão terceirizado do mesmo
profissional passa pela validação de credenciamento e acordo daquele trecho.
O modelo contratual do cadastro e as etiquetas permanecem independentes.

A troca para CLT ou Prefeitura não gera repasse, pedido de confirmação
contratual ou cobrança. A ficha exige confirmação para encerrar um acordo
anterior e o servidor preserva as restrições de pagamento e faturamento.
Uma estimativa de faturamento sem apuração é retirada na conversão. Plantões
apurados ou consolidados continuam protegidos. A migration não reclassifica
plantões existentes nem modifica autorizações de importação.

Execute `scripts/test-database.ps1` em ambiente descartável. A suíte
`external-shift-coverage.verify.sql` cobre a troca do vínculo do noturno,
as proteções de acesso, as revisões e o histórico de aprovação.
