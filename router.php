<?php
/**
 * Roteador para o servidor embutido do PHP:
 *   php -S localhost:8000 router.php
 *
 * Bloqueia o acesso direto ao config.json, ao código-fonte PHP,
 * ao .git e aos arquivos de controle.
 */

$caminho = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$caminho = rawurldecode($caminho);
$arquivo = __DIR__ . str_replace('/', DIRECTORY_SEPARATOR, $caminho);

$bloqueados = array(
    'config.json',
    '.gitignore',
    '.htaccess',
    'router.php',
    'iniciar.bat',
    'mvp.md',
);
$nome = basename($caminho);

// Arquivos que não podem ser baixados diretamente
if (in_array($nome, $bloqueados, true)) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Acesso negado';
    return true;
}

// Bloqueia a pasta .git e arquivos ocultos
if (strpos($caminho, '/.git') === 0 || strpos($caminho, '/.') === 0) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Acesso negado';
    return true;
}

// PHP sempre passa pelo interpretador
if (substr($caminho, -4) === '.php') {
    if (is_file($arquivo)) {
        require $arquivo;
        return true;
    }
    http_response_code(404);
    echo 'Não encontrado';
    return true;
}

// Arquivos estáticos normais
return false;
