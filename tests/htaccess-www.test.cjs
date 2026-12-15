/*
 * Unificación de dominio: cada tienda se sirve en UN solo host (sin www) para Google.
 * public/.htaccess debe redirigir 301 www.<dominio> -> https://<dominio>, conservando ruta y query,
 * dentro del bloque mod_rewrite y ANTES de cualquier regla que mande a seo.php.
 * No hay Apache local: se verifica el texto del archivo.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

/* Contenido de public/.htaccess. */
const htaccess = fs.readFileSync(path.resolve(__dirname, '..', 'public', '.htaccess'), 'utf8')

/* Posición de la condición de www (con [NC]). */
const re_cond = /^\s*RewriteCond\s+%\{HTTP_HOST\}\s+\^www\\\.\(\.\+\)\$\s+\[NC\]\s*$/m
/* Posición de la regla de redirección a https sin www. */
const re_regla = /^\s*RewriteRule\s+\^\(\.\*\)\$\s+https:\/\/%1\/\$1\s+\[R=301,L\]\s*$/m

test('existe la RewriteCond de www con [NC] y la RewriteRule 301 a https://%1/$1', () => {
  assert.match(htaccess, re_cond)
  assert.match(htaccess, re_regla)
  // La regla va justo después de la condición.
  assert.ok(htaccess.search(re_regla) > htaccess.search(re_cond))
})

test('la redirección de www aparece antes de la primera regla que manda a seo.php', () => {
  const pos_regla = htaccess.search(re_regla)
  const pos_seo = htaccess.search(/RewriteRule[^\n]*seo\.php/)
  assert.ok(pos_regla >= 0 && pos_seo >= 0)
  assert.ok(pos_regla < pos_seo, 'la redirección de www debe ir antes de las reglas de seo.php')
})

test('la redirección de www está dentro del bloque mod_rewrite, después de RewriteBase', () => {
  const ini = htaccess.indexOf('<IfModule mod_rewrite.c>')
  const fin = htaccess.indexOf('</IfModule>', ini)
  const pos_cond = htaccess.search(re_cond)
  const pos_regla = htaccess.search(re_regla)
  const pos_base = htaccess.indexOf('RewriteBase /')
  assert.ok(ini >= 0 && fin > ini)
  assert.ok(pos_cond > ini && pos_regla < fin, 'debe estar dentro de <IfModule mod_rewrite.c>')
  assert.ok(pos_base >= 0 && pos_cond > pos_base, 'debe ir después de RewriteBase /')
})
