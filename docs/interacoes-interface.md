# Interações do NV Med

Este guia complementa as [diretrizes de interface](UI_UX_GUIDELINES.md). Os exemplos usam os temas, a tipografia e o logotipo já distribuídos com a aplicação.

## Padrões para novas telas

- Use botões e links nativos. Em `src/app/interactions.css`, os controles acionáveis usam o ponteiro, os campos de digitação usam o cursor de texto e os controles bloqueados indicam indisponibilidade. Mantenha o cursor de precisão do mapa e o redimensionamento nativo dos campos. Um cartão estático não recebe ponteiro.
- Para ações assíncronas, use `AsyncButton` com `busy` ligado à operação e `disabled` ligado às demais restrições. Se o formulário tiver dois envios, identifique o botão acionado e desabilite os dois enquanto houver uma operação pendente. Preserve as verificações de permissão e os bloqueios no manipulador.
- `pendingLabel` descreve o processamento. O elemento original reserva o espaço do botão. A barra é indeterminada. Em formulários persistentes, use `useActionSuccess` e só chame `confirm()` no caminho de sucesso da resposta. Limpe a confirmação quando iniciar outra operação. Uma falha deve preservar o rascunho, reabilitar o envio e usar o erro público do fluxo.
- Se a ação fechar o diálogo ou navegar, mantenha o retorno imediato e a notificação existente. `ConfirmationDialog` mantém o indicador giratório e a proteção do provider. As ações sem operação assíncrona continuam com botões comuns.

```tsx
const feedback = useActionSuccess();

async function save() {
  if (saving || !canEdit) return;
  feedback.clear();
  setSaving(true);
  try {
    if (await savePreferences(changes)) feedback.confirm();
  } finally {
    setSaving(false);
  }
}

<AsyncButton type="button" className="nv-button" disabled={!canEdit}
  busy={saving} completed={feedback.completed} onClick={save}>
  Salvar preferências
</AsyncButton>
```

## Carregamento e movimento

`SessionSplash` acompanha a hidratação da sessão no layout autenticado. `BrandLogo` usa os vetores oficiais. A navegação interna preserva o layout. A abertura do login público e o Portal Médico permanecem independentes da hidratação da equipe.

`WorkspaceSkeleton` diferencia painel, calendário e listagens. `LoadingRows` atende às consultas internas. O conteúdo anterior só permanece durante uma atualização de mesmo escopo e acesso, inerte até terminar. Trocas de empresa, usuário, permissões ou período não devem mostrar resultados do contexto anterior.

Use `--nv-press` (120 ms), `--nv-control` (160 ms), `--nv-page` (220 ms) e `--nv-dialog` (280 ms). Para indicadores, associe a chave apenas ao valor exibido dentro do controle. Para listas, aplique `useResultsMotion` a um contêiner estável, com dados memorizados e o modo de visualização. Evite animar cada célula e remontar controles com foco. Preserve a preferência por movimento reduzido.

## Detalhes do dia

`ScheduleMonthGrid` e `ScheduleAllocationList` passam o botão de origem ao calendário. `ScheduleCalendarView` usa o mesmo `Dialog` das demais fichas. O botão do dia abre o resumo. Um posto previsto sem registro abre o turno. Alocações e vagas existentes continuam abrindo suas próprias fichas.

Passe `dayOrigin` apenas para o resumo do dia. Use `null` quando o acesso vier de um link sem origem visível. A Web Animations API mede a origem na abertura e no fechamento, usa transformação e opacidade e recorre a uma entrada ou saída curta quando o alvo deixou a área visível. Abaixo de 640 px o diálogo encosta na borda inferior. O navegador mantém o restante da página inerte, com rolagem bloqueada e retorno de foco ao fechar.

## Verificação

Execute `npm test`, `npm run lint` e `npx tsc --noEmit`. Para o cenário adicional no navegador, use o ambiente de teste local do projeto com Edge e Playwright, defina `NVMED_WORKSPACE_BROWSER=1` e `NVMED_INTERACTIONS_BROWSER=1` e execute `node scripts/doctor-directory.browser.mjs`. A API é fictícia e restrita ao loopback. As capturas ficam em `Import/_interactions`.

Confira a logo inicial, os placeholders com resposta lenta, a grade em 1440, 768, 390 e 360 px, o foco circular, Escape e a restauração da rolagem. Simule um erro 500 nas preferências, repita o envio e confira a quantidade de requisições, o tamanho do botão e a confirmação após resposta positiva.

## Auditoria visual de 17/12/2026

O contador da skill unslop-ui encontrou 159 candidatos antes e 157 depois. As ocorrências automáticas incluem rótulos, métricas e estados necessários. O escopo visual priorizou movimento e feedback.

| Regra | Antes | Depois | Mantidos |
| --- | ---: | ---: | ---: |
| U1, textos destacados | 54 | 55 | 55 |
| U6, estados compostos | 61 | 61 | 61 |
| U10, sinais de estado | 6 | 5 | 5 |
| U17, superfícies e sombras | 11 | 12 | 12 |
| U20, movimento decorativo | 3 | 0 | 0 |

- A prévia estática do login passou de “Atualizada agora” para “Exemplo de escala”. O exemplo não representa dados em tempo real.
- Foram mantidos os estados operacionais, códigos, horários, cores e títulos. A capitalização do dia e o foco do controle marcado também entram na contagem automática.
