<?php
/**
 * Back-end da Agenda por Voz (PHP 5.6).
 *
 * Ações:
 *   GET  api-agenda.php?acao=config   -> configuração pública (sem a chave)
 *   POST api-agenda.php?acao=gemini   -> envia { "corpo": { ...pedido Gemini... } }
 *                                        ao Gemini com a chave guardada no servidor
 *
 * A chave geminiApiKey fica apenas no config.json do servidor.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

// ---------------------------------------------------------------
// Leitura de arquivos e utilitários
// ---------------------------------------------------------------

function responder_json($status, $dados)
{
    http_response_code($status);
    echo json_encode($dados);
    exit;
}

function ler_config()
{
    $arquivo = __DIR__ . DIRECTORY_SEPARATOR . 'config.json';
    if (!is_file($arquivo) || !is_readable($arquivo)) {
        return array();
    }
    $bruto = file_get_contents($arquivo);
    if ($bruto === false) {
        return array();
    }
    $dados = json_decode($bruto, true);
    return is_array($dados) ? $dados : array();
}

function config_publica($cfg)
{
    $modelo = isset($cfg['geminiModel']) ? trim((string) $cfg['geminiModel']) : '';
    $chave = isset($cfg['geminiApiKey']) ? trim((string) $cfg['geminiApiKey']) : '';

    return array(
        'atributos_compromisso' => isset($cfg['atributos_compromisso']) ? $cfg['atributos_compromisso'] : '',
        'urlFechamento' => isset($cfg['urlFechamento']) ? $cfg['urlFechamento'] : '',
        'tempoEsperaResposta' => isset($cfg['tempoEsperaResposta']) ? $cfg['tempoEsperaResposta'] : null,
        'tempo_em_segundos_de_espera_de_interacao' => isset($cfg['tempo_em_segundos_de_espera_de_interacao'])
            ? $cfg['tempo_em_segundos_de_espera_de_interacao']
            : null,
        'geminiModel' => $modelo,
        'geminiGerarPerguntas' => isset($cfg['geminiGerarPerguntas']) ? $cfg['geminiGerarPerguntas'] : null,
        'geminiConfigurado' => $chave !== '',
    );
}

// ---------------------------------------------------------------
// Chamada HTTP ao Gemini (cURL com reserva em file_get_contents)
// ---------------------------------------------------------------

function chamar_gemini_http($url, $chave, $corpoJson, $timeout)
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $corpoJson);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_HTTPHEADER, array(
            'Content-Type: application/json',
            'x-goog-api-key: ' . $chave,
        ));
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeout);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);

        $resposta = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $erro = curl_error($ch);
        curl_close($ch);

        if ($resposta === false) {
            return array('ok' => false, 'status' => 0, 'corpo' => '', 'erro' => $erro);
        }
        return array('ok' => $status >= 200 && $status < 300, 'status' => $status, 'corpo' => $resposta, 'erro' => '');
    }

    // Reserva quando a extensão cURL não está habilitada
    $contexto = stream_context_create(array(
        'http' => array(
            'method' => 'POST',
            'header' => "Content-Type: application/json\r\n" . 'x-goog-api-key: ' . $chave . "\r\n",
            'content' => $corpoJson,
            'timeout' => $timeout,
            'ignore_errors' => true,
        ),
    ));

    $resposta = @file_get_contents($url, false, $contexto);
    if ($resposta === false) {
        return array('ok' => false, 'status' => 0, 'corpo' => '', 'erro' => 'Falha de rede');
    }

    $status = 0;
    if (isset($http_response_header) && is_array($http_response_header)) {
        foreach ($http_response_header as $linha) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $linha, $m)) {
                $status = (int) $m[1];
            }
        }
    }
    return array('ok' => $status >= 200 && $status < 300, 'status' => $status, 'corpo' => $resposta, 'erro' => '');
}

function acao_gemini()
{
    $cfg = ler_config();
    $chave = isset($cfg['geminiApiKey']) ? trim((string) $cfg['geminiApiKey']) : '';
    if ($chave === '') {
        responder_json(503, array('erro' => 'Gemini não configurado'));
    }

    $bruto = file_get_contents('php://input');
    if ($bruto === false || $bruto === '') {
        responder_json(400, array('erro' => 'Pedido vazio'));
    }

    $pedido = json_decode($bruto, true);
    if (!is_array($pedido) || !isset($pedido['corpo']) || !is_array($pedido['corpo'])) {
        responder_json(400, array('erro' => 'Formato inválido'));
    }

    $modeloConfigurado = isset($cfg['geminiModel']) ? trim((string) $cfg['geminiModel']) : '';
    $modelos = array($modeloConfigurado, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest');

    $tentados = array();
    $ultimoStatus = 502;
    $ultimoCorpo = '';

    // Quatro tentativas de até 8 segundos cada
    @set_time_limit(40);

    foreach ($modelos as $modelo) {
        $nome = trim((string) $modelo);
        if ($nome === '' || in_array($nome, $tentados, true)) {
            continue;
        }
        $tentados[] = $nome;

        $url = 'https://generativelanguage.googleapis.com/v1beta/models/'
            . rawurlencode($nome) . ':generateContent';
        $corpoJson = json_encode($pedido['corpo']);

        $res = chamar_gemini_http($url, $chave, $corpoJson, 8);
        if ($res['ok']) {
            http_response_code(200);
            echo $res['corpo'];
            exit;
        }

        $ultimoStatus = $res['status'] > 0 ? $res['status'] : 502;
        $ultimoCorpo = $res['corpo'];

        // Chave inválida ou pedido inválido: não adianta tentar outro modelo
        if ($res['status'] === 400 || $res['status'] === 401 || $res['status'] === 403) {
            break;
        }
    }

    if ($ultimoCorpo !== '') {
        http_response_code($ultimoStatus);
        echo $ultimoCorpo;
        exit;
    }
    responder_json($ultimoStatus, array('erro' => 'Nenhum modelo Gemini disponível'));
}

// ---------------------------------------------------------------
// Roteamento
// ---------------------------------------------------------------

$acao = isset($_GET['acao']) ? $_GET['acao'] : '';

if ($acao === 'config') {
    responder_json(200, config_publica(ler_config()));
}

if ($acao === 'gemini') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        responder_json(405, array('erro' => 'Use POST'));
    }
    acao_gemini();
}

responder_json(404, array('erro' => 'Ação não encontrada'));
