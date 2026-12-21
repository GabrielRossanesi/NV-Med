# Confirmações, avisos e presença

## Confirmação por alocação

O Portal Médico abre **Minha agenda** com as pendências do mês escolhido. O sino também alcança alocações de outros meses. A consulta `nv_portal_schedule` identifica o titular aprovado e devolve a origem e a revisão do trecho. A confirmação é ciência da alocação. Ela não registra entrada, saída ou prestação de serviço.

A ação usa `nv_approve_shift` com o identificador do trecho, revisão e `administrative=false`. A função existente trava a linha, confere a titularidade e a revisão e rejeita vagas e cancelamentos. O gatilho altera a origem para `doctor`, confirma a situação pendente e grava o histórico. A interface consulta a agenda novamente. A confirmação posterior de trecho já aprovado continua opcional. Vale a origem atual, preservando a anterior no histórico.

O painel **Confirmações de plantões** separa os pendentes dos aprovados por período e mostra a origem de cada trecho. Um médico pode estar escalado sem conta de portal. Nesse caso a equipe vê a pendência, mas não há destinatário para um aviso pessoal.

O fim no fuso do trecho continua sendo a referência da rotina automática. Se ativada, ela verifica a elegibilidade e o corte de ativação, em lotes de até 200 a cada cinco minutos. O relógio do navegador não muda a aprovação. Não houve alteração de prazo, edição retroativa, histórico ou pagamento. Ver [Aprovação de plantões](aprovacao-plantao.md).

## Central de notificações

| Evento | Quem recebe | Ação |
| --- | --- | --- |
| Alocação pendente ou nova revisão que exige confirmação | Médico titular com acesso | Ver o trecho na agenda |
| Alteração de data, horário ou unidade | Médico titular | Conferir os dados atuais e confirmar se necessário |
| Cancelamento | Médico titular | Abrir o cancelamento. Quando o vínculo foi removido, consultar a agenda da data original sem acessar a nova alocação |
| Entrada ou saída pendente de revisão | Coordenação autorizada da empresa, exceto o próprio médico e o solicitante | Abrir o trecho com o formulário da solicitação |

O gatilho das alocações participa da transação de escrita. A central reconcilia pendências já existentes e solicitações de presença a partir de registros persistidos na leitura autenticada. Usa uma chave única por destinatário e revisão ou solicitação. Uma mudança que exige nova confirmação gera um único aviso. A leitura revalida origem, vínculo, empresa e estado da solicitação. A indicação para confirmar desaparece após a aprovação. O aviso informativo de mudança pode continuar visível enquanto for a revisão atual.

**Marcar como lida** altera apenas a leitura do destinatário. O contador considera todos os avisos visíveis não lidos, inclusive os que ainda não foram carregados na lista. A pendência documental agregada continua separada. Os avisos não levam coordenadas nem disparam envios externos.

## Check-in / Check-out

Na rota `/escala/check-in`, o servidor exige acesso à empresa ativa e `escala.approve`. Confere a associação de unidade, setor, plantão e médico à empresa. O modelo atual autoriza a coordenação da empresa inteira. Não existe lista de unidades permitidas por colaborador. Uma futura limitação a determinadas unidades da mesma empresa exigiria uma regra de acesso compartilhada também pelas demais consultas de presença.

A data inicial usa o dia de cada unidade e inclui a noite anterior quando o trecho cruza a meia-noite. O grupo Encerrados considera a saída registrada ou o término previsto, sem inferir uma saída. Os alertas de falta, atraso e saída antecipada vêm da regra existente em `attendance_details`. As últimas 12 movimentações usam o horário efetivo dos registros do recorte. O detalhe consulta somente a alocação selecionada e reutiliza o mapa e o fluxo de revisão. O mapa depende de pontos existentes. Não há nova captura de GPS.

O canal privado `nv-staff` sinaliza alterações sem transportar dados do registro. A página também reavalia o horário a cada minuto enquanto visível. A última atualização indica a consulta bem-sucedida. A ficha conserva o atalho original. Ver [Controle de presença](controle-de-presenca.md).

## Validação local

A interface depende das RPCs das migrações 67 e 68, aplicadas nessa ordem antes do deploy. O laboratório descartável de `scripts/test-database.ps1` executa `supabase/operations.verify.sql` com dados fictícios e rollback. Ele verifica permissões, confirmação, avisos, revisão de presença e os argumentos dos eventos privados. As identidades e o transporte dos eventos são simulados. A validação de login e entrega por WebSocket requer uma instância isolada do Supabase.

Para reproduzir o navegador, defina `NVMED_OPERATIONS_BROWSER=1` e execute `node scripts/interactive-coverage.browser.mjs` com Edge e Playwright já disponíveis. O cenário usa serviços de loopback, duas abas, dados fictícios e um sinal de reconexão para testar a atualização sem recarregar. Os testes de regras ficam em `scripts/shiftActions.test.mjs`.

### Revisão visual

Frontend Design e Unslop UI foram usadas com o guia do NV Med. O contador abaixo cobre a agenda e a central antes e depois, com a nova página e o formulário de revisão extraído incluídos no resultado final.

| Regra | Antes | Depois | Mantidos |
| --- | ---: | ---: | ---: |
| U2 numeração | 2 | 2 | 2 |
| U6 separadores | 2 | 7 | 7 |

Os dois sinais de U2 pertencem à formatação da data. Os separadores de U6 identificam data, horários e local do trecho. O rótulo genérico “Confirmado” deu lugar à origem da aprovação ou a “Escalado” quando indica apenas a situação da escala.
