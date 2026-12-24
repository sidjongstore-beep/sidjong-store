# Guía del Propietario — Tienda Online SIDJONG

Bienvenido a tu tienda online **SIDJONG**, diseñada especialmente para vender en **Senegal** con precios en **FCFA (XOF)**, experiencia móvil prioritaria, **Wave**, **Orange Money**, **pago contra entrega** y soporte directo por **WhatsApp**.

---

## 1. Cómo iniciar la tienda

Requisitos: **Node.js 22.5+** instalado (no hace falta instalar dependencias externas ni bases de datos aparte).

```bash
npm start
```

- **Tienda pública:** `http://localhost:3000`
- **Panel de administración privado:** `http://localhost:3000/admin`

### Acceso inicial al panel de administración
- **Usuario:** `admin`
- **Contraseña inicial:** `Sidjong2026!` *(o la variable de entorno `SIDJONG_ADMIN_PASSWORD`)*

> **IMPORTANTE (Seguridad):** Nada más entrar por primera vez, ve a **Ajustes y seguridad → Cambiar contraseña del administrador** y define una contraseña segura propia.

### Si olvidas la contraseña
No hay recuperación por correo. En el servidor de la tienda, con la tienda detenida y desde su carpeta:

1. Ejecuta: `node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('data/sidjong.db').exec('DELETE FROM sessions; DELETE FROM users')"`
2. Arranca la tienda con la variable `SIDJONG_ADMIN_PASSWORD` puesta a una contraseña nueva.
3. Entra como `admin` con esa contraseña.

Productos, pedidos y ajustes no se borran.

---

## 2. Cómo gestionar tu tienda sin ayuda técnica

### 📦 Añadir o editar productos (`Productos`)
1. Pulsa **+ Añadir producto**.
2. Sube una o varias fotos desde tu teléfono u ordenador (JPG, PNG, WEBP o GIF, máx. 5 MB cada una). Las fotos grandes se reducen solas. Con **Principal** eliges la portada y con **Quitar** la retiras de la galería. Se guardan en `uploads/`.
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

## 4. Publicación con dominio, hosting y certificado SSL (HTTPS)

1. Despliega este proyecto en un VPS/hosting con **Node.js 22+** (por ejemplo Railway, Render, Fly.io, DigitalOcean o un VPS Ubuntu con Nginx + PM2).
2. Configura las variables de entorno:
   - `PORT=3000`
   - `SIDJONG_ADMIN_PASSWORD=tu-contraseña-muy-segura`
   - `TRUST_PROXY=1` solo si la tienda está detrás de un proxy (Nginx o el del hosting), para que el bloqueo por intentos fallidos distinga a cada visitante.
3. Asegura persistencia de las carpetas:
   - `data/` (base de datos SQLite `sidjong.db`)
   - `uploads/` (fotografías subidas desde el panel)
4. Apunta tu dominio (ej. `sidjong.sn`) y activa **SSL/HTTPS automático** (Let's Encrypt / Certbot o proxy gestionado del hosting).

---

## 5. Copia de seguridad rápida

Para respaldar toda tu tienda (catálogo, categorías, pedidos, mensajes, ajustes y fotos), basta con copiar dos carpetas:
- `data/sidjong.db`
- `uploads/`
