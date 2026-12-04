/**
 * Textos de la web pública (landing). Los precios, la prueba y los módulos NO se escriben aquí:
 * salen del catálogo de cobro (`src/lib/billing/catalog.ts`) y del registro de módulos
 * (`src/modules/registry.ts`), así la web nunca promete un precio distinto del que se cobra.
 */

export type FeatureGroup = {
  id: string;
  title: string;
  summary: string;
  items: readonly string[];
};

/** Lo que incluye el plan base (el núcleo de la aplicación). */
export const CORE_FEATURE_GROUPS: readonly FeatureGroup[] = [
  {
    id: "facturacion",
    title: "Facturación",
    summary: "Factura en segundos y cobra antes.",
    items: [
      "Facturas, abonos y facturas simplificadas con numeración por series",
      "VERI*FACTU: cada factura queda registrada y firmada como exige Hacienda",
      "Facturas recurrentes que se emiten y envían solas",
      "Envío por email con PDF personalizable (logo, colores, textos legales)",
      "Reclamación automática de facturas vencidas",
      "Cobros parciales y vencimientos",
    ],
  },
  {
    id: "gastos",
    title: "Gastos y proveedores",
    summary: "Todo lo que pagas, ordenado y deducible.",
    items: [
      "Gastos y facturas de proveedor con su IVA e IRPF",
      "El PDF de cada gasto guardado junto a su apunte",
      "Gastos recurrentes (alquiler, cuotas, suministros)",
      "Pagos a proveedores y vencimientos",
    ],
  },
  {
    id: "contabilidad",
    title: "Contabilidad",
    summary: "Los asientos se hacen solos; tú solo revisas.",
    items: [
      "Plan General Contable con subcuentas automáticas",
      "Asientos automáticos de ventas, compras, cobros y pagos",
      "Libro diario, mayor y sumas y saldos",
      "Balance, pérdidas y ganancias y cuentas anuales",
      "Ejercicios fiscales, cierre y apertura",
    ],
  },
  {
    id: "impuestos",
    title: "Impuestos",
    summary: "Los modelos, calculados con tus libros.",
    items: [
      "16 modelos: 303, 390, 130, 111, 115, 347, 349, 190, 180, 200, 202…",
      "Calendario fiscal con los plazos de tu empresa",
      "Libros registro de IVA",
      "Canarias (IGIC: 420, 425), Ceuta y Melilla (IPSI)",
      "Autónomo o sociedad: se deduce de tu NIF",
    ],
  },
  {
    id: "maestros",
    title: "Clientes, artículos y equipo",
    summary: "Una sola ficha para cada cosa.",
    items: [
      "Clientes, proveedores y artículos con su tratamiento de IVA",
      "Cuentas bancarias y formas de pago",
      "Usuarios ilimitados con permisos por rol",
      "Verificación en dos pasos y registro de actividad",
      "Acceso para tu asesoría con su propio portal",
    ],
  },
  {
    id: "ia",
    title: "Conectado a la IA",
    summary: "Pregunta a Claude o ChatGPT por tu negocio.",
    items: [
      "Conector oficial para Claude y ChatGPT",
      "«¿Cuánto me deben?», «hazme la factura de este mes»",
      "API REST documentada y claves de acceso",
      "Exportación completa de tus datos cuando quieras",
    ],
  },
];

/** Cifras que se muestran bajo el titular (deben ser ciertas siempre). */
export const PROOF_POINTS: readonly { value: string; label: string }[] = [
  { value: "VERI*FACTU", label: "de serie en cada factura" },
  { value: "16 modelos", label: "de la AEAT calculados" },
  { value: "IVA · IGIC · IPSI", label: "Península, Canarias, Ceuta y Melilla" },
  { value: "∞", label: "usuarios sin coste extra" },
];

export type Audience = { id: string; title: string; text: string; modules: readonly string[] };

/** Para quién es (y con qué módulos suele empezar cada uno). */
export const AUDIENCES: readonly Audience[] = [
  { id: "autonomos", title: "Autónomos", text: "Factura, apunta tus gastos y llega al 303 y al 130 sin hojas de cálculo.", modules: ["invoice-reading"] },
  { id: "pymes", title: "Pymes y sociedades", text: "Ventas, compras, banco y contabilidad en el mismo sitio, con usuarios ilimitados.", modules: ["sales-documents", "purchase-orders", "banking"] },
  { id: "comercios", title: "Comercios", text: "TPV de mostrador, stock por almacén y factura simplificada en el mismo sistema.", modules: ["pos", "inventory"] },
  { id: "hosteleria", title: "Bares y restaurantes", text: "Plano de mesas, comandas a cocina, reservas online, carta con QR y fichaje del equipo.", modules: ["pos", "hospitality", "timesheets"] },
  { id: "asesorias", title: "Asesorías", text: "Tus clientes trabajan en su ERP y tú entras con tu portal de asesor a revisar y cerrar.", modules: [] },
];

export type Faq = { question: string; answer: string };

/** Preguntas frecuentes. Las cifras se rellenan con el catálogo al pintar la página. */
export function buildFaqs(input: { trialDays: number; graceDays: number; welcomeCredits: number }): Faq[] {
  return [
    {
      question: "¿Necesito tarjeta para probarlo?",
      answer: `No. Creas tu cuenta y tienes ${input.trialDays} días con todos los módulos incluidos y ${input.welcomeCredits} lecturas de facturas con IA de regalo. Solo pagas si decides seguir.`,
    },
    {
      question: "¿Los precios llevan IVA?",
      answer: "No. Los precios no llevan IVA; al pagar se añade el que corresponda según tu país y tus datos fiscales. Recibes una factura legal con VERI*FACTU de cada cobro.",
    },
    {
      question: "¿Hay permanencia?",
      answer: "El plan base se paga por años (1 € al mes, 12 € al año por adelantado) y se renueva cada año; puedes cancelar la renovación cuando quieras. Los módulos se pagan mes a mes, sin permanencia: si añades o quitas uno a mitad de mes, se ajusta la parte proporcional en la siguiente factura.",
    },
    {
      question: "¿Qué pasa con mis datos si dejo de pagar?",
      answer: `Tus libros son tuyos. Si un cobro falla tienes ${input.graceDays} días para actualizar la tarjeta sin perder nada; después la cuenta pasa a solo lectura: puedes consultar y exportar todo, pero no crear ni modificar. Al reactivar, todo sigue ahí.`,
    },
    {
      question: "¿Cómo funcionan los créditos de lectura con IA?",
      answer: "Cada factura que lee la IA gasta un crédito (un PDF muy largo, alguno más). Compras packs cuando los necesites, sin cuota y sin caducidad.",
    },
    {
      question: "¿Puede entrar mi asesoría?",
      answer: "Sí, y sin pagar nada más. Tu asesoría entra con su propio portal de asesor, ve tus libros y modelos y trabaja sobre los mismos datos que tú.",
    },
    {
      question: "¿Sirve para autónomos?",
      answer: "Sí. Norpie sabe por tu NIF si eres autónomo o sociedad y te prepara lo tuyo: el 303 y el 130, el 111 si tienes trabajadores o profesionales que te facturan con retención y el 115 si pagas un alquiler.",
    },
    {
      question: "¿Puedo llevarme mis datos?",
      answer: "Siempre. Los listados se descargan en Excel o CSV, los libros en el formato de la AEAT y desde Cuenta y datos te llevas una copia completa de tu empresa. Los extractos del banco entran con Norma 43, CSV o Excel.",
    },
    {
      question: "¿Funciona en el móvil?",
      answer: "Sí. Funciona en el navegador de cualquier móvil o tablet y se instala como app desde el propio navegador. El TPV y la comandera están pensados para pantalla táctil.",
    },
    {
      question: "¿Se conecta con mi banco?",
      answer: "Con el módulo de Banca y conciliación, sí: por PSD2 los movimientos entran solos varias veces al día, y si tu banco no está, importas su extracto en Norma 43, CSV o Excel.",
    },
    {
      question: "¿Cumple con VERI*FACTU?",
      answer: "Sí. Cada factura emitida se encadena, se firma y se envía a la Agencia Tributaria con el código QR en el PDF, también en Canarias, Ceuta y Melilla.",
    },
  ];
}

/** Los tres pasos del día a día (sección «Factura. Concilia. Presenta.»). */
export const PILLARS: readonly { id: string; title: string; text: string; items: readonly string[] }[] = [
  {
    id: "factura",
    title: "Factura sin pensar en Hacienda",
    text: "Presupuesto, pedido, albarán y factura con un clic entre uno y otro. El registro VERI*FACTU y el QR van solos.",
    items: ["Facturas recurrentes que se emiten y envían solas", "Reclamación automática de las vencidas", "Factura electrónica Facturae y envío a FACe", "Multidivisa con tipos de cambio"],
  },
  {
    id: "concilia",
    title: "Tu banco cuadra con tus libros",
    text: "Los movimientos entran por PSD2 o con el fichero de tu banco y se emparejan con sus facturas. Tú solo miras lo que no cuadra.",
    items: ["Conexión PSD2 o Norma 43, CSV y Excel", "Reglas: «si dice COMISIÓN → 626»", "Remesas SEPA de cobros y de pagos", "Previsión de tesorería a 30, 60 y 90 días"],
  },
  {
    id: "presenta",
    title: "Los impuestos salen de tus libros",
    text: "Cada factura y cada gasto llegan al diario y al libro de IVA. Los modelos se calculan con eso, sin volver a teclear.",
    items: ["Calendario fiscal con tus plazos", "Ficheros para presentar en la sede de la AEAT", "SII para quien lo necesita", "Impuesto de sociedades y cuentas anuales"],
  },
];

/** Formas de meter una factura de proveedor (lectura con IA). */
export const CAPTURE_CHANNELS: readonly { id: string; title: string; text: string }[] = [
  { id: "subir", title: "Desde el ordenador", text: "Arrastra uno o muchos PDF a la vez: la IA lee proveedor, fecha, bases, IVA y retenciones." },
  { id: "correo", title: "Reenviando el correo", text: "Conecta un buzón y reenvía allí las facturas que te llegan: entran solas cada pocos minutos." },
  { id: "movil", title: "Con una foto", text: "Instala Norpie en el móvil como app y haz una foto al ticket. Queda guardado junto a su apunte." },
];

/** Cadena automática de ejemplo (un gasto de punta a punta). */
export const AUTOMATION_CHAIN: readonly { label: string; detail: string; status: string }[] = [
  { label: "Factura Gasolinera Sur · 42,30 €", detail: "Leída por la IA", status: "Leída" },
  { label: "Asiento 6280 / 4720 / 4100", detail: "Propuesto con su IVA", status: "Contabilizada" },
  { label: "Cargo banco −42,30 €", detail: "Emparejado con la factura", status: "Conciliada" },
  { label: "Modelo 303 · 4T", detail: "IVA soportado sumado", status: "Al día" },
];

/** Razones para elegir Norpie (todas ciertas y comprobables en el producto). */
export const WHY_REASONS: readonly { id: string; title: string; text: string; tags: readonly string[] }[] = [
  { id: "fiscal", title: "Hecho para la fiscalidad española", text: "VERI*FACTU, SII, Facturae y 16 modelos de la AEAT. Península, Canarias, Ceuta y Melilla.", tags: ["IVA", "IGIC", "IPSI"] },
  { id: "precio", title: "El precio más bajo que vas a ver", text: "El plan base cuesta lo que un café al mes. Solo pagas módulos si los usas, y los quitas cuando quieras.", tags: ["Sin permanencia en módulos", "Usuarios ilimitados"] },
  { id: "datos", title: "Tus datos, siempre tuyos", text: "Exporta todo cuando quieras. Si dejas de pagar, la cuenta pasa a solo lectura: nada se borra.", tags: ["Exportación completa", "Solo lectura, nunca borrado"] },
  { id: "ia", title: "IA donde ahorra trabajo", text: "Lee las facturas de tus proveedores y te deja hablar con tu negocio desde Claude o ChatGPT.", tags: ["Lectura de facturas", "Conector MCP"] },
  { id: "seguridad", title: "Seguro y con rastro", text: "Verificación en dos pasos, permisos por rol y registro de todo lo que se hace y quién lo hizo.", tags: ["2 pasos", "Auditoría"] },
];

/** Integraciones reales del producto. */
export const INTEGRATIONS: readonly { id: string; name: string; text: string }[] = [
  { id: "aeat", name: "Agencia Tributaria", text: "VERI*FACTU, SII y ficheros de los modelos." },
  { id: "face", name: "FACe · Facturae", text: "Factura electrónica a la Administración." },
  { id: "bancos", name: "Bancos (PSD2)", text: "Movimientos automáticos de tus cuentas." },
  { id: "norma43", name: "Norma 43 · CSV · Excel", text: "Importa el extracto de cualquier banco." },
  { id: "claude", name: "Claude", text: "Consulta y trabaja con tu ERP desde el chat." },
  { id: "chatgpt", name: "ChatGPT", text: "El mismo conector, en ChatGPT." },
  { id: "stripe", name: "Stripe", text: "Cobros con tarjeta en reservas y pedidos." },
  { id: "redsys", name: "Redsys", text: "El TPV virtual de tu banco." },
  { id: "whatsapp", name: "WhatsApp Business", text: "Avisos de reservas a tus clientes." },
  { id: "correo", name: "Tu buzón de correo", text: "Facturas de proveedor reenviadas por email." },
  { id: "api", name: "API REST", text: "Documentada con OpenAPI y claves propias." },
  { id: "sepa", name: "SEPA", text: "Remesas de recibos y de transferencias." },
];

/** Compromisos («sin letra pequeña»). */
export const COMMITMENTS: readonly { title: string; text: string }[] = [
  { title: "Módulos sin permanencia", text: "Se pagan mes a mes. Los quitas y no se borra ningún dato." },
  { title: "Tu asesoría, gratis", text: "Entra con su propio portal de asesor, sin pagar otra licencia." },
  { title: "Usuarios ilimitados", text: "Todo tu equipo, con el permiso que le toque, sin coste por persona." },
  { title: "Nada se borra", text: "Si dejas de pagar, consultas y exportas todo en solo lectura." },
  { title: "Sin instalar nada", text: "En el navegador y en el móvil, con las novedades al día." },
  { title: "Precios a la vista", text: "Los mismos que ves aquí. Sin IVA y sin costes escondidos." },
];

/** Qué hace la asesoría dentro de Norpie. */
export const ADVISOR_POINTS: readonly string[] = [
  "Un portal con todos sus clientes y lo pendiente de cada uno",
  "Revisa asientos, cierra ejercicios y prepara los modelos sobre los datos reales",
  "Sin pedir facturas por correo ni cuadrar hojas de cálculo",
  "Acceso gratis: lo invita el cliente y lo retira cuando quiera",
];

/** Preguntas de la página de precios. Las cifras salen del catálogo. */
export function buildPricingFaqs(input: { trialDays: number; baseYearly: string; baseMonthly: string; cheapestModule: string; graceDays: number }): Faq[] {
  return [
    { question: "¿Cuánto cuesta Norpie?", answer: `El plan base cuesta ${input.baseYearly} al año (${input.baseMonthly} al mes), con usuarios ilimitados. Los módulos opcionales se suman mes a mes desde ${input.cheapestModule}. Todo sin IVA.` },
    { question: "¿Qué pasa al acabar la prueba?", answer: `Durante ${input.trialDays} días tienes todos los módulos. Al terminar eliges el plan base y los módulos que quieras; si no eliges nada, tu cuenta queda en solo lectura con todos tus datos.` },
    { question: "¿Puedo cambiar de módulos cuando quiera?", answer: "Sí. Los activas o quitas desde Plan y facturación y se prorratea la diferencia en la siguiente factura. Quitar un módulo nunca borra datos." },
    { question: "¿Cómo se paga?", answer: "Con tarjeta. El plan base se cobra una vez al año y los módulos cada mes, en una suscripción aparte. Recibes factura de cada cobro." },
    { question: "¿Y si un cobro falla?", answer: `Tienes ${input.graceDays} días para actualizar la tarjeta sin perder nada. Después la cuenta pasa a solo lectura hasta que se pague.` },
    { question: "¿Hay plan a medida?", answer: "Sí. Para cadenas, franquicias o empresas con varias sociedades preparamos un plan con los módulos que necesitéis a precio cerrado, por tarjeta o transferencia." },
    { question: "¿Los créditos de lectura caducan?", answer: "No. Son un pago único y los gastas cuando subes o reenvías facturas. Con la prueba te regalamos unos cuantos." },
    { question: "¿Los precios llevan IVA?", answer: "No. Al pagar se añade el IVA que corresponda según tus datos fiscales." },
  ];
}
