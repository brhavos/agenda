# MVP — Sistema de Agendamento por Voz

Esta documentação explica o sistema com palavras simples, 
para quem não programa (linguagem de negócio).

## O que este sistema faz

Abre o prompt do Gemini para apoiar a tarefa de agendamentos de compromissos.
O objetivo é gerar compromissos a partir de um diálogo com o usuário.

Dados que precisam ser extraídos do diálogo com o usuário: Veja o Campo
"atributos_compromisso", do arquivo de Configurações.

Por ser um MVP, a intenção é apenas demonstrar as funcionalidades, sem salvar nada em banco de dados.

### Exemplos de diálogos e extrações
1-
"Quero agendar um dentista para segunda-feira da semana que vem".
Descrição do compromisso = Agendar um Dentista.
Data inicial: Por exemplo, se hoje for dia 16/12/2026 (quarta-feira), e o compromisso é para segunda-feira
da semana que vem, a data inicial deve ser 21/12/2026.
De acordo com o escopo de atributos, o usuário não informou o horário do compromisso, então o sistema deve
solicitar para o usuário.

## Tecnologias
- HTML;
- Bootstrap;
- CSS;
- Back-end em PHP 5.6 (`api-agenda.php`);
- Inteligência artificial - Gemini.

## Operação

### Usando a versão local (para testes)

- Tenha o PHP 5.6 instalado e o comando `php` disponível no PATH.
- Estando no windows explorer, dentro da pasta do projeto, dê dois cliques em `iniciar.bat`.
- O `iniciar.bat` sobe o servidor embutido do PHP (`php -S localhost:8000 router.php`).
- Abra no Chrome o endereço `http://localhost:8000`.

Ponto de atenção: Não abrir diretamente o `index.html` com dois cliques (endereço `file://`). 
Nesse modo o Chrome pede a permissão do microfone a cada fala.

### Usando na internet

Publicação: Para publicar na internet, envie `index.html`, `styles.css`, `app.js`, `api-agenda.php`, `.htaccess` e `config.json` por FTP. 
Use um endereço `https://`, porque o Chrome só libera o microfone em páginas seguras.

Ponto de atenção: O arquivo `iniciar.bat` e o `router.php` ficam só no computador local e não devem ser enviados para o FTP. O `.htaccess` bloqueia o download direto do `config.json` em servidores Apache.

## Configurações (`config.json`)

| Campo | Para que serve | Padrão |
| ---   | ---            | ---    |
| `urlFechamento` | Site aberto quando o usuário escolhe fechar a aplicação | `https://www.google.com.br` |
| `tempoEsperaResposta` | Segundos sem resposta antes de a Agenda repetir a pergunta | 15 |
| `geminiApiKey` | Chave da API Gemini. Sem chave, a Agenda usa só as regras locais | vazio |
| `geminiModel` | Nome do modelo Gemini usado no diálogo | `gemini-3.8-flash` |
| `geminiGerarPerguntas` | O Gemini também redige as perguntas. `false`: usa o texto fixo | `true` |

Ponto de atenção: a chave do Gemini fica dentro do `config.json`, só no servidor.
O navegador nunca recebe a chave: ele fala com `api-agenda.php`, que lê o `config.json` e chama o Gemini. 
Para o MVP, crie uma chave só para testes e com limite de uso.

## Escuta contínua

O microfone abre sozinho depois de cada pergunta.

## Repetir a pergunta

Se o usuário fica em silêncio por `tempoEsperaResposta` segundos, a Agenda repete a pergunta.

## Confirmação

Depois que todas informações forem fornecidas, publicar na tela um resumo do compromisso.

## Bip (aviso sonoro)

Com o objetivo de orientar o usuário para que o mesmo saiba o momento de se pronunciar,
um som curto, tipo "bip", avisa duas coisas:

- a Agenda está pronta para escutar;
- a Agenda terminou de falar.

## Gemini (entendimento da fala)

O Gemini é a inteligência artificial do Google que conduz o diálogo da Agenda.
Ele faz duas coisas:

1. **Escuta** Ela tem que ter a capacidade de extrair os atributos do Agendamento
	a partir do diálogo com o usuário. O diálogo deve ser fluente e integativo.
	Somente termina quando todas informações configuradas no campo "atributos_compromisso",
	constante no arquivo "config.json" forem obtidas, salvo se o usuário expressar o desejo
	de não mais querer o agendamento.
2. **Responde** A Agenda deve responder de forma educada e pragmática, até que o objetivo
	do diálogo seja atingido. Ela tem autonomia para enviar tantas perguntas quanto forem
	necessárias para a obtenção dos atributos do agendamento (descritos no arquivo de
	configuração).

Ponto de atenção: sem chave (`geminiApiKey` vazia), sem internet ou com erro na
API, a Agenda segue com o texto fixo e as regras locais. O diálogo não para.
Para desligar só a redação das perguntas, use `"geminiGerarPerguntas": false`.

Como ligar o Gemini:

1. Crie uma chave em `https://aistudio.google.com/apikey`.
2. Coloque a chave no campo `geminiApiKey` do `config.json`.
3. Abra a página de novo.

Para ver o nome de um modelo atual, consulte `https://ai.google.dev/gemini-api/docs/models`.

## Back-end PHP 5.6

O projeto tem duas partes:

- **index.html + app.js + styles.css (Front-end):** roda no navegador do usuário, cuida da interface, do microfone contínuo, do duplo bip, da voz feminina, do rascunho em tela e envia um POST em JSON para `api-agenda.php`.
- **api-agenda.php (Back-end):** roda no servidor PHP 5.6, lê a chave `geminiApiKey` do `config.json` com segurança, chama a API do Gemini e devolve o JSON para o `index.html`.

Ações do `api-agenda.php`:

| Ação | Método | Para que serve |
| --- | --- | --- |
| `api-agenda.php?acao=config` | GET | Devolve a configuração sem a chave e informa se o Gemini está ativo |
| `api-agenda.php?acao=gemini` | POST | Recebe o pedido Gemini e chama a API do Gemini no servidor |

Fallback local: se o `api-agenda.php` não estiver configurado ou der algum erro temporário de rede/cota, o próprio front-end consegue manter o teste funcionando localmente com as regras locais.

