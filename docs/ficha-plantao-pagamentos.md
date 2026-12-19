# Ficha do plantão e baixas médicas

A ficha abre em consulta. Para alterar horários ou profissionais, desbloqueie a edição da Escala Geral. Adicionar médico sugere um trecho disponível. Quando o posto está completo, escolha qual alocação dividir. A troca de profissional mantém o intervalo e exige nova validação do vínculo e do acordo PJ. Uma vaga publicada continua sujeita às regras de candidatura.

## Liberação e baixa

Cada alocação PJ tem um acordo. A consulta `nv_staff_shifts.settlement` calcula a situação com os mesmos critérios usados na baixa e nos relatórios. O campo legado `payment_status` permanece como proteção contra edição de qualquer baixa líquida, inclusive parcial. Use `settlement.state` para exibição.

- À vista, a liberação normal exige o fim do intervalo do médico e aprovação operacional. Pendências de saída por GPS continuam bloqueando o pagamento.
- Para antecipar um pagamento à vista, um diretor ou coordenador de escalas autorizado deve justificar a liberação antes do fim do intervalo. A autorização vale para a alocação e o acordo registrados. Alterações relevantes exigem nova análise.
- A competência mensal segue a data de início da alocação. A baixa exige vencimento, encerramento e aprovação. Sem regra de vencimento, configure os prazos no financeiro.
- Para baixar em lote, abra Financeiro, escolha o período mensal e um médico. Confira os itens do mês filtrado, até 100 por operação. O lote baixa os saldos integrais dos itens mensais liberados. Para uma baixa parcial ou um comprovante individual, abra a ficha do plantão.
- Um saldo parcial mantém a indicação de atraso quando aplicável. A quitação exige saldo zero com evidência de pagamento. Registros divergentes ficam bloqueados para revisão.
- Para corrigir o valor de uma alocação paga, use o ajuste administrativo com justificativa. Estorne o excedente antes de reduzi-lo. Para trocar médico ou horário, estorne as baixas primeiro. As restrições de presença, aprovação, período e faturamento continuam valendo.

O registro é contábil. Nenhuma operação envia dinheiro ao banco ou registra repasse de OSS.

## Permissões

Todas as ações dependem de visualização do Financeiro. A matriz individual aceita as seguintes permissões no módulo `financeiro`.

| Ação | Permissão | Condições adicionais |
| --- | --- | --- |
| Consultar | `view` | Empresa autorizada |
| Alterar modalidade | `shift_terms` | Edição financeira |
| Autorizar antecipação | `shift_advance` | Concessão explícita a Diretor ou Coordenador de Escalas |
| Confirmar | `shift_confirm` | Edição financeira |
| Baixar lote | `shift_batch` | Concessão explícita e acesso para confirmar |
| Estornar | `shift_reverse` | Edição financeira e de configurações |
| Ajustar valor pago | `shift_adjust` | Edição financeira e de configurações |

Usuários com concessões antigas de edição fora do cargo podem precisar de concessão individual para as novas ações. Nenhum perfil foi alterado. O Portal Médico continua restrito às consultas que já possuía.

## Operação e testes

Aplicar `supabase/66_shift_settlement.sql` depois da 65, com backup verificado. Clientes anteriores precisam recarregar após a publicação. As chamadas antigas de alteração direta de pagamento perdem execução. A função `nv_settle_shifts` exige identificador por operação e versão do saldo para uma nova baixa. Os bloqueios seguem a ordem dos identificadores, e qualquer falha invalida o lote inteiro.

O laboratório `scripts/test-database.ps1` usa um PostgreSQL descartável. Os arquivos `realtime.lab.sql`, `shift-settlement.verify.sql` e `scripts/settlement.lab.mjs` são exclusivos do laboratório. O teste de interface usa `NVMED_SETTLEMENT_BROWSER=1` com `node scripts/interactive-coverage.browser.mjs` e serviços locais fictícios.
