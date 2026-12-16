<?php
/**
 * API falsa de tienda-api para los tests de punta a punta de public/seo.php (mision tienda-seo-ia,
 * CA18-CA21). Se levanta con `php -S 127.0.0.1:<puerto> tests/seo-php/api-falsa.php` y hace de
 * tienda-api: responde las rutas SEO que seo.php le pide.
 *
 * Estado compartido con el test (todo en la carpeta de la variable de entorno FAKE_API_DIR):
 *  - `modo.txt`: cómo responden las rutas de texto. Valores:
 *      ok       -> 200 con un cuerpo válido (llms: markdown que empieza con "# "; feed: RSS con xmlns:g)
 *      500      -> 500 sin cuerpo útil
 *      404      -> 404 JSON, como una tienda-api vieja que no conoce la ruta
 *      html     -> 200 con un HTML (<!DOCTYPE html>), como un index.html servido por error
 *      sin-rss  -> 200 con un XML que no es el RSS del feed (llms sigue respondiendo bien)
 *    Si el archivo no existe o está vacío, el modo es "ok".
 *  - `pedidos.log`: una línea por pedido recibido con el REQUEST_URI completo (para que el test
 *    compare la URL exacta que arma seo.php).
 *
 * `/api/seo/pagina/<id>` responde SIEMPRE una página válida de nueve claves (título "Inicio falso"),
 * sin importar el modo: sirve para probar que la tienda no se rompe cuando fallan las rutas nuevas.
 * Sin sintaxis nueva: corre con el PHP del host (8.x) y también con 7.4.
 */

// Carpeta de estado que define el test (cada corrida usa una propia).
$estado_dir = (string) getenv('FAKE_API_DIR');

// Ruta pedida, sin query string.
$uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
$ruta = (string) parse_url($uri, PHP_URL_PATH);

// Anota el pedido completo para que el test lo compare.
if ($estado_dir !== '') {
    @file_put_contents($estado_dir . '/pedidos.log', $uri . "\n", FILE_APPEND);
}

// Modo actual de las rutas de texto.
$modo = 'ok';
if ($estado_dir !== '' && is_file($estado_dir . '/modo.txt')) {
    $leido = trim((string) file_get_contents($estado_dir . '/modo.txt'));
    if ($leido !== '') {
        $modo = $leido;
    }
}

/**
 * Responde y corta.
 *
 * @param int $estado Código HTTP.
 * @param string $tipo Content-Type.
 * @param string $cuerpo Cuerpo de la respuesta.
 * @return void
 */
function responder($estado, $tipo, $cuerpo)
{
    http_response_code($estado);
    header('Content-Type: ' . $tipo);
    echo $cuerpo;
    exit;
}

// Cuerpos válidos de cada ruta de texto.
$llms_ok = "# Tienda Falsa\n\n> Tienda online de Tienda Falsa en Córdoba. Vinos, Quesos.\n\n## Catálogo\n- [Mapa del sitio](https://x/sitemap.xml)\n";
$llms_full_ok = "# Tienda Falsa — catálogo completo\n\n> 2 productos publicados.\n\n## Vinos\n- [Malbec](https://x/articulos/malbec/7) — $ 94.000\n";
$feed_ok = '<?xml version="1.0" encoding="UTF-8"?>' . "\n"
    . '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>Tienda Falsa</title>'
    . '<link>https://x/</link><description>Productos</description></channel></rss>' . "\n";
// Incluye una ficha para distinguir el catálogo completo de una respuesta con solo la portada.
$sitemap_ok = '<?xml version="1.0" encoding="UTF-8"?>' . "\n"
    . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url>'
    . '<loc>https://x/articulos/malbec/7</loc></url></urlset>' . "\n";

// Rutas de texto: llms, llms-full y feed-google.
$mapa = array(
    '/api/seo/llms/7' => array('text/plain; charset=UTF-8', $llms_ok),
    '/api/seo/llms-full/7' => array('text/plain; charset=UTF-8', $llms_full_ok),
    '/api/seo/feed-google/7' => array('application/xml; charset=UTF-8', $feed_ok),
    '/api/seo/sitemap/7' => array('application/xml; charset=UTF-8', $sitemap_ok),
);

if (isset($mapa[$ruta])) {
    if ($modo === '500') {
        responder(500, 'text/plain', 'Error interno');
    }
    if ($modo === '404') {
        responder(404, 'application/json', '{"message":"Not Found"}');
    }
    if ($modo === 'html') {
        responder(200, 'text/html; charset=UTF-8', "<!DOCTYPE html>\n<html><head><title>x</title></head><body>index</body></html>\n");
    }
    if ($modo === 'sin-rss' && $ruta === '/api/seo/feed-google/7') {
        responder(200, 'application/xml; charset=UTF-8', '<?xml version="1.0"?><otra><cosa/></otra>' . "\n");
    }
    responder(200, $mapa[$ruta][0], $mapa[$ruta][1]);
}

// Página SEO: las nueve claves del contrato vigente.
if ($ruta === '/api/seo/pagina/7') {
    responder(200, 'application/json', json_encode(array(
        'estado' => 200,
        'titulo' => 'Inicio falso | Tienda Falsa',
        'descripcion' => 'Descripcion falsa',
        'canonica' => 'https://x/inicio',
        'imagen' => null,
        'robots' => 'index,follow',
        'og_type' => 'website',
        'json_ld' => array(),
        'cuerpo_html' => '<p>Cuerpo falso</p>',
    )));
}

// Cualquier otra cosa: 404 como Laravel.
responder(404, 'application/json', '{"message":"Not Found"}');
