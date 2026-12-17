# ScoutDesk — correção 1.2.1

Dashboard pessoal para importar JSONs de rodadas do Sofascore, organizar ligas e temporadas, explorar atuações, comparar clubes e criar seleções de jogadores e recortes de partidas.

## Requisitos

- Node.js 20.9 ou superior (recomendado Node 22)
- npm
- Navegador moderno com IndexedDB

## Instalação e início

```bash
npm install
npm run dev
```

Abra o endereço local mostrado pelo Next.js (normalmente `http://localhost:3000`). Para gerar uma compilação de produção:

```bash
npm run typecheck
npm test
npm run build
npm start
```

## Correção 1.2.1

- A métrica “Nota da última rodada” agora usa a rodada numericamente mais alta já importada na temporada ativa, sem depender da ordem em que os arquivos foram importados.
- Jogador sem participação ou sem nota nessa rodada aparece com “—”; não herda a nota de uma rodada anterior.
- A lista informa qual é a rodada mais recente usada no cálculo.
- Testes cobrem importações em ordem decrescente, ausência do atleta na rodada mais recente e ausência de nota nessa rodada.

## Atualizações da versão 1.2

- Rankings de clubes por gols no 1º tempo, 2º tempo, gols nos acréscimos de 90+ e faixas de minutos.
- Cores primária/secundária de cada clube preservadas da exportação e identificadas também pelo ID Sofascore.
- Coluna de nota redundante removida da lista de jogadores; a métrica escolhida só aparece como coluna quando não duplica a média de nota.
- Reservas do onze ideal limitadas por posição à quantidade de titulares; checkboxes permitem selecionar quem sai e quem entra.
- Paginação de 25 linhas em Jogadores e Seleções.

## Primeiro uso

1. Instale o arquivo em `userscripts/` no Tampermonkey usando **Criar novo script** ou a opção de importar arquivo. Deixe o script habilitado.
2. Abra a página de uma liga no Sofascore; escolha o número da rodada no painel do exportador e baixe o JSON. O snapshot da classificação é opcional.
3. Cadastre a liga uma vez. Na tela da liga, clique **Importar rodada** (ou selecione a liga ativa e use o botão no cabeçalho).
4. Selecione o JSON baixado. A ferramenta valida se o torneio corresponde à liga selecionada; se não corresponder, informa a divergência e não mistura os dados.
5. Partidas e clubes são associados pelos IDs. Clubes novos são cadastrados; clubes existentes recebem os vínculos à liga/temporada. Reimportar atualiza a partida sem duplicá-la.
6. Use **Seleções** para filtrar por rodada, nacionalidade/região, faixa etária, posição, minutos e métrica; salve combinações que quiser reutilizar.
7. Em **Onze ideal**, escolha rodada, nacionalidade e formação. A ferramenta limita as reservas à mesma quantidade de titulares por posição, permite substituir titulares manualmente e desempata a seleção automática por minutos.
8. Use **Partidas** para abrir detalhes ou selecionar confrontos e salvar um recorte personalizado, como “Grupo A” ou “Fase de subida”.
9. Em **Jogadores**, selecione uma métrica para filtrar/ordenar e definir limites mínimo/máximo; a base e as seleções são paginadas em blocos de 25. Clique no atleta para revisar nascimento/idade, nacionalidade, posição e observações.
10. Exporte backups com frequência em **Importar dados** ou pelo botão de download no cabeçalho. O menu lateral pode ser recolhido para ampliar a área de análise.

## Dados e privacidade

A versão local salva dados no IndexedDB do navegador deste dispositivo e perfil — **não usa SQLite**. Não existe sincronização, conta, servidor de aplicação remoto ou conexão automática ao Sofascore. Limpar os dados do navegador, mudar de perfil ou dispositivo pode tornar a base inacessível; mantenha um backup JSON. Não publique esta versão sem autenticação e revisão de segurança.

O importador foi escrito para a estrutura `sofascore-raw-round-export` v1/v2. Os endpoints usados pelo exportador não são uma API oficial garantida; o app trabalha sobre os arquivos exportados, e a disponibilidade dos campos varia por liga/partida. Campos inexistentes são mostrados como não informados, não como zero.

## Estrutura relevante

- `AGENTS.md`: visão funcional, regras de produto, semântica analítica e orientações para agentes/desenvolvedores.
- `app/`: App Router e estilos responsivos.
- `components/ScoutApp.tsx`: dashboard e fluxos de interação.
- `lib/sofascore.ts`: normalização dos JSONs brutos.
- `lib/import.ts`: associação de ligas e mesclagem idempotente de clubes por ID.
- `country-flag-icons` e `geist`: bandeiras circulares e fonte da interface.
- `lib/types.ts`: entidades persistidas.
- `lib/store.ts`: IndexedDB, backup e CSV.
- `userscripts/`: exportador manual Tampermonkey para JSON de rodada.
- `tests/`: testes automatizados da normalização.

## Limites atuais conhecidos

- Local-first: sem login ou sincronização entre dispositivos.
- A aplicação só analisa campos efetivamente incluídos no JSON importado.
- A associação nacionalidade/região depende dos códigos de país fornecidos ou corrigidos manualmente.
- O app ainda não substitui uma revisão dos termos de uso do Sofascore para coleta automatizada; a exportação é manual e iniciada pelo usuário.
