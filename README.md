<p align="center">
  <a href="https://dreamzonesh.com">
    <img src="docs/readme/banner.svg" width="100%" alt="Dream Zone: un archivo de reliquias para quienes coleccionan sueños. Tienda geek en línea.">
  </a>
</p>

<p align="center">
  <a href="https://github.com/victikor-diaz/Dream-Zone-Web/search?l=javascript"><img src="https://img.shields.io/github/languages/top/victikor-diaz/Dream-Zone-Web?style=flat-square&labelColor=000000&color=2B6CB4" alt="Lenguaje principal"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/Node.js-24-2B6CB4?style=flat-square&labelColor=000000&logo=nodedotjs&logoColor=5FA04E" alt="Node.js 24"></a>
  <a href="https://www.mongodb.com/atlas"><img src="https://img.shields.io/badge/MongoDB-Atlas-2B6CB4?style=flat-square&labelColor=000000&logo=mongodb&logoColor=47A248" alt="MongoDB Atlas"></a>
  <a href="https://vercel.com/docs/functions"><img src="https://img.shields.io/badge/Vercel-Functions-2B6CB4?style=flat-square&labelColor=000000&logo=vercel&logoColor=EDEDEB" alt="Vercel Functions"></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/v/victikor-diaz/Dream-Zone-Web?style=flat-square&labelColor=000000&color=2B6CB4&label=versi%C3%B3n" alt="Versión"></a>
  <a href="https://github.com/victikor-diaz/Dream-Zone-Web/actions/workflows/revision.yml"><img src="https://img.shields.io/github/actions/workflow/status/victikor-diaz/Dream-Zone-Web/revision.yml?branch=main&style=flat-square&labelColor=000000&label=revisi%C3%B3n" alt="Estado de la revisión en GitHub Actions"></a>
  <a href="https://dreamzonesh.com"><img src="https://img.shields.io/website?url=https%3A%2F%2Fdreamzonesh.com&style=flat-square&labelColor=000000&label=dreamzonesh.com&up_message=en%20l%C3%ADnea&up_color=2B6CB4&down_message=ca%C3%ADda" alt="Estado de dreamzonesh.com"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-todos%20los%20derechos%20reservados-2B6CB4?style=flat-square&labelColor=000000" alt="Licencia: todos los derechos reservados"></a>
</p>

Tienda en línea de Dream Zone, una tienda geek de figuras, gorros, camisas y accesorios que es un proyecto personal de Victor Díaz y un amigo. El catálogo funciona como un archivo: un índice de piezas y un visor donde se inspecciona cada una.

Está hecha en HTML, CSS y JavaScript sin framework, con una API en Node.js sobre Vercel Functions y los datos en MongoDB Atlas. Está en producción en [dreamzonesh.com](https://dreamzonesh.com).

## Demo

<img src="docs/readme/demo.gif" width="100%" alt="Recorrido por la tienda en escritorio: el menú lleva al índice, una billetera aparece en el visor y se inspecciona con el cursor, y el filtro Figuras muestra una figura en el visor.">

<table>
  <tr>
    <td width="50%"><img src="docs/readme/drops.png" alt="Sección Drops: un bundle de dos piezas con precio rebajado, ahorro y cuenta regresiva."></td>
    <td width="50%"><img src="docs/readme/arcade.png" alt="Sección Arcade: Breakout listo para jugar con la moneda del día; al lado se elige entre Breakout, Snake y Pac-Man."></td>
  </tr>
</table>

<img src="docs/readme/movil.png" width="100%" alt="La tienda en el celular: la portada, el índice con las pestañas de zona y una figura abierta en el visor a pantalla completa.">

## Qué hace

<img src="docs/readme/funciones.svg" width="100%" alt="Índice del proyecto. Visor e índice: catálogo por zonas con búsqueda; cada pieza se inspecciona en el visor con foto, rareza y existencias. Credenciales: cuentas con 4 niveles, 12 logros y XP por compra; el nivel da descuentos y envío gratis. Drops: bundles de piezas a precio rebajado, con cupos según existencias y cuenta regresiva. Pagos: checkout con Wompi; los eventos y una conciliación cada 5 minutos confirman cada pago. Envíos: cotización en vivo por municipio y peso del pedido, o recoger en la tienda. Curaduría: panel del equipo con Piezas, Página, Drops, Pedidos, Buzón y Equipo, con invitaciones. Arcade: Breakout, Snake y Pac-Man; una moneda al día que suma XP a la credencial. Encargos: pedidos de piezas fuera del archivo y avisos por correo de cada drop nuevo.">

## Tecnologías

<p>
  <img src="https://skillicons.dev/icons?i=html,css,js,nodejs,mongodb,vercel" alt="HTML, CSS, JavaScript, Node.js, MongoDB y Vercel">
</p>

| Capa | Qué usa |
| --- | --- |
| Frontend | HTML, CSS y JavaScript sin framework ni paso de compilación. Leaflet para el plano de la tienda física. |
| Tipografía | Pixolde y Departure Mono, autoalojadas, en los tamaños de su grilla de píxeles. |
| Backend | Node.js 24 con módulos ES, como Vercel Functions. Solo tres dependencias: `mongodb`, `nodemailer` y `@vercel/functions`. |
| Datos | MongoDB Atlas: catálogo, imágenes, cuentas, carritos, pedidos y contenido editable. |
| Servicios | Wompi para los pagos, Envia.com para cotizar envíos, SMTP para el correo, Vercel Cron y Vercel Web Analytics. |

## Instalación y uso

Hace falta Node.js 24 y un cluster de MongoDB Atlas; el plan gratuito M0 alcanza.

```bash
git clone https://github.com/victikor-diaz/Dream-Zone-Web.git
cd Dream-Zone-Web
npm install
cp .env.example .env   # en Windows: copy .env.example .env
```

En `.env` pon tu `MONGODB_URI`, y después:

```bash
npm run seed   # crea los índices y carga piezas de ejemplo
npm run dev    # http://localhost:3000
```

La tienda funciona sin las llaves de Wompi, SMTP y Envia.com. Sin ellas, la página de pago avisa que los pagos no están activos, los códigos de correo salen en la consola y los envíos usan tarifas fijas.

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Servidor local que imita a Vercel; se reinicia al guardar. |
| `npm start` | El mismo servidor, sin reinicio. |
| `npm run seed` | Crea los índices y carga lo que falte del catálogo de ejemplo, sin pisar lo editado. |
| `npm run seed:fresh` | Recrea las piezas y el drop de ejemplo. Borra las piezas creadas en la curaduría. |
| `npm run check` | Revisa la sintaxis de todo el JavaScript. Es lo que corre GitHub Actions. |
| `npm run admin -- correo [--quitar]` | Da o quita acceso a la curaduría. |
| `npm run xp -- correo [xp]` | Muestra el progreso de una credencial o fija su XP extra. |
| `npm run pago:simular -- referencia [acción]` | Simula la respuesta de Wompi a un pedido, sin cobrar. |
| `npm run pago:conciliar [-- --aplicar]` | Revisa con Wompi los pedidos pendientes; con `--aplicar` los actualiza. |
| `npm run correo:probar -- correo` | Manda un correo de prueba y explica qué falla si el SMTP no responde. |
| `npm run cuentas:inactivas [-- avisar \| borrar]` | Lista, avisa o borra las credenciales sin uso en 2 años. |

## Estructura

```
public/              sitio estático: tienda, cuenta, pago, curaduría, privacidad y 404
  css/               estilos de la tienda y de la curaduría
  js/                un script por página; vendor/ trae Leaflet
  assets/            fuentes, logo y sprite
api/                 Vercel Functions, una por recurso
  auth/              cuentas, sesiones, logros y arcade
  admin/             módulos de la curaduría, solo para admins
  checkout/          cotización, pedidos, aviso de Wompi y conciliación
lib/                 lógica compartida: Mongo, validación, pedidos, envíos y correo
  admin/             un archivo por módulo de la curaduría
scripts/             servidor local, datos de ejemplo, revisión y tareas de mantenimiento
docs/                documentación técnica e imágenes de este README
.github/workflows/   revisión en GitHub Actions
vercel.json          direcciones limpias, cron de conciliación y cabeceras
```

## Documentación técnica

[docs/TECNICO.md](docs/TECNICO.md) explica cuentas y sesiones, niveles y logros, la curaduría, los pagos con Wompi, la API completa, las colecciones de MongoDB y cómo publicar en Vercel.

## Autor

Victor Díaz · [victikordiaz.dev](https://victikordiaz.dev) · [github.com/victikor-diaz](https://github.com/victikor-diaz)

Además del código, Victor Díaz hizo la mayor parte de lo digital de Dream Zone: el logo, las publicaciones en redes y el diseño de esta tienda.

## Licencia

Todos los derechos reservados. El código está publicado para leerlo como muestra de trabajo; copiarlo, modificarlo o usarlo requiere permiso escrito. El nombre Dream Zone está registrado en Colombia, y el logo y la identidad visual son obra de Victor Díaz. Ni el nombre, ni el logo, ni las fotos de producto están licenciados. Ver [LICENSE](LICENSE).

Créditos de terceros:

- [Pixolde](https://www.dafont.com/pixolde.font), de jeti, con licencia CC BY 4.0.
- [Departure Mono](https://departuremono.com), de Helena Zhang, con licencia SIL OFL 1.1.
- [Leaflet](https://leafletjs.com), con licencia BSD-2-Clause.
- Logos de redes sociales de [Simple Icons](https://simpleicons.org), con licencia CC0.
