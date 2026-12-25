# Guía del Propietario — Tienda Online SIDJONG

Bienvenido a tu tienda online **SIDJONG**, diseñada especialmente para vender en **Senegal** con precios en **FCFA (XOF)**, experiencia móvil prioritaria, **Wave**, **Orange Money**, **pago contra entrega** y soporte directo por **WhatsApp**.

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
3. Escribe el nombre en **Francés** (idioma principal para clientes en Senegal) y opcionalmente en **Español**.
4. Elige **Categoría** y **Subcategoría**.
5. Fija el **Precio de venta (FCFA)** y, si está en oferta, el **Precio anterior tachado** para mostrar automáticamente el porcentaje de descuento (`-22%`).
6. Indica el **Stock disponible**, descripción y características (una por línea).
7. Marca las etiquetas que desees: **Destacado**, **Novedad**, **Oferta** y **Visible en tienda**.
8. Pulsa **Crear producto**. Aparece al instante en la tienda.

### 🗂️ Crear, editar, ocultar o reordenar categorías (`Categorías`)
1. Pulsa **+ Añadir categoría**.
2. Si dejas vacío **Categoría padre**, se crea una categoría principal (aparece en la fila de categorías bajo el menú superior y en la portada). Si eliges una categoría padre, se crea una subcategoría.
3. Usa **Orden de aparición** (`1`, `2`, `3`…) para controlar en qué orden salen en la web.
4. Todo cambio se refleja inmediatamente en la navegación y filtros sin rediseñar nada.

### 🧾 Gestionar pedidos (`Pedidos`)
- Verás cada pedido con su número único (`SDJ-...`), cliente, zona de Senegal, dirección, método de pago y total recalculado de forma segura por el servidor.
- Pulsa **Gestionar** para actualizar:
  - **Estado del pedido:** Pendiente → Confirmado → En preparación → Enviado → Entregado / Cancelado.
  - **Estado del pago:** Pendiente / Pagado / Fallido / Reembolsado.
  - **Referencia Wave / Orange Money.**
- Al **cancelar** un pedido, sus artículos vuelven al stock. Si lo reactivas, se descuentan de nuevo (solo si hay unidades suficientes).
- Los pedidos que siguen en **Pendiente** y sin pagar después de **48 horas** se cancelan solos y su stock vuelve a la tienda. Para conservar un pedido (por ejemplo, uno contra entrega que vas a enviar), cámbialo a **Confirmado** o marca el pago como **Pagado**.
- Usa el botón verde **WhatsApp al cliente** para abrir un chat directo con el mensaje ya preparado.

### 🚚 Configurar zonas y tarifas de envío (`Zonas de envío`)
Puedes añadir, modificar o eliminar zonas (Dakar Centre, Almadies, Banlieue/Rufisque, Thiès/Mbour/Saly, otras regiones), su coste en **FCFA**, el umbral de **envío gratuito** y el plazo estimado.

### ⚙️ Datos de la tienda, pagos y banner principal (`Ajustes y seguridad`)
Actualiza en cualquier momento:
- Número de **WhatsApp**, teléfono, email y horario.
- Número de **Wave Senegal**, titular de cuenta y número/código **Orange Money**.
- Textos de la **barra promocional superior** y del **banner principal (Hero)** en francés y español.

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
