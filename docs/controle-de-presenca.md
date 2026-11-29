# Controle de presença

## Configuração da unidade

Abra **Unidades → Controle de presença**. Revise o endereço, confirme o marcador e salve as regras da unidade. O preenchimento de CEP consulta o ViaCEP. A busca do endereço público completo usa o Photon quando `NVMED_UNIT_GEOCODER=photon-demo` está habilitado. O endereço fica no cadastro de presença e pode ser diferente do endereço administrativo, por exemplo quando o acesso da equipe é por outra portaria. Ajuste coordenadas e raio manualmente se a busca estiver indisponível. A opção **Mostrar ruas** carrega o mapa-base do OpenStreetMap sob demanda.

Novas configurações sugerem raio de 150 m, precisão de 50 m, antecedência de 30 min para check-in, atraso de 10 min e saída antecipada de 5 min. A abertura e o fechamento da janela de check-out começam em 30 min. As regras mantêm os limites anteriores do banco de 25 a 5.000 m e precisão de 5 a 200 m. Janelas são limitadas a 180 min. As configurações existentes mantêm os seus valores de raio e precisão. A tolerância antiga alimenta a abertura do check-in e os limites do check-out.

## Registro e revisão

O Portal captura localização na ação explícita do médico em um plantão presencial confirmado que exija validação. O SQL verifica ownership, credenciamento, janela no fuso da unidade, coordenadas, precisão e distância Haversine. Se a margem de precisão interceptar a borda, o Portal pede nova captura. O servidor usa o horário próprio. A chave do evento por alocação, o bloqueio da linha do plantão e o índice da fila evitam registros repetidos. Check-in tardio é aceito até o fim da alocação. Check-out mantém confirmação independente da coordenação antes da conclusão. Nas unidades configuradas com geolocalização opcional, o registro prescinde de GPS.

Cada alocação mantém seus próprios registros, também ao atravessar a meia-noite e ao compor um posto dividido. O mapa da ficha usa a posição da unidade e o raio guardados no evento. A versão da configuração vigente no início do trecho governa as janelas. Registros históricos sem snapshot aparecem com os dados existentes. A ausência de configuração ou de cobertura histórica de presença não cria pendências retroativas. Uma declaração GPS legada sem localização continua sem marcador.

A revisão de solicitações usa a permissão `escala.approve`. A regularização direta exige também `escala.edit_past`, profissional e alocação correspondentes, justificativa e horário efetivo no fuso da unidade. O responsável não pode revisar a própria presença. A alteração registra o autor, o horário da operação, o valor anterior e o atual. O histórico da escala inclui os horários e origens, e os detalhes protegidos preservam a trilha anterior, inclusive evidências GPS. A regularização direta preserva a situação, a aprovação e os valores do plantão. A revisão da declaração de saída mantém os bloqueios e a transição de conclusão já existentes.

## Acessos e uso dos dados

| Informação | Acesso |
| --- | --- |
| Meus horários e decisão de revisão | Médico titular, no Portal |
| Presença da equipe, coordenadas, detalhes e fila | Coordenação autorizada da empresa |
| Regularização com histórico | Coordenação autorizada com permissão de ajuste retroativo |
| Configuração e geocodificação de unidade | Perfil autorizado a editar unidades na empresa |
| Telefone na ficha | Acesso de escala e permissão vigente para ler dados pessoais do médico |
| Exportação operacional | Coordenação autorizada. CSV e XLSX sem coordenadas |

Não há captura contínua nem uso do IP como localização. O mapa de presença é desenhado localmente e não consulta tiles. A consulta opcional do Photon envia somente campos do endereço público da unidade. A camada opcional de ruas é exclusiva do mapa de configuração e tem atribuição visível. Bases públicas operam em regime de melhor esforço, com limites e sem SLA. O Photon usa consulta explícita, cache de sete dias e alternativa manual. Não há contratação nem serviço dedicado. O link do WhatsApp contém o telefone normalizado e abre a conversa para o usuário enviar, se desejar. [Photon](https://github.com/komoot/photon#demo-server) · [Política de tiles OSM](https://operations.osmfoundation.org/policies/tiles/) · [Conversa por WhatsApp](https://faq.whatsapp.com/5913398998672934/?locale=pt_BR)

Coordenadas não entram nos relatórios, no histórico geral nem em analytics. A coordenação deve definir prazo de retenção das evidências precisas conforme sua finalidade, política de privacidade e obrigação de guarda. A migration não aplica exclusão automática. A revisão de retenção deve incluir backups e as versões de regularização. O navegador recebe posição declarada pelo dispositivo, que não constitui prova antifraude por si só. [LGPD, arts. 6º, 15, 16 e 46](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm)

## Relatórios e desempenho

A área **Escala → Presença** filtra dados operacionais por empresa ativa, unidade, setor, médico, período e estado. Indicadores em **Pendências** usam uma consulta agrupada por recorte e levam ao relatório. As diferenças de horas são para conferência. A presença permanece separada de horas aprovadas, faturáveis e pagáveis. A exportação suporta até 2.000 plantões ou 4 MB por arquivo, com datas e horários no fuso da unidade.

Antes, a página da unidade consultava a configuração mesmo com a seção fechada. Agora essa abertura faz zero consultas de configuração até a expansão. A Escala Geral continua sem consultar coordenadas na abertura. A ficha consulta a presença uma vez por posto ao abrir o painel, reaproveita o resultado ao alternar com Cobertura e carrega o mapa em um trecho separado de JavaScript. O painel do Dashboard usa uma requisição agrupada e dispensa polling. Monitore tempo e payload por empresa na prévia antes de liberar. Não extrapole medições locais para Vercel e Supabase.

## Publicação e rollback

1. Confirme o ponto de partida na homologação e verifique a migration 60. Compare contagens de configurações, presenças e solicitações antes e depois da migration 61, sem incluir coordenadas nos logs. Verifique também o acesso da coordenação, do médico e de outra empresa.
2. Antes de produção, prepare um backup aprovado, valide sua restauração em ambiente isolado e confirme autorização. Aplique a migration 61 antes de promover o frontend. Valide a fila antiga e uma configuração sem GPS em homologação.
3. Para voltar a interface, promova o deploy anterior e preserve a migration aditiva e seus dados. A versão anterior continua lendo os contratos legados. A aprovação de solicitações manuais na interface anterior exige reativar o frontend novo para informar o horário efetivo.
4. Se for indispensável voltar os contratos SQL, pause a gravação de presença e prepare uma migration corretiva com os corpos anteriores. Preserve as colunas, a auditoria, as versões e o resultado `without_location` enquanto houver dados novos. Teste o retorno em uma cópia restaurada. Remover colunas ou restaurar um backup por cima da base ativa pode perder registros posteriores ao backup.

## Implementação e verificação

- Banco e laboratório em `supabase/61_attendance_geolocation.sql`, `supabase/attendance-geolocation.verify.sql` e `scripts/test-database.ps1`.
- Ficha, portal e configurações em `src/app/(dashboard)/escala/page.tsx`, `src/components/Dialog.tsx`, `src/components/schedule/ShiftAttendancePanel.tsx`, `PresencePanel.tsx`, `UnitAttendanceSettings.tsx` e `AttendanceMap.tsx`.
- Relatório e dashboard em `src/app/(dashboard)/escala/presenca/page.tsx`, `src/app/(dashboard)/relatorios/page.tsx`, `src/app/(dashboard)/dashboard/page.tsx`, `AttendanceIndicators.tsx`, `AttendanceReport.tsx`, `src/app/api/reports/attendance/route.ts` e `src/lib/attendanceReportExport.ts`.
- Contato e geocodificação em `src/components/DoctorPhoneContact.tsx`, `DoctorProfileFields.tsx`, `DoctorAddressFields.tsx`, `src/lib/doctorPhone.ts` e `src/app/api/units/geocode/route.ts`.
- Execute a suíte do aplicativo com `npm test`. O cenário de Edge usa `NVMED_ATTENDANCE_BROWSER=1` e `node scripts/interactive-coverage.browser.mjs`, com Playwright e dados de loopback. O modo de presença valida os contratos de integração com respostas sintéticas. A suíte SQL testa o comportamento real das RPCs.
