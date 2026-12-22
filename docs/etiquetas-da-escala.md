# Etiquetas da escala

## Uso

Em **Escala Geral → Geral → Etiquetas → Gerenciar etiquetas**, quem pode editar as configurações da própria empresa escolhe nome, cor, ordem, atribuição e visibilidade inicial. O mesmo catálogo fica em **Perfil da empresa → Etiquetas da escala**. A prévia usa os cartões diurno e noturno. A desativação oculta o selo sem apagar atribuições. Reative a etiqueta para voltar a usá-la. Os nomes precisam ser únicos na empresa, inclusive entre etiquetas desativadas.

O seletor **Geral** abre as visualizações **CLT**, **Prefeitura** e **Terceirizados**. Cada trecho aparece na Geral e na visualização do seu vínculo, mesmo com o selo oculto. Trechos sem vínculo aparecem apenas na Geral. O nome de uma etiqueta manual não classifica o plantão.

## Nomes das escalas

Quem pode editar as configurações da empresa encontra **Nomes das escalas** em **Perfil da empresa → Etiquetas da escala** e em **Escala Geral → Etiquetas**, na visualização que reúne todos os vínculos. Os quatro campos usam os nomes originais como referência. Escolha nomes diferentes, com até 32 caracteres cada. Para desfazer a personalização, use **Restaurar padrões** e **Salvar nomes**.

Os nomes ficam em `organizations.settings.scheduleViewNames` e só identificam as opções do menu e a região de resultados. A empresa continua usando os mesmos vínculos, regras de filtro e etiquetas. A Escala Master mantém seu nome. Não há migração adicional.

## Seleção de setores

Após escolher a unidade, selecione um setor para abrir a grade ou trocar diretamente de setor. Para combinar setores, use **Selecionar vários**, marque os desejados e clique em **Concluir**. **Limpar seleção** desmarca os itens em andamento. **Esc** ou um clique fora fecha a lista sem aplicar essas mudanças. **Selecionar todos** aplica imediatamente a seleção de todos os setores autorizados da unidade, inclusive os que forem adicionados depois.

## Ficha do plantão

Na **Visão geral**, confira o médico e o horário no cartão. Em um posto fracionado, cada trecho tem seus próprios controles. Desbloqueie a edição da escala para alterar os trechos permitidos.

1. Em **Vínculo**, escolha CLT, Prefeitura ou Terceirizado. Confira o trecho e a prévia dos selos e confirme em **Salvar vínculo**. A opção Terceirizado mantém as exigências do acordo PJ. Para uma vaga existente, o campo indica o **Vínculo previsto**.
2. Abra **Ver etiquetas** no mesmo cartão. Se a empresa já tiver etiquetas manuais ativas, o botão se chama **Editar etiquetas**.
3. Quem pode editar as configurações da empresa também vê **Gerenciar etiquetas** nesse painel. Use **Nova etiqueta** com a atribuição **Manual por trecho** ou **Reativar** para recuperar uma etiqueta desativada. O catálogo vale para toda a empresa.
4. Use **Voltar** para retornar ao mesmo trecho, marque as etiquetas desejadas e confirme em **Salvar etiquetas**. Criar ou reativar uma etiqueta não a atribui automaticamente a um novo trecho.

O formulário de criação e edição também mostra o vínculo junto aos campos principais.

## Regras de exibição

- **Automática** acompanha o vínculo do trecho. As empresas começam com CLT e Prefeitura. A visualização Terceirizados continua filtrando `pj`. Para identificar essa condição visualmente, crie uma etiqueta e selecione “Automática por vínculo · Terceirizados”.
- **Manual** é atribuída na ficha de um trecho já salvo. A gravação é independente do formulário do plantão. Cada ID de trecho tem suas próprias atribuições. Novos IDs não recebem cópias. Ao mudar uma etiqueta manual para automática, as associações manuais ficam inativas enquanto a regra automática vigorar.
- **Etiquetas** na Geral salva a seleção do usuário para aquela empresa ao escolher **Aplicar**. A seleção se aplica aos selos, sem mudar o conjunto de plantões ou a situação das vagas. Etiquetas criadas depois da seleção seguem o padrão da empresa. **Restaurar padrões** remove as preferências individuais dessa empresa.
- O cartão mostra a primeira etiqueta visível pela ordem configurada. Quando há mais, **+N** indica quantas outras estão visíveis. Abra o cartão por toque, clique ou teclado para consultar todas as etiquetas ativas do trecho na ficha. “Sem vínculo” continua como aviso neutro da falta de classificação. Vagas identificam o caráter previsto. Postos por criar não recebem etiqueta.

O contrato do médico, inclusive SCP, PJ e PF, não participa da escolha. As informações operacionais, contratuais e financeiras da ficha continuam disponíveis conforme as permissões existentes.

## Banco de dados

Aplique [70_schedule_labels.sql](../supabase/70_schedule_labels.sql) após a 69 no ambiente autorizado, antes de publicar a interface. A migração é transacional e de execução única. Ela cria os padrões para as empresas existentes e um gatilho para novas empresas. Não atualiza plantões, médicos, contratos ou regras da Master.

| Estrutura | Finalidade |
| --- | --- |
| `public.schedule_labels` | Catálogo por empresa, com chave, ordem, cor, regra, visibilidade e ativação |
| `public.schedule_label_preferences` | Escolha por empresa, usuário autenticado e etiqueta |
| `public.schedule_label_assignments` | Associação manual de etiqueta a um ID de plantão ou trecho da mesma empresa |
| `nv_label_private.history` | Histórico de alterações de configuração e atribuições com autor e data |

A leitura por `nv_schedule_labels` usa RLS e o escopo de `nv_staff_shifts`. A edição direta das tabelas não está liberada ao cliente. `nv_write_schedule_labels` chama uma função restrita no esquema privado. A sessão, a empresa, as permissões, a seleção, os vínculos e os IDs são verificados no servidor. Somente um usuário da empresa com edição de configurações pode alterar o catálogo. Atribuir exige edição da escala. A preferência exige apenas visualização e usa a identidade da sessão. Não exponha o esquema privado na API.

Para reverter a interface, volte à versão anterior da aplicação e mantenha as tabelas e o histórico. Não remova as tabelas para desativar uma etiqueta.

## Validação local

- `npm.cmd test`, `npm.cmd run lint`, `node_modules/.bin/tsc.cmd --noEmit` e `npm.cmd run build:local`.
- Execute `scripts/test-database.ps1 -PostgresBin <diretório bin do PostgreSQL 17>` para validar a sequência completa no cluster descartável. [schedule-labels.verify.sql](../supabase/schedule-labels.verify.sql) exige esse laboratório, usa dados fictícios de duas empresas e termina com rollback.
- Para o Edge, use a infraestrutura de [cobertura fracionada](cobertura-fracionada.md). O teste de etiquetas usa PostgreSQL em memória, com sessão e serviços de apoio simulados, e a mesma migração. Os arquivos ficam na pasta ignorada `Import`.

```powershell
npm.cmd install --prefix Import/_labels-lab --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.3.14
$env:NVMED_PGLITE_MODULE = (Resolve-Path 'Import/_labels-lab/node_modules/@electric-sql/pglite/dist/index.js').Path
node scripts/scheduleLabels.lab.mjs
$env:NVMED_GRID_BROWSER = '1'
$env:NVMED_COVERAGE_ARTIFACTS = 'Import/_labels-lab'
node scripts/interactive-coverage.browser.mjs
```
