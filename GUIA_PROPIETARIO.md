# Guía del Propietario — Tienda Online SIDJONG

Bienvenido a tu tienda online **SIDJONG**, con el lema **«El universo de los accesorios»**, en francés, español e inglés. Hoy vende en **Senegal** con precios en **FCFA (XOF)**, experiencia móvil prioritaria, **Wave**, **Orange Money**, **pago contra entrega** y soporte directo por **WhatsApp**.

---

## 1. Cómo publicar la tienda (Vercel + Supabase)

### En Supabase
1. Crea un proyecto y guarda la contraseña de la base de datos.
2. Pulsa **Connect** y copia la cadena **Transaction pooler** (puerto `6543`), poniendo tu contraseña.
3. En los ajustes de **API** copia la **URL del proyecto** y la clave secreta (**service_role** o **secret**). Esta clave nunca se publica ni se sube al repositorio.

### En Vercel
1. Importa el repositorio desde GitHub.
2. En **Settings → Environment Variables** añade:

| Variable | Valor |
|---|---|
| `DATABASE_URL` | La cadena **Transaction pooler** |
| `SUPABASE_URL` | La URL del proyecto |
| `SUPABASE_SERVICE_ROLE_KEY` | La clave secreta |
| `SIDJONG_ADMIN_PASSWORD` | Tu contraseña de administrador (8 caracteres o más) |
| `NODEJS_HELPERS` | `0` |

3. Despliega (**Redeploy** si ya habías desplegado antes de añadir las variables).

En la primera visita se crean solas las tablas, el catálogo de ejemplo y el usuario `admin` con tu contraseña. Las fotos que subas se guardan en Supabase Storage (bucket público `uploads`).

- **Tienda pública:** tu dirección de Vercel
- **Panel de administración:** la misma dirección seguida de `/admin`

Para probar en tu ordenador hace falta Node.js 22, las mismas variables, `npm install` y `npm start`.

### Si olvidas la contraseña
No hay recuperación por correo.

1. En Supabase, abre **SQL Editor** y ejecuta: `DELETE FROM sessions; DELETE FROM users; DROP TABLE sidjong_meta;`
2. En Vercel, pon la variable `SIDJONG_ADMIN_PASSWORD` con una contraseña nueva y haz **Redeploy**.
3. Abre la tienda y entra como `admin` con esa contraseña.

Productos, pedidos y ajustes no se borran.

---

## 2. Cómo gestionar tu tienda sin ayuda técnica

### 📦 Añadir o editar productos (`Productos`)
1. Pulsa **+ Añadir producto**.
2. Sube una o varias fotos desde tu teléfono u ordenador (JPG, PNG, WEBP o GIF, máx. 4 MB cada una). Las fotos grandes se reducen solas. Con **Principal** eliges la portada y con **Quitar** la retiras de la galería. Se guardan en Supabase Storage.
3. Escribe nombre, descripción y características en **Francés** (idioma principal), **Español** e **Inglés**. No hay traducción automática: lo que dejes vacío se muestra en francés.
4. Elige **Categoría** y **Subcategoría**.
5. Fija el **Precio de venta (FCFA)** y, si está en oferta, el **Precio anterior tachado** para mostrar automáticamente el porcentaje de descuento (`-22%`).
6. Indica el **Stock disponible**, y las características (una por línea en cada idioma).
7. Marca las etiquetas que desees: **Destacado**, **Novedad**, **Oferta** y **Visible en tienda**.
8. Pulsa **Crear producto**. Aparece al instante en la tienda.

### 🗂️ Crear, editar, ocultar o reordenar categorías (`Categorías`)
1. Pulsa **+ Añadir categoría**.
2. Si dejas vacío **Categoría padre**, se crea una categoría principal (aparece en la fila de categorías bajo el menú superior y en la portada). Si eliges una categoría padre, se crea una subcategoría.
3. Usa **Orden de aparición** (`1`, `2`, `3`…) para controlar en qué orden salen en la web.
4. Marca **Destacada** para que salga primero en la portada. Desmarca **Activa y visible** para ocultarla sin borrarla. Al eliminar una categoría, sus productos quedan sin categoría.
5. Todo cambio se refleja inmediatamente en la navegación y filtros sin rediseñar nada.

### ⭐ Colecciones, novedades y promociones
- **Colecciones:** al final de `Categorías`, pulsa **+ Añadir colección**, ponle nombre en los tres idiomas, elige productos y guarda. Las visibles aparecen en la portada.
- **Ofertas:** en el producto, pon el **Precio anterior** más alto que el precio de venta.
- **Novedades y destacados:** marca **Novedad** o **Destacado** en el producto.
- **Anuncios:** cambia la barra promocional en `Ajustes y seguridad`. No hay códigos de descuento.

### 🌍 Países, zonas de envío y métodos de pago (`Zonas y pagos`)
- **Todos los países del mundo están disponibles para el cliente, con su bandera.** Elige su país en la barra superior de la tienda (o en el menú del móvil y en el checkout) y la tienda le muestra solo las zonas de envío y los métodos de pago de ese país.
- **Zonas de envío:** cada zona pertenece a un país. Pulsa **+ Añadir zona**, elige el país en la lista, el coste y el plazo. Si un país no tiene zonas, el cliente ve «Entrega aún no disponible en este país» y un botón para escribir por WhatsApp.
- **Métodos de pago por país:** al final de `Zonas y pagos` pulsa **+ Añadir método de pago**.
  1. Escribe el nombre en francés (principal), español e inglés.
  2. Marca los países donde funciona o elige **Todos los países**.
  3. Escribe las instrucciones de pago (se muestran en el checkout y en el email del cliente). Puedes usar `{total}` (importe del pedido), `{ref}` (número de pedido) y `{method}` (nombre del método).
  4. Marca **Pedir referencia de pago al cliente** si es una transferencia o mobile money, y deja **Visible en la tienda** activado.
- Sirve para cualquier método del mundo: Wave, Orange Money, contra entrega, MTN Mobile Money, Moov Money, transferencia bancaria, PayPal, etc. Puedes editar, ocultar o eliminar cualquier método cuando quieras; los pedidos antiguos conservan el nombre del método con el que se pagaron.
- **Wave**, **Orange Money** y **contra entrega** ya vienen creados para Senegal. Los números de Wave y Orange Money de `Ajustes y seguridad` se usan en las instrucciones de esos dos métodos cuando no escribes instrucciones propias.
- Los precios y cobros siguen en **FCFA**.

### 🧾 Gestionar pedidos (`Pedidos`)
- Verás cada pedido con su número único (`SDJ-...`), cliente, zona de Senegal, dirección, método de pago y total recalculado de forma segura por el servidor.
- Pulsa **Gestionar** para actualizar:
  - **Estado del pedido:** Pendiente → Confirmado → En preparación → Enviado → Entregado / Cancelado.
  - **Estado del pago:** Pendiente / Pagado / Fallido / Reembolsado.
  - **Referencia del pago.**
- Al **cancelar** un pedido, sus artículos vuelven al stock. Si lo reactivas, se descuentan de nuevo (solo si hay unidades suficientes).
- Los pedidos que siguen en **Pendiente** y sin pagar después de **48 horas** se cancelan solos y su stock vuelve a la tienda. Para conservar un pedido (por ejemplo, uno contra entrega que vas a enviar), cámbialo a **Confirmado** o marca el pago como **Pagado**.
- Usa el botón verde **WhatsApp al cliente** para abrir un chat directo con el mensaje ya preparado.

### 🔔 Avisos de pedidos nuevos (`Mensajes`)
- Cada pedido nuevo aparece arriba de **Mensajes** en el bloque **Pedidos por validar**, con el cliente, la entrega, los artículos y el total.
- Pulsa **Validar** para confirmarlo: el pedido pasa a **Confirmado** en `Pedidos` y desaparece de la lista de validar. Con **Detalle** puedes cambiar el pago, la referencia o escribir al cliente por WhatsApp.
- La campana de arriba muestra la suma de mensajes de contacto sin leer y pedidos pendientes de validar. El panel se actualiza solo cada 20 segundos y avisa con un mensaje cuando entra un pedido nuevo.
- **Aviso por email:** cada pedido nuevo se envía también por correo al email indicado en **Ajustes y seguridad → Email para avisos de pedidos** (si lo dejas vacío se usa el email de contacto). El correo incluye cliente, entrega, productos y total, y puedes responderlo para escribir al cliente si dejó su email. El envío necesita la variable `RESEND_API_KEY` del proyecto; mientras no esté configurada, **Ajustes** lo indica y los pedidos siguen funcionando igual.
- **Recibo para el cliente:** si el cliente dejó su email al hacer el pedido, recibe automáticamente un recibo con el número de pedido, los artículos, el total, la dirección de entrega y las instrucciones de pago (Wave, Orange Money o contra entrega). Se envía en el idioma en que estaba navegando la tienda (francés, español o inglés) y, si responde al correo, la respuesta llega al email de contacto.
- **Avisos de cambio de estado:** cuando cambias el estado de un pedido en el panel (confirmado, en preparación, en camino, entregado o cancelado), el cliente recibe un email con el nuevo estado, el resumen del pedido y los artículos, en el idioma en que hizo el pedido. Si el pedido se cancela y ya estaba pagado, el correo incluye una nota sobre el reembolso. El aviso solo se envía cuando el estado cambia de verdad, y el panel te lo confirma al guardar. Volver a «pendiente» no envía correo.
- **Confirmación de pago:** cuando marcas el pago de un pedido como **Pagado**, el cliente recibe un email confirmando que su pago fue recibido, con el importe, el método de pago y la referencia si la guardaste. Solo se envía al pasar a «Pagado» (no si vuelves a guardar un pedido que ya estaba pagado).

### 🚚 Configurar zonas y tarifas de envío (`Zonas de envío`)
Puedes añadir, modificar o eliminar zonas (Dakar Centre, Almadies, Banlieue/Rufisque, Thiès/Mbour/Saly, otras regiones), su coste en **FCFA**, el umbral de **envío gratuito** y el plazo estimado.

### ⚙️ Datos de la tienda, pagos y banner principal (`Ajustes y seguridad`)
Actualiza en cualquier momento:
- Número de **WhatsApp**, teléfono, email, dirección y horario.
- Número de **Wave Senegal**, titular de cuenta y número/código **Orange Money**.
- Textos de la **barra promocional superior** y del **banner principal (Hero)**, el eslogan y la dirección en francés, español e inglés.

---

## 3. Pagos en Senegal (Wave, Orange Money y Contra Entrega)

La tienda viene lista para vender desde el primer día con:
- **Wave Sénégal** (instrucciones con número de comercio + referencia opcional + confirmación por WhatsApp).
- **Orange Money** (instrucciones con número + código USSD + referencia opcional + confirmación por WhatsApp).
- **Paiement à la livraison** (pago en efectivo al recibir el pedido).

> **Nota para pasarelas automáticas:** Cuando tengas cuentas comerciales/API activas de **Wave Business**, **Orange Money Web Pay**, **PayTech** o **CinetPay**, se puede conectar la verificación automática mediante webhooks sobre la ruta `POST /api/orders`.

---

## 4. Dominio propio

En Vercel: **Settings → Domains**, añade tu dominio (ej. `sidjong.sn`) y sigue las indicaciones. El certificado HTTPS es automático.

---

## 5. Copia de seguridad

Los datos están en Supabase: pedidos, productos y ajustes en la base de datos, y las fotos en **Storage → uploads**. Revisa en tu plan de Supabase qué copias automáticas incluye y descarga una copia de vez en cuando.
