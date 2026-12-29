/* MVP — Agenda por Voz
 * Todo o estado vive apenas na memória da tela. Nada é salvo.
 */

'use strict';

// ---------------------------------------------------------------
// Estados da máquina de estados do diálogo
// ---------------------------------------------------------------
const ESTADOS = {
  INICIAL: 'INICIAL',
  AGUARDANDO_DESCRICAO: 'AGUARDANDO_DESCRICAO',
  AGUARDANDO_DATA: 'AGUARDANDO_DATA',
  AGUARDANDO_HORA: 'AGUARDANDO_HORA',
  AGUARDANDO_DURACAO: 'AGUARDANDO_DURACAO',
  AGUARDANDO_LEMBRETE_SIM_NAO: 'AGUARDANDO_LEMBRETE_SIM_NAO',
  AGUARDANDO_LEMBRETE_TEMPO: 'AGUARDANDO_LEMBRETE_TEMPO',
  AGUARDANDO_CONFIRMACAO: 'AGUARDANDO_CONFIRMACAO',
  AGUARDANDO_CORRECAO_ESCOLHA: 'AGUARDANDO_CORRECAO_ESCOLHA',
  AGUARDANDO_CAMPO_CORRECAO: 'AGUARDANDO_CAMPO_CORRECAO',
  AGUARDANDO_CORRECAO_VALOR: 'AGUARDANDO_CORRECAO_VALOR',
  AGUARDANDO_EXCLUSAO_CONFIRMACAO: 'AGUARDANDO_EXCLUSAO_CONFIRMACAO',
  AGUARDANDO_NOVO: 'AGUARDANDO_NOVO',
  AGUARDANDO_FECHAR: 'AGUARDANDO_FECHAR',
  // Depois de um cancelamento: cadastrar outro compromisso ou deixar o app
  AGUARDANDO_APOS_CANCELAMENTO: 'AGUARDANDO_APOS_CANCELAMENTO',
  CONCLUIDO: 'CONCLUIDO',
};

// ---------------------------------------------------------------
// Configuração do aplicativo (arquivo config.json)
// ---------------------------------------------------------------
// Site aberto quando o usuário escolhe fechar a aplicação.
// O padrão vale quando o config.json não existe ou não pode ser lido.
const CONFIG_PADRAO = {
  // Dados que o usuário precisa informar para concluir o agendamento
  atributosCompromisso: ['descricao', 'dataInicio', 'horaInicio', 'duracao'],
  urlFechamento: 'https://www.google.com.br',
  tempoEsperaResposta: 15,
  tempoEsperaInteracao: 10,
  // Chave da API Gemini. Vazia: o app usa só as regras locais.
  geminiApiKey: '',
  geminiModel: 'gemini-3.8-flash',
  // Gemini também redige as perguntas. Desligado: usa o texto fixo.
  geminiGerarPerguntas: true,
};
const config = Object.assign({}, CONFIG_PADRAO);

// A configuração é lida uma vez. O diálogo automático espera por ela.
const configCarregada = fetch('config.json')
  .then((resposta) => (resposta.ok ? resposta.json() : null))
  .then((dados) => {
    if (!dados) return;
    // Lista de atributos obrigatórios vinda do config.json
    const atributos = interpretarAtributos(dados.atributos_compromisso);
    if (atributos.length) config.atributosCompromisso = atributos;
    const url = String(dados.urlFechamento || '').trim();
    if (url) config.urlFechamento = url;
    // Tempo, em segundos, sem resposta antes de repetir a pergunta
    const espera = Number(dados.tempoEsperaResposta);
    if (Number.isFinite(espera) && espera >= 3) config.tempoEsperaResposta = espera;
    // Tempo, em segundos, para validar sozinho a confirmação ou a correção
    const esperaInteracao = Number(dados['tempo_em_segundos_de_espera_de_interacao']);
    if (Number.isFinite(esperaInteracao) && esperaInteracao >= 3) {
      config.tempoEsperaInteracao = esperaInteracao;
    }
    // Chave e modelo do Gemini, usados para interpretar a fala do usuário
    const chave = String(dados.geminiApiKey || '').trim();
    if (chave) config.geminiApiKey = chave;
    const modelo = String(dados.geminiModel || '').trim();
    if (modelo) config.geminiModel = modelo;
    // Permite desligar a redação das perguntas pelo Gemini
    if (typeof dados.geminiGerarPerguntas === 'boolean') {
      config.geminiGerarPerguntas = dados.geminiGerarPerguntas;
    }
  })
  .catch(() => {
    // Mantém o padrão
  });

// Dados coletados no agendamento (somente na memória)
const agendamento = {
  descricao: '',
  dataInicio: '',
  horaInicio: '',
  duracao: '',
  dataFim: '',
  horaFim: '',
  // Texto da duração informada, usado para recalcular o término numa correção
  duracaoFalada: '',
  // Texto da antecedência do lembrete, usado para recalcular numa correção
  lembreteFalado: '',
  // Data e hora do lembrete, calculadas a partir do início do compromisso
  lembrete: null,
  // O usuário já respondeu se quer lembrete? E a resposta foi sim?
  lembreteDecidido: false,
  lembreteDesejado: false,
  // Data e hora em que o compromisso foi validado pelo usuário
  criadoEm: null,
};

let estado = ESTADOS.INICIAL;
// Campo escolhido pelo usuário para corrigir o compromisso
let campoCorrecao = null;

// ---------------------------------------------------------------
// Elementos da página
// ---------------------------------------------------------------
const elChat = document.getElementById('chat');
const elAviso = document.getElementById('aviso');
const elStatus = document.getElementById('status');
const elResumo = document.getElementById('resumo');
const elResumoDescricao = document.getElementById('resumo-descricao');
const elResumoData = document.getElementById('resumo-data');
const elResumoHora = document.getElementById('resumo-hora');
const elResumoDuracao = document.getElementById('resumo-duracao');
const elResumoDataFim = document.getElementById('resumo-data-fim');
const elResumoHoraFim = document.getElementById('resumo-hora-fim');
const elResumoCriacaoData = document.getElementById('resumo-criacao-data');
const elResumoCriacaoHora = document.getElementById('resumo-criacao-hora');
const elResumoFuso = document.getElementById('resumo-fuso');
const elResumoLembrete = document.getElementById('resumo-lembrete');
const elResumoLembreteData = document.getElementById('resumo-lembrete-data');
const elResumoLembreteHora = document.getElementById('resumo-lembrete-hora');
const elBtnNovo = document.getElementById('btn-novo');
const elBtnCancelar = document.getElementById('btn-cancelar');
const elBtnMicrofone = document.getElementById('btn-microfone');
const elFormTexto = document.getElementById('form-texto');
const elCampoTexto = document.getElementById('campo-texto');

// ---------------------------------------------------------------
// Reconhecimento de voz (entrada)
// ---------------------------------------------------------------
const Reconhecimento = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Reconhecimento) {
  mostrarAviso('Seu navegador não suporta reconhecimento de voz. Use o campo de texto abaixo.');
}

let reconhecimento = null;
let ouvindo = false;
let estaFalando = false;
// Com a escuta contínua ligada, o microfone volta a ouvir sozinho
// depois de cada pergunta, sem novo clique.
let escutaContinua = false;
// Enquanto o Gemini interpreta a fala, o microfone não abre de novo
let consultandoGemini = false;
// Enquanto o Gemini redige a pergunta, o microfone também espera
let preparandoPergunta = false;

// Um único reconhecedor é reaproveitado em todas as capturas.
// Criar um objeto novo a cada captura fazia o Chrome pedir permissão
// do microfone toda vez.
function obterReconhecimento() {
  if (reconhecimento) return reconhecimento;

  const rec = new Reconhecimento();
  rec.lang = 'pt-BR';
  rec.interimResults = false;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  rec.onstart = () => {
    ouvindo = true;
    elBtnMicrofone.classList.add('ouvindo');
    mostrarStatus('Escutando… fale agora');
    // Bip: a agenda está pronta para escutar
    bipar();
  };

  rec.onresult = (evento) => {
    // Junta os trechos reconhecidos nesta captura
    let texto = '';
    for (let i = evento.resultIndex; i < evento.results.length; i++) {
      texto += evento.results[i][0].transcript;
    }
    texto = texto.trim();
    if (!texto) {
      mostrarAviso('Não entendi. Fale de novo ou digite a resposta.');
      return;
    }
    tratarResposta(texto);
  };

  rec.onerror = (evento) => {
    if (evento.error === 'not-allowed' || evento.error === 'service-not-allowed') {
      mostrarAviso(
        'O navegador não liberou o microfone. Abra a página em http://localhost:8000, clique no cadeado ao lado do endereço, permita o microfone e toque no microfone de novo. Use o campo de texto enquanto isso.'
      );
    } else if (evento.error === 'no-speech') {
      mostrarAviso('Não ouvi nada. Fale de novo ou digite a resposta.');
    } else if (evento.error === 'audio-capture') {
      mostrarAviso('Nenhum microfone disponível. Verifique o aparelho ou digite a resposta.');
    } else if (evento.error === 'network') {
      mostrarAviso('Falha de rede no reconhecimento de voz. Tente de novo ou digite a resposta.');
    } else if (evento.error === 'aborted') {
      // Captura interrompida pelo próprio sistema: sem aviso
    } else {
      mostrarAviso('Não foi possível ouvir. Tente novamente ou digite a resposta.');
    }
  };

  rec.onend = () => {
    ouvindo = false;
    elBtnMicrofone.classList.remove('ouvindo');

    // Escuta contínua: abre o microfone de novo enquanto o fluxo espera
    // uma resposta. Não abre se a IA está falando: a fala abre depois.
    if (escutaContinua && aguardandoResposta() && !estaFalando && !consultandoGemini && !preparandoPergunta) {
      setTimeout(() => {
        if (
          escutaContinua &&
          aguardandoResposta() &&
          !estaFalando &&
          !ouvindo &&
          !consultandoGemini &&
          !preparandoPergunta
        ) {
          iniciarEscuta();
        }
      }, 300);
      return;
    }

    // Fora dos estados de espera, a linha do prompt mantém a última mensagem
    if (aguardandoResposta()) mostrarStatus('Toque no microfone e fale');
  };

  reconhecimento = rec;
  return rec;
}

// Pede a permissão do microfone uma única vez e mantém a captura aberta
// durante o agendamento. Com a captura ativa, o Chrome não mostra o aviso
// "Usar os microfones" de novo a cada resposta. A captura é fechada no fim.
let permissaoMicrofone = null;
let fluxoMicrofone = null;

// Diz se o diálogo espera uma resposta agora
function aguardandoResposta() {
  return (
    estado === ESTADOS.AGUARDANDO_DESCRICAO ||
    estado === ESTADOS.AGUARDANDO_DATA ||
    estado === ESTADOS.AGUARDANDO_HORA ||
    estado === ESTADOS.AGUARDANDO_DURACAO ||
    estado === ESTADOS.AGUARDANDO_LEMBRETE_SIM_NAO ||
    estado === ESTADOS.AGUARDANDO_LEMBRETE_TEMPO ||
    estado === ESTADOS.AGUARDANDO_CONFIRMACAO ||
    estado === ESTADOS.AGUARDANDO_CORRECAO_ESCOLHA ||
    estado === ESTADOS.AGUARDANDO_CAMPO_CORRECAO ||
    estado === ESTADOS.AGUARDANDO_CORRECAO_VALOR ||
    estado === ESTADOS.AGUARDANDO_EXCLUSAO_CONFIRMACAO ||
    estado === ESTADOS.AGUARDANDO_NOVO ||
    estado === ESTADOS.AGUARDANDO_FECHAR ||
    estado === ESTADOS.AGUARDANDO_APOS_CANCELAMENTO
  );
}

// Resolve com `true` quando o microfone pode ser usado e `false` quando
// o navegador bloqueia a permissão.
function pedirPermissaoMicrofone() {
  // Captura já aberta: a permissão está dada, nada a pedir
  if (fluxoMicrofone && fluxoMicrofone.active) return Promise.resolve(true);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return Promise.resolve(true);
  }
  if (!permissaoMicrofone) {
    permissaoMicrofone = navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((fluxo) => {
        fluxoMicrofone = fluxo;
        return true;
      })
      .catch(() => {
        // Permite pedir de novo no próximo clique
        permissaoMicrofone = null;
        fluxoMicrofone = null;
        return false;
      });
  }
  return permissaoMicrofone;
}

// Fecha a captura do microfone quando o agendamento termina
function fecharMicrofone() {
  if (fluxoMicrofone) {
    fluxoMicrofone.getTracks().forEach((faixa) => faixa.stop());
  }
  fluxoMicrofone = null;
  permissaoMicrofone = null;
}

// ---------------------------------------------------------------
// Leitura em voz alta (saída)
// ---------------------------------------------------------------
const sintese = window.speechSynthesis || null;
let vozPtBr = null;

function carregarVoz() {
  if (!sintese) return;
  const vozes = sintese.getVoices() || [];
  vozPtBr = vozes.find((v) => (v.lang || '').toLowerCase().startsWith('pt')) || null;
}

if (sintese) {
  carregarVoz();
  sintese.onvoiceschanged = carregarVoz;
}

// Identifica a fala mais recente. Eventos de falas canceladas são ignorados.
let idFala = 0;

// Cancela a fala em voz alta e invalida qualquer retorno pendente dela
function cancelarFala() {
  if (sintese) sintese.cancel();
  idFala += 1;
  estaFalando = false;
  liberarMicrofone();
}

// Fecha a captura em andamento. A IA não escuta a própria voz.
function pararCapturaAtual() {
  if (!ouvindo) return;
  try {
    obterReconhecimento().abort();
  } catch (erro) {
    // ignora
  }
}

// Fala um texto em voz alta. Ao terminar, chama o callback.
// `temMaisFala` avisa que outro trecho vem depois: nesse caso a escuta
// e a repetição da pergunta ficam para o último trecho.
function falar(texto, aoTerminar, temMaisFala) {
  if (!sintese) {
    if (aoTerminar) aoTerminar();
    if (!temMaisFala && aguardandoResposta()) agendarRepeticaoDaPergunta();
    return;
  }

  idFala += 1;
  const meuId = idFala;

  const fala = new SpeechSynthesisUtterance(texto);
  fala.lang = 'pt-BR';
  if (vozPtBr) fala.voice = vozPtBr;

  // Pergunta: fala um pouco mais devagar e mais aguda. A voz do Chrome não
  // sobe o tom no ponto de interrogação, então o ajuste imita a entonação.
  const ehPergunta = String(texto).includes('?');
  fala.rate = ehPergunta ? 0.92 : 1;
  fala.pitch = ehPergunta ? 1.15 : 1;

  estaFalando = true;

  // Interrompe a captura: o microfone não deve ouvir a voz da IA
  pararCapturaAtual();

  // Encerra a fala uma única vez e só se ela ainda for a atual
  let finalizada = false;
  const finalizar = () => {
    if (finalizada || meuId !== idFala) return;
    finalizada = true;
    estaFalando = false;
    liberarMicrofone();
    if (!temMaisFala) {
      // Bip: a agenda terminou de falar
      bipar();
    }
    if (aoTerminar) aoTerminar();
    if (temMaisFala) return;
    // Depois da pergunta, volta a escutar sozinho ou convida a falar
    if (aguardandoResposta()) {
      agendarRepeticaoDaPergunta();
      if (escutaContinua) {
        iniciarEscuta();
      } else {
        mostrarStatus('Toque no microfone e fale');
      }
    }
  };

  fala.onend = finalizar;
  fala.onerror = finalizar;

  const reproducao = () => {
    if (meuId !== idFala) return;
    sintese.speak(fala);
  };

  // O Chrome ignora uma fala iniciada no mesmo instante em que a anterior
  // é cancelada. Por isso espera um instante depois do cancelamento.
  if (sintese.speaking || sintese.pending) {
    sintese.cancel();
    setTimeout(reproducao, 100);
  } else {
    reproducao();
  }

  // Rede de segurança: se o navegador não avisar o fim da fala,
  // libera a interface depois de um tempo proporcional ao texto
  const limite = Math.max(6000, texto.length * 250);
  setTimeout(finalizar, limite);
}

// ---------------------------------------------------------------
// Aviso sonoro (bip)
// ---------------------------------------------------------------
// O som usa a Web Audio API. Nenhum arquivo de áudio é necessário.
let contextoAudio = null;
let ultimoBip = 0;

function obterContextoAudio() {
  if (!contextoAudio) {
    const Contexto = window.AudioContext || window.webkitAudioContext;
    if (!Contexto) return null;
    try {
      contextoAudio = new Contexto();
    } catch (erro) {
      return null;
    }
  }
  // O navegador pode manter o áudio suspenso até um clique do usuário
  if (contextoAudio.state === 'suspended') {
    contextoAudio.resume().catch(() => {});
  }
  return contextoAudio;
}

// Um bip curto avisa que a agenda está pronta para escutar
// e que a agenda terminou de falar.
// Dois avisos em menos de 0,4 s viram um só, para não soar duplicado.
function bipar() {
  const agora = Date.now();
  if (agora - ultimoBip < 400) return;
  ultimoBip = agora;

  const contexto = obterContextoAudio();
  if (!contexto) return;

  try {
    const oscilador = contexto.createOscillator();
    const volume = contexto.createGain();
    const inicio = contexto.currentTime;

    oscilador.type = 'sine';
    oscilador.frequency.value = 880;
    // Volume suave no começo e no fim para não estalar
    volume.gain.setValueAtTime(0.0001, inicio);
    volume.gain.exponentialRampToValueAtTime(0.6, inicio + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.16);

    oscilador.connect(volume);
    volume.connect(contexto.destination);
    oscilador.start(inicio);
    oscilador.stop(inicio + 0.18);
  } catch (erro) {
    // Sem som: a interface continua funcionando
  }
}

// Um clique ou uma tecla libera o áudio no Chrome
function liberarAudio() {
  obterContextoAudio();
}
document.addEventListener('pointerdown', liberarAudio, { once: true });
document.addEventListener('keydown', liberarAudio, { once: true });

// Fala vários trechos na ordem. Cada trecho é uma fala separada, então a
// pergunta final recebe a entonação de pergunta e há uma pausa antes dela.
function falarEmSequencia(textos) {
  const lista = textos.filter((item) => String(item || '').trim());
  if (!lista.length) return;

  const primeiro = lista[0];
  const resto = lista.slice(1);
  if (!resto.length) {
    falar(primeiro, null);
    return;
  }
  falar(primeiro, () => falarEmSequencia(resto), true);
}

// ---------------------------------------------------------------
// Utilidades de tela
// ---------------------------------------------------------------
function adicionarMensagem(texto, autor) {
  const bolha = document.createElement('div');
  bolha.className = 'bubble ' + (autor === 'usuario' ? 'usuario' : 'ia');

  if (autor !== 'usuario') {
    const rotulo = document.createElement('span');
    rotulo.className = 'bubble-label';
    rotulo.textContent = 'Agenda';
    bolha.appendChild(rotulo);
  }

  const paragrafo = document.createElement('p');
  paragrafo.textContent = texto;
  bolha.appendChild(paragrafo);

  elChat.appendChild(bolha);
  elChat.scrollTop = elChat.scrollHeight;
  return bolha;
}

// Mostra a mensagem da IA na tela e fala o mesmo texto
function perguntar(texto, aoTerminarFala) {
  adicionarMensagem(texto, 'ia');
  falar(texto, aoTerminarFala);
}

function mostrarAviso(texto) {
  elAviso.textContent = texto;
  elAviso.classList.remove('oculto');
}

function limparAviso() {
  elAviso.textContent = '';
  elAviso.classList.add('oculto');
}

function mostrarStatus(texto) {
  elStatus.textContent = texto;
  elStatus.classList.toggle('oculto', !texto);
}

function liberarMicrofone() {
  // O microfone fica sempre habilitado: um clique interrompe a fala da IA e,
  // no fim do diálogo, um clique começa um novo agendamento.
  elBtnMicrofone.disabled = false;
}

// O botão de cancelar só aparece enquanto um agendamento está em andamento
function mostrarBotaoCancelar(mostrar) {
  elBtnCancelar.classList.toggle('oculto', !mostrar);
}

// ---------------------------------------------------------------
// Estado atual e próxima pergunta
// ---------------------------------------------------------------
// Texto da pergunta para o estado que aguarda resposta
function perguntaDoEstado() {
  switch (estado) {
    case ESTADOS.AGUARDANDO_DESCRICAO:
      return 'Qual é o compromisso?';
    case ESTADOS.AGUARDANDO_DATA:
      return 'Qual é a data?';
    case ESTADOS.AGUARDANDO_HORA:
      return 'Que horas começa?';
    case ESTADOS.AGUARDANDO_DURACAO:
      return 'Quanto tempo vai durar? Pode dizer, por exemplo, 30 minutos ou 2 horas.';
    case ESTADOS.AGUARDANDO_LEMBRETE_SIM_NAO:
      return 'Quer um lembrete?';
    case ESTADOS.AGUARDANDO_LEMBRETE_TEMPO:
      return 'Quanto tempo antes? Por exemplo, 15 minutos ou um dia.';
    case ESTADOS.AGUARDANDO_CONFIRMACAO:
      return 'Confirma, deseja alterar algo ou quer descartar esse compromisso?';
    case ESTADOS.AGUARDANDO_CORRECAO_ESCOLHA:
      return 'Quer corrigir ou excluir?';
    case ESTADOS.AGUARDANDO_CAMPO_CORRECAO:
      return 'O que você quer corrigir: descrição, data, hora, duração ou lembrete?';
    case ESTADOS.AGUARDANDO_CORRECAO_VALOR:
      return perguntaCorrecao();
    case ESTADOS.AGUARDANDO_EXCLUSAO_CONFIRMACAO:
      return 'Excluir mesmo?';
    case ESTADOS.AGUARDANDO_NOVO:
      return 'Quer cadastrar outro?';
    case ESTADOS.AGUARDANDO_FECHAR:
      return 'Quer fechar a aplicação?';
    case ESTADOS.AGUARDANDO_APOS_CANCELAMENTO:
      return 'Novo compromisso ou deixar a aplicação?';
    default:
      return '';
  }
}

// Pergunta para o campo escolhido na correção
function perguntaCorrecao() {
  switch (campoCorrecao) {
    case 'descricao':
      return 'Qual é a nova descrição?';
    case 'dataInicio':
      return 'Qual é a nova data?';
    case 'horaInicio':
      return 'Qual é a nova hora de início?';
    case 'duracao':
      return 'Qual é a nova duração?';
    case 'lembrete':
      return 'Quanto tempo antes devo lembrar?';
    default:
      return 'O que você quer corrigir?';
  }
}

// Lê uma resposta de sim ou não, inclusive por voz.
// Retorna true (sim), false (não) ou null quando não entendeu.
function interpretarSimNao(texto) {
  const limpo = ' ' + normalizarTexto(texto) + ' ';

  // "não", "nunca", "negativo", "dispenso" e afins vêm primeiro
  if (/\b(nao|nunca|negativo|dispenso|errado|incorreto)\b/.test(limpo)) return false;

  const positivas =
    /\b(sim|confirma|confirme|confirmo|confirmado|confirmar|quero|pode|claro|positivo|isso|vamos|bora|ok|beleza|certo|correto|exato|fechado|fechar|encerrar|outro|outra|novo|nova)\b/;
  if (positivas.test(limpo)) return true;

  return null;
}

// ---------------------------------------------------------------
// Interpretação da resposta com a API Gemini
// ---------------------------------------------------------------
// O Gemini entende a frase do usuário e devolve a intenção em JSON.
// Sem chave ou sem rede, as regras locais continuam valendo.
const URL_GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';

// Tempo máximo, em milissegundos, de cada tentativa de chamada ao Gemini
const LIMITE_GEMINI = 8000;

// Modelos usados quando o modelo configurado falha (sobrecarga, indisponível ou sem resposta)
const MODELOS_GEMINI_RESERVA = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];

const ESQUEMA_GEMINI = {
  type: 'OBJECT',
  properties: {
    intencao: {
      type: 'STRING',
      enum: [
        'cancelar',
        'confirmar',
        'negar',
        'corrigir',
        'excluir',
        'novo',
        'sair',
        'informar',
        'indefinido',
      ],
    },
    campo: {
      type: 'STRING',
      enum: ['descricao', 'data', 'hora', 'duracao', 'lembrete', 'nenhum'],
    },
    valor: { type: 'STRING' },
    // Dados que o Gemini encontra na frase, mesmo sem terem sido pedidos
    descricao: { type: 'STRING' },
    data: { type: 'STRING' },
    hora: { type: 'STRING' },
    duracao: { type: 'STRING' },
    lembrete: { type: 'STRING' },
    lembrete_antecedencia: { type: 'STRING' },
  },
  // Todos os campos são obrigatórios para o Gemini preencher também os dados
  // que não foram pedidos (ex.: data junto com a descrição).
  required: [
    'intencao',
    'campo',
    'valor',
    'descricao',
    'data',
    'hora',
    'duracao',
    'lembrete',
    'lembrete_antecedencia',
  ],
};

const INSTRUCAO_GEMINI =
  'Você interpreta as respostas de voz de um usuário de uma agenda de compromissos em português do Brasil. ' +
  'Responda SOMENTE com um objeto JSON no formato pedido. ' +
  'Use o contexto data_hora_agora e dia_semana_agora para calcular datas relativas. ' +
  'Exemplo: se hoje é quarta-feira, 16/12/2026, "quarta-feira da semana que vem" é 23/12/2026; ' +
  '"sexta" é a próxima sexta-feira; "amanhã" é o dia seguinte. ' +
  'Quando o usuário contar o compromisso e já disser data, hora, duração ou lembrete na mesma frase, ' +
  'preencha TODOS os campos correspondentes de uma vez. ' +
  'Exemplo: "quero agendar um dentista para quarta-feira da semana que vem" devolve ' +
  'intencao "informar", campo "descricao", valor "dentista", descricao "dentista" e data "23/12/2026". ' +
  'Campos: intencao, campo e valor. ' +
  'Intenções possíveis: ' +
  'cancelar = o usuário quer desistir do agendamento em andamento (exemplos: "cancela isso", "deixa pra lá", "não quero mais", "aborta"). ' +
  'confirmar = resposta afirmativa para a pergunta atual. ' +
  'negar = resposta negativa para a pergunta atual. ' +
  'corrigir = o usuário quer alterar um dado. ' +
  'excluir = o usuário quer apagar o compromisso. ' +
  'novo = o usuário quer cadastrar outro compromisso. ' +
  'sair = o usuário quer deixar a aplicação. ' +
  'informar = o usuário está informando um dado pedido. ' +
  'indefinido = não foi possível entender. ' +
  'Regra: use cancelar apenas quando a intenção do usuário for desistir do agendamento atual. ' +
  'Um texto que apenas descreve o compromisso (por exemplo, "reunião para cancelar contrato") é informar. ' +
  'campo: descricao, data, hora, duracao, lembrete ou nenhum. ' +
  'valor: quando intencao for informar, o dado pedido pronto para uso: data como dd/mm/aaaa, ' +
  'hora como hh:mm, duração como texto curto ("30 minutos", "toda a tarde"), lembrete como texto curto ' +
  '("15 minutos", "um dia"), descrição como o texto do compromisso. Nas outras intenções, valor vazio. ' +
  'Além disso, extraia da frase TUDO o que o usuário informou, mesmo que não tenha sido pedido: ' +
  'descricao = só o nome do compromisso, sem data, hora, duração e lembrete. ' +
  'data = dd/mm/aaaa. hora = hh:mm. duracao = texto curto ("30 minutos"). ' +
  'lembrete = "sim" ou "nao", quando o usuário falou de lembrete. ' +
  'lembrete_antecedencia = texto curto ("15 minutos"). Deixe em branco o que não aparecer na frase.';

function geminiConfigurado() {
  return Boolean(String(config.geminiApiKey || '').trim());
}

// Chama o Gemini com o modelo configurado. Se ele falhar por sobrecarga,
// indisponibilidade ou tempo esgotado, tenta os modelos de reserva.
// Devolve a resposta JSON da API ou lança um erro.
async function chamarGemini(corpo) {
  const modelos = [config.geminiModel].concat(MODELOS_GEMINI_RESERVA);
  const tentados = [];
  let ultimoErro = null;

  for (const modelo of modelos) {
    const nome = String(modelo || '').trim();
    if (!nome || tentados.indexOf(nome) !== -1) continue;
    tentados.push(nome);

    const controlador = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const limite = setTimeout(() => {
      if (controlador) controlador.abort();
    }, LIMITE_GEMINI);

    try {
      const resposta = await fetch(
        URL_GEMINI + encodeURIComponent(nome) + ':generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.geminiApiKey,
          },
          body: JSON.stringify(corpo),
          signal: controlador ? controlador.signal : undefined,
        }
      );
      if (!resposta.ok) {
        const erro = new Error('HTTP ' + resposta.status + ' (' + nome + ')');
        // Chave inválida ou pedido inválido: não adianta tentar outro modelo
        erro.semReserva = resposta.status === 400 || resposta.status === 401 || resposta.status === 403;
        throw erro;
      }
      return await resposta.json();
    } catch (erro) {
      ultimoErro = erro;
      if (erro && erro.semReserva) throw erro;
    } finally {
      clearTimeout(limite);
    }
  }

  throw ultimoErro || new Error('Nenhum modelo Gemini disponível');
}

// Pergunta ao Gemini a intenção da frase. Devolve o objeto JSON ou null.
async function interpretarComGemini(texto) {
  if (!geminiConfigurado()) return null;

  const agora = new Date();
  const contexto = {
    pergunta_atual: perguntaDoEstado(),
    dia_semana_agora: NOMES_DIAS_SEMANA[agora.getDay()],
    estado: estado,
    atributos_compromisso: config.atributosCompromisso,
    descricao: agendamento.descricao,
    data_inicio: agendamento.dataInicio,
    hora_inicio: agendamento.horaInicio,
    duracao: agendamento.duracao,
    lembrete: agendamento.lembrete ? agendamento.lembrete.antecedencia : '',
    data_hora_agora: formatarData(agora) + ' ' + formatarHoraCompleta(agora),
    resposta_do_usuario: texto,
  };

  const corpo = {
    systemInstruction: { parts: [{ text: INSTRUCAO_GEMINI }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(contexto) }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: ESQUEMA_GEMINI,
    },
  };

  try {
    const dados = await chamarGemini(corpo);
    const candidato = dados.candidates && dados.candidates[0];
    const partes = (candidato && candidato.content && candidato.content.parts) || [];
    const bruto = partes
      .map((parte) => parte.text || '')
      .join('')
      .trim();
    if (!bruto) return null;

    const limpo = bruto.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const interpretacao = JSON.parse(limpo);
    if (!interpretacao || typeof interpretacao !== 'object') return null;
    return interpretacao;
  } catch (erro) {
    // Gemini fora do ar ou chave inválida: as regras locais respondem
    console.warn('Gemini indisponível:', erro && erro.message ? erro.message : erro);
    if (geminiConfigurado()) {
      mostrarAviso('Não consegui falar com o Gemini. A Agenda segue com as regras locais.');
    }
    return null;
  }
}

// Sim ou não vindo do Gemini. Devolve true, false ou null.
function simNaoComGemini(interpretacao) {
  if (!interpretacao) return null;
  if (interpretacao.intencao === 'confirmar') return true;
  if (interpretacao.intencao === 'negar') return false;
  return null;
}

// ---------------------------------------------------------------
// Redação das perguntas pelo Gemini
// ---------------------------------------------------------------
// O Gemini reescreve a pergunta padrão sem mudar o pedido nem o roteiro
// descrito no mvp.md. Em caso de erro, o texto padrão responde.
const INSTRUCAO_PERGUNTAS =
  'Você é a Agenda por Voz, um assistente que cria agendamentos por voz em português do Brasil. ' +
  'Você conduz um roteiro fixo: descrição, data de início, hora de início, duração, lembrete, ' +
  'resumo com confirmação, correção ou exclusão, novo compromisso e fechamento da aplicação. ' +
  'Sua tarefa agora é dizer a próxima pergunta desse roteiro. ' +
  'Fale como uma pessoa falaria numa conversa leve e objetiva: frases curtas, ' +
  'linguagem natural e cordial. Evite tom de formulário (nada de "Por favor, informe"). ' +
  'Regras: faça uma única pergunta e use no máximo 15 palavras, sem repetir dados já ditos. ' +
  'Mantenha exatamente o mesmo pedido da pergunta padrão, com os mesmos exemplos e as mesmas opções. ' +
  'Não peça dados que a pergunta padrão não pede. Não invente etapas novas. ' +
  'Não use listas nem marcadores. Responda apenas com a frase da pergunta, sem aspas.';

// Reaproveita a pergunta redigida para a mesma etapa, sem nova chamada
const cachePerguntas = new Map();
let pedidoPergunta = 0;

function chaveDaPergunta(textoPadrao) {
  return estado + '|' + (campoCorrecao || '') + '|' + textoPadrao;
}

// Devolve a pergunta pronta para falar e mostrar
async function textoDaPergunta(textoPadrao) {
  if (!geminiConfigurado() || !config.geminiGerarPerguntas) return textoPadrao;

  const chave = chaveDaPergunta(textoPadrao);
  if (cachePerguntas.has(chave)) return cachePerguntas.get(chave);

  preparandoPergunta = true;

  try {
    const corpo = {
      systemInstruction: { parts: [{ text: INSTRUCAO_PERGUNTAS }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: JSON.stringify({
                etapa: chaveDaPergunta(textoPadrao),
                pergunta_padrao: textoPadrao,
                dados_ja_informados: {
                  descricao: agendamento.descricao,
                  data_inicio: agendamento.dataInicio,
                  hora_inicio: agendamento.horaInicio,
                  duracao: agendamento.duracao,
                  lembrete: agendamento.lembrete ? agendamento.lembrete.antecedencia : '',
                },
              }),
            },
          ],
        },
      ],
      generationConfig: { temperature: 0.6, maxOutputTokens: 200 },
    };

    const dados = await chamarGemini(corpo);
    const candidato = dados.candidates && dados.candidates[0];
    const partes = (candidato && candidato.content && candidato.content.parts) || [];
    const bruto = partes
      .map((parte) => parte.text || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["“](.*)["”]$/, '$1');

    // Pergunta vazia ou longa demais: mantém o texto padrão
    if (!bruto || bruto.length > 400) return textoPadrao;

    cachePerguntas.set(chave, bruto);
    return bruto;
  } catch (erro) {
    // Gemini fora do ar: o texto padrão responde
    console.warn('Gemini não redigiu a pergunta:', erro && erro.message ? erro.message : erro);
    return textoPadrao;
  } finally {
    preparandoPergunta = false;
  }
}

// Valor pronto devolvido pelo Gemini; sem valor, usa o texto original
function valorInterpretado(texto, interpretacao) {
  if (!interpretacao) return texto;
  const valor = String(interpretacao.valor || '').trim();
  return valor || texto;
}

// "novo" compromisso ou "sair" da aplicação, para a etapa pós-cancelamento
function interpretarNovoOuSair(texto, interpretacao) {
  if (interpretacao) {
    if (interpretacao.intencao === 'novo' || interpretacao.intencao === 'confirmar') return 'novo';
    if (interpretacao.intencao === 'sair' || interpretacao.intencao === 'negar') return 'sair';
  }

  const limpo = ' ' + normalizarTexto(texto) + ' ';
  if (/\b(deixar|sair|fechar|encerrar|tchau|dispensar|nao)\b/.test(limpo)) return 'sair';
  if (/\b(novo|outro|outra|cadastrar|agendar|sim|quero)\b/.test(limpo)) return 'novo';
  return null;
}

// ---------------------------------------------------------------
// Ajuste do que o usuário falou (números, datas e horas)
// ---------------------------------------------------------------
// Deixa o texto em minúsculas, sem acentos e sem pontuação, para comparar
function normalizarTexto(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,;:!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Números falados em português
const NUMEROS_FALADOS = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13,
  quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezasseis: 16,
  dezessete: 17, dezassete: 17, dezoito: 18, dezenove: 19, dezanove: 19,
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
  setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100,
  duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300,
  quatrocentos: 400, quatrocentas: 400, quinhentos: 500, quinhentas: 500,
  seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700,
  oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900,
};

const MESES_FALADOS = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

// Troca sequências de números falados ("vinte e seis") por algarismos (26)
function converterNumerosFalados(texto) {
  const palavras = String(texto || '').split(' ');
  const saida = [];
  let i = 0;

  const valorDaPalavra = (palavra) => {
    if (/^\d+$/.test(palavra)) return Number(palavra);
    if (Object.prototype.hasOwnProperty.call(NUMEROS_FALADOS, palavra)) {
      return NUMEROS_FALADOS[palavra];
    }
    return null;
  };

  while (i < palavras.length) {
    let acumulado = 0;
    let total = 0;
    let usou = false;
    let ultimo = i;
    let j = i;

    while (j < palavras.length) {
      const palavra = palavras[j];
      if (palavra === 'e') {
        if (!usou) break;
        j++;
        continue;
      }
      if (palavra === 'mil') {
        total += (acumulado || 1) * 1000;
        acumulado = 0;
        usou = true;
        ultimo = j;
        j++;
        continue;
      }
      const valor = valorDaPalavra(palavra);
      if (valor === null) break;
      acumulado += valor;
      usou = true;
      ultimo = j;
      j++;
    }

    if (usou) {
      saida.push(String(total + acumulado));
      i = ultimo + 1;
    } else {
      saida.push(palavras[i]);
      i++;
    }
  }

  return saida.join(' ');
}

const NOMES_DIAS_SEMANA = [
  'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
  'quinta-feira', 'sexta-feira', 'sábado',
];

const DIAS_DA_SEMANA = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
};

// Formata uma data como dd/mm/aaaa
function formatarData(data) {
  const dia = String(data.getDate()).padStart(2, '0');
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  return dia + '/' + mes + '/' + data.getFullYear();
}

// Aceita "12/12/2026", "12 de dezembro de 2026", "doze de dezembro",
// "hoje", "amanhã" e outros formatos. Devolve dd/mm/aaaa quando entender.
function normalizarData(textoOriginal) {
  const bruto = String(textoOriginal || '').trim();
  if (!bruto) return '';

  const texto = normalizarTexto(bruto);

  if (/\bdepois de amanha\b/.test(texto)) {
    const data = new Date();
    data.setDate(data.getDate() + 2);
    return formatarData(data);
  }
  if (/\bamanha\b/.test(texto)) {
    const data = new Date();
    data.setDate(data.getDate() + 1);
    return formatarData(data);
  }
  if (/\bhoje\b/.test(texto)) {
    return formatarData(new Date());
  }

  // Dia da semana: "quarta", "quarta-feira", "sexta que vem",
  // "quarta-feira da semana que vem"
  const porDiaDaSemana = resolverDiaDaSemana(texto, new Date());
  if (porDiaDaSemana) return porDiaDaSemana;

  if (/\b(semana que vem|proxima semana|semana seguinte)\b/.test(texto)) {
    const data = new Date();
    data.setDate(data.getDate() + 7);
    return formatarData(data);
  }

  // Troca o nome do mês pelo número correspondente
  let trabalhado = texto.replace(
    /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/g,
    (mes) => ' ' + MESES_FALADOS[mes] + ' '
  );
  trabalhado = converterNumerosFalados(trabalhado).replace(/\s+/g, ' ').trim();

  // Formato com barras, traços ou pontos: 12/12/2026
  let achado = trabalhado.match(/\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{2,4}))?\b/);
  if (!achado) {
    // Formato falado: 12 de 12 de 2026
    achado = trabalhado.match(/\b(\d{1,2})\D+(\d{1,2})(?:\D+(\d{2,4}))?\b/);
  }

  // Formato "dia 25": usa o mês atual ou o próximo, se o dia já passou
  if (!achado) {
    achado = trabalhado.match(/\bdia\s+(\d{1,2})\b/);
    if (achado) {
      const hoje = new Date();
      const diaPedido = Number(achado[1]);
      if (diaPedido >= 1 && diaPedido <= 31) {
        const candidata = new Date(hoje.getFullYear(), hoje.getMonth(), diaPedido);
        if (diaPedido < hoje.getDate()) candidata.setMonth(candidata.getMonth() + 1);
        return formatarData(candidata);
      }
    }
  }

  if (!achado) return bruto;

  const dia = Number(achado[1]);
  const mes = Number(achado[2]);
  let ano = achado[3] ? Number(achado[3]) : null;
  if (ano !== null && ano < 100) ano += 2000;

  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return bruto;

  const parteDia = String(dia).padStart(2, '0');
  const parteMes = String(mes).padStart(2, '0');
  return ano === null ? parteDia + '/' + parteMes : parteDia + '/' + parteMes + '/' + ano;
}

// Resolve um dia da semana citado na frase para dd/mm/aaaa.
// Aceita "quarta", "quarta-feira", "quarta que vem" e
// "quarta-feira da semana que vem". Devolve '' quando não há dia da semana.
function resolverDiaDaSemana(texto, agora) {
  const limpo = normalizarTexto(texto);
  const achado = limpo.match(
    /\b(domingo|segunda(?:[- ]feira)?|terca(?:[- ]feira)?|quarta(?:[- ]feira)?|quinta(?:[- ]feira)?|sexta(?:[- ]feira)?|sabado)\b/
  );
  if (!achado) return '';

  const palavra = achado[1].split(/[- ]/)[0];
  const alvo = DIAS_DA_SEMANA[palavra];
  if (alvo === undefined) return '';

  const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const diaAtual = hoje.getDay();
  const falaSemanaQueVem =
    /\b(semana que vem|proxima semana|semana seguinte|que vem)\b/.test(limpo);
  const falaProxima = /\b(proxima|proximo)\b/.test(limpo);
  const data = new Date(hoje.getTime());

  if (falaSemanaQueVem) {
    // Segunda-feira da próxima semana mais o deslocamento do dia
    const inicio = new Date(hoje.getTime());
    const recuo = diaAtual === 0 ? 6 : diaAtual - 1;
    inicio.setDate(inicio.getDate() - recuo + 7);
    const deslocamento = alvo === 0 ? 6 : alvo - 1;
    inicio.setDate(inicio.getDate() + deslocamento);
    return formatarData(inicio);
  }

  let delta = (alvo - diaAtual + 7) % 7;
  if (falaProxima && delta === 0) delta = 7;
  data.setDate(data.getDate() + delta);
  return formatarData(data);
}

// Aceita "14:30", "14h30", "14 horas e 30", "duas da tarde",
// "meio-dia", "meia-noite" e outros formatos. Devolve HH:MM.
function normalizarHora(textoOriginal) {
  const bruto = String(textoOriginal || '').trim();
  if (!bruto) return '';

  const texto = normalizarTexto(bruto);
  if (/\bmeia[\s-]*noite\b/.test(texto)) return '00:00';
  if (/\bmeio[\s-]*dia\b/.test(texto)) return '12:00';

  const trabalhado = converterNumerosFalados(texto.replace(/(\d)\s*h\s*(\d)/g, '$1:$2'))
    .replace(/\s+/g, ' ')
    .trim();

  const temMeia = /\bmeia\b/.test(trabalhado);
  const periodo = /\b(tarde|noite)\b/.test(trabalhado)
    ? 'tarde'
    : /\bmanha\b/.test(trabalhado)
      ? 'manha'
      : null;

  let hora = null;
  let minuto = 0;

  let achado = trabalhado.match(/\b(\d{1,2})\s*[:h]\s*(\d{1,2})\b/);
  if (achado) {
    hora = Number(achado[1]);
    minuto = Number(achado[2]);
  }

  if (hora === null) {
    achado = trabalhado.match(/\b(\d{1,2})\s*(?:horas?|hrs?)\b(?:\s*e\s*(\d{1,2}))?/);
    if (achado) {
      hora = Number(achado[1]);
      if (achado[2]) minuto = Number(achado[2]);
    }
  }

  if (hora === null && temMeia) {
    achado = trabalhado.match(/\b(\d{1,2})\b/);
    if (achado) {
      hora = Number(achado[1]);
      minuto = 30;
    }
  }

  if (hora === null) {
    achado = trabalhado.match(/\b(\d{1,2})\b(?:\s*e\s*(\d{1,2}))?/);
    if (achado) {
      hora = Number(achado[1]);
      if (achado[2]) minuto = Number(achado[2]);
    }
  }

  if (hora === null) return bruto;

  // "duas da tarde" = 14 horas; "doze da manhã" = 00 horas
  if (periodo === 'tarde' && hora < 12) hora += 12;
  if (periodo === 'manha' && hora === 12) hora = 0;

  if (hora < 0 || hora > 23 || minuto < 0 || minuto > 59) return bruto;

  return String(hora).padStart(2, '0') + ':' + String(minuto).padStart(2, '0');
}

// ---------------------------------------------------------------
// Data e hora de início, término e criação
// ---------------------------------------------------------------

// Formata a hora como hh:mm
function formatarHoraCurta(data) {
  return (
    String(data.getHours()).padStart(2, '0') +
    ':' +
    String(data.getMinutes()).padStart(2, '0')
  );
}

// Formata a hora como hh:mm:ss
function formatarHoraCompleta(data) {
  return formatarHoraCurta(data) + ':' + String(data.getSeconds()).padStart(2, '0');
}

// Nome do fuso horário do computador e o deslocamento em relação a UTC.
// Exemplo: "America/Sao_Paulo (UTC-03:00)"
function descreverFusoHorario() {
  let nome = '';
  try {
    nome = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch (erro) {
    nome = '';
  }

  const minutos = -new Date().getTimezoneOffset();
  const sinal = minutos < 0 ? '-' : '+';
  const total = Math.abs(minutos);
  const deslocamento =
    'UTC' +
    sinal +
    String(Math.floor(total / 60)).padStart(2, '0') +
    ':' +
    String(total % 60).padStart(2, '0');

  return nome ? nome + ' (' + deslocamento + ')' : deslocamento;
}

// Monta a data e a hora de início informadas como um objeto Date
function dataHoraInicio() {
  const partesData = String(agendamento.dataInicio || '').split('/');
  const partesHora = String(agendamento.horaInicio || '').split(':');
  if (partesData.length < 2 || partesHora.length < 2) return null;

  const dia = Number(partesData[0]);
  const mes = Number(partesData[1]);
  const ano = partesData[2] ? Number(partesData[2]) : new Date().getFullYear();
  const hora = Number(partesHora[0]);
  const minuto = Number(partesHora[1]);

  if (![dia, mes, ano, hora, minuto].every((valor) => Number.isFinite(valor))) {
    return null;
  }

  const data = new Date(ano, mes - 1, dia, hora, minuto, 0, 0);
  return Number.isNaN(data.getTime()) ? null : data;
}

// Fim de cada período do dia, em minutos depois da meia-noite
const FIM_DOS_PERIODOS = {
  manha: 12 * 60,
  tarde: 18 * 60,
  dia: 23 * 60 + 59,
  noite: 23 * 60 + 59,
};

// Entende a duração dita pelo usuário em várias formas:
// "30 minutos", "2 horas", "uma hora e meia", "meia hora",
// "durante toda a tarde", "durante todo o dia".
// Devolve a data e a hora de término calculadas, ou null.
function calcularTerminoDoCompromisso(textoOriginal) {
  const inicio = dataHoraInicio();
  if (!inicio) return null;

  const texto = normalizarTexto(textoOriginal);
  if (!texto) return null;

  const trabalhado = converterNumerosFalados(texto).replace(/\s+/g, ' ').trim();

  let minutos = null;
  let duracao = '';

  // Expressões de período: o término é o fim do período
  const periodo = /\b(todo o dia|dia inteiro|o dia todo)\b/.test(trabalhado)
    ? 'dia'
    : /\b(toda a manha|manha inteira)\b/.test(trabalhado)
      ? 'manha'
      : /\b(toda a tarde|tarde inteira)\b/.test(trabalhado)
        ? 'tarde'
        : /\b(toda a noite|noite inteira)\b/.test(trabalhado)
          ? 'noite'
          : null;

  if (periodo) {
    minutos = FIM_DOS_PERIODOS[periodo] - (inicio.getHours() * 60 + inicio.getMinutes());
    if (minutos <= 0) minutos += 24 * 60;
    const nomes = {
      manha: 'toda a manhã',
      tarde: 'toda a tarde',
      dia: 'todo o dia',
      noite: 'toda a noite',
    };
    duracao = nomes[periodo];
  } else {
    let achado = trabalhado.match(/\b(\d{1,4})\s*(?:min|mins|minuto|minutos)\b/);
    if (achado) minutos = Number(achado[1]);

    achado = trabalhado.match(/\b(\d{1,3})\s*(?:h|hs|hr|hrs|hora|horas)\b/);
    if (achado) {
      minutos = Number(achado[1]) * 60 + (minutos || 0);
    } else if (/\bmeia hora\b/.test(trabalhado)) {
      minutos = 30 + (minutos || 0);
    }

    // "uma hora e meia", "duas horas e meia"
    if (minutos !== null && /\be meia\b/.test(trabalhado)) minutos += 30;

    // Só o número: "30" vale como 30 minutos
    if (minutos === null) {
      achado = trabalhado.match(/^(\d{1,4})$/);
      if (achado) minutos = Number(achado[1]);
    }

    if (minutos === null || minutos <= 0) return null;

    // Texto da duração para o resumo
    const horas = Math.floor(minutos / 60);
    const resto = minutos % 60;
    if (horas > 0) {
      duracao = horas + (horas === 1 ? ' hora' : ' horas');
      if (resto > 0) {
        duracao += ' e ' + resto + (resto === 1 ? ' minuto' : ' minutos');
      }
    } else {
      duracao = minutos + (minutos === 1 ? ' minuto' : ' minutos');
    }
  }

  const fim = new Date(inicio.getTime() + minutos * 60000);
  return {
    dataFim: formatarData(fim),
    horaFim: formatarHoraCurta(fim),
    duracao: duracao,
  };
}

// Guarda o término calculado a partir da duração informada.
// Devolve false quando não entende a duração.
function salvarDuracao(texto) {
  const termino = calcularTerminoDoCompromisso(texto);
  if (!termino) return false;

  agendamento.duracaoFalada = texto;
  agendamento.duracao = termino.duracao;
  agendamento.dataFim = termino.dataFim;
  agendamento.horaFim = termino.horaFim;
  return true;
}

// Recalcula o término quando o início muda numa correção
function recalcularTermino() {
  if (!agendamento.duracaoFalada) return;
  const termino = calcularTerminoDoCompromisso(agendamento.duracaoFalada);
  if (!termino) return;
  agendamento.duracao = termino.duracao;
  agendamento.dataFim = termino.dataFim;
  agendamento.horaFim = termino.horaFim;
}

// ---------------------------------------------------------------
// Lembrete: data e hora antes do início do compromisso
// ---------------------------------------------------------------

// Entende a antecedência dita pelo usuário em minutos, horas ou dias.
// Devolve o total em minutos, ou null quando não entende.
function calcularMinutosAntecedencia(textoOriginal) {
  const texto = normalizarTexto(textoOriginal);
  if (!texto) return null;

  const trabalhado = converterNumerosFalados(texto).replace(/\s+/g, ' ').trim();
  let minutos = 0;
  let achou = false;

  // Dias: "um dia", "2 dias"
  let achado = trabalhado.match(/\b(\d{1,2})\s*(?:dias?|dia)\b/);
  if (achado) {
    minutos += Number(achado[1]) * 24 * 60;
    achou = true;
  }

  // Horas: "1 hora", "2 h", "meia hora"
  achado = trabalhado.match(/\b(\d{1,3})\s*(?:h|hs|hr|hrs|hora|horas)\b/);
  if (achado) {
    minutos += Number(achado[1]) * 60;
    achou = true;
  } else if (/\bmeia hora\b/.test(trabalhado)) {
    minutos += 30;
    achou = true;
  }

  // Minutos: "15 minutos", "30 min"
  achado = trabalhado.match(/\b(\d{1,4})\s*(?:min|mins|minuto|minutos)\b/);
  if (achado) {
    minutos += Number(achado[1]);
    achou = true;
  }

  // Só o número: vale como minutos
  if (!achou) {
    achado = trabalhado.match(/^(\d{1,4})$/);
    if (achado) {
      minutos = Number(achado[1]);
      achou = true;
    }
  }

  if (!achou || minutos <= 0) return null;
  return minutos;
}

// Texto amigável da antecedência, para o resumo
function descreverAntecedencia(minutos) {
  const dias = Math.floor(minutos / (24 * 60));
  const horas = Math.floor((minutos % (24 * 60)) / 60);
  const resto = minutos % 60;
  const partes = [];

  if (dias > 0) partes.push(dias + (dias === 1 ? ' dia' : ' dias'));
  if (horas > 0) partes.push(horas + (horas === 1 ? ' hora' : ' horas'));
  if (resto > 0) partes.push(resto + (resto === 1 ? ' minuto' : ' minutos'));

  return partes.join(' e ');
}

// Calcula a data e a hora do lembrete: início menos a antecedência.
// Devolve null quando não entende a antecedência.
function calcularLembrete(texto) {
  const inicio = dataHoraInicio();
  if (!inicio) return null;

  const minutos = calcularMinutosAntecedencia(texto);
  if (!minutos) return null;

  const data = new Date(inicio.getTime() - minutos * 60000);
  return {
    data: formatarData(data),
    hora: formatarHoraCurta(data),
    antecedencia: descreverAntecedencia(minutos),
  };
}

// Guarda o lembrete calculado. Devolve false quando não entende o tempo.
function salvarLembrete(texto) {
  const lembrete = calcularLembrete(texto);
  if (!lembrete) return false;

  agendamento.lembreteFalado = texto;
  agendamento.lembrete = lembrete;
  return true;
}

// Recalcula o lembrete quando o início muda numa correção
function recalcularLembrete() {
  if (!agendamento.lembreteFalado) return;
  const lembrete = calcularLembrete(agendamento.lembreteFalado);
  if (!lembrete) return;
  agendamento.lembrete = lembrete;
}

// ---------------------------------------------------------------
// Dados que já vêm na fala (data, hora, duração e lembrete)
// ---------------------------------------------------------------

function dataValida(texto) {
  return /^\d{2}\/\d{2}(\/\d{4})?$/.test(String(texto || '').trim());
}

function horaValida(texto) {
  return /^\d{2}:\d{2}$/.test(String(texto || '').trim());
}

// Procura uma data escrita na frase. Devolve '' quando não há data.
function detectarData(textoOriginal) {
  const texto = normalizarTexto(textoOriginal || '');
  const temData =
    /\b(hoje|amanha|depois de amanha)\b/.test(texto) ||
    /\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/.test(texto) ||
    /\b(semana que vem|proxima semana|semana seguinte)\b/.test(texto) ||
    /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/.test(texto) ||
    /\b\d{1,2}\s*[\/\-.]\s*\d{1,2}\b/.test(texto) ||
    /\b(dia|dias)\s+\d{1,2}\b/.test(texto);
  if (!temData) return '';

  const data = normalizarData(textoOriginal);
  return dataValida(data) ? data : '';
}

// Texto em minúsculas e sem acentos, mas com a pontuação
function semAcento(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// Trecho da frase que parece uma hora: "14:30", "às 14", "duas da tarde"
function trechoHora(textoOriginal) {
  let achado = semAcento(textoOriginal).match(/\b\d{1,2}\s*[:h]\s*\d{2}\b/);
  if (achado) return achado[0];

  const texto = normalizarTexto(textoOriginal || '');

  achado = texto.match(/\b(?:as|pelas)\s+\d{1,2}(?:\s*(?:e\s*\d{1,2}|horas?))?\b/);
  if (achado) return achado[0];

  if (/\bmeio[\s-]*dia\b/.test(texto)) return 'meio dia';
  if (/\bmeia[\s-]*noite\b/.test(texto)) return 'meia noite';

  achado = texto.match(/\b\d{1,2}(?:\s*e meia)?\s*(?:da|de)\s*(?:manha|tarde|noite)\b/);
  return achado ? achado[0] : '';
}

// Procura uma hora escrita na frase. Devolve '' quando não há hora.
function detectarHora(textoOriginal) {
  const trecho = trechoHora(textoOriginal);
  if (!trecho) return '';

  const hora = normalizarHora(trecho);
  return horaValida(hora) ? hora : '';
}

// Trecho da frase que parece uma duração: "30 minutos", "2 horas", "toda a tarde"
function trechoDuracao(textoOriginal) {
  if (!agendamento.dataInicio || !agendamento.horaInicio) return '';

  // Tira a hora e o lembrete, para não confundir com a duração
  const semHora = normalizarTexto(
    semAcento(textoOriginal)
      .replace(/\b\d{1,2}\s*[:h]\s*\d{2}\b/g, ' ')
      .replace(/\b(?:as|pelas)\s+\d{1,2}(?:\s*(?:horas?|h))?\b/g, ' ')
      .replace(/\b(?:me\s+|por favor[,;\s]+)?(?:lembr\w*|avis\w*|alarme|alerta)\b[^,;.]*/g, ' ')
      .replace(/\b\d{1,3}\s*(?:min|mins|minutos?|h|hs|hr|hrs|horas?|dias?)\s+antes\b/g, ' ')
  );

  const periodo = semHora.match(
    /\b(?:toda a manha|toda a tarde|toda a noite|todo o dia|dia inteiro|manha inteira|tarde inteira|noite inteira)\b/
  );
  if (periodo) return periodo[0];

  const minutos = semHora.match(/\b\d{1,4}\s*(?:min|mins|minuto|minutos)\b/);
  const horas = semHora.match(/\b\d{1,3}\s*(?:h|hs|hr|hrs|hora|horas)\b/);
  if (horas && minutos) return horas[0] + ' e ' + minutos[0];
  if (horas) return horas[0];
  if (minutos) return minutos[0];

  const meiaHora = semHora.match(/\bmeia hora\b/);
  return meiaHora ? meiaHora[0] : '';
}

// Procura uma duração escrita na frase. Devolve o trecho ou ''.
function detectarDuracao(textoOriginal) {
  return trechoDuracao(textoOriginal);
}

// Trecho do lembrete: "15 minutos antes", "um dia antes"
function trechoLembrete(textoOriginal) {
  const texto = normalizarTexto(textoOriginal || '');
  let achado = texto.match(/\b\d{1,3}\s*(?:min|mins|minutos?|h|hs|hr|hrs|horas?|dias?)\s*(?:antes|antes do inicio)\b/);
  if (achado) return achado[0];

  achado = texto.match(/\bmeia hora antes\b/);
  return achado ? achado[0] : '';
}

// Procura um lembrete na frase: 'sim', 'nao' ou '' (não falou de lembrete).
function detectarLembrete(textoOriginal) {
  const texto = normalizarTexto(textoOriginal || '');
  if (!/\b(lembr\w*|avisa\w*|avisar|alarme|alerta)\b/.test(texto)) return '';
  if (/\b(nao|sem|dispenso|nenhum|nenhuma)\b/.test(texto)) return 'nao';
  return trechoLembrete(texto) ? 'sim' : '';
}

// Completa os campos que faltam com os dados da frase.
// Campos já preenchidos não são alterados.
function complementarCampos(texto, interpretacao) {
  const dados = interpretacao || {};

  // Descrição mais limpa, quando o Gemini devolveu
  const descricaoGemini = String(dados.descricao || '').trim();
  if (!agendamento.descricao && descricaoGemini) agendamento.descricao = descricaoGemini;

  // Data de início
  if (!agendamento.dataInicio) {
    const candidata = dataValida(normalizarData(dados.data || ''))
      ? normalizarData(dados.data)
      : detectarData(texto);
    if (candidata) agendamento.dataInicio = candidata;
  }

  // Hora de início
  if (!agendamento.horaInicio) {
    const candidata = horaValida(normalizarHora(dados.hora || ''))
      ? normalizarHora(dados.hora)
      : detectarHora(texto);
    if (candidata) agendamento.horaInicio = candidata;
  }

  // Duração, com o término calculado a partir do início
  if (!agendamento.duracao) {
    const candidata = String(dados.duracao || '').trim() || detectarDuracao(texto);
    if (candidata) salvarDuracao(candidata);
  }

  // Lembrete: sim, não ou ainda sem resposta
  if (!agendamento.lembreteDecidido) {
    const doGemini = String(dados.lembrete || '').toLowerCase();
    const decisao =
      doGemini === 'sim' ? 'sim' : doGemini === 'nao' || doGemini === 'não' ? 'nao' : detectarLembrete(texto);

    if (decisao === 'nao') {
      agendamento.lembreteDecidido = true;
      agendamento.lembreteDesejado = false;
      agendamento.lembrete = null;
      agendamento.lembreteFalado = '';
    } else if (decisao === 'sim') {
      const antecedencia =
        String(dados.lembrete_antecedencia || '').trim() || trechoLembrete(texto) || texto;
      if (salvarLembrete(antecedencia)) {
        agendamento.lembreteDecidido = true;
        agendamento.lembreteDesejado = true;
      }
    }
  }
}

// Tira da descrição o que já virou data, hora, duração ou lembrete.
// Exemplo: "Reunião amanhã às 14:30 por 1 hora" fica "Reunião".
function limparDescricao(texto) {
  const original = String(texto || '');

  // Corta a descrição no primeiro trecho que fala de data, hora, duração
  // ou lembrete. O que vem antes é o nome do compromisso.
  const marcador =
    /(\bdepois de amanh[ãa]|\bamanh[ãa]|\bhoje\b|\b(domingo|segunda|ter[cç]a|quarta|quinta|sexta|s[áa]bado)([- ]feira)?\b|\b(pr[óo]xima\s+semana|semana que vem|semana seguinte)\b|\bdia\s+\d{1,2}\b|\b\d{1,2}\s*[\/\-.]\s*\d{1,2}\b|\b(às|as|pelas|pela|das|de|para)\s+\d{1,2}\b|\b\d{1,2}\s*(horas?|h)\b|\b\d{1,2}\s*(min|minutos?)\b|\b(por|durante)\b|\b(me\s+)?(lembr\w*|avis\w*|aviso|alarme|alerta)\b|\bmeia\s*hor\w*\b|\btoda a (manh[ãa]|tarde|noite)\b|\btodo o dia\b|[.,;]\s*(me|por|as|às|de|para)\b)/i;

  const corte = original.search(marcador);
  let limpo = corte > 0 ? original.slice(0, corte) : original;

  limpo = limpo
    .replace(/[\s,;:.\-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    // Tira o verbo inicial: "quero agendar um dentista" -> "um dentista"
    .replace(/^(eu\s+)?(quero|gostaria de|preciso|pode|posso|vou|me)\s+(agendar|marcar|marca|agende|criar|colocar|fazer)\s+/i, '')
    .replace(/^(agendar|marcar|marca|agende|criar|colocar)\s+/i, '')
    // Tira a preposição que sobrou no fim: "dentista para" -> "dentista"
    .replace(/\s+(para|no|na|em|de|do|da|as|às|e)$/i, '')
    .trim()
    // Tira o artigo inicial: "um dentista" -> "dentista"
    .replace(/^(um|uma|o|a|os|as)\s+/i, '')
    .replace(/[\s,;:.\-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!limpo) return '';
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

// Converte o texto de "atributos_compromisso" em uma lista de campos.
// Exemplo: "Descrição - Data_Inicial - Hora_Inicial" ->
// ['descricao', 'dataInicio', 'horaInicio']
function interpretarAtributos(texto) {
  const lista = [];
  String(texto || '')
    .split(/[;,\-–—|]/)
    .forEach((item) => {
      const bruto = normalizarTexto(item).replace(/_/g, ' ');
      if (!bruto) return;
      let campo = null;
      if (/descri/.test(bruto)) campo = 'descricao';
      else if (/data/.test(bruto)) campo = 'dataInicio';
      else if (/hora/.test(bruto)) campo = 'horaInicio';
      else if (/dura/.test(bruto)) campo = 'duracao';
      else if (/lembrete/.test(bruto)) campo = 'lembrete';
      if (campo && lista.indexOf(campo) === -1) lista.push(campo);
    });
  return lista;
}

// Estado da máquina que pede o atributo obrigatório que falta.
// Só considera os atributos listados em config.atributosCompromisso.
function estadoDoCampoFaltante() {
  for (const campo of config.atributosCompromisso) {
    if (campo === 'descricao' && !agendamento.descricao) return ESTADOS.AGUARDANDO_DESCRICAO;
    if (campo === 'dataInicio' && !agendamento.dataInicio) return ESTADOS.AGUARDANDO_DATA;
    if (campo === 'horaInicio' && !agendamento.horaInicio) return ESTADOS.AGUARDANDO_HORA;
    if (campo === 'duracao' && !agendamento.duracao) return ESTADOS.AGUARDANDO_DURACAO;
    if (campo === 'lembrete') {
      if (!agendamento.lembreteDecidido) return ESTADOS.AGUARDANDO_LEMBRETE_SIM_NAO;
      if (agendamento.lembreteDesejado && !agendamento.lembrete) return ESTADOS.AGUARDANDO_LEMBRETE_TEMPO;
    }
  }
  return null;
}

// Pede o próximo dado que falta. Com tudo pronto, mostra o resumo.
async function pedirProximoCampoFaltante() {
  const proximo = estadoDoCampoFaltante();
  if (!proximo) {
    concluirAgendamento();
    return;
  }

  estado = proximo;
  falarPerguntaEProxima(perguntaDoEstado());
}

// Reconhece o comando "cancelar ação" e frases parecidas.
// Usa frases específicas para não cancelar por engano um compromisso
// como "cancelar contrato".
function ehComandoCancelar(texto) {
  const limpo = normalizarTexto(texto);
  if (/^(cancelar|cancela|cancele|abortar|aborta|descartar|descarta|parar)$/.test(limpo)) {
    return true;
  }
  if (/\b(cancelar|cancela|cancele)\s+(a\s+|o\s+|esse\s+|este\s+|meu\s+)?(acao|agendamento|compromisso|cadastro|tudo|isso)\b/.test(limpo)) {
    return true;
  }
  if (/\b(descartar|abortar)\s+(a\s+)?(acao|agendamento|compromisso)\b/.test(limpo)) {
    return true;
  }
  // Frases comuns de desistência
  if (/\b(deixa (pra|para) la|deixe (pra|para) la|nao quero mais|esquece (isso|tudo)|para tudo|cancelar acao)\b/.test(limpo)) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------
// Repetição da pergunta quando o usuário não responde a tempo
// ---------------------------------------------------------------
let timerEspera = null;

function cancelarTimerEspera() {
  if (timerEspera) clearTimeout(timerEspera);
  timerEspera = null;
}

// Estados em que o silêncio valida o compromisso sozinho:
// a confirmação final e o fornecimento dos dados para correção.
function aguardaValidacaoAutomatica() {
  return (
    estado === ESTADOS.AGUARDANDO_CONFIRMACAO ||
    estado === ESTADOS.AGUARDANDO_CORRECAO_ESCOLHA ||
    estado === ESTADOS.AGUARDANDO_CAMPO_CORRECAO ||
    estado === ESTADOS.AGUARDANDO_CORRECAO_VALOR
  );
}

// Marca a espera pela interação. Se o tempo acabar, o compromisso é validado.
// O tempo vem de config.json (tempo_em_segundos_de_espera_de_interacao).
function agendarEsperaDeInteracao() {
  cancelarTimerEspera();
  if (!aguardandoResposta()) return;

  const segundos = Math.max(3, Number(config.tempoEsperaInteracao) || 10);
  timerEspera = setTimeout(() => {
    timerEspera = null;
    if (!aguardandoResposta() || !aguardaValidacaoAutomatica()) return;
    validarPorTempoEsgotado();
  }, segundos * 1000);
}

// Marca uma nova espera. O tempo vem de config.json (tempoEsperaResposta).
function agendarRepeticaoDaPergunta() {
  cancelarTimerEspera();
  if (!aguardandoResposta()) return;

  // Na confirmação e na correção o silêncio valida o compromisso
  if (aguardaValidacaoAutomatica()) {
    agendarEsperaDeInteracao();
    return;
  }

  const segundos = Math.max(3, Number(config.tempoEsperaResposta) || 15);
  timerEspera = setTimeout(() => {
    timerEspera = null;
    if (!aguardandoResposta()) return;
    mostrarStatus('Sem resposta. Vou repetir a pergunta.');
    falarPerguntaEProxima(perguntaDoEstado());
  }, segundos * 1000);
}

// ---------------------------------------------------------------
// Início e reinício do fluxo
// ---------------------------------------------------------------

// Apaga os dados do compromisso guardados na memória
function limparAgendamento() {
  agendamento.descricao = '';
  agendamento.dataInicio = '';
  agendamento.horaInicio = '';
  agendamento.duracao = '';
  agendamento.dataFim = '';
  agendamento.horaFim = '';
  agendamento.duracaoFalada = '';
  agendamento.lembreteFalado = '';
  agendamento.lembrete = null;
  agendamento.lembreteDecidido = false;
  agendamento.lembreteDesejado = false;
  agendamento.criadoEm = null;
}
function iniciarFluxo() {
  cancelarTimerEspera();
  limparAviso();
  limparAgendamento();
  campoCorrecao = null;
  estado = ESTADOS.AGUARDANDO_DESCRICAO;
  elResumo.classList.add('oculto');
  mostrarBotaoCancelar(true);

  // Exibe e fala a primeira pergunta (o Gemini pode redigi-la)
  falarPerguntaEProxima(perguntaDoEstado());
}

function reiniciarFluxo() {
  cancelarTimerEspera();
  if (sintese) sintese.cancel();
  estaFalando = false;
  escutaContinua = false;
  fecharMicrofone();
  elChat.innerHTML = '';
  limparAgendamento();
  campoCorrecao = null;
  estado = ESTADOS.INICIAL;
  elResumo.classList.add('oculto');
  mostrarBotaoCancelar(false);
  limparAviso();
  mostrarStatus('');
  liberarMicrofone();
}

// ---------------------------------------------------------------
// Captura de voz
// ---------------------------------------------------------------
// `forcar` = clique direto no microfone: interrompe a fala e escuta agora
function iniciarEscuta(forcar) {
  if (estado === ESTADOS.INICIAL || estado === ESTADOS.CONCLUIDO) return;
  if (!Reconhecimento) {
    mostrarAviso('Reconhecimento de voz indisponível. Digite a resposta no campo de texto.');
    elCampoTexto.focus();
    return;
  }
  if (ouvindo || consultandoGemini || preparandoPergunta) return;

  if (estaFalando) {
    if (!forcar) return;
    // O usuário quer falar: a leitura em voz para aqui
    cancelarFala();
  }

  limparAviso();
  mostrarStatus('Preparando o microfone…');

  // A permissão é pedida uma vez; depois o navegador lembra da escolha
  pedirPermissaoMicrofone().then(() => {
    if (estado === ESTADOS.INICIAL || estado === ESTADOS.CONCLUIDO || ouvindo) {
      mostrarStatus('');
      return;
    }
    iniciarReconhecimento();
  });
}

// Abre a captura com o reconhecedor já existente
function iniciarReconhecimento() {
  const rec = obterReconhecimento();
  try {
    rec.start();
  } catch (erro) {
    // O objeto pode estar em processo de fechamento: reinicia depois
    try {
      rec.abort();
    } catch (erroAbort) {
      // ignora
    }
    setTimeout(() => {
      try {
        rec.start();
      } catch (erro2) {
        mostrarStatus('');
        mostrarAviso('Não consegui abrir o microfone. Toque no microfone de novo ou digite a resposta.');
      }
    }, 300);
  }
}

// Mostra e fala a pergunta da próxima etapa.
// A pergunta pode ser redigida pelo Gemini. Se outra etapa começar antes,
// esta pergunta é descartada.
async function falarPerguntaEProxima(texto) {
  pedidoPergunta += 1;
  const meuPedido = pedidoPergunta;
  const estadoNaChamada = estado;

  const fala = await textoDaPergunta(texto);
  if (meuPedido !== pedidoPergunta || estado !== estadoNaChamada) return;

  perguntar(fala, null);
}

// ---------------------------------------------------------------
// Tratamento da resposta do usuário (voz ou texto)
// ---------------------------------------------------------------
async function tratarResposta(resposta) {
  const texto = String(resposta || '').trim();
  if (!texto) {
    mostrarAviso('A resposta está vazia. Fale ou digite o conteúdo.');
    return;
  }

  // Só aceita resposta se o diálogo espera algum dado
  if (!aguardandoResposta()) return;
  // Já existe uma resposta em interpretação: ignora a repetição
  if (consultandoGemini) return;

  cancelarTimerEspera();
  limparAviso();
  adicionarMensagem(texto, 'usuario');
  mostrarStatus('');
  elCampoTexto.value = '';

  // O microfone fecha enquanto o Gemini interpreta a fala
  consultandoGemini = true;
  pararCapturaAtual();
  let interpretacao = null;
  try {
    interpretacao = await interpretarComGemini(texto);
  } finally {
    consultandoGemini = false;
  }

  // No resumo, "descartar" desconsidera o compromisso e volta ao início
  if (estado === ESTADOS.AGUARDANDO_CONFIRMACAO) {
    responderConfirmacao(texto, interpretacao);
    return;
  }

  // O comando de cancelamento vale em qualquer etapa do diálogo
  if (ehComandoCancelar(texto) || (interpretacao && interpretacao.intencao === 'cancelar')) {
    cancelarAcao();
    return;
  }

  switch (estado) {
    case ESTADOS.AGUARDANDO_DESCRICAO: {
      // A descrição pode trazer a data, a hora, a duração e o lembrete
      const limpa = String((interpretacao && interpretacao.descricao) || '').trim();
      agendamento.descricao = limpa;
      complementarCampos(texto, interpretacao);
      // Sem o Gemini, a descrição perde os trechos já usados nos outros campos
      if (!limpa) agendamento.descricao = limparDescricao(texto);
      pedirProximoCampoFaltante();
      return;
    }

    case ESTADOS.AGUARDANDO_DATA: {
      // Aceita a data falada em formatos variados antes de montar o resumo
      const data = normalizarData(valorInterpretado(texto, interpretacao));
      if (!dataValida(data)) {
        naoEntendiData();
        return;
      }
      agendamento.dataInicio = data;
      complementarCampos(texto, interpretacao);
      pedirProximoCampoFaltante();
      return;
    }

    case ESTADOS.AGUARDANDO_HORA: {
      // Aceita a hora falada em formatos variados antes de montar o resumo
      const hora = normalizarHora(valorInterpretado(texto, interpretacao));
      if (!horaValida(hora)) {
        naoEntendiHora();
        return;
      }
      agendamento.horaInicio = hora;
      complementarCampos(texto, interpretacao);
      pedirProximoCampoFaltante();
      return;
    }

    case ESTADOS.AGUARDANDO_DURACAO: {
      // Calcula a data e a hora de término a partir da duração
      if (!salvarDuracao(valorInterpretado(texto, interpretacao))) {
        naoEntendiDuracao();
        return;
      }
      complementarCampos(texto, interpretacao);
      pedirProximoCampoFaltante();
      return;
    }

    case ESTADOS.AGUARDANDO_LEMBRETE_SIM_NAO:
      responderLembreteSimNao(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_LEMBRETE_TEMPO:
      if (!salvarLembrete(valorInterpretado(texto, interpretacao))) {
        naoEntendiLembrete();
        return;
      }
      agendamento.lembreteDecidido = true;
      agendamento.lembreteDesejado = true;
      pedirProximoCampoFaltante();
      return;

    case ESTADOS.AGUARDANDO_CONFIRMACAO:
      responderConfirmacao(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_CORRECAO_ESCOLHA:
      responderEscolhaCorrecao(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_CAMPO_CORRECAO:
      responderCampoCorrecao(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_CORRECAO_VALOR:
      responderCorrecaoValor(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_EXCLUSAO_CONFIRMACAO:
      responderExclusao(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_NOVO:
      responderNovoCompromisso(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_APOS_CANCELAMENTO:
      responderAposCancelamento(texto, interpretacao);
      return;

    case ESTADOS.AGUARDANDO_FECHAR:
      responderFechar(texto, interpretacao);
      return;

    default:
      return;
  }
}

// Avisa que a data não foi entendida e repete a pergunta
function naoEntendiData() {
  mostrarAviso('Não entendi a data. Diga algo como 12/12/2026, hoje ou amanhã.');
  falarEmSequencia(['Não peguei a data.', perguntaDoEstado()]);
}

// Avisa que a hora não foi entendida e repete a pergunta
function naoEntendiHora() {
  mostrarAviso('Não entendi a hora. Diga algo como 14:30 ou duas e meia da tarde.');
  falarEmSequencia(['Não peguei a hora.', perguntaDoEstado()]);
}

// Avisa que a duração não foi entendida e repete a pergunta
function naoEntendiDuracao() {
  mostrarAviso('Não entendi a duração. Diga algo como 30 minutos, 2 horas ou toda a tarde.');
  falarEmSequencia(['Não peguei a duração.', perguntaDoEstado()]);
}

// Avisa que a antecedência do lembrete não foi entendida e repete a pergunta
function naoEntendiLembrete() {
  mostrarAviso('Não entendi o tempo do lembrete. Diga algo como 15 minutos ou um dia.');
  falarEmSequencia(['Não peguei o tempo do lembrete.', perguntaDoEstado()]);
}

// Resposta à pergunta "Deseja ser lembrado desse compromisso?"
function responderLembreteSimNao(texto, interpretacao) {
  const doGemini = simNaoComGemini(interpretacao);
  const escolha = doGemini === null ? interpretarSimNao(texto) : doGemini;
  if (escolha === null) {
    repetirPerguntaSimNao();
    return;
  }

  if (escolha) {
    agendamento.lembreteDecidido = true;
    agendamento.lembreteDesejado = true;
    // O usuário pode dizer o tempo junto com o "sim": "sim, 30 minutos antes"
    if (salvarLembrete(texto)) {
      pedirProximoCampoFaltante();
      return;
    }
    estado = ESTADOS.AGUARDANDO_LEMBRETE_TEMPO;
    falarPerguntaEProxima(perguntaDoEstado());
    return;
  }

  // Sem lembrete: segue para o resumo
  agendamento.lembreteDecidido = true;
  agendamento.lembreteDesejado = false;
  agendamento.lembrete = null;
  agendamento.lembreteFalado = '';
  pedirProximoCampoFaltante();
}

// Tempo de espera pela interação acabou na validação ou na correção:
// valida o compromisso sozinho, avisa na tela e segue o fluxo.
async function validarPorTempoEsgotado() {
  cancelarTimerEspera();
  cancelarFala();
  pararCapturaAtual();

  const aviso = 'Tempo de espera pela sua interação expirado';
  registrarCriacao();
  estado = ESTADOS.AGUARDANDO_NOVO;
  mostrarBotaoCancelar(true);
  mostrarStatus(aviso);
  adicionarMensagem(aviso, 'ia');
  adicionarMensagem('Ok! Dados validados.', 'ia');

  const pergunta = await textoDaPergunta(perguntaDoEstado());
  adicionarMensagem(pergunta, 'ia');
  falarEmSequencia([aviso + '. Ok! Dados validados.', pergunta]);
}

// ---------------------------------------------------------------
// Depois do resumo: novo compromisso ou fechar a aplicação
// ---------------------------------------------------------------

// Pediu de novo quando a resposta não foi sim nem não
function repetirPerguntaSimNao() {
  mostrarAviso('Não entendi. Diga "sim" ou "não".');
  falarEmSequencia(['Sim ou não?', perguntaDoEstado()]);
}

// ---------------------------------------------------------------
// Cancelamento da ação (por voz, por texto ou pelo botão)
// ---------------------------------------------------------------
// Descarta o compromisso, avisa o usuário e reinicia o fluxo
async function descartarAgendamento(mensagem) {
  cancelarTimerEspera();
  cancelarFala();
  pararCapturaAtual();

  limparAgendamento();
  campoCorrecao = null;
  elResumo.classList.add('oculto');
  elCampoTexto.value = '';
  limparAviso();
  mostrarStatus('');

  adicionarMensagem(mensagem, 'ia');

  // Reinicia o diálogo já com a escuta ligada
  escutaContinua = true;
  estado = ESTADOS.AGUARDANDO_DESCRICAO;
  mostrarBotaoCancelar(true);

  const pergunta = await textoDaPergunta(perguntaDoEstado());
  adicionarMensagem(pergunta, 'ia');
  falarEmSequencia([mensagem, pergunta]);
}

// Cancelamento: descarta o compromisso e pergunta o que fazer depois
async function cancelarAcao() {
  cancelarTimerEspera();
  cancelarFala();
  pararCapturaAtual();

  limparAgendamento();
  campoCorrecao = null;
  elResumo.classList.add('oculto');
  elCampoTexto.value = '';
  limparAviso();
  mostrarStatus('');

  const mensagem = 'Tudo bem, cancelei.';
  adicionarMensagem(mensagem, 'ia');

  // Pergunta se o usuário quer um novo compromisso ou deixar o app
  escutaContinua = true;
  estado = ESTADOS.AGUARDANDO_APOS_CANCELAMENTO;
  mostrarBotaoCancelar(true);

  const pergunta = await textoDaPergunta(perguntaDoEstado());
  adicionarMensagem(pergunta, 'ia');
  falarEmSequencia([mensagem, pergunta]);
}

// Resposta a "cadastrar um novo compromisso ou deixar a aplicação?"
function responderAposCancelamento(texto, interpretacao) {
  const escolha = interpretarNovoOuSair(texto, interpretacao);

  if (escolha === 'novo') {
    elResumo.classList.add('oculto');
    iniciarFluxo();
    return;
  }

  if (escolha === 'sair') {
    estado = ESTADOS.AGUARDANDO_FECHAR;
    falarPerguntaEProxima(perguntaDoEstado());
    return;
  }

  mostrarAviso('Não entendi. Diga "novo compromisso" ou "deixar a aplicação".');
  falarEmSequencia(['Novo compromisso ou sair?', perguntaDoEstado()]);
}

function excluirAgendamento() {
  descartarAgendamento('Pronto, excluí o compromisso.');
}

// ---------------------------------------------------------------
// Confirmação, correção e exclusão do compromisso
// ---------------------------------------------------------------
// Lê a resposta ao resumo: confirmar, alterar, descartar ou nada
function acaoDoResumo(texto, interpretacao) {
  const intencao = interpretacao ? interpretacao.intencao : null;
  if (intencao === 'excluir') return 'descartar';
  if (intencao === 'corrigir') return 'alterar';
  if (intencao === 'confirmar') return 'confirmar';

  const limpo = ' ' + normalizarTexto(texto) + ' ';
  if (/\b(descartar|descarta|descarto|excluir|exclui|excluo|apagar|apaga|jogar fora|joga fora|desconsiderar|desconsidera)\b/.test(limpo)) {
    return 'descartar';
  }
  if (/\b(alterar|altera|corrigir|corrige|mudar|muda|editar|edita|trocar|troca)\b/.test(limpo)) return 'alterar';

  // "sim" confirma; "não" quer dizer que falta alterar algo
  const simNao = interpretarSimNao(texto);
  if (simNao === true) return 'confirmar';
  if (simNao === false) return 'alterar';

  return null;
}

function responderConfirmacao(texto, interpretacao) {
  const acao = acaoDoResumo(texto, interpretacao);

  if (acao === 'confirmar') {
    // Valida os dados e acrescenta a data e a hora da validação
    registrarCriacao();
    adicionarMensagem('Ok! Dados validados.', 'ia');
    estado = ESTADOS.AGUARDANDO_NOVO;
    validarConfirmacaoComPergunta();
    return;
  }

  if (acao === 'alterar') {
    // Pergunta o que deve ser alterado e depois mostra o resumo de novo
    estado = ESTADOS.AGUARDANDO_CAMPO_CORRECAO;
    falarPerguntaEProxima(perguntaDoEstado());
    return;
  }

  if (acao === 'descartar') {
    descartarAgendamento('Tudo bem, descartei.');
    return;
  }

  mostrarAviso('Não entendi. Diga "confirma", "alterar" ou "descartar".');
  falarEmSequencia(['Confirma, altera ou descarta?', perguntaDoEstado()]);
}

// Depois de "Ok! Dados validados.", pergunta se quer cadastrar outro
async function validarConfirmacaoComPergunta() {
  pedidoPergunta += 1;
  const meuPedido = pedidoPergunta;
  const pergunta = await textoDaPergunta(perguntaDoEstado());
  if (meuPedido !== pedidoPergunta || estado !== ESTADOS.AGUARDANDO_NOVO) return;
  adicionarMensagem(pergunta, 'ia');
  falarEmSequencia(['Ok! Dados validados.', pergunta]);
}

function responderEscolhaCorrecao(texto, interpretacao) {
  const limpo = normalizarTexto(texto);
  const intencao = interpretacao ? interpretacao.intencao : null;

  if (
    intencao === 'corrigir' ||
    /\b(corrigir|corrige|corrija|correcao|alterar|altera|mudar|muda|editar|edita)\b/.test(limpo)
  ) {
    estado = ESTADOS.AGUARDANDO_CAMPO_CORRECAO;
    falarPerguntaEProxima(perguntaDoEstado());
    return;
  }

  if (
    intencao === 'excluir' ||
    /\b(excluir|exclui|exclua|exclusao|apagar|apaga|deletar|deleta|remover|remove)\b/.test(limpo)
  ) {
    estado = ESTADOS.AGUARDANDO_EXCLUSAO_CONFIRMACAO;
    falarPerguntaEProxima(perguntaDoEstado());
    return;
  }

  // "Não" à correção segue para a confirmação de exclusão
  const negou = intencao === 'negar' ? true : intencao === 'confirmar' ? false : null;
  if (negou === null ? interpretarSimNao(texto) === false : negou) {
    estado = ESTADOS.AGUARDANDO_EXCLUSAO_CONFIRMACAO;
    falarPerguntaEProxima(perguntaDoEstado());
    return;
  }

  mostrarAviso('Não entendi. Diga "corrigir" ou "excluir".');
  falarEmSequencia(['Corrigir ou excluir?', perguntaDoEstado()]);
}

function responderCampoCorrecao(texto, interpretacao) {
  const limpo = normalizarTexto(texto);
  let campo = null;

  // O Gemini já pode ter dito qual dado corrigir
  const mapaGemini = {
    descricao: 'descricao',
    data: 'dataInicio',
    hora: 'horaInicio',
    duracao: 'duracao',
    lembrete: 'lembrete',
  };
  if (interpretacao && mapaGemini[interpretacao.campo]) {
    campo = mapaGemini[interpretacao.campo];
  }

  if (!campo && /\b(descricao|assunto|nome)\b/.test(limpo)) {
    campo = 'descricao';
  }
  if (!campo && /\b(lembrete|lembrar|lembra|aviso|alarme)\b/.test(limpo)) {
    campo = 'lembrete';
  }
  if (!campo && /\b(duracao|termino|termina)\b/.test(limpo)) {
    campo = 'duracao';
  }
  if (!campo && /\b(hora|horario)\b/.test(limpo)) {
    campo = 'horaInicio';
  }
  if (!campo && /\b(data|dia)\b/.test(limpo)) {
    campo = 'dataInicio';
  }

  if (!campo) {
    mostrarAviso('Não entendi qual dado corrigir. Diga descrição, data, hora, duração ou lembrete.');
    falarEmSequencia(['Qual dado?', perguntaDoEstado()]);
    return;
  }

  campoCorrecao = campo;
  estado = ESTADOS.AGUARDANDO_CORRECAO_VALOR;
  falarPerguntaEProxima(perguntaDoEstado());
}

function responderCorrecaoValor(texto, interpretacao) {
  if (campoCorrecao === 'dataInicio') {
    agendamento.dataInicio = normalizarData(valorInterpretado(texto, interpretacao));
    recalcularTermino();
    recalcularLembrete();
  } else if (campoCorrecao === 'horaInicio') {
    agendamento.horaInicio = normalizarHora(valorInterpretado(texto, interpretacao));
    recalcularTermino();
    recalcularLembrete();
  } else if (campoCorrecao === 'duracao') {
    // Duração não entendida: mantém a correção aberta e pede de novo
    if (!salvarDuracao(valorInterpretado(texto, interpretacao))) {
      naoEntendiDuracao();
      return;
    }
  } else if (campoCorrecao === 'lembrete') {
    // Tempo do lembrete não entendido: mantém a correção aberta
    if (!salvarLembrete(valorInterpretado(texto, interpretacao))) {
      naoEntendiLembrete();
      return;
    }
  } else {
    agendamento.descricao = texto;
  }

  campoCorrecao = null;
  // Novo resumo e nova confirmação, como no fluxo inicial
  concluirAgendamento();
}

function responderExclusao(texto, interpretacao) {
  const doGemini = simNaoComGemini(interpretacao);
  const escolha = doGemini === null ? interpretarSimNao(texto) : doGemini;
  if (escolha === null) {
    repetirPerguntaSimNao();
    return;
  }

  if (escolha) {
    excluirAgendamento();
    return;
  }

  // Não quer excluir: volta a escolher entre corrigir e excluir
  estado = ESTADOS.AGUARDANDO_CORRECAO_ESCOLHA;
  falarPerguntaEProxima(perguntaDoEstado());
}

function responderNovoCompromisso(texto, interpretacao) {
  const doGemini = simNaoComGemini(interpretacao);
  const escolha = doGemini === null ? interpretarSimNao(texto) : doGemini;
  if (escolha === null) {
    repetirPerguntaSimNao();
    return;
  }

  if (escolha) {
    // Sim: esconde o resumo e começa o diálogo de novo
    elResumo.classList.add('oculto');
    iniciarFluxo();
    return;
  }

  // Não: pergunta se o usuário quer fechar a aplicação
  estado = ESTADOS.AGUARDANDO_FECHAR;
  falarPerguntaEProxima(perguntaDoEstado());
}

function responderFechar(texto, interpretacao) {
  const doGemini = simNaoComGemini(interpretacao);
  const escolha = doGemini === null ? interpretarSimNao(texto) : doGemini;
  if (escolha === null) {
    repetirPerguntaSimNao();
    return;
  }

  if (escolha) {
    // Sim: encerra o app e abre o site configurado no config.json
    cancelarTimerEspera();
    escutaContinua = false;
    mostrarBotaoCancelar(false);
    if (sintese) sintese.cancel();
    estaFalando = false;
    pararCapturaAtual();
    fecharMicrofone();
    abrirSite(config.urlFechamento);
    return;
  }

  // Não: fecha o microfone e explica como recomeçar
  encerrarEscuta();
}

// Abre o site configurado (chamado quando o usuário quer fechar o app)
function abrirSite(url) {
  window.location.assign(url);
}

// Fecha o microfone e deixa a mensagem na tela e na linha do prompt
function encerrarEscuta() {
  cancelarTimerEspera();
  escutaContinua = false;
  estado = ESTADOS.CONCLUIDO;
  mostrarBotaoCancelar(false);
  if (sintese) sintese.cancel();
  estaFalando = false;
  pararCapturaAtual();
  fecharMicrofone();
  liberarMicrofone();

  const mensagem = 'Beleza. Quando quiser, clique no microfone.';
  mostrarStatus(mensagem);
  adicionarMensagem(mensagem, 'ia');
  falar(mensagem, null);
}

// ---------------------------------------------------------------
// Conclusão: monta o resumo, exibe e lê em voz alta
// ---------------------------------------------------------------

// Mostra no bloco de resumo todos os dados do agendamento
function preencherResumoNaTela() {
  elResumoDescricao.textContent = agendamento.descricao || '—';
  elResumoData.textContent = agendamento.dataInicio || '—';
  elResumoHora.textContent = agendamento.horaInicio || '—';
  elResumoDuracao.textContent = agendamento.duracao || '—';
  elResumoDataFim.textContent = agendamento.dataFim || '—';
  elResumoHoraFim.textContent = agendamento.horaFim || '—';
  elResumoCriacaoData.textContent = agendamento.criadoEm ? agendamento.criadoEm.data : '—';
  elResumoCriacaoHora.textContent = agendamento.criadoEm ? agendamento.criadoEm.hora : '—';
  elResumoFuso.textContent = agendamento.criadoEm ? agendamento.criadoEm.fuso : '—';

  elResumoLembrete.textContent = agendamento.lembrete
    ? 'Sim (' + agendamento.lembrete.antecedencia + ' antes)'
    : 'Não';
  elResumoLembreteData.textContent = agendamento.lembrete ? agendamento.lembrete.data : '—';
  elResumoLembreteHora.textContent = agendamento.lembrete ? agendamento.lembrete.hora : '—';
}

// Marca a data e a hora em que o agendamento foi validado
function registrarCriacao() {
  const agora = new Date();
  agendamento.criadoEm = {
    data: formatarData(agora),
    hora: formatarHoraCompleta(agora),
    fuso: descreverFusoHorario(),
  };
  preencherResumoNaTela();
}

async function concluirAgendamento() {
  // Lembrete: sim ou não, com a data e a hora do aviso
  const linhasLembrete = agendamento.lembrete
    ? 'Lembrete (sim/não): Sim, ' + agendamento.lembrete.antecedencia + ' antes.\n' +
      '  Data do lembrete: ' + agendamento.lembrete.data + '\n' +
      '  Hora do lembrete: ' + agendamento.lembrete.hora
    : 'Lembrete (sim/não): Não\n' +
      '  Data do lembrete: —\n' +
      '  Hora do lembrete: —';

  // Resumo falado curto: só o essencial. O quadro na tela tem todos os campos.
  // Duração e lembrete podem não estar configurados em atributos_compromisso.
  const falouFim =
    agendamento.horaFim &&
    (agendamento.dataFim === agendamento.dataInicio
      ? ', até ' + agendamento.horaFim
      : ', até ' + agendamento.dataFim + ' às ' + agendamento.horaFim);
  const falouLembrete = agendamento.lembrete
    ? 'Te lembro ' + agendamento.lembrete.antecedencia + ' antes.'
    : '';
  const falaResumo =
    'Pronto. ' +
    agendamento.descricao + ', ' +
    agendamento.dataInicio + ' às ' + agendamento.horaInicio +
    (falouFim || '') + '.' +
    (falouLembrete ? ' ' + falouLembrete : '');

  const textoResumo =
    'Compromisso:\n' +
    '  Descrição: ' + (agendamento.descricao || '—') + '\n' +
    '  Início:\n' +
    '    Data: ' + (agendamento.dataInicio || '—') + '\n' +
    '    Hora: ' + (agendamento.horaInicio || '—') + '\n' +
    '  Duração: ' + (agendamento.duracao || '—') + '\n' +
    '  Término:\n' +
    '    Data: ' + (agendamento.dataFim || '—') + '\n' +
    '    Hora: ' + (agendamento.horaFim || '—') + '\n' +
    (agendamento.duracao ? linhasLembrete : '');

  // Preenche o bloco de resumo na tela
  preencherResumoNaTela();
  elResumo.classList.remove('oculto');
  elResumo.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  adicionarMensagem(textoResumo, 'ia');

  // Depois do resumo, pede a confirmação do agendamento.
  // O microfone continua aberto para a resposta.
  estado = ESTADOS.AGUARDANDO_CONFIRMACAO;
  liberarMicrofone();

  // A pergunta de confirmação pode ser redigida pelo Gemini
  pedidoPergunta += 1;
  const meuPedido = pedidoPergunta;
  const pergunta = await textoDaPergunta(perguntaDoEstado());
  if (meuPedido !== pedidoPergunta || estado !== ESTADOS.AGUARDANDO_CONFIRMACAO) return;
  adicionarMensagem(pergunta, 'ia');

  // Resumo curto e pergunta são falados em trechos separados. Assim a pergunta
  // final tem pausa e entonação de pergunta.
  falarEmSequencia([falaResumo, pergunta]);
}

// ---------------------------------------------------------------
// Eventos da interface
// ---------------------------------------------------------------
elBtnMicrofone.addEventListener('click', () => {
  // No início, o clique abre o fluxo com a primeira pergunta e liga a escuta
  if (estado === ESTADOS.INICIAL) {
    escutaContinua = true;
    iniciarFluxo();
    return;
  }

  // No fim do diálogo, o clique começa um novo agendamento
  if (estado === ESTADOS.CONCLUIDO) {
    limparAviso();
    escutaContinua = true;
    iniciarFluxo();
    return;
  }

  // Nos estados de espera, o clique liga ou desliga a escuta contínua
  if (aguardandoResposta()) {
    if (ouvindo) {
      escutaContinua = false;
      pararCapturaAtual();
      mostrarStatus('Escuta parada. Toque no microfone para falar de novo.');
      return;
    }
    // Se a IA estiver falando, a fala é interrompida para ouvir o usuário
    escutaContinua = true;
    iniciarEscuta(true);
    return;
  }
});

elFormTexto.addEventListener('submit', (evento) => {
  evento.preventDefault();
  tratarResposta(elCampoTexto.value);
});

elBtnNovo.addEventListener('click', () => {
  reiniciarFluxo();
  // Inicia um novo agendamento já com a escuta ligada
  escutaContinua = true;
  iniciarFluxo();
});

// Botão visível de cancelar ação: descarta o compromisso em andamento
elBtnCancelar.addEventListener('click', () => {
  if (!aguardandoResposta()) return;
  adicionarMensagem('Cancelar ação', 'usuario');
  cancelarAcao();
});

// O microfone começa liberado no estado INICIAL
liberarMicrofone();
mostrarBotaoCancelar(false);

// A agenda liga o microfone sozinha. A permissão é pedida uma única vez;
// com ela dada, o diálogo começa sem nenhum clique.
function iniciarAutomatico() {
  if (estado !== ESTADOS.INICIAL) return;
  if (!Reconhecimento) return;

  // Espera a configuração para já usar o Gemini na primeira pergunta
  configCarregada.then(() => {
    if (estado !== ESTADOS.INICIAL) return;

    pedirPermissaoMicrofone().then((liberado) => {
      if (estado !== ESTADOS.INICIAL) return;
      if (!liberado) {
        mostrarAviso(
          'O navegador não liberou o microfone. Clique no cadeado ao lado do endereço, permita o microfone e recarregue a página. Você também pode digitar a resposta no campo de texto.'
        );
        return;
      }
      escutaContinua = true;
      iniciarFluxo();
    });
  });
}

// Aviso quando a página é aberta como arquivo local (file://).
// Nesse modo o Chrome não guarda a permissão e pergunta a cada captura.
if (location.protocol === 'file:') {
  mostrarAviso(
    'Esta página está aberta como arquivo. Abra em http://localhost:8000 para o navegador guardar a permissão do microfone. Use o arquivo iniciar.bat.'
  );
} else {
  // Começa a ouvir sem esperar clique
  iniciarAutomatico();
}
