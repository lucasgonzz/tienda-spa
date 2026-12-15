<?php
/**
 * Capa SEO de la tienda (mision seo-tiendas, 23/9/2026).
 *
 * Por que existe: la tienda es una SPA de Vue y el HTML que baja del servidor era siempre el mismo
 * index.html vacio (<div id=app></div> + un <noscript> en ingles). Lo que no ejecuta JavaScript
 * —WhatsApp, Facebook, Bing en primera pasada, los crawlers de IA, y Google antes de renderizar—
 * no veia ni titulo, ni descripcion, ni un solo producto. Google llego a mostrar como descripcion
 * de una tienda el texto del <noscript>.
 *
 * Que hace (lo llama public/.htaccess para toda ruta que no es un archivo real):
 *   - /robots.txt  → lo genera aca (Disallow de las rutas privadas + Sitemap: https://<host>/sitemap.xml).
 *   - /sitemap.xml → proxy de  GET {API}/api/seo/sitemap/{commerce_id}?sitio=...   (cache 6 h).
 *   - cualquier otra ruta:
 *       GET {API}/api/seo/pagina/{commerce_id}?ruta=<path>&sitio=<https://host>   (timeout 3 s, cache 15 min)
 *       y con esa respuesta ("Contrato A" de la mision) reemplaza en index.html la region
 *       <!--seo:head-->…<!--/seo:head--> por las etiquetas de la pagina, mete el cuerpo_html
 *       adentro de #app y responde con el `estado` (200 o 404).
 *
 * 🔴 FALLBACK INNEGOCIABLE: ante cualquier falla (API caida, timeout, HTTP != 200, JSON invalido,
 * falta una clave, no se encuentran los marcadores, excepcion) se sirve index.html tal cual y con
 * 200, exactamente como se servia antes de que existiera este archivo. Si hay una respuesta
 * cacheada vencida y la API falla, se usa la vencida. Nunca se imprime un error de PHP.
 *
 * Vue monta sobre #app y REEMPLAZA el contenido estatico: el visitante sigue viendo la SPA de
 * siempre. Para que no vea un destello de HTML sin estilos antes de que monte, el cuerpo inyectado
 * va tapado por un overlay blanco (.seo-cargando) que desaparece junto con el resto al montar;
 * sin JavaScript, el <noscript><style> del head de index.html lo esconde y se ve el contenido.
 *
 * 🔴 Tiene que correr en PHP 7.4: no se sabe que PHP tiene el docroot de cada tienda. Nada de
 * match, ?->, str_contains, argumentos nombrados, union types ni nada posterior a 7.4.
 *
 * De donde salen la URL de la API y el id del comercio (mision versiones-tienda, 1/10/2026):
 *   1. del config.js que esta en esta misma carpeta (window.__CC_CONFIG__, claves VUE_APP_API_URL y
 *      VUE_APP_COMMERCE_ID). Lo escribe admin-api al desplegar una version de release: ese bundle
 *      se compila UNA vez para todos los clientes, sin .env, y no trae los valores de nadie.
 *   2. si config.js no esta, no se puede leer, es el default vacio del repo o no trae la clave: de
 *      los dos valores de abajo, que reemplaza vue.config.js al compilar (VUE_APP_API_URL y
 *      VUE_APP_COMMERCE_ID del .env del build). Es la via vieja (compilar por cliente), igual que
 *      antes de esta mision.
 * Si ninguna de las dos fuentes trae valor, se sirve index.html.
 *
 * Probarlo en local, parado en dist/:  php -S 127.0.0.1:8190 seo.php
 * (con el servidor embebido este archivo hace tambien de .htaccess, ver seo_servidor_embebido()).
 */

ini_set('display_errors', '0');
error_reporting(0);

define('SEO_API_URL', '__VUE_APP_API_URL__');
define('SEO_COMMERCE_ID', '__VUE_APP_COMMERCE_ID__');

define('SEO_TTL_PAGINA', 15 * 60);
define('SEO_TTL_SITEMAP', 6 * 60 * 60);
// Rutas de texto para asistentes de IA y Merchant Center (llms.txt, llms-full.txt, feed): 1 hora.
define('SEO_TTL_TEXTO', 60 * 60);

/**
 * Rutas privadas o funcionales: no se indexan (la API igual les responde noindex,follow).
 * Es la misma tabla del plan de la mision y la misma que public/robots.txt.
 */
function seo_rutas_privadas()
{
    return array(
        '/buscar', '/carrito', '/compras', '/favoritos', '/login', '/registro', '/recuperar-clave',
        '/confirmar-compra', '/pagar', '/pago-', '/configuracion', '/mensajes', '/notificaciones',
        '/cuenta-corriente', '/tarjetas', '/ubicacion', '/mapas',
        '/auth/', '/gracias-por-tu-compra', '/preguntas', '/seleccion-especial/',
    );
}

/**
 * Ruta de index.html, que vive en la misma carpeta que este archivo.
 */
function seo_ruta_index()
{
    return __DIR__ . DIRECTORY_SEPARATOR . 'index.html';
}

/**
 * Sirve index.html tal cual, con 200. Es el comportamiento de la tienda antes de esta capa.
 */
function seo_fallback()
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    if (!headers_sent()) {
        http_response_code(200);
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: no-cache');
    }
    if (!seo_es_head()) {
        readfile(seo_ruta_index());
    }
    exit;
}

function seo_es_head()
{
    return isset($_SERVER['REQUEST_METHOD']) && strtoupper($_SERVER['REQUEST_METHOD']) === 'HEAD';
}

/**
 * Lee el config.js de esta misma carpeta (lo escribe admin-api al desplegar una version de release)
 * y devuelve sus valores. Se lee una sola vez por request.
 *
 * Formato que escribe el admin (SpaRuntimeConfig::render): UNA linea con la asignacion a la global
 * y el objeto en JSON, todos los valores strings, `;` y salto de linea:
 *     window.__CC_CONFIG__ = {"VUE_APP_API_URL":"https://api.x.com.ar","VUE_APP_COMMERCE_ID":"12"};
 * El default del repo (`window.__CC_CONFIG__ = window.__CC_CONFIG__ || {};`, con un comentario
 * arriba) no matchea la regex —despues del `=` no viene un `{`— y queda como "sin valores". Lo
 * mismo si el archivo no existe o el JSON no se puede decodificar: nunca es un error, siempre se
 * cae a los valores del build.
 *
 * La regex va anclada a principio de linea (modo m) a proposito: las lineas de un comentario /* *\/
 * empiezan con " *" y no pueden matchear aunque traigan un ejemplo de la asignacion.
 *
 * @return array Clave VUE_APP_* => valor (string, con trim). Array vacio si no hay nada que leer.
 */
function seo_config_runtime()
{
    static $config = null;
    if ($config !== null) {
        return $config;
    }
    $config = array();

    $archivo = __DIR__ . DIRECTORY_SEPARATOR . 'config.js';
    if (!is_file($archivo)) {
        return $config;
    }
    // Tope de 64 KB: el config real ocupa menos de 1 KB; algo mas grande no es un config.js.
    $contenido = @file_get_contents($archivo, false, null, 0, 65536);
    if (!is_string($contenido) || $contenido === '') {
        return $config;
    }
    // Un BOM de UTF-8 al principio (un editor de Windows) no tiene que romper el ancla de la regex.
    if (substr($contenido, 0, 3) === "\xEF\xBB\xBF") {
        $contenido = substr($contenido, 3);
    }
    if (!preg_match('/^\s*window\.__CC_CONFIG__\s*=\s*(\{.*\})\s*;?\s*$/m', $contenido, $m)) {
        return $config;
    }
    $datos = json_decode($m[1], true);
    if (!is_array($datos)) {
        return $config;
    }
    foreach ($datos as $clave => $valor) {
        // Solo escalares: el contrato dice strings, pero un numero tambien se entiende.
        if (is_string($clave) && (is_string($valor) || is_int($valor) || is_float($valor))) {
            $config[$clave] = trim((string) $valor);
        }
    }
    return $config;
}

/**
 * Un valor de config.js, o null si no esta o vino vacio (en ese caso se usa el del build).
 *
 * @param string $clave Nombre de la variable, p. ej. 'VUE_APP_API_URL'.
 * @return string|null
 */
function seo_config_valor($clave)
{
    $config = seo_config_runtime();
    if (!isset($config[$clave]) || $config[$clave] === '') {
        return null;
    }
    return $config[$clave];
}

/**
 * La URL de la API sin barra final: la de config.js y, si no hay, la del build. null si no hay
 * ninguna (placeholder del build sin reemplazar o vacio).
 */
function seo_api_url()
{
    // La de config.js tiene que ser http(s): seo_http_get puede caer a file_get_contents, y ahi
    // un esquema cualquiera (file://, php://) leeria otra cosa que la API.
    $url_config = seo_config_valor('VUE_APP_API_URL');
    if ($url_config !== null && preg_match('#^https?://#i', $url_config)) {
        return rtrim($url_config, '/');
    }

    $url = trim(SEO_API_URL);
    // El placeholder se arma concatenado: si estuviera escrito entero, el reemplazo del build lo
    // pisaria tambien aca y la comparacion no serviria para nada.
    if ($url === '' || $url === '__VUE_APP_' . 'API_URL__') {
        return null;
    }
    return rtrim($url, '/');
}

/**
 * El id del comercio: el de config.js y, si no hay, el del build. null si no hay ninguno.
 */
function seo_commerce_id()
{
    $id_config = seo_config_valor('VUE_APP_COMMERCE_ID');
    if ($id_config !== null) {
        return $id_config;
    }

    $id = trim(SEO_COMMERCE_ID);
    if ($id === '' || $id === '__VUE_APP_' . 'COMMERCE_ID__') {
        return null;
    }
    return $id;
}

/**
 * Host de la request saneado: minusculas y solo [a-z0-9.-:]. Nunca se usa crudo.
 */
function seo_host()
{
    $host = isset($_SERVER['HTTP_HOST']) ? strtolower((string) $_SERVER['HTTP_HOST']) : '';
    $host = preg_replace('/[^a-z0-9.\-:]/', '', $host);
    return is_string($host) ? $host : '';
}

/**
 * Path de la request sin query string, empezando con '/'.
 */
function seo_ruta()
{
    $uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
    $ruta = parse_url($uri, PHP_URL_PATH);
    if (!is_string($ruta) || $ruta === '') {
        return '/';
    }
    if ($ruta[0] !== '/') {
        $ruta = '/' . $ruta;
    }
    return $ruta;
}

/**
 * GET con timeouts cortos. Devuelve array(status, body) o null si ni siquiera hubo respuesta.
 * curl si esta; si no, file_get_contents con stream context.
 */
function seo_http_get($url, $timeout_conexion, $timeout_total)
{
    $headers = array('Accept: application/json, application/xml;q=0.9, */*;q=0.1', 'User-Agent: tienda-seo/1.0');

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        if ($ch === false) {
            return null;
        }
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        // Sigue hasta 2 redirecciones (una api_url cargada con http:// que el hosting manda a
        // https:// apagaba la capa entera sin avisar). Solo http/https.
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        curl_setopt($ch, CURLOPT_MAXREDIRS, 2);
        if (defined('CURLOPT_PROTOCOLS')) {
            curl_setopt($ch, CURLOPT_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS);
            curl_setopt($ch, CURLOPT_REDIR_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS);
        }
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, $timeout_conexion);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeout_total);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        curl_setopt($ch, CURLOPT_ENCODING, '');
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($body === false || $status === 0) {
            return null;
        }
        return array($status, (string) $body);
    }

    if (!ini_get('allow_url_fopen')) {
        return null;
    }
    $contexto = stream_context_create(array(
        'http' => array(
            'method' => 'GET',
            'timeout' => $timeout_total,
            'ignore_errors' => true,
            'follow_location' => 1,
            'max_redirects' => 3,
            'header' => implode("\r\n", $headers) . "\r\n",
        ),
    ));
    $body = @file_get_contents($url, false, $contexto);
    if ($body === false || !isset($http_response_header) || !is_array($http_response_header)) {
        return null;
    }
    $status = 0;
    foreach ($http_response_header as $linea) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $linea, $m)) {
            // Con redirecciones hay varias lineas de estado: vale la ultima.
            $status = (int) $m[1];
        }
    }
    if ($status === 0) {
        return null;
    }
    return array($status, (string) $body);
}

/**
 * Carpeta de cache de este host. null si no se puede crear (se trabaja sin cache).
 */
function seo_dir_cache($host)
{
    $dir = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'tienda-seo-' . md5($host);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return null;
    }
    return $dir;
}

/**
 * Lee una entrada de cache. Devuelve array('fresca' => bool, 'datos' => string) o null.
 */
function seo_cache_leer($archivo, $ttl)
{
    if ($archivo === null || !is_file($archivo)) {
        return null;
    }
    $datos = @file_get_contents($archivo);
    if ($datos === false || $datos === '') {
        return null;
    }
    $mtime = @filemtime($archivo);
    return array(
        'fresca' => $mtime !== false && (time() - $mtime) < $ttl,
        'datos' => $datos,
    );
}

/**
 * Escribe una entrada de cache de forma atomica (temporal + rename), para que una request
 * concurrente nunca lea un archivo a medio escribir.
 */
function seo_cache_escribir($archivo, $datos)
{
    if ($archivo === null) {
        return;
    }
    $temporal = $archivo . '.' . getmypid() . '.' . mt_rand() . '.tmp';
    if (@file_put_contents($temporal, $datos) === false) {
        return;
    }
    if (!@rename($temporal, $archivo)) {
        @unlink($temporal);
    }
}

/**
 * Valida la respuesta de /api/seo/pagina contra el Contrato A. Devuelve el array o null.
 * Claves exactas: estado, titulo, descripcion, canonica, imagen, robots, og_type, json_ld, cuerpo_html.
 */
function seo_validar_pagina($json)
{
    $datos = json_decode($json, true);
    if (!is_array($datos)) {
        return null;
    }
    $claves = array('estado', 'titulo', 'descripcion', 'canonica', 'imagen', 'robots', 'og_type', 'json_ld', 'cuerpo_html');
    foreach ($claves as $clave) {
        if (!array_key_exists($clave, $datos)) {
            return null;
        }
    }
    if (!is_numeric($datos['estado']) || !in_array((int) $datos['estado'], array(200, 404), true)) {
        return null;
    }
    foreach (array('titulo', 'descripcion', 'robots', 'og_type', 'cuerpo_html') as $clave) {
        if (!is_string($datos[$clave])) {
            return null;
        }
    }
    foreach (array('canonica', 'imagen') as $clave) {
        if ($datos[$clave] !== null && !is_string($datos[$clave])) {
            return null;
        }
    }
    if (!is_array($datos['json_ld'])) {
        return null;
    }
    $datos['estado'] = (int) $datos['estado'];
    return $datos;
}

function seo_e($valor)
{
    return htmlspecialchars((string) $valor, ENT_QUOTES, 'UTF-8');
}

/**
 * Indica si la URL de la imagen es la del conversor de tienda-api que siempre entrega un JPEG de
 * 1200x630: https y path que termina en /api/seo/imagen-compartir/<token>.jpg. La ruta vieja
 * (?src=) NO cuenta: puede venir de una API sin actualizar y su salida no tiene esas medidas.
 *
 * @param string $imagen URL absoluta de la imagen.
 * @return bool true si se pueden declarar og:image:type/width/height.
 */
function seo_imagen_es_del_conversor($imagen)
{
    $partes = parse_url((string) $imagen);
    if (!is_array($partes) || !isset($partes['scheme']) || strtolower($partes['scheme']) !== 'https') {
        return false;
    }
    if (!isset($partes['path'])) {
        return false;
    }
    return preg_match('#/api/seo/imagen-compartir/[A-Za-z0-9_-]+\.jpg$#', $partes['path']) === 1;
}

/**
 * Arma las etiquetas del head a partir de la respuesta de la API. Todas llevan data-seo para que
 * src/main.js las saque antes de montar Vue (despues el head lo maneja vue-meta).
 *
 * IMPORTANTE: en meta, link y script el atributo data-seo va SIEMPRE AL FINAL
 * (<meta property="og:image" content="..." data-seo>), nunca delante de property/name/rel/type.
 * Probado con WhatsApp real (mision truvari-vista-previa-android): con data-seo delante la vista
 * previa pierde la imagen y la descripcion (queda solo el titulo) y ni siquiera pide la imagen;
 * con data-seo al final la ficha sale completa. main.js y seo_servidor.js buscan por el selector
 * [data-seo], que no depende de la posicion del atributo. <title data-seo> no cambia (solo tiene ese).
 */
function seo_armar_head($datos)
{
    $titulo = $datos['titulo'];
    $descripcion = $datos['descripcion'];
    $canonica = ($datos['canonica'] !== null && $datos['canonica'] !== '') ? $datos['canonica'] : null;
    $imagen = ($datos['imagen'] !== null && $datos['imagen'] !== '') ? $datos['imagen'] : null;

    $h = array();
    $h[] = '<title data-seo>' . seo_e($titulo) . '</title>';
    // Las metas de la imagen van pegadas al titulo, al principio del head: algunos crawlers (WhatsApp
    // en Android) leen solo los primeros KB del HTML y las metas de abajo no les llegaban.
    if ($imagen !== null) {
        $h[] = '<meta property="og:image" content="' . seo_e($imagen) . '" data-seo>';
        if (strpos($imagen, 'https://') === 0) {
            $h[] = '<meta property="og:image:secure_url" content="' . seo_e($imagen) . '" data-seo>';
        }
        // Tipo y medidas solo cuando la imagen es la que sirve el conversor de tienda-api (JPEG
        // 1200x630 garantizado): para cualquier otra URL declararlas seria mentir.
        if (seo_imagen_es_del_conversor($imagen)) {
            $h[] = '<meta property="og:image:type" content="image/jpeg" data-seo>';
            $h[] = '<meta property="og:image:width" content="1200" data-seo>';
            $h[] = '<meta property="og:image:height" content="630" data-seo>';
        }
        $h[] = '<meta property="og:image:alt" content="' . seo_e($titulo) . '" data-seo>';
    }
    $h[] = '<meta name="description" content="' . seo_e($descripcion) . '" data-seo>';
    if ($canonica !== null) {
        $h[] = '<link rel="canonical" href="' . seo_e($canonica) . '" data-seo>';
    }
    $h[] = '<meta name="robots" content="' . seo_e($datos['robots']) . '" data-seo>';
    $h[] = '<meta property="og:type" content="' . seo_e($datos['og_type']) . '" data-seo>';
    $h[] = '<meta property="og:title" content="' . seo_e($titulo) . '" data-seo>';
    $h[] = '<meta property="og:description" content="' . seo_e($descripcion) . '" data-seo>';
    if ($canonica !== null) {
        $h[] = '<meta property="og:url" content="' . seo_e($canonica) . '" data-seo>';
    }
    $h[] = '<meta name="twitter:card" content="' . ($imagen !== null ? 'summary_large_image' : 'summary') . '" data-seo>';
    $h[] = '<meta name="twitter:title" content="' . seo_e($titulo) . '" data-seo>';
    $h[] = '<meta name="twitter:description" content="' . seo_e($descripcion) . '" data-seo>';
    if ($imagen !== null) {
        $h[] = '<meta name="twitter:image" content="' . seo_e($imagen) . '" data-seo>';
        $h[] = '<meta name="twitter:image:alt" content="' . seo_e($titulo) . '" data-seo>';
    }
    foreach ($datos['json_ld'] as $bloque) {
        if (!is_array($bloque)) {
            continue;
        }
        // JSON_HEX_TAG convierte < y > en < / >: un "</script>" dentro del nombre de un
        // producto no puede cerrar el <script> antes de tiempo.
        $json = json_encode($bloque, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG);
        if ($json === false) {
            continue;
        }
        $h[] = '<script type="application/ld+json" data-seo>' . $json . '</script>';
    }
    return implode('', $h);
}

/**
 * Arma el index.html de la pagina. Devuelve el HTML o null si no se encontro donde inyectar.
 */
function seo_armar_html($index, $datos)
{
    $marca_inicio = '<!--seo:head-->';
    $marca_fin = '<!--/seo:head-->';
    $inicio = strpos($index, $marca_inicio);
    $fin = strpos($index, $marca_fin);
    if ($inicio === false || $fin === false || $fin < $inicio) {
        return null;
    }
    $desde = $inicio + strlen($marca_inicio);
    $html = substr($index, 0, $desde) . seo_armar_head($datos) . substr($index, $fin);

    // El overlay tapa el HTML estatico hasta que Vue monta y reemplaza #app entero (overlay
    // incluido). El estilo va adentro del bloque para no depender de nada del bundle.
    $cuerpo = '<style>.seo-cargando{position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;background:#fff}</style>'
        . '<div class="seo-cargando" aria-hidden="true"></div>'
        . '<div class="seo-contenido">' . $datos['cuerpo_html'] . '</div>';

    // Minificado queda <div id=app></div>; sin minificar, <div id="app"></div>.
    $cantidad = 0;
    $html = preg_replace_callback(
        '/<div\s+id\s*=\s*(["\']?)app\1\s*>\s*<\/div>/i',
        function ($m) use ($cuerpo) {
            return '<div id="app">' . $cuerpo . '</div>';
        },
        $html,
        1,
        $cantidad
    );
    if (!is_string($html) || $cantidad !== 1) {
        return null;
    }
    return seo_aplicar_nombre_del_sitio($html);
}

/**
 * Si config.js trae VUE_APP_SITE_NAME, lo pone en el content de og:site_name, que esta FUERA de la
 * region seo:head y por eso no lo pisa seo_armar_head(). Hoy es una red de seguridad: en el bundle
 * de release el admin ya reemplazo __CC_SITE_NAME__ en index.html con el mismo nombre que escribe
 * en config.js, y en la via vieja config.js es el default vacio y aca no se toca nada.
 *
 * Solo corre cuando ya se esta armando la pagina (seo_armar_html). seo_fallback() sigue sirviendo
 * index.html tal cual. Si la etiqueta no aparece (otro formato), el HTML queda como estaba.
 *
 * Minificado, Vue CLI saca las comillas de los atributos que no las necesitan:
 * <meta property=og:site_name content=Tienda> o content="Mi Tienda" si hay espacios. La regex
 * acepta las dos formas y el valor nuevo va siempre entre comillas dobles y escapado.
 *
 * @param string $html index.html ya armado.
 * @return string El mismo HTML, con el nombre del sitio de config.js si correspondia.
 */
function seo_aplicar_nombre_del_sitio($html)
{
    $nombre = seo_config_valor('VUE_APP_SITE_NAME');
    if ($nombre === null) {
        return $html;
    }
    $nuevo = preg_replace_callback(
        '/(<meta\s+property\s*=\s*(["\']?)og:site_name\2\s+content\s*=\s*)("[^"]*"|\'[^\']*\'|[^\s>]+)/i',
        function ($m) use ($nombre) {
            return $m[1] . '"' . seo_e($nombre) . '"';
        },
        $html,
        1
    );
    return is_string($nuevo) ? $nuevo : $html;
}

/**
 * Rastreadores de buscadores con IA y de entrenamiento que el robots.txt nombra de forma explicita
 * (mision tienda-seo-ia). Van en el MISMO grupo que `User-agent: *`, en este orden, para que un bot
 * que busca su propio nombre lo encuentre y lea las mismas reglas que todos.
 * Es la misma lista que public/robots.txt.
 *
 * @return array Lista de nombres de User-agent.
 */
function seo_bots_de_ia()
{
    return array(
        'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
        'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Bingbot', 'CCBot',
    );
}

/**
 * Arma el texto del robots.txt: un unico grupo (`User-agent: *` + bots de IA + Allow + Disallow) y,
 * si se conoce el host, la linea Sitemap y el comentario que apunta a /llms.txt.
 *
 * @param string $host Host de la tienda ('' si no se pudo determinar).
 * @return string Contenido completo, terminado en salto de linea.
 */
function seo_robots_texto($host)
{
    // Un solo grupo: todos los User-agent juntos, sin lineas vacias, antes de Allow/Disallow.
    $lineas = array('User-agent: *');
    foreach (seo_bots_de_ia() as $bot) {
        $lineas[] = 'User-agent: ' . $bot;
    }
    $lineas[] = 'Allow: /';
    foreach (seo_rutas_privadas() as $ruta) {
        $lineas[] = 'Disallow: ' . $ruta;
    }
    if ($host !== '') {
        $lineas[] = '';
        $lineas[] = 'Sitemap: https://' . $host . '/sitemap.xml';
        $lineas[] = '# Guía para asistentes de IA: https://' . $host . '/llms.txt';
    }
    return implode("\n", $lineas) . "\n";
}

/**
 * Responde /robots.txt y corta la ejecucion.
 *
 * @param string $host Host de la tienda.
 * @return void
 */
function seo_responder_robots($host)
{
    $texto = seo_robots_texto($host);
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: public, max-age=3600');
    if (!seo_es_head()) {
        echo $texto;
    }
    exit;
}

/**
 * Rutas de texto que arma tienda-api y seo.php solo transporta (mision tienda-seo-ia).
 * Clave: ruta publica. Valor: array(endpoint de /api/seo/<endpoint>/{commerce_id}, Content-Type de la
 * respuesta, tipo de validacion de seo_texto_valido()).
 *
 * @return array
 */
function seo_rutas_de_texto()
{
    return array(
        '/llms.txt' => array('llms', 'text/plain; charset=utf-8', 'llms'),
        '/llms-full.txt' => array('llms-full', 'text/plain; charset=utf-8', 'llms'),
        '/feed/google.xml' => array('feed-google', 'application/xml; charset=UTF-8', 'feed'),
    );
}

/**
 * Dice si lo que contesto la API sirve como cuerpo de una ruta de texto. Es la defensa contra una API
 * que contesta 200 con el index.html (un soft-404) o con otra cosa.
 *   - llms: sin BOM empieza con "# ", no trae `<html` en el primer KB y pesa hasta 8 MB.
 *   - feed: trae `<rss` y `xmlns:g=` en los primeros 2 KB.
 *
 * @param string $tipo 'llms' o 'feed'.
 * @param string $cuerpo Cuerpo recibido.
 * @return bool true si es valido.
 */
function seo_texto_valido($tipo, $cuerpo)
{
    if (!is_string($cuerpo) || $cuerpo === '') {
        return false;
    }
    if ($tipo === 'llms') {
        // Un BOM UTF-8 delante no invalida el texto.
        $sin_bom = strncmp($cuerpo, "\xEF\xBB\xBF", 3) === 0 ? substr($cuerpo, 3) : $cuerpo;
        if (strncmp($sin_bom, '# ', 2) !== 0 || strlen($cuerpo) > 8 * 1024 * 1024) {
            return false;
        }
        return stripos(substr($sin_bom, 0, 1024), '<html') === false;
    }
    if ($tipo === 'feed') {
        $inicio = substr($cuerpo, 0, 2048);
        return strpos($inicio, '<rss') !== false && strpos($inicio, 'xmlns:g=') !== false;
    }
    return false;
}

/**
 * Responde 404 en texto plano y corta. Es lo que se contesta cuando la API no puede armar la ruta de
 * texto (API vieja, caida o respuesta invalida) y no hay cache: nunca el index con 200, que seria un
 * soft-404 con extension .txt. El resto de la tienda no se entera.
 *
 * @return void
 */
function seo_responder_texto_no_disponible()
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-cache');
    if (!seo_es_head()) {
        echo "No disponible.\n";
    }
    exit;
}

/**
 * Sirve /llms.txt, /llms-full.txt o /feed/google.xml con el contenido que arma tienda-api.
 * Cache de una hora por host y ruta; si la API falla se sirve la cache vencida; sin cache, 404.
 *
 * @param string $host Host de la tienda.
 * @param string $ruta Ruta publica (clave de seo_rutas_de_texto()).
 * @return void
 */
function seo_responder_texto_de_api($host, $ruta)
{
    $rutas = seo_rutas_de_texto();
    $api = seo_api_url();
    $commerce_id = seo_commerce_id();
    if (!isset($rutas[$ruta]) || $api === null || $commerce_id === null || $host === '') {
        seo_responder_texto_no_disponible();
    }
    $endpoint = $rutas[$ruta][0];
    $tipo_contenido = $rutas[$ruta][1];
    $tipo_validacion = $rutas[$ruta][2];

    $dir = seo_dir_cache($host);
    $archivo = $dir !== null ? $dir . DIRECTORY_SEPARATOR . md5($ruta) . '.txt' : null;

    // Cuerpo a servir (null = todavia no hay).
    $cuerpo = null;
    $cache = seo_cache_leer($archivo, SEO_TTL_TEXTO);
    if ($cache !== null && $cache['fresca']) {
        $cuerpo = $cache['datos'];
    } else {
        $url = $api . '/api/seo/' . $endpoint . '/' . rawurlencode($commerce_id) . '?' . http_build_query(array('sitio' => 'https://' . $host));
        // El catalogo completo puede tardar: se le da mas tiempo que a una pagina.
        $respuesta = seo_http_get($url, 2, 20);
        if ($respuesta !== null && $respuesta[0] === 200 && seo_texto_valido($tipo_validacion, $respuesta[1])) {
            $cuerpo = $respuesta[1];
            seo_cache_escribir($archivo, $cuerpo);
        } elseif ($cache !== null) {
            // La API no pudo (o contesto cualquier cosa): la cache vencida es mejor que nada.
            $cuerpo = $cache['datos'];
        }
    }
    if ($cuerpo === null) {
        seo_responder_texto_no_disponible();
    }
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: ' . $tipo_contenido);
    header('Cache-Control: public, max-age=3600');
    // Son para maquinas: que no compitan en los resultados como paginas.
    header('X-Robots-Tag: noindex');
    if (!seo_es_head()) {
        echo $cuerpo;
    }
    exit;
}

function seo_responder_sitemap($host)
{
    $xml = null;
    $api = seo_api_url();
    $commerce_id = seo_commerce_id();
    $archivo = null;
    if ($host !== '') {
        $dir = seo_dir_cache($host);
        $archivo = $dir !== null ? $dir . DIRECTORY_SEPARATOR . 'sitemap.xml' : null;
    }
    $cache = seo_cache_leer($archivo, SEO_TTL_SITEMAP);
    if ($cache !== null && $cache['fresca']) {
        $xml = $cache['datos'];
    } elseif ($api !== null && $commerce_id !== null && $host !== '') {
        // El sitemap puede ser grande (hasta 45 000 URLs): se le da mas tiempo que a una pagina.
        $url = $api . '/api/seo/sitemap/' . rawurlencode($commerce_id) . '?' . http_build_query(array('sitio' => 'https://' . $host));
        $respuesta = seo_http_get($url, 2, 20);
        if ($respuesta !== null && $respuesta[0] === 200
            && (strpos($respuesta[1], '<urlset') !== false || strpos($respuesta[1], '<sitemapindex') !== false)) {
            $xml = $respuesta[1];
            seo_cache_escribir($archivo, $xml);
        } elseif ($cache !== null) {
            $xml = $cache['datos'];
        }
    }
    if ($xml === null) {
        // Sin API y sin cache: un sitemap minimo con la home. Sigue siendo un sitemap valido.
        $home = $host !== '' ? 'https://' . $host . '/' : '/';
        $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n"
            . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'
            . htmlspecialchars($home, ENT_QUOTES | ENT_XML1, 'UTF-8') . '</loc></url></urlset>' . "\n";
    }
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: application/xml; charset=UTF-8');
    header('Cache-Control: public, max-age=3600');
    if (!seo_es_head()) {
        echo $xml;
    }
    exit;
}

/**
 * Con `php -S ... seo.php` (solo para probar en local) este archivo es el router de TODAS las
 * requests: hace lo que en Apache hace public/.htaccess. Los archivos reales se sirven tal cual,
 * salvo robots.txt, que en Apache tambien pasa por aca.
 */
function seo_servidor_embebido($ruta)
{
    if (PHP_SAPI !== 'cli-server') {
        return false;
    }
    if ($ruta === '/robots.txt' || $ruta === '/sitemap.xml' || $ruta === '/seo.php') {
        return false;
    }
    $archivo = __DIR__ . str_replace('/', DIRECTORY_SEPARATOR, rawurldecode($ruta));
    return $ruta !== '/' && is_file($archivo);
}

function seo_principal()
{
    $ruta = seo_ruta();

    if (seo_servidor_embebido($ruta)) {
        return false;
    }

    $host = seo_host();

    if ($ruta === '/robots.txt') {
        seo_responder_robots($host);
    }
    if ($ruta === '/sitemap.xml') {
        seo_responder_sitemap($host);
    }

    $metodo = isset($_SERVER['REQUEST_METHOD']) ? strtoupper($_SERVER['REQUEST_METHOD']) : 'GET';

    // /llms.txt, /llms-full.txt y /feed/google.xml: van ANTES del filtro de extensiones de abajo
    // (que las tomaria por archivos estaticos y devolveria el index).
    $rutas_de_texto = seo_rutas_de_texto();
    if (isset($rutas_de_texto[$ruta]) && ($metodo === 'GET' || $metodo === 'HEAD')) {
        seo_responder_texto_de_api($host, $ruta);
    }

    if ($metodo !== 'GET' && $metodo !== 'HEAD') {
        seo_fallback();
    }

    // /seo.php pedido directo (lo precachea el service worker) e /index.html: el index tal cual.
    if ($ruta === '/seo.php' || $ruta === '/index.html') {
        seo_fallback();
    }

    // Un archivo estatico que no existe (un .js viejo, una imagen borrada) no es una pagina: no se
    // le pregunta a la API y se responde como siempre.
    if (preg_match('/\.(js|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|otf|json|txt|xml|webmanifest|pdf|zip|mp4|php)$/i', $ruta)) {
        seo_fallback();
    }

    $api = seo_api_url();
    $commerce_id = seo_commerce_id();
    if ($api === null || $commerce_id === null || $host === '') {
        seo_fallback();
    }

    $index = @file_get_contents(seo_ruta_index());
    if ($index === false || $index === '') {
        seo_fallback();
    }

    $dir = seo_dir_cache($host);
    $archivo = $dir !== null ? $dir . DIRECTORY_SEPARATOR . md5($ruta) . '.json' : null;

    $datos = null;
    $cache = seo_cache_leer($archivo, SEO_TTL_PAGINA);
    if ($cache !== null && $cache['fresca']) {
        $datos = seo_validar_pagina($cache['datos']);
    }
    if ($datos === null) {
        $url = $api . '/api/seo/pagina/' . rawurlencode($commerce_id) . '?' . http_build_query(array(
            'ruta' => $ruta,
            'sitio' => 'https://' . $host,
        ));
        // Timeout corto: un visitante que entra por primera vez a esta URL espera esta llamada.
        // Pasado el limite se sirve el index de siempre (la tienda anda igual, sin la capa).
        $respuesta = seo_http_get($url, 1, 2);
        if ($respuesta !== null && $respuesta[0] === 200) {
            $datos = seo_validar_pagina($respuesta[1]);
            // Los 404 no se cachean: un escaneo de miles de rutas inventadas llenaria el /tmp
            // de la cuenta del hosting.
            if ($datos !== null && (int) $datos['estado'] !== 404) {
                seo_cache_escribir($archivo, $respuesta[1]);
            }
        }
        if ($datos === null && $cache !== null) {
            // La API fallo: mejor la respuesta vencida que el index pelado.
            $datos = seo_validar_pagina($cache['datos']);
        }
    }
    if ($datos === null) {
        seo_fallback();
    }

    $html = seo_armar_html($index, $datos);
    if ($html === null) {
        seo_fallback();
    }

    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code($datos['estado']);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-cache');
    if (!seo_es_head()) {
        echo $html;
    }
    exit;
}

// Los tests (tests/seo-php/armar-html.php) definen SEO_SIN_EJECUTAR para cargar las funciones sin
// ejecutar el flujo principal. En produccion la constante nunca existe.
if (!defined('SEO_SIN_EJECUTAR')) {
    ob_start();
    try {
        $resultado = seo_principal();
        if ($resultado === false) {
            // Solo con el servidor embebido: que sirva el archivo estatico pedido.
            ob_end_clean();
            return false;
        }
    } catch (Throwable $e) {
        seo_fallback();
    }
}
