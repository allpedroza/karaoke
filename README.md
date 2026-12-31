# CantaAI, o seu Karaoke alimentado com IA 🎤

Escolha a música, chame a galera e solte a voz. Com o microfone, o CantaAI usa a captura e as referências locais para avaliar o canto. A IA pode personalizar o incentivo final.

## Funcionalidades

- 🎬 **Player de Vídeo**: Integração com vídeos de karaokê do YouTube
- 🎙️ **Gravação de Áudio**: Captura a voz do usuário enquanto canta
- 🤖 **Avaliação baseada em captura**: Pontuação determinística e feedback opcional pelo Claude
- 📊 **Pontuação Detalhada**: Afinação, ritmo, letra, presença vocal e expressividade
- 🏆 **Histórico**: Acompanhe sua evolução ao longo do tempo

## Arquitetura

```
karaoke-ai/
├── frontend/          # React + TypeScript + Vite
│   ├── src/
│   │   ├── components/    # Componentes React
│   │   ├── hooks/         # Custom hooks
│   │   ├── services/      # APIs e serviços
│   │   └── types/         # TypeScript types
│   └── ...
├── backend/           # Node.js + Express + TypeScript
│   ├── src/
│   │   ├── routes/        # Rotas da API
│   │   ├── services/      # Lógica de negócio
│   │   └── utils/         # Utilitários
│   └── ...
└── package.json       # Workspaces config
```

## Tecnologias

- **Frontend**: React 18, TypeScript, Vite, TailwindCSS
- **Backend**: Node.js, Express, TypeScript
- **IA**: Anthropic Claude API
- **Áudio**: Web Audio API, MediaRecorder API
- **Vídeo**: YouTube IFrame API

## Como Executar

> **💻 Usuários Windows:** Consulte o guia detalhado de instalação em [INSTALL_WINDOWS.md](./INSTALL_WINDOWS.md)

### Pré-requisitos

- Node.js 20+
- npm (o projeto usa workspaces)
- Chave de API do Anthropic Claude (opcional; apenas para personalizar o feedback)
- Ambiente com suporte a SQLite (o backend usa `better-sqlite3`)

### Instalação e ambiente

```bash
# Instalar dependências (frontend + backend)
npm install

# Configurar variáveis do backend
cp backend/.env.example backend/.env
# Edite backend/.env e defina ANTHROPIC_API_KEY
```

Variáveis importantes do backend:

```env
ANTHROPIC_API_KEY=sua-chave-aqui
PORT=3001
NODE_ENV=development
```

### Banco de dados (SQLite)

O backend agora persiste o histórico de sessões em um banco SQLite local usando `better-sqlite3`. Se o catálogo (`/api/videos/catalog`) não responde, normalmente é porque o binário nativo do `better-sqlite3` falhou na instalação por falta das dependências de compilação do SQLite.

1. **Instale o SQLite + toolchain de build** (necessários para compilar `better-sqlite3`):
   - Ubuntu/Debian: `sudo apt-get update && sudo apt-get install -y sqlite3 libsqlite3-dev build-essential python3`
   - macOS (Homebrew): `brew install sqlite`
   - Windows (WSL): siga os passos do Ubuntu acima.
2. **Reinstale as dependências do projeto** após instalar o SQLite para forçar a compilação do módulo: `rm -rf node_modules && npm install`.
3. **Suba o backend** (`npm run dev:backend`) e verifique no log se não há erro de `better-sqlite3`.

Sobre o arquivo do banco:

- Ele é criado automaticamente em `backend/karaoke.db` na primeira execução, não sendo necessário rodar migrações manuais.
- Garanta permissão de escrita na pasta `backend/` para que a aplicação consiga criar e atualizar o arquivo do banco.
- Para inspecionar ou limpar os dados localmente, use o cliente do SQLite (`sqlite3 backend/karaoke.db`) ou simplesmente remova o arquivo para reiniciar o histórico.
- Em produção, monte um volume persistente apontando para `backend/karaoke.db` para não perder o histórico de pontuações entre deploys.

### Desenvolvimento

```bash
# Sobe frontend e backend em paralelo (porta 5173 e 3001 por padrão)
npm run dev
```

Comandos individuais:

```bash
# Apenas frontend
npm run dev:frontend

# Apenas backend
npm run dev:backend
```

### Build e produção

```bash
# Gera artefatos de build do frontend e transpila o backend para dist/
npm run build

# Após o build, inicia o servidor Express usando o código compilado
npm run start
```

## Endpoints principais do backend

- `GET /api/health`: verificação de status do servidor.
- `POST /api/evaluate`: recebe `songCode`, `transcription` (opcional), `recordingDuration`, `completed`, `melodyOffset` e `pitchStats.frames` (tempo no vídeo, frequência e RMS). Rejeita captura sem evidência vocal suficiente.
- `POST /api/rankings/session` recebe `playerName`, `songCode` e o `rankingTicket` devolvido por uma avaliação elegível. O servidor determina a nota. O comprovante é válido uma vez, por cinco minutos, na mesma instância do backend. A memória guarda até 1.000 comprovantes e é limpa ao reiniciar. Atualize frontend e backend juntos, pois clientes antigos enviavam a nota diretamente.
- `GET /api/videos/catalog`: catálogo de músicas e vídeos disponíveis para o frontend.

## Uma rodada com a galera

- Ao escolher uma música no catálogo, vale usar um apelido ou deixar o nome em branco para cantar sem entrar no ranking.
- **Cantar sem microfone** toca o vídeo com pausa, fila e bis. Não solicita acesso ao microfone, não grava e não envia avaliação. Funciona também depois de negar a permissão.
- **Começar a Cantar** ativa a captura. Ao finalizar antes do fim, escolha **Avaliar Agora** ou **Seguir sem nota**. Ao fim do vídeo, uma captura sem sinal suficiente segue direto para a celebração.
- Toda rodada termina com aplausos. A nota aparece quando há dados suficientes. A confiança, os motivos e a composição da nota ficam em **Ver detalhes da avaliação**.
- Mesmo sem guia, o app pode destacar o tempo de voz detectada. A estimativa soma janelas distintas de 100 ms com sinal tonal e mostra segundos inteiros. Exige pelo menos cinco segundos de sinal variado, com no máximo 20% das janelas vocais em nível excessivo. Sons do ambiente podem entrar nessa estimativa. O tempo exibido não dá pontos adicionais.

## Como Funciona a Avaliação

1. Na opção com captura, o vídeo só começa após a permissão e a preparação do microfone e do Web Audio. Use **HTTPS ou localhost** para gravar.
2. O Web Audio mede pitch a cada 100 ms durante a reprodução. Pausas e buffering não geram amostras de pitch. O MediaRecorder grava em formato suportado pelo navegador; o arquivo fica local (não é enviado à API).
3. A Web Speech API, quando disponível, tenta reconhecer palavras no idioma da música. Pode depender do serviço de reconhecimento do navegador. A ausência de transcrição não impede a avaliação acústica; a dimensão de letra fica indisponível.
4. A barra e a avaliação usam o tempo do vídeo somado ao ajuste de sincronização. Sem mapa, o player oferece uma rodada livre. Os mapas locais existentes continuam válidos se contiverem notas com início, fim, frequência e confiança de extração.
5. O backend calcula a nota de forma determinística. O Claude pode personalizar o incentivo nas sessões com nota. A falta de chave ou de resposta da IA mantém a nota e o incentivo local.

### Mapas melódicos sob demanda

Ao selecionar uma música ou adicioná-la à fila, o app consulta o SQLite pelo código. Se o mapa já estiver salvo, ele reaproveita as notas e o ajuste de sincronização. Para gerar uma referência nova, use uma guia vocal autorizada, com uma única voz isolada, na mesma versão do vídeo. Preserve a introdução e as pausas. A preparação automática não baixa áudio do YouTube e nunca usa a apresentação avaliada como gabarito.

- **Pasta local** — configure `KARAOKE_GUIDES_DIR` no `backend/.env`, reinicie o backend e mantenha o FFmpeg no PATH. Salve, por exemplo, `0001.wav` na pasta para a música 0001. Também são aceitas as extensões `.flac`, `.mp3`, `.m4a` e `.ogg`. A seleção inicia a extração em segundo plano. Cada instância processa uma guia por vez e agrupa pedidos simultâneos do mesmo código.
- **Pelo player** — antes de cantar, abra **Configurar guia vocal**, clique em **Adicionar guia vocal** e selecione um arquivo de até 80 MB compatível com o navegador. O navegador analisa o áudio e envia apenas a duração e as notas. Essa opção dispensa FFmpeg no servidor. Use em rede de confiança, pois qualquer cliente com acesso à API pode cadastrar a primeira guia de uma música.
- **Reutilização** — se o mapa estiver pronto ao avaliar, a primeira sessão já pode usá-lo. Sem referência utilizável, a sessão continua como rodada livre. Após corrigir um arquivo local, use **Verificar novamente**. Um novo arquivo na pasta não sobrescreve um mapa salvo. Ao abrir o catálogo ou refazer a busca, o contador e o selo indicam os mapas disponíveis nos resultados.

A duração máxima é de 15 minutos. A diferença para o catálogo pode ser de até 20 segundos ou 20% da duração prevista, o que for maior. O detector trabalha em janelas de 100 ms e descarta notas de menos de 200 ms. A validação exige pelo menos 5 segundos e 10% da faixa com notas detectáveis, três entradas ou mudanças, variação de altura e confiança média de pelo menos 0,60. São filtros iniciais. Eles não confirmam a identidade da música nem o alinhamento da guia.

A API inicia a preparação com `POST /api/melody/:songCode/prepare`. O `GET` no mesmo caminho consulta o estado (`missing`, `processing`, `completed` ou `error`). A importação pelo navegador usa `POST /api/melody/:songCode/guide`. Consulte os totais em `GET /api/melody/stats`.

### Dimensões

| Dimensão | Peso | Medição |
| --- | ---: | --- |
| Afinação | 40% | Acertos em janelas de 100 ms da referência, inclusive em outra oitava. Até 0,75 semitom de desvio recebe crédito integral. O crédito diminui gradualmente até zerar em 2,25 semitons. Omissões ficam sem crédito. |
| Ritmo | 25% | Entradas e mudanças estáveis de altura pareadas uma vez cada. Diferenças de até 200 ms recebem crédito integral. Com 300 ou 400 ms, o crédito é parcial. Entradas extras e ausentes reduzem a nota. |
| Letra | 20% | Com texto local, compara a sequência das palavras reconhecidas. Sem texto, estima cobertura a 20 palavras por minuto quando há pelo menos três palavras e duas distintas. A interface identifica a estimativa. |
| Presença vocal | 10% | Fração dos trechos da referência com sinal tonal. Na rodada livre com microfone, a medição considera a gravação inteira. |
| Expressividade | 5% | Dinâmica do volume nos trechos cantados, pela distância entre os percentis 10 e 90 do RMS em dB. O crédito chega ao máximo em 12 dB. |

A média usa os pesos das dimensões disponíveis, renormalizados para 100%. Para comparar a letra, configure `KARAOKE_LYRICS_DIR` com uma pasta local fora do repositório contendo textos autorizados em UTF-8, por exemplo `0001.txt` para o código 0001. Informe o texto na ordem cantada, com repetições. A comparação ignora pontuação, acentos e caixa. Usa duas vezes o tamanho da maior subsequência comum, dividido pela soma dos comprimentos em palavras. Acima de 2.000 palavras em qualquer texto, a dimensão fica indisponível. Nenhuma letra é baixada nem enviada ao Claude.

### Índice de confiança

O índice é uma heurística de suficiência dos dados. A qualidade da execução musical é avaliada separadamente. Os limites são iniciais, sujeitos a calibração com vozes e microfones reais.

- A cobertura temporal do mapa vale até 30 pontos, a confiança média da extração do mapa até 25, a duração de sinal nos trechos esperados até 20 (10 s), a presença até 15 (50% dos trechos) e a disponibilidade textual até 10 (10 com referência, 5 com estimativa).
- **0 a 64** dá apenas diagnóstico, com `overallScore: null`. O índice fica limitado a 64 sem mapa utilizável, com média de confiança da referência abaixo de 0,60, menos de 60% de cobertura, menos de três entradas de referência, menos de 5 s de sinal nos trechos avaliáveis, presença abaixo de 25%, altura quase constante ou nível excessivo. Menos de dez janelas vocais distintas de 100 ms resulta em HTTP 422.
- **65 a 79** dá nota parcial fora do ranking. O índice fica limitado a 79 se a sessão terminar manualmente, se faltar transcrição utilizável ou se a cobertura do mapa ficar abaixo de 80%.
- **80 a 100** permite registro no ranking. A estimativa de cobertura da letra pode contribuir mesmo quando não há texto local. O ranking histórico é preservado.

O detector é monofônico. Não separa o cantor de caixas de som, outras vozes ou instrumentos. Use fones ou mantenha o microfone distante das caixas. A qualidade depende da versão da música e do alinhamento do mapa. Variação de intensidade é apenas um indicador de dinâmica vocal. O reconhecimento de fala pode perder palavras ou incluir som ambiente.

### Testes de regressão

```bash
npm test                  # detector, evidência vocal, sincronização, cálculo e fallback
npm run build
npx playwright install chromium
npm run test:browser      # Chromium com microfone virtual, YouTube/Claude simulados
# Alternativa: CHROMIUM_PATH=/caminho/do/chromium npm run test:browser
```

Com FFmpeg instalado, a suíte também testa extração local, concorrência e persistência no SQLite. O Chromium verifica a preparação ao selecionar e a importação de uma guia no navegador. Usa sinal sintético, YouTube e reconhecimento de voz simulados. O teste verifica permissão negada, rodada sem microfone, próxima música da fila, pausa, transcrição final, liberação do microfone, reenvio, diagnóstico sem nota e registro único de uma avaliação elegível de teste.

## Licença

MIT
